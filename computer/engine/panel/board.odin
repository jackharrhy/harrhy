// The board library supplies validated dimensions, contacts and routes.
// Every mesh ID is relative to the same slot as the bound controller.
package panel

import "core:math"
import "core:strings"
import boards "../../core/board"
import "../source"
import "../props"
import "../archive"
import "../mesh"
import "../irradiance"

Point :: props.Point
Board :: boards.Layout
Chip :: boards.Chip
Trace :: boards.Trace
Mount :: struct {
	b: ^props.Builder,
	board: ^Board,
	owner: u32,
	origin,rot: Point,
	scale,w,h,z: f64,
}
Bounds :: struct {lo,hi,terminal: Point}

EPOXY :: Point{0.055,0.069,0.087}
STEEL :: Point{0.54,0.60,0.65}
BRASS :: Point{0.80,0.55,0.16}
SHELL :: archive.DISPLAY<<16
COPPER :: archive.COPPER<<16

at :: proc(m: ^Mount, p: Point) -> Point {
	return m.origin+source.rotate(p,m.rot)
}

mm :: proc(m: ^Mount, p: [2]f32) -> [2]f64 {
	return {f64(p.x)*m.scale-m.w/2,m.h/2-f64(p.y)*m.scale}
}

rgb :: proc(c: [4]f32) -> Point {
	return {f64(c.r),f64(c.g),f64(c.b)}
}

extent :: proc(m: ^Mount, size: Point) -> Point {
	v := source.rotate(size,m.rot)
	return {abs(v.x),abs(v.y),abs(v.z)}
}

block :: proc(m: ^Mount, part: u32, pos,size,paint: Point) {
	props.block(m.b,m.owner|part,at(m,pos),extent(m,size),paint)
}

legend :: proc(m: ^Mount, part: u32, p: Point, size: [2]f64, text: string) {
	props.label(m.b,m.owner|part,at(m,p),m.rot,size,text)
}

build :: proc(b: ^props.Builder, owner: u32, origin,rot: Point, scale: f64, board: ^Board,
              bare: bool, jack: string, light: irradiance.View) -> (Bounds,string,string) {
	if !(scale > 0) || math.is_inf(scale) || rot.x != 0 || rot.z != 0 || math.mod(rot.y,90) != 0 {
		return {},"","expected an axis-aligned wall panel"
	}
	m := Mount{b,board,owner,origin,rot,scale,f64(board.size.x)*scale,f64(board.size.y)*scale,0.8*scale}
	if !bare { return fascia(&m) }
	box,err := pcb(&m,jack)
	if err != "" { return {},"",err }
	// Light fixed hardware in world space once. The LEDs are emissive.
	for key,q in b.batches {
		part := key.owner>>16
		if key.texture == 0 && key.owner&65535 == owner && !(part >= 1 && part <= 32) {
			mesh.relight(q.vertices[:],light)
		}
	}
	return box,"",""
}

@(private)
fascia :: proc(m: ^Mount) -> (Bounds,string,string) {
	w,h := m.w,m.h
	body := Point{w+0.056,h+0.056,0.084}
	center := Point{0,0,0.04}
	block(m,0,center,body,{0.25,0.29,0.33})
	block(m,0,{0,0,0.085},{w,h,0.018},{0.08,0.1,0.13})
	model,_,title := strings.partition(m.board.name," // ")
	legend(m,0,{0,h*0.39,0.096},{w*0.85,0.069},model)
	legend(m,0,{0,h*0.29,0.096},{w*0.92,0.047},title)
	keys: [dynamic]byte
	led := u32(0)
	for chip in m.board.chips {
		pt := mm(m,chip.pos)
		x,y := pt.x,pt.y
		if chip.kind == .Led {
			led += 1
			if led > 32 { return {},"","panel has more than 32 indicators" }
			block(m,led<<16,{x,y,0.1},{0.026,0.026,0.016},rgb(chip.color)*1.5)
		}
		if chip.kind != .Button { continue }
		key := (archive.FIRST_BUTTON+u32(len(keys)))<<16
		if len(chip.label) == 0 || !alphanumeric(chip.label[0]) { return {},"","invalid button legend" }
		for c in keys {
			if c == chip.label[0] { return {},"","ambiguous button legend" }
		}
		append(&keys,chip.label[0])
		cap := m.board.keycap
		if cap.x == 0 { cap = chip.size }
		cw,ch := f64(cap.x)*m.scale,f64(cap.y)*m.scale
		block(m,key,{x,y,0.102},{cw,ch,0.024},{0.52,0.58,0.66})
		digit,space,letters := strings.partition(chip.label," ")
		if space != "" {
			legend(m,key,{x,y+ch*0.17,0.115},{cw*0.91,ch*0.53},digit)
			legend(m,key,{x,y-ch*0.28,0.115},{cw*0.91,ch*0.32},letters)
		} else {
			legend(m,key,{x,y,0.115},{cw*0.91,ch*0.83},digit)
		}
	}
	p,d := at(m,center),extent(m,body)*0.5
	return {p-d,p+d,at(m,{0,h/2,0.04})},string(keys[:]),""
}

alphanumeric :: proc(c: byte) -> bool {
	return c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z'
}
