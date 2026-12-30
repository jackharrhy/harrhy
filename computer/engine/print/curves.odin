// A Slug instance is stored once. Ordered lists select the curves touching
// each area of the page. Only dense areas need a second directory.
package print

import le "core:encoding/endian"
import "core:math"

Plot :: struct {
	size: [2]f32,
	paper: u32,
	pens: [8]u32,
	curves: []byte,
	shapes: [][32]byte,
	instances: [][40]byte,
	clips: [][16]byte,
}

GRID :: 32
MAX_ITEMS :: 32
MAX_CURVES :: 128
SPLIT :: 0xfe00_0000
SIDE :: 4
Detail :: [SIDE*SIDE][dynamic]u32
Tile :: struct {
	items: [dynamic]u32,
	detail: ^Detail,
}

read :: proc(row: []byte, i: int) -> u32 {
	v,_ := le.get_u32(row[4*i:],.Little)
	return v
}

@(private)
number :: proc(row: []byte, i: int) -> f32 {
	return transmute(f32)read(row,i)
}

@(private)
bin :: proc(v: u32) -> int {
	return min(int(v)*(GRID*SIDE)/65535,GRID*SIDE-1)
}

add :: proc(t: ^Tile, data: []byte, index: int, at: u32) {
	append(&t.items,at)
	if t.detail == nil {
		if len(t.items) <= MAX_ITEMS { return }
		t.detail = new(Detail)
	}
	x,y := index%GRID*SIDE,index/GRID*SIDE
	for id in t.items {
		lo,hi := read(data,int(id)),read(data,int(id)+1)
		for j in max(y,bin(lo>>16))..=min(y+SIDE-1,bin(hi>>16)) {
			for i in max(x,bin(lo&65535))..=min(x+SIDE-1,bin(hi&65535)) {
				list := &t.detail[(j-y)*SIDE+i-x]
				if len(list) <= MAX_ITEMS { append(list,id) }
			}
		}
	}
	clear(&t.items)
}

@(private)
leaf :: proc(out: ^Bytes, items: []u32) -> u32 {
	if len(items) > MAX_ITEMS { return max(u32) }
	for at in items {
		if read(out^[:],int(at)+3) > MAX_CURVES { return max(u32) }
	}
	header := u32(len(items))<<24 | u32(len(out)/4)
	for at in items { word(out,at) }
	return header
}

detail_table :: proc(out: ^Bytes, cells: ^Detail, limit: int) -> u32 {
	start := len(out)
	resize(out,start+len(cells)*4)
	for cell,i in cells^ {
		header := leaf(out,cell[:])
		le.put_u32(out^[start+i*4:],.Little,header)
	}
	if len(out) > limit {
		resize(out,start)
		return max(u32)
	}
	return SPLIT | u32(start/4)
}

@(private)
pair :: proc(p: [2]f32) -> u32 {
	x := u32(math.round(clamp(p.x,0,1)*65535))
	y := u32(math.round(clamp(p.y,0,1)*65535))
	return x | y<<16
}

@(private)
finite :: proc(x: f32) -> bool {
	return !math.is_nan(x) && !math.is_inf(x)
}

// A rejected inverse transform or insufficient room leaves the complete
// filtered image usable. Invalid references in a plot are hard errors.
vectors :: proc(out: ^Bytes, plot: ^Plot, size: [2]u32, limit: int) -> (bool,string) {
	w,h := plot.size.x,plot.size.y
	if !(w > 0 && h > 0) { return false,"empty plot" }
	directory := len(out)+4
	curves := directory+4*GRID*GRID
	if curves+len(plot.curves) > limit { return false,"" }
	word(out,plot.paper)
	resize(out,curves)
	append(out,..plot.curves)
	cells := make([]Tile,GRID*GRID)
	margin := [2]f32{1/f32(size.x),1/f32(size.y)}
	for &row in plot.instances {
		inst := row[:]
		id := int(read(inst,1))
		if id >= len(plot.shapes) { return false,"invalid plot shape" }
		shape := plot.shapes[id][:]
		color := read(inst,8)
		if color == 0 {
			pen := int(read(shape,6))
			if pen >= len(plot.pens) { return false,"invalid plot pen" }
			color = plot.pens[pen]
		}
		if color>>24 == 0 { continue }
		x,y := number(inst,2)/w,number(inst,3)/h
		a,b := number(inst,4)/w,number(inst,5)/w
		c,d := number(inst,6)/h,number(inst,7)/h
		det := a*d-b*c
		if !finite(det) || det == 0 { return false,"" }
		inv := [4]f32{d/det,-b/det,-c/det,a/det}
		for v in inv { if !finite(v) { return false,"" } }
		lo,hi := [2]f32{1,1},[2]f32{}
		for u in ([2]f32{number(shape,2),number(shape,4)}) {
			for v in ([2]f32{number(shape,3),number(shape,5)}) {
				p := [2]f32{x+a*u+b*v,y+c*u+d*v}
				for q,k in p {
					lo[k],hi[k] = min(lo[k],q-margin[k]),max(hi[k],q+margin[k])
				}
			}
		}
		if clip := int(read(inst,9)&65535); clip != 0 {
			if clip > len(plot.clips) { return false,"invalid plot clip" }
			r := plot.clips[clip-1][:]
			for v,k in plot.size {
				lo[k],hi[k] = max(lo[k],number(r,k)/v),min(hi[k],number(r,k+2)/v)
			}
		}
		if lo.x >= hi.x || lo.y >= hi.y { continue }
		at := u32(len(out)/4)
		word(out,pair(lo))
		word(out,pair(hi))
		word(out,u32(curves/4)+read(shape,0)*6)
		word(out,read(shape,1))
		word(out,color)
		word(out,transmute(u32)x)
		word(out,transmute(u32)y)
		for v in inv { word(out,transmute(u32)v) }
		for j in int(max(0,lo.y)*GRID)..<int(math.ceil(min(1,hi.y)*GRID)) {
			for i in int(max(0,lo.x)*GRID)..<int(math.ceil(min(1,hi.x)*GRID)) {
				index := j*GRID+i
				add(&cells[index],out^[:],index,at)
			}
		}
		if len(out) > limit { return false,"" }
	}
	for &cell,i in cells {
		if cell.detail != nil { continue }
		header := leaf(out,cell.items[:])
		if len(out) > limit { return false,"" }
		le.put_u32(out^[directory+i*4:],.Little,header)
	}
	for &cell,i in cells {
		if cell.detail == nil { continue }
		header := detail_table(out,cell.detail,limit)
		le.put_u32(out^[directory+i*4:],.Little,header)
	}
	return true,""
}
