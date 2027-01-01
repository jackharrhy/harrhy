// Keys are private until the whole room is sorted. Editor pages and live
// cut surfaces serialize as ordinary solid geometry.
package compiler

import "core:slice"
import la "core:math/linalg"
import le "core:encoding/endian"
import "../source"
import "../../core/kv3"
import "../archive"
import "../mesh"
import "../props"
import "../world"

Batch :: struct {
	raw: archive.Batch,
	charts: [dynamic]byte,
	rows: int,
	vertices,indices,relays,sweep: [dynamic]byte,
	strip: world.Strip,
	restored: bool,
	retained_indices: int,
}

batch :: proc(b: ^Build,key: Key) -> ^Batch {
	if q,ok := b.parts[key]; ok { return q }
	dst := new(Batch)
	b.parts[key] = dst
	return dst
}

@(private)
is_decal :: proc(owner: u32) -> bool {
	return owner >= DECAL && owner < DECAL + 4096
}

@(private)
order :: proc(a,b: Key) -> bool {
	ad, bd := is_decal(a.owner), is_decal(b.owner)
	if ad != bd { return bd }
	if ad { return a.owner < b.owner || (a.owner == b.owner && a.texture < b.texture) }
	return a.texture < b.texture || (a.texture == b.texture && a.owner < b.owner)
}

keys :: proc(b: ^Build) -> []Key {
	result := make([]Key,len(b.parts))
	i := 0
	for key in b.parts { result[i] = key; i += 1 }
	slice.sort_by(result,order)
	return result
}

count :: proc(q: ^Batch) -> int {
	s := q.strip
	if s.rows != 0 { return int(6*s.rows*s.columns) }
	return q.retained_indices+len(q.indices)/4+q.raw.sweep_indices
}

extend :: proc(q: ^Batch,v,i,r: []byte) {
	start := u32(len(q.vertices)/36)
	a,z := len(q.indices),len(q.relays)
	append(&q.vertices,..v)
	append(&q.indices,..i)
	append(&q.relays,..r)
	if start != 0 { mesh.rebase(q.indices[a:],q.relays[z:],start) }
}

// Private keys for overflow from static props. Preserve the original
// ownership bit on disk and keep a whole prop together on one page.
// Charts put packed UVs where plain pages store colours. They must never
// collide when both families overflow on the same material sheet.
CHART_PAGE :: STATIC + world.SLOTS
PROP_PAGE :: CHART_PAGE + world.SLOTS

binding_path :: proc(path:string) -> []byte {
	if !archive.valid_image_binding(path) {return nil}
	data := make([]byte,archive.IMAGE_PATH)
	copy(data,path)
	return data
}

add_props :: proc(b: ^Build,src: props.Builder,projected := false,exhibit := false) {
	// Exhibits merge several owners into one mesh. Keep first-use order
	// so independent builds produce identical vertex and index streams.
	for key in src.order {
		p := src.batches[key]
		k := key
		if exhibit {
			// Freeze controls and remove live CRT bindings. Stock still
			// carries its local UVs, original sheet depth and finish.
			k.owner = 0
			if k.texture & archive.UV_FINISH == 0 { k.texture = 1 }
		}
		q := batch(b,k)
		if k.owner < 2 {
			for page := u32(0); len(q.vertices)+len(p.vertices)>36*world.VERTICES ||
			    len(q.indices)+len(p.indices)>4*world.INDICES; page += 1 {
				if len(q.vertices)==0 || PROP_PAGE+2*page+1 >= SKY { break }
				q = batch(b,{k.texture, PROP_PAGE+2*page+k.owner})
			}
		}
		if p.input!="" {
			q.raw.image = binding_path(p.input)
		}
		extend(q,p.vertices[:],p.indices[:],nil)
		if projected { q.raw.projected = k.texture != 0 }
	}
}

@(private)
Partition :: struct {
	bytes,total,per,seen: int,
	page, vertices, indices: int,
}

// Even when the editor retries without optional subdivisions, hardware mesh
// pages still have to fit. Never break a section or its relight bindings.
@(private)
place_section :: proc(layout:^Partition, vertices,indices:int) -> int {
	if layout.seen>0 && (layout.per>0 && layout.seen>=layout.per ||
	   layout.vertices+vertices>world.VERTICES || layout.indices+indices>world.INDICES) {
		layout.page+=1
		layout.seen,layout.vertices,layout.indices=0,0,0
	}
	layout.seen+=1
	layout.vertices+=vertices
	layout.indices+=indices
	return layout.page
}

// Group by brush count so edits cannot shift every following boundary.
// The base page may contain actor geometry. Only overflow pages have
// a single producer, and only those may skip concatenation entirely.
partition :: proc(b: ^Build) {
	parts := make(map[u32]Partition)
	for p,i in b.fixed {
		if p == nil || b.space.plan.items[i].shape.owner != 1 { continue }
		for &q in p.value.geometry.sections {
			_,entry,_,_ := map_entry(&parts,q.tile)
			if q.chart.x != 0 { continue }
			entry.bytes += len(q.vertices)+len(q.indices)
			entry.total += 1
		}
	}
	size := max(1,b.input.limits.frame/16)
	for _,&p in parts {
		n := min((p.bytes+size-1)/size,p.total,world.SLOTS)
		if b.subdivide && n > 1 && p.total >= n*2 { p.per = (p.total+n-1)/n }
	}
	table := make(map[Key][dynamic]^Page(Surface))
	b.owners = make([][]u32,len(b.fixed))
	for p,i in b.fixed {
		if p == nil || b.space.plan.items[i].shape.owner != 1 { continue }
		for &q,j in p.value.geometry.sections {
			if q.chart.x != 0 { continue }
			layout := &parts[q.tile]
			page := place_section(layout,len(q.vertices)/36,len(q.indices)/4)
			if page>=world.SLOTS { b.fault="too many static geometry pages";return }
			if page == 0 { continue }
			if len(b.owners[i]) == 0 { b.owners[i] = make([]u32,len(p.value.geometry.sections)) }
			id := u32(STATIC+page)
			b.owners[i][j] = id
			if b.input.preview {
				_,items,_,_ := map_entry(&table,Key{q.tile,id})
				append(items,p)
			}
		}
	}
	for key,items in table {
		b.next.static[key] = slice.clone(items[:],b.durable)
		if key in b.old.meshes && slice.equal(items[:],b.old.static[key]) { batch(b,key).restored = true }
	}
}

add_surface :: proc(b: ^Build,v: ^world.Surface,owner: u32) {
	append(&b.contacts,..v.contacts)
	for &s,j in v.sections {
		k := Key{s.tile,owner}
		if len(b.owners) > 0 && len(b.owners[b.at]) > 0 && b.owners[b.at][j] != 0 { k.owner = b.owners[b.at][j] }
		// Chart UVs and plain vertex colours need separate draws even on one tile.
		if s.chart.x != 0 && k.owner == 1 { k.owner = CHART_PAGE }
		q := batch(b,k)
		if q.restored { q.retained_indices += len(s.indices)/4; continue }
		q.raw.projected = s.tile != 0
		if s.chart.x == 0 {
			extend(q,s.vertices,s.indices,s.relays)
		} else {
			placed := append_chart(q,&s,b.resources[b.at].doc)
			for !placed && k.owner >= CHART_PAGE && k.owner+1 < PROP_PAGE {
				k.owner += 1
				q = batch(b,k)
				q.raw.projected = s.tile != 0
				placed = append_chart(q,&s,b.resources[b.at].doc)
			}
			if !placed { b.fault = "lightmap UV exceeds the 16-bit fixed point atlas" }
		}
	}
}

subdivide :: proc(b: ^Build) {
	if !b.subdivide || len(b.parts) >= world.SLOTS || b.strips == 0 { return }
	list: [world.SLOTS]world.Part
	n := 0
	for k in keys(b) {
		if s := b.parts[k].strip; s.rows > 0 {
			list[n] = {k.texture,k.owner,s}
			n += 1
		}
	}
	total := world.subdivide(list[:],n,world.SLOTS-len(b.parts),b.input.limits.frame)
	if n == total { return }
	for p in list[:total] { delete_key(&b.parts,Key{p.tile,p.owner}) }
	for p,i in list[:total] {
		batch(b,{p.tile,world.GRID+u32(i)}).strip = p.strip
	}
	if b.input.report {
		for &src in b.sources {
			swapped: [world.SLOTS]bool
			for p,i in list[:total] { swapped[i] = Key{p.tile,p.owner} in src.starts }
			for p in list[:total] { delete_key(&src.starts,Key{p.tile,p.owner}) }
			for p,i in list[:total] {
				if swapped[i] { src.starts[Key{p.tile,world.GRID+u32(i)}] = int(p.strip.rows*p.strip.columns*6) }
			}
		}
	}
}

@(private)
record :: proc(b: ^Build,key: Key,slot: int) -> archive.Batch {
	q := b.parts[key]
	if q.restored { return b.old.meshes[key].value.input }
	v := q.raw
	v.texture,v.owner = key.texture,key.owner
	if key.owner >= STATIC && key.owner < PROP_PAGE { v.owner = 1 }
	else if key.owner >= PROP_PAGE && key.owner < SKY { v.owner = (key.owner-PROP_PAGE)%2 }
	else if key.owner&0xc000_0000 == EDIT {
		entry := &b.edits[key.owner-EDIT]
		if entry.mesh != 0 { b.fault = "mixed material requires a separate edit surface" }
		entry.mesh,v.owner = slot,1
	}
	if len(q.vertices) > 0 {
		v.vertices,v.indices,v.relight = q.vertices[:],q.indices[:],q.relays[:]
	}
	v.sweep = q.sweep[:]
	s := q.strip
	v.field,v.first,v.rows,v.columns = s.field,s.first,s.rows,s.columns
	return v
}

// Stack independent charts along their shorter dimension. A replicated
// border keeps linear samples on the same face even at grazing angles.
@(private)
append_chart :: proc(q: ^Batch, s: ^world.Section, doc: kv3.Document) -> bool {
	w,h := s.chart.x,s.chart.y
	if w>=4096 || q.rows+h>=4096 { return false }
	start := len(q.charts)
	resize(&q.charts,start+68+(w+2)*(h+2)*8)
	dst := q.charts[start:]
	// Tag the extended chart (bit 31) and authored per-face UV projection (bit 30).
	le.put_u32(dst,.Little,u32(w+2)|0x80000000|(u32(0x40000000) if s.has_uv else 0))
	le.put_u32(dst[60:],.Little,source.identifier(doc,0,"id"))
	part := u32(2166136261)
	for ch in transmute([]u8)kv3.text(doc,0,"name") { part = (part ~ u32(ch))*16777619 }
	le.put_u32(dst[64:],.Little,part)
	le.put_u32(dst[4:],.Little,u32(h+2))
	for p,i in s.frame { mesh.put_point(dst[8+12*i:],p) }
	for row in 0..<h+2 {
		for col in 0..<w+2 {
			x,y := clamp(col-1,0,w-1),clamp(row-1,0,h-1)
			i := y*w+x
			pixel := dst[68+8*(row*(w+2)+col):][:8]
			copy(pixel,s.vertices[16*i+8:][:8])
			if s.uncovered[i] && col==x+1 && row==y+1 { pixel[7] = 0 }
		}
	}
	u,v := s.frame[1],s.frame[2]
	bits,_ := le.get_u32(s.vertices,.Little)
	key := u32(-transmute(f32)bits-1)
	rgb,_ := le.get_u32(s.vertices[4:],.Little)
	// The binding travels with its chart, never with the immutable mesh.
	le.put_u32(dst[56:],.Little,u32(-transmute(f32)rgb-1)|((key>>17)<<24))
	corners := make([]byte,36*len(s.corners))
	for p,i in s.corners {
		vertex := corners[36*i:][:36]
		mesh.put_point(vertex,p)
		mesh.put_point(vertex[12:],s.normals[i])
		if s.has_uv {
			mesh.put_float(vertex[24:], f32(la.dot(p, s.u_axis.xyz) + s.u_axis.w))
			mesh.put_float(vertex[28:], f32(la.dot(p, s.v_axis.xyz) + s.v_axis.w))
		} else {
			// 255 is outside the sun direction encoding (0..254).
			mesh.put_float(vertex[24:],-256)
			mesh.put_float(vertex[28:],-1)
		}
		d := p-s.frame[0]
		x := 1+clamp(la.dot(d,u)/la.dot(u,u),0,f64(w-1))
		y := 1+f64(q.rows)+clamp(la.dot(d,v)/la.dot(v,v),0,f64(h-1))
		le.put_u32(vertex[32:],.Little,u32(x*16+0.5)|(u32(y*16+0.5)<<16))
	}
	q.rows += h+2
	q.raw.image = q.charts[:]
	extend(q,corners,s.indices,nil)
	return true
}

// An imported submesh may span several draw packets. Keep triangles
// intact and duplicate only the vertices which cross page boundaries.
@(private)
append_model :: proc(b: ^Build, texture: u32, vertices: []byte, indices: []u32) -> string {
	if len(indices)%3 != 0 { return "incomplete model triangle" }
	lookup := make([][2]u32,len(vertices)/36)
	defer delete(lookup)
	q := batch(b,{texture,1})
	page := u32(1)
	for at := 0; at < len(indices); at += 3 {
		for len(q.vertices)/36+3 > world.VERTICES || len(q.indices)/4+3 > world.INDICES {
			owner := PROP_PAGE+2*(page-1)+1
			if owner >= SKY { return "model page namespace exhausted" }
			q = batch(b,{texture,owner})
			page += 1
		}
		for idx in indices[at:at+3] {
			if int(idx) >= len(lookup) { return "invalid model vertex index" }
			item := &lookup[idx]
			if item.x != page {
				item^ = {page,u32(len(q.vertices)/36)}
				append(&q.vertices,..vertices[int(idx)*36:][:36])
			}
			buf: [4]byte
			le.put_u32(buf[:],.Little,item.y)
			append(&q.indices,..buf[:])
		}
	}
	return ""
}
