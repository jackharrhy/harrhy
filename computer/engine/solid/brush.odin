package solid

import "core:math"
import "../../core/kv3"
import "../csg"
import "../source"
import "../props"

direction :: proc(d: kv3.Document) -> (axis: int, reversed: bool) {
	i := kv3.get(d,0,"dir")
	if i >= 0 && d[i].kind == .Int {
		code := d[i].value.integer & 3
		return 2 if code & 1 == 1 else 0,code >= 2
	}
	name := kv3.text(d,0,"dir")
	return 2 if name == "+z" || name == "-z" else 0,len(name)>0 && name[0]=='-'
}

steps :: proc(d: kv3.Document) -> int { return int(clamp(source.integer(d,"steps",12),2,64)) }

@(private)
extrude :: proc(w: ^Writer, ring: []Point, axis: int, top: f64, tip: ^Point = nil) {
	at := len(w.words)
	resize(&w.words,at+17+23*len(ring))
	size := csg.extrude(ring,axis,top,tip,w.words[at:])
	resize(&w.words,at+size)
}

@(private)
arc :: proc(center,size,lo: Point, angle: f64, i,n: int, radius: f64) -> Point {
	k := 0 if i == n && angle >= 359.5*(math.PI/180) else i
	t := math.PI/2+angle*(f64(k)/f64(n)-0.5)
	return {center.x+radius*csg.direction_component(math.cos(t))*size.x*0.5,lo.y+radius*csg.direction_component(math.sin(t))*size.y,lo.z}
}

brush :: proc(d: kv3.Document) -> []f64 {
	kind := kv3.text(d,0,"kind")
	switch kind {
	case "convex", "csg_mesh": return indexed(d,kind == "convex")
	case "surf_curve": return surf(d)
	}
	a,b,ok := source.bounds(d)
	if !ok { return nil }
	center := a+(b-a)*0.5
	// Thin inlays expand equally about their authored centre.
	size := b-a
	for &x in size { x = max(x,0.05) }
	lo,hi := center-size*0.5,center+size*0.5
	angles,_ := source.vector(d,"rot")
	axis,rev := direction(d)
	w: Writer
	switch kind {
	case "box": box(&w,lo,hi)
	case "stairs":
		n := steps(d)
		reserve(&w.words,n*(7+6*17))
		for i in 0..<n {
			l,h := lo,hi
			j := n-1-i if rev else i
			l[axis] += size[axis]*f64(j)/f64(n)
			h[axis] = lo[axis]+size[axis]*f64(j+1)/f64(n)
			h.y = lo.y+size.y*f64(i+1)/f64(n)
			box(&w,l,h)
		}
	case "ramp":
		n := props.Y
		n[axis] = (size.y if rev else -size.y)/size[axis]
		box(&w,lo,hi)
		dst := make([]f64,4*len(w.words))
		used := csg.clip(w.words[:],plane(props.unit(n),center),dst)
		if used <= 0 { return nil }
		rotate(dst[:used],center,angles)
		return dst[:used]
	case "arch":
		n := int(clamp(source.integer(d,"segs",16),4,48))
		thickness := source.number(d,"thickness",0.28)
		if !(thickness > 0 && thickness < 1) { return nil }
		inner := 1-thickness
		angle := clamp(source.number(d,"angle",180),30,360)*(math.PI/180)
		if axis == 2 { angles.y += 90 if rev else -90 }
		else if rev { angles.y += 180 }
		reserve(&w.words,n*(17+23*4))
		for i in 0..<n {
			ring := [4]Point{arc(center,size,lo,angle,i+1,n,1),arc(center,size,lo,angle,i,n,1),
			                 arc(center,size,lo,angle,i,n,inner),arc(center,size,lo,angle,i+1,n,inner)}
			extrude(&w,ring[:],2,hi.z)
		}
	case "sphere":
		n := (int(clamp(source.integer(d,"segs",24),6,48))+3)/4
		resize(&w.words,7+14*8*n*n)
		used := csg.sphere(center,size,n,w.words[:])
		resize(&w.words,used)
	case "cone","cylinder","prism":
		prism := kind == "prism"
		n := int(clamp(source.integer(d,"segs",6 if prism else 24),3,32 if prism else 64))
		ring: [64]Point
		for &v,i in ring[:n] {
			t := 2*math.PI*f64(i)/f64(n)
			v = {center.x+csg.direction_component(math.cos(t))*size.x*0.5,lo.y,center.z+csg.direction_component(math.sin(t))*size.z*0.5}
		}
		extrude(&w,ring[:n],1,hi.y,&center if kind == "cone" else nil)
	}
	rotate(w.words[:],center,angles)
	return w.words[:]
}
