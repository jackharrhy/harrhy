package solid

import la "core:math/linalg"
import "core:slice"
import "../../core/kv3"
import "../props"
import "../source"

@(private)
Tri :: [3]int

@(private)
triangle :: proc(a,b,c: Point) -> Plane {
	return plane(props.unit(la.cross(b-a,c-a)),a)
}

@(private)
outward :: proc(p: []Point, t: Tri, mid: Point) -> Plane {
	f := triangle(p[t.x],p[t.y],p[t.z])
	return -f if distance(f,mid) > 0 else f
}

// Grow a tetrahedron at its visible horizon. Paired edges are interior.
// Sort the remaining edges so map iteration never decides packet order.
hull :: proc(w: ^Writer, points: []Point) {
	if len(points) < 4 { return }
	a := points[0]
	j,k,l := -1,-1,-1
	for p,i in points {
		if la.length2(p-a) > EPS*EPS { j = i; break }
	}
	if j < 0 { return }
	for p,i in points {
		tri := [3]Point{a,points[j],p}
		if area(tri[:]) { k = i; break }
	}
	if k < 0 { return }
	base := triangle(a,points[j],points[k])
	for p,i in points {
		if abs(distance(base,p)) > EPS { l = i; break }
	}
	if l < 0 { return }
	mid := (a+points[j]+points[k]+points[l])*0.25
	faces: [dynamic]Tri
	append(&faces,Tri{0,j,k},Tri{0,j,l},Tri{0,k,l},Tri{j,k,l})
	edges := make(map[u64]bool)
	keys: [dynamic]u64
	for p,i in points {
		clear(&edges)
		clear(&keys)
		n := 0
		for t in faces {
			if distance(outward(points,t,mid),p) <= EPS {
				faces[n] = t
				n += 1
				continue
			}
			for x,h in t {
				y := t[(h+1)%3]
				key := u64(min(x,y))<<32 | u64(max(x,y))
				edges[key] = !edges[key]
			}
		}
		resize(&faces,n)
		for key,odd in edges { if odd { append(&keys,key) } }
		slice.sort(keys[:])
		for key in keys { append(&faces,Tri{int(key>>32),int(u32(key)),i}) }
	}
	begin(w)
	for t in faces {
		tri := [3]Point{points[t.x],points[t.y],points[t.z]}
		face(w,outward(points,t,mid),tri[:])
	}
	finish(w)
}

@(private)
points_at :: proc(d: kv3.Document, name: string, preserve := false) -> ([]Point,[]bool) {
	a := kv3.get(d,0,name)
	if a < 0 || d[a].kind != .Array { return nil,nil }
	points := make([]Point,d[a].count)
	valid := make([]bool,len(points))
	n := 0
	for i := a+1; i < d[a].next; i = d[i].next {
		p,ok := source.point(d,i)
		if !ok && !preserve { continue }
		points[n],valid[n] = p,ok
		n += 1
	}
	return points[:n],valid[:n]
}

// Indexed surfaces keep their authored holes. Only convex meshes can be
// cutters since the clipping kernel intersects all of their half-spaces.
indexed :: proc(d: kv3.Document, convex: bool) -> []f64 {
	points,valid := points_at(d,"verts",!convex)
	w: Writer
	if convex { hull(&w,points); return w.words[:] }
	a := kv3.get(d,0,"indices")
	if a < 0 || d[a].kind != .Array { return nil }
	cut := kv3.text(d,0,"csg") == "sub"
	if cut { begin(&w) }
	count,j := 0,a+1
	for _ in 0..<d[a].count/3 {
		p: [3]Point
		ok := true
		for &v in p {
			i := d[j].value.integer
			if d[j].kind != .Int || i < 0 || i >= i64(len(points)) || !valid[i] { ok = false }
			else { v = points[i] }
			j = d[j].next
		}
		if !ok || !area(p[:]) { continue }
		f := triangle(p[0],p[1],p[2])
		if cut {
			for v,i in points { if valid[i] && distance(f,v) > EPS { return nil } }
		} else { begin(&w) }
		face(&w,f,p[:])
		if !cut { finish(&w) }
		count += 1
	}
	if cut {
		if count < 4 { return nil }
		finish(&w)
	}
	return w.words[:]
}

// Horizon-locked Catmull-Rom cross sections, one hull per adjacent pair.
surf :: proc(d: kv3.Document) -> []f64 {
	pts,_ := points_at(d,"pts")
	if len(pts) < 2 { return nil }
	spans := len(pts)-1
	n := int(clamp(source.number(d,"segs",24),4,512))
	half := source.number(d,"width",18)*0.5
	height := source.number(d,"height",11)
	l,r := -half,half
	switch kv3.text(d,0,"profile") {
	case "left_ramp": r = 0
	case "right_ramp": l = 0
	}
	curve := make([]Point,n+1)
	for &v,i in curve {
		f := f64(i)*f64(spans)/f64(n)
		j := min(int(f),spans-1)
		t := f-f64(j)
		if spans == 1 { v = pts[0]+(pts[1]-pts[0])*t; continue }
		a,b,c,z := pts[max(0,j-1)],pts[j],pts[j+1],pts[min(j+2,spans)]
		v = b+0.5*t*(c-a+t*(2*a-5*b+4*c-z+t*(3*(b-c)+z-a)))
	}
	w: Writer
	pair: [6]Point
	for v,i in curve {
		dir := props.unit(curve[min(n,i+1)]-curve[max(0,i-1)])
		right := props.unit(la.cross(dir,props.Y))
		up := la.cross(right,dir)
		pair[3],pair[4],pair[5] = v+right*l,v+up*height,v+right*r
		if i > 0 { hull(&w,pair[:]) }
		copy(pair[:3],pair[3:])
	}
	return w.words[:]
}
