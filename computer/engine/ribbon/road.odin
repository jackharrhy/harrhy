package ribbon

import la "core:math/linalg"
import "../../core/kv3"
import "../mesh"
import "../source"

number :: source.number
flag :: source.flag

place :: proc(p: Point, grids: []mesh.Grid, drape: bool, lift: f64) -> Point {
	y := p.y
	if drape {
		if h,i := mesh.highest(grids,p.x,p.z); i>=0 { y = h }
	}
	return {p.x, f64(f32(y+lift)), p.z}
}

mouth :: proc(sink: Sink, f: mesh.Frame, neighbor: Point, first,solid: bool, half,shoulder,depth: f64) -> Error {
	dir := neighbor-f.pos
	if la.dot(dir,dir) < 1e-7 { return .Direction }
	right := -f.side if first else f.side
	b := Block{origin=f.pos,right=right,inward=unit(dir),solid=solid}
	b.up = la.cross(b.inward,b.right)
	piece := Piece{material=.Edge,block=&b}
	pier := max(shoulder,0.9)
	span := half+pier
	for x in ([2]f64{-span,half}) {
		b.lo, b.hi = {x,-depth,0}, {x+pier,3.8,2.6}
		if !sink.write(sink.handle,&piece) { return .Sink }
	}
	b.lo, b.hi = {-span,3.8,0}, {span,4.65,2.6}
	if !sink.write(sink.handle,&piece) { return .Sink }
	// The back panel hides traffic beyond the mouth. It never blocks movement.
	piece.material = .Curtain
	b.lo, b.hi, b.solid = {-half,0,0.06}, {half,3.8,0.30}, false
	if !sink.write(sink.handle,&piece) { return .Sink }
	return .None
}

build :: proc(d: kv3.Document, track: mesh.Track, grids: []mesh.Grid, limit: int, sink: Sink) -> Error {
	half := max(0.5,number(d,"width",8))*0.5
	shoulder := max(0,number(d,"shoulder_width",0.8 if kv3.get(d,0,"shoulder_mat")>=0 else 0))
	depth := max(0.05,number(d,"thickness",0.35))
	solid := flag(d,"solid",true)
	drape := flag(d,"drape_terrain",true)
	lift := number(d,"y_offset",0.02)
	portal := flag(d,"portal_ends",false)
	n := mesh.frame_count(track,drape,0)
	if n < 2 { return .Path }
	storage := make([]mesh.Frame,n)
	defer delete(storage)
	if !mesh.frames(track,drape,0,0,storage) { return .Path }
	used := 0
	for f in storage {
		frame := f
		frame.pos = place(f.pos,grids,drape,lift)
		if !track.closed && !track.smooth && !drape && used>0 &&
		   la.length2(frame.pos-storage[used-1].pos)<0.0001 { continue }
		storage[used] = frame
		used += 1
	}
	spine := storage[:used]
	if !mesh.orient(spine,track.closed) { return .Empty }
	dash := max(0,number(d,"dash_length",3))
	width := max(0,number(d,"dash_width",0.16))*0.5
	name,ok := kv3.as_string(d,kv3.get(d,0,"dash_mat"))
	painted := dash>0.05 && width>0.005 && !(ok && name=="")
	if drape && !solid && shoulder<=0.01 && !painted && !portal {
		if slot := field_for(spine,grids,half); slot >= 0 {
			return project(sink,spine,slot,grids[slot],half,depth,lift,track.closed)
		}
	}
	if err := push(sink,spine,.Deck,-half,half,depth,solid,track.closed); err != .None { return err }
	if shoulder > 0.01 {
		outside := half+shoulder
		if e := push(sink,spine,.Edge,-outside,-half,depth+0.12,solid,track.closed); e != .None { return e }
		if e := push(sink,spine,.Edge,half,outside,depth+0.12,solid,track.closed); e != .None { return e }
	}
	if portal && !track.closed {
		last := len(spine)-1
		if e := mouth(sink,spine[0],spine[1].pos,true,solid,half,shoulder,depth); e != .None { return e }
		if e := mouth(sink,spine[last],spine[last-1].pos,false,solid,half,shoulder,depth); e != .None { return e }
	}
	gap := max(0,number(d,"dash_gap",5))
	stride := dash+gap
	if !painted || stride<=0.1 { return .None }
	if track.length/stride>f64(limit) { return .Markings }
	for start := gap*0.5; start<track.length-0.25; start += stride {
		span := min(dash,track.length-start)
		if span<0.2 { continue }
		frames: [17]mesh.Frame
		count := mesh.frame_count(track,drape,span)
		if count>len(frames) || !mesh.frames(track,drape,start,span,frames[:count]) { return .Path }
		for &f in frames[:count] { f.pos = place(f.pos,grids,drape,lift)+UP*0.015 }
		if e := push(sink,frames[:count],.Stripe,-width,width,0,false,false); e != .None { return e }
	}
	return .None
}
