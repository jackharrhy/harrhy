// Mesh fragments for authored objects. Each builder belongs to the
// caller's build arena and preserves submission order inside each batch.
package props

import "core:math/linalg"
import "../mesh"
import "../irradiance"
import "../source"

Point :: mesh.Point
X :: Point{1,0,0}
Y :: Point{0,1,0}
Z :: Point{0,0,1}
Axes :: [3]Point{X,Y,Z}

Key :: struct { texture, owner: u32 }
Batch :: struct {
	vertices, indices: [dynamic]byte,
	input: string,
}
Builder :: struct {
	batches: map[Key]^Batch,
	order: [dynamic]Key,
}

batch :: proc(b: ^Builder, owner: u32, texture: u32 = 0) -> ^Batch {
	key := Key{texture,owner}
	if q, ok := b.batches[key]; ok { return q }
	q := new(Batch)
	b.batches[key] = q
	append(&b.order, key)
	return q
}

@(private)
grow :: proc(data: ^[dynamic]byte, size: int) -> []byte {
	first := len(data)
	if first+size > cap(data) { reserve(data, max(first+size, 2*cap(data))) }
	resize(data, first+size)
	return data^[first:]
}

quad :: proc(dst: ^Batch, p: [4]Point, normal, paint: Point) -> []byte {
	first := u32(len(dst.vertices)/36)
	v := grow(&dst.vertices,144)
	mesh.panel(v,grow(&dst.indices,24),first,p,normal,paint)
	return v
}

// Count before allocating because the lighting grid can subdivide a quad.
lit_face :: proc(dst: ^Batch, input: mesh.Face, scene: irradiance.View, contacts: ^[dynamic]byte = nil) {
	first := u32(len(dst.vertices)/36)
	count := mesh.face(input,scene,first)
	out := mesh.Buffers{
		vertices=grow(&dst.vertices,36*int(count.vertices)),
		indices=grow(&dst.indices,4*int(count.indices)),
	}
	if contacts != nil { out.contacts = grow(contacts,48*int(count.faces)) }
	mesh.face(input,scene,first,out)
}

WHITE :: Point{1,1,1}
UNLIT :: irradiance.View{ambient={WHITE,WHITE,WHITE}}

face :: proc(dst: ^Batch, p: []Point, normal, paint: Point) {
	lit_face(dst,{points=p, normal=normal, paint=paint, scale=0.5},UNLIT)
}

// Axis-aligned faces follow the same winding and first corner as brush
// planes. Fittings move with their owner but add no collision triangles.
block :: proc(b: ^Builder, owner: u32, center, size, paint: Point, rot: Point = {}, light := UNLIT, tile: u32 = 0) {
	dst := batch(b,owner,tile)
	lo,hi := center-size*0.5,center+size*0.5
	for axis,k in Axes {
		for sign in ([2]f64{-1,1}) {
			n := axis*sign
			p := box_face(lo,hi,n,k)
			if rot != {} {
				for &corner in p { corner = center+source.rotate(corner-center,rot) }
				n = source.rotate(n,rot)
			}
			lit_face(dst,{points=p[:],normal=n,paint=paint,scale=0.5},light)
		}
	}
}

unit :: proc(p: Point) -> Point {
	return p/max(1e-7,linalg.length(p))
}

conduit :: proc(b: ^Builder, owner: u32, a,z: Point) {
	d := z-a
	if linalg.dot(d,d) < 1e-9 { return }
	axis := unit(d)
	u := unit(linalg.cross(axis,Y if abs(axis.y) < 0.95 else Z))
	v := linalg.cross(axis,u)
	// Translate from the origin to keep zero components positive on the wire.
	corners := [4]Point{u,v,Point{}-u,Point{}-v}
	dst := batch(b,owner)
	for x,i in corners {
		y := corners[(i+1)%4]
		p := [4]Point{a+x*0.024,z+x*0.024,z+y*0.024,a+y*0.024}
		face(dst,p[:],unit(x+y),{0.49,0.53,0.56})
	}
}

plaque :: proc(dst: ^Batch, center, rot: Point, w,h: f64, tint: Point) -> []byte {
	p := [4]Point{{-w,-h,0},{w,-h,0},{w,h,0},{-w,h,0}}
	for &v in p { v = center + source.rotate(v,rot)*0.5 }
	return quad(dst,p,source.rotate(Z,rot),tint)
}


// Angle-sorted corners match the brush plane's winding and first corner.
box_face :: proc(lo, hi, n: Point, axis: int) -> (p: [4]Point) {
	u := linalg.cross(n,Y if axis == 0 else X)
	v := linalg.cross(n,u)
	for d,i in ([4]Point{n-u-v,n+u-v,n+u+v,n-u+v}) {
		for x,j in d { p[i][j] = hi[j] if x > 0 else lo[j] }
	}
	return
}

// The jack and strain relief are exact. Round the interior control points
// with quadratic spans and carry one radial frame along the entire lead.
cord :: proc(b: ^Builder,owner: u32,points: []Point,sleeve: string) {
    if len(points) < 2 { return }
    paint := Point{0.12,0.13,0.15}
    switch sleeve {
    case "orange": paint = {0.91,0.31,0.044}
    case "yellow": paint = {0.95,0.67,0.068}
    case "red": paint = {0.78,0.093,0.044}
    case "teal": paint = {0.026,0.54,0.52}
    }
    dst := batch(b,owner)
    last := points[0]
    u := Y
    ring: [4]Point
    start := true
    for i in 1..<len(points) {
        a := (points[i-1]+points[i])*0.5
        q := points[i]
        z := (q+points[min(i+1,len(points)-1)])*0.5
        if i == 1 { a = last }
        steps := 5 if i+1 < len(points) else 1
        for j in 1..=steps {
            t := f64(j)/f64(steps)
            p := a*(1-t)*(1-t)+q*(2*(1-t)*t)+z*t*t
            axis := p-last
            if linalg.dot(axis,axis) < 1e-9 { continue }
            axis = unit(axis)
            if abs(linalg.dot(axis,u)) > 0.95 { u = Z if abs(axis.z) < 0.95 else X }
            v := unit(linalg.cross(axis,u))
            u = linalg.cross(v,axis)
            radial := [4]Point{u,v,-u,-v}
            next: [4]Point
            for r,k in radial {
                next[k] = p+r*0.014
                if start { ring[k] = last+r*0.014 }
            }
            for k in 0..<4 {
                h := (k+1)%4
                quad(dst,{ring[k],next[k],next[h],ring[h]},unit(radial[k]+radial[h]),paint)
            }
            last,ring,start = p,next,false
        }
    }
}
