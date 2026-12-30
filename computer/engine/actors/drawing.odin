package actors

import le "core:encoding/endian"
import la "core:math/linalg"
import "../../core/kv3"
import "../archive"
import "../csg"
import "../mesh"
import "../props"
import "../source"

@(private)
drawing_plate :: proc(dst: ^props.Batch, d: kv3.Document, drawing,list: int, size: Point, seat: archive.Mount, paint: Point, thickness: f32) -> (bool,string) {
	cuts: [dynamic]csg.Recess
	defer delete(cuts)
	tool := source.number(d,"endmill_r_mm",1,drawing)*10
	if list >= 0 {
		for i := list+1; i < d[list].next; i = d[i].next {
			op := kv3.text(d,i,"op")
			if op == "sweep" { return false,"" }
			pos := kv3.get(d,i,"pos_mm")
			if pos < 0 || d[pos].kind != .Vec2 { return false,"invalid mount feature" }
			c := csg.Recess{center=d[pos].value.vector.xy*10,depth=source.number(d,"depth_mm",0,i)*10}
			if !(c.depth > 0) { return false,"invalid mount depth" }
			switch op {
			case "bore","drill":
				c.radius = source.number(d,"r_mm",0,i)*10
				c.half = {c.radius,c.radius}
			case "pocket","slot","contour":
				k := kv3.get(d,i,"size_mm")
				if k < 0 || d[k].kind != .Vec2 { return false,"invalid milled pocket" }
				c.half = d[k].value.vector.xy*5
				c.radius = min(tool,c.half.x,c.half.y)
			case: return false,"unsupported mounted feature"
			}
			if !(c.radius > 0 && c.radius <= max(size.x,size.y)) { return false,"invalid cutter radius" }
			append(&cuts,c)
		}
	}
	corner := source.number(d,"corner_r_mm",0,drawing)*10
	chamfer := source.number(d,"chamfer_mm",0,drawing)*10
	faces := csg.plate(size,corner,chamfer,cuts[:])
	defer delete(faces)
	// Mesh vertices are shared up to an actual change of normal. Stock
	// XZY reverses handedness, so orient each triangle in the seat frame.
	Vertex :: struct { p,n: [3]f32 }
	cache: map[Vertex]u32
	defer delete(cache)
	for face in faces {
		ids: [4]u32
		points: [4][3]f32
		n: [3]f32
		for pos,i in face.p {
			a,b := cast([3]f32)pos,cast([3]f32)face.n[i]
			p := seat.origin+seat.basis[0]*a.x+seat.basis[1]*a.z+seat.basis[2]*a.y
			n = la.normalize(seat.basis[0]*b.x+seat.basis[1]*b.z+seat.basis[2]*b.y)
			points[i] = p
			key := Vertex{a,b}
			if id,ok := cache[key]; ok { ids[i] = id; continue }
			ids[i] = u32(len(dst.vertices)/36)
			cache[key] = ids[i]
			raw: [36]byte
			mesh.put_point(raw[:],Point(p))
			mesh.put_point(raw[12:],Point(n))
			mesh.put_stock_uv(raw[24:],a)
			gain := f64(csg.metal_gain(n))
			for v,k in paint { raw[32+k] = byte(clamp(v*gain*255,0,255)) }
			raw[35] = mesh.stock_depth(a.z,thickness)
			append(&dst.vertices,..raw[:])
		}
		for j in 1..=2 {
			area := la.dot(n,la.cross(points[j]-points[0],points[j+1]-points[0]))
			if area == 0 { continue }
			a,b := ids[j],ids[j+1]
			if area < 0 { a,b = b,a }
			tri: [12]byte
			le.put_u32(tri[:],.Little,ids[0])
			le.put_u32(tri[4:],.Little,a)
			le.put_u32(tri[8:],.Little,b)
			append(&dst.indices,..tri[:])
		}
	}
	return true,""
}
