package manifold

import "../../core/kv3"
import font "../../core/media/outline"
import "../solid"
import "../source"

@(private)
Typesetter :: struct {
	face: font.Face,
	err: string,
}

@(private)
lookup :: proc(user: rawptr, left, ch: rune) -> solid.Glyph {
	t := cast(^Typesetter)user
	f := &t.face
	id := font.index(f,u32(ch))
	g, ok := font.glyph(f,id)
	if !ok { t.err = "invalid glyph outline"; return {} }
	kern := font.kerning(f,font.index(f,u32(left)),id) if left != 0 else 0
	return {g.commands,kern,f64(g.advance)}
}

@(private)
section :: proc(vec: rawptr, paths: [][]solid.Pen) {
	lines := make([]rawptr,len(paths))
	for path,i in paths {
		lines[i] = simple_polygon(storage(simple_polygon_size()),raw_data(path),len(path))
	}
	defer for line in lines { destruct_simple_polygon(line) }
	group := polygons(storage(polygons_size()),raw_data(lines),len(lines))
	defer destruct_polygons(group)
	ink := cross_section_of_polygons(storage(cross_section_size()),group,.Positive)
	defer destruct_cross_section(ink)
	cross_section_vec_push_back(vec,ink)
}

@(private)
letter_body :: proc(q: ^solid.Query, custom: []byte) -> (rawptr,solid.Point,string) {
	src := custom
	if len(src) == 0 { src = #load("../../data/fonts/inter/Inter-Regular.ttf") }
	t: Typesetter
	t.face,t.err = font.open(src)
	if t.err != "" { return nil,{},t.err }
	f := &t.face
	defer font.close(f)
	space,_ := font.glyph(f,font.index(f,' '))
	face := solid.Font{f64(f.em),f64(space.advance),f64(f.ascender-f.descender+f.gap),&t,lookup}
	letters := solid.lettering(face,q.text)
	if t.err != "" { return nil,{},t.err }
	if len(letters) == 0 { return nil,{},"text produced no contours" }

	vec := cross_section_empty_vec(storage(cross_section_vec_size()))
	defer destruct_cross_section_vec(vec)
	for paths in letters { section(vec,paths) }
	ink := cross_section_batch_boolean(storage(cross_section_size()),vec,.Add)
	defer destruct_cross_section(ink)
	paths := cross_section_to_polygons(storage(polygons_size()),ink)
	defer destruct_polygons(paths)
	base := extrude(storage(manifold_size()),paths,1,0,0,1,1)
	defer destruct_manifold(base)
	if status(base) != 0 || is_empty(base) != 0 { return nil,{},"text extrusion failed" }

	extent := bounds(base)
	center := (extent[0]+extent[1])*0.5
	axes: [3]solid.Point
	rot := solid.Point(cast([3]f32)q.angles)
	if max(abs(rot.x),abs(rot.y),abs(rot.z)) < 1e-4 { rot = {} }
	for &v,i in axes {
		v[i] = 1
		v = source.rotate(v,rot)
		for &x in v { if abs(x)<1e-15 { x = 0 } }
	}
	scale := solid.fit_text(cast([3]f32)q.size,extent[1]-extent[0],axes)
	x,y,z := axes[0]*scale.x,axes[1]*scale.y,axes[2]*scale.z
	pos := solid.Point(cast([3]f32)q.center)-x*center.x-y*center.y-z*center.z
	body := transform(storage(manifold_size()),base,x.x,x.y,x.z,y.x,y.y,y.z,z.x,z.y,z.z,pos.x,pos.y,pos.z)
	return body,axes[2],""
}

letters :: proc(q: ^solid.Query, custom: []byte) -> (cap: solid.Text, size: f64, err: string) {
	body,axis,issue := letter_body(q,custom)
	if issue != "" { return {},0,issue }
	defer destruct_manifold(body)
	if status(body) != 0 || is_empty(body) != 0 { return {},0,"invalid text mesh" }
	mesh := get_meshgl64(storage(meshgl64_size()),body)
	defer destruct_meshgl64(mesh)
	cap.stride, cap.axis = meshgl64_num_prop(mesh),axis
	cap.positions = make([]f64,meshgl64_num_vert(mesh)*cap.stride)
	cap.indices = make([]u64,meshgl64_num_tri(mesh)*3)
	meshgl64_vert_properties(raw_data(cap.positions),mesh)
	meshgl64_tri_verts(raw_data(cap.indices),mesh)
	return cap,volume(body),""
}

glyph_cells :: proc(doc: kv3.Document) -> (cells: []f64, size: f64, err: string) {
	q, issue := solid.glyph_request(doc)
	if issue != "" { return nil,0,issue }
	cap,v,why := letters(&q,nil)
	if why != "" { return nil,0,why }
	cells,err = solid.text_cells(&cap)
	return cells,v,err
}
