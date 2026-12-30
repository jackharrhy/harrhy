// A road retains geometry and light samples. Replaying it resolves palette
// and mesh addresses again because an earlier brush can move either one.
package world

import le "core:encoding/endian"
import "core:slice"
import "base:runtime"
import "../../core/kv3"
import "../irradiance"
import "../material"
import "../mesh"
import "../props"
import "../ribbon"
import "../source"

road_materials :: proc(d: kv3.Document) -> (names: [3]string) {
	names = {"asphalt", "concrete", "fb_edge_road_mark"}
	for key, i in ([3]string{"mat","shoulder_mat","dash_mat"}) {
		if name := kv3.text(d,0,key); name != "" { names[i] = name }
	}
	return
}

Road :: struct {
	doc: kv3.Document,
	track: mesh.Track,
	land: []mesh.Grid,
	finishes: [3]material.Finish,
}
Slot :: struct {
	key: props.Key,
	vertices, indices: int,
}
Lane :: struct {
	key: props.Key,
	vertices, indices, contacts: int,
	bytes: []byte,
}
@(private)
Relocation :: struct { offset: int, color: Shade }
@(private)
Run :: struct {
	lane: Lane,
	shades: []Relocation,
}
Revision :: struct {
	doc: kv3.Document,
	track: mesh.Track,
	finishes: [3]material.Finish,
	projected: int,
	runs: [dynamic]Run,
}
Road_Output :: struct {
	lanes: []Lane,
	colors: []Shade,
	contacts, projected: int,
	portals: props.Builder,
	collision: [dynamic]byte,
	revision: ^Revision,
	err: string,
}

@(private)
matches :: proc(src: ^Road, rev: ^Revision) -> bool {
	if rev == nil || src.finishes != rev.finishes { return false }
	a,b := &src.track,&rev.track
	if a.closed != b.closed || a.smooth != b.smooth || transmute(u64)a.length != transmute(u64)b.length ||
	   len(a.points) != len(b.points) || !source.same(src.doc,rev.doc) { return false }
	for p,i in a.points {
		if transmute([4]u32)p != transmute([4]u32)b.points[i] { return false }
	}
	return true
}

@(private)
Accumulator :: struct {
	slot: Slot,
	tail: Lane,
	data: [dynamic]byte,
}
// One palette for all lanes between terrain fields. The table is rebuilt
// only when the starting terrain changes, including a different row order.
Road_Palette :: struct {
	ids: map[u64]u32,
	colors: [dynamic]Shade,
}

@(private)
Writer :: struct {
	src: ^Road,
	out: ^Road_Output,
	light: irradiance.View,
	frame: int,
	slots: [dynamic]Accumulator,
	using palette: ^Road_Palette,
	retain: runtime.Allocator,
}

@(private)
reserve_lane :: proc(w: ^Writer, run: Lane) -> ^Accumulator {
	limit := run.key.owner+SLOTS
	key := run.key
	last: ^Accumulator
	for &s in w.slots {
		k := s.slot.key
		if k.texture == key.texture && k.owner >= key.owner && k.owner < limit {
			key, last = k, &s
		}
	}
	if last != nil {
		v,i := last.slot.vertices+run.vertices, last.slot.indices+run.indices
		if v > VERTICES || i > INDICES || upload(v,i)+32 > w.frame {
			last = nil
			key.owner += 1
		}
	}
	if last == nil {
		if key.owner >= limit || len(w.slots) >= SLOTS {
			w.out.err = "sweeps exceed room mesh slots"
			return nil
		}
		if run.vertices > VERTICES || run.indices > INDICES || upload(run.vertices,run.indices)+32 > w.frame {
			w.out.err = "sweep piece too large for frame"
			return nil
		}
		append(&w.slots, Accumulator{slot = {key,0,0}})
		last = &w.slots[len(w.slots)-1]
	}
	last.slot.vertices += run.vertices
	last.slot.indices += run.indices
	last.tail.key = key
	last.tail.vertices += run.vertices
	last.tail.indices += run.indices
	last.tail.contacts += run.contacts
	w.out.contacts += run.contacts
	return last
}

@(private)
publish :: proc(w: ^Writer, run: Run) -> bool {
	dst: []byte
	if run.lane.vertices > 0 {
		b := reserve_lane(w,run.lane)
		if b == nil { return false }
		start := len(b.data)
		append(&b.data,..run.lane.bytes)
		dst = b.data[start:]
	}
	// Even a clipped run can be the first use of a shade.
	for s in run.shades {
		key := shade_key(s.color)
		id, found := w.ids[key]
		if !found {
			id = u32(len(w.colors))
			w.ids[key] = id
			append(&w.colors,s.color)
		}
		if len(dst) != 0 { le.put_u32(dst[s.offset:],.Little,id) }
	}
	return true
}

@(private)
basis :: proc(b: ^ribbon.Block, v: mesh.Point) -> mesh.Point {
	return mesh.Point{}+b.right*v.x+b.up*v.y+b.inward*v.z
}

@(private)
portal :: proc(w: ^Writer, b: ^ribbon.Block, f: material.Finish) {
	dst := props.batch(&w.out.portals,0,f.tile)
	for axis,k in props.Axes {
		for sign in ([2]f64{-1,1}) {
			n := axis*sign
			p := props.box_face(b.lo,b.hi,n,k)
			for &v in p { v = b.origin+basis(b,v) }
			input := mesh.Face{points=p[:],normal=basis(b,n),paint=f.tint,slot=f.slot,
			                  scale=-f.scale if f.tile != 0 else f.scale}
			props.lit_face(dst,input,w.light,&w.out.collision if b.solid else nil)
		}
	}
}

@(private)
piece :: proc(handle: rawptr, p: ^ribbon.Piece) -> bool {
	w := cast(^Writer)handle
	finish := material.Finish{tint = {0.005,0.005,0.005}, scale = 0.5}
	if p.material != .Curtain { finish = w.src.finishes[int(p.material)] }
	if p.block != nil { portal(w,p.block,finish); return true }
	owner := u32(SWEEP)
	if p.field >= 0 {
		w.out.projected = p.projected_from
		owner = DRAPE+u32(p.field*SLOTS)
	}
	run: Run
	{
		context.allocator = w.retain
		run.lane = {{finish.tile,owner},p.vertices,p.indices,p.contacts,slice.clone(p.bytes)}
		run.shades = make([]Relocation,len(p.probes))
		for s,i in p.probes {
			run.shades[i] = {s.at,ground_shade(s.pos,s.normal,finish.tint,w.light)}
		}
		if w.out.revision != nil { append(&w.out.revision.runs,run) }
	}
	return publish(w,run)
}

compile_road :: proc(src: ^Road, light: irradiance.View, frame: int, palette: []Shade,
                     occupied: []Slot, prior: ^Revision, retain: runtime.Allocator,
                     table: ^Road_Palette = nil) -> (out: Road_Output) {
	out.projected = -1
	local: Road_Palette
	w := Writer{palette=table if table != nil else &local,src=src, out=&out, frame=frame, light=light, retain=retain}
	for entry in occupied { append(&w.slots,Accumulator{slot=entry}) }
	if raw_data(w.colors) != raw_data(palette) || len(w.colors) != len(palette) {
		w.palette^ = {}
		append(&w.colors,..palette)
		for s,i in palette { w.ids[shade_key(s)] = u32(i) }
	}
	if matches(src,prior) {
		out.revision = prior
		out.projected = prior.projected
		for run in prior.runs { if !publish(&w,run) { return } }
	} else {
		if !source.flag(src.doc,"portal_ends",false) {
			context.allocator = retain
			r := new(Revision)
			r.doc = source.snapshot(src.doc)
			r.track = src.track
			r.track.points = slice.clone(src.track.points)
			r.finishes = src.finishes
			out.revision = r
		}
		switch ribbon.build(src.doc,src.track,src.land,VERTICES*SLOTS/4,{&w,piece}) {
		case .None:
		case .Sink: return
		case .Path: out.err = "invalid path samples"
		case .Empty: out.err = "ribbon has no nonzero segments"
		case .Coordinate: out.err = "invalid sweep coordinate"
		case .Direction: out.err = "ribbon portal has no direction"
		case .Markings: out.err = "road markings exceed available mesh slots"
		}
		if out.revision != nil { out.revision.projected = out.projected }
	}
	lanes: [dynamic]Lane
	for &s in w.slots {
		if len(s.data) == 0 { continue }
		s.tail.bytes = s.data[:]
		append(&lanes,s.tail)
	}
	out.lanes, out.colors = lanes[:], w.colors[:]
	return
}
