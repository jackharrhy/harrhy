package world

import "core:math/linalg"
import "../../core/kv3"
import "../props"
import "../mesh"
import "../source"
import "../irradiance"
import "../material"
import "../quintic"

// Fit a shell once. Rendering and contact triangles use exactly the same
// transformed vertices, including on rotated and non-uniform brushes.
shell :: proc(b: ^props.Builder, d: kv3.Document, binding: material.Finish, light: irradiance.View) -> ([]byte,string) {
	lo,hi,ok := source.bounds(d)
	if !ok { return nil,"missing surface bounds" }
	order := i32(clamp(source.number(d,"order",5),2,6))
	segs := i32(clamp(source.number(d,"segs",7),3,14))
	angle := f32(source.number(d,"angle",45))
	thickness := f32(source.number(d,"thickness",0.05))
	layout := quintic.layout(order,segs)
	verts := make([]mesh.Point,layout.vertices)
	indices := make([]i32,layout.indices)
	if !quintic.build(order,segs,angle,thickness,verts,indices) { return nil,"invalid surface" }
	a,z := verts[0],verts[0]
	for v in verts {
		for x,i in v { a[i],z[i] = min(a[i],x),max(z[i],x) }
	}
	rot,_ := source.vector(d,"rot")
	center := lo+(hi-lo)*0.5
	for &v in verts {
		for &x,i in v { x = (hi[i]-lo[i])*((x-a[i])/max(z[i]-a[i],1e-6)-0.5) }
		v = center+source.rotate(v,rot)
	}
	paint := props.WHITE
	if i := kv3.get(d,0,"color"); i >= 0 && d[i].kind == .Color { paint = d[i].value.vector.xyz }
	if binding.slot == 0 { paint *= binding.tint }
	solid := source.flag(d,"solid",true)
	dst := props.batch(b,u32(solid),binding.tile)
	first := u32(len(dst.vertices)/36)
	vertex_at,idx_at := len(dst.vertices),len(dst.indices)
	resize(&dst.vertices,vertex_at+36*len(indices))
	resize(&dst.indices,idx_at+4*len(indices))
	contacts: []byte
	if solid { contacts = make([]byte,16*len(indices)) }
	scale := -binding.scale if binding.tile != 0 else binding.scale
	used := 0
	for i := 0; i < len(indices); i += 3 {
		p := [3]mesh.Point{verts[indices[i]],verts[indices[i+1]],verts[indices[i+2]]}
		n := props.unit(linalg.cross(p[1]-p[0],p[2]-p[0]))
		input := mesh.Face{points=p[:],normal=n,scale=scale,slot=binding.slot,paint=paint}
		out := mesh.Buffers{vertices=dst.vertices[vertex_at+36*i:],indices=dst.indices[idx_at+4*i:],contacts=contacts[used:]}
		count := mesh.face(input,light,first+u32(i),out)
		if solid { used += int(count.faces)*48 }
	}
	return contacts[:used],""
}
