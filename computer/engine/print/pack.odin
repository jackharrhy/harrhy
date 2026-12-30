// Two levels of 4x4 blocks share a dictionary across the mip chain.
// Scan order assigns every ID. Hash table order never reaches the image.
package print

import "core:slice"
import le "core:encoding/endian"

Bytes :: [dynamic]byte
Block :: [16]u16
Pixel :: [4]byte

intern :: proc(key: $T, ids: ^map[T]u16, entries: ^[dynamic]T) -> (u16,bool) {
	if id,ok := ids^[key]; ok { return id,true }
	if len(entries) > int(max(u16)) { return 0,false }
	id := u16(len(entries))
	ids^[key] = id
	append(entries,key)
	return id,true
}

word :: proc(out: ^Bytes, x: u32) {
	append(out,byte(x),byte(x>>8),byte(x>>16),byte(x>>24))
}

half :: proc(out: ^Bytes, x: u16) {
	append(out,byte(x),byte(x>>8))
}

@(private)
reduce :: proc(pixels: []Pixel, w,h: int) {
	// In-place downsampling. Extend the final row and column at odd edges.
	i := 0
	for y := 0; y < h; y += 2 {
		for x := 0; x < w; x += 2 {
			a,b := y*w+x,min(y+1,h-1)*w+x
			dx := int(x+1 < w)
			sum := cast([4]u16)pixels[a]+cast([4]u16)pixels[b]+cast([4]u16)pixels[a+dx]+cast([4]u16)pixels[b+dx]
			pixels[i] = cast(Pixel)((sum+2)/4)
			i += 1
		}
	}
}

pack :: proc(s: Sheet, rgba: []byte, plot: ^Plot, limit: int) -> ([]byte,string) {
	w,h := int(s.width),int(s.height)
	if w <= 0 || h <= 0 || max(w,h) > 2048 || len(rgba) != 4*w*h { return nil,"invalid print raster" }
	pixels := make([]Pixel,w*h)
	copy(slice.reinterpret([]byte,pixels),rgba)
	indices := make([]u16,w*h)
	palette: [dynamic]Pixel
	colors: map[Pixel]u16
	blocks: [dynamic]Block
	ids: map[Block]u16
	out,tables: Bytes
	resize(&out,8)
	for v in s.style { append(&out,v) }
	for v in s.mm { half(&out,v) }
	levels: [dynamic][2]u32
	too_many :: "too many distinct print colours or blocks"
	for {
		append(&levels,[2]u32{u32(w)|u32(h)<<16,u32(len(tables)/4)})
		for color,i in pixels[:w*h] {
			if i > 0 && color == pixels[i-1] {
				indices[i] = indices[i-1]
			} else {
				id,ok := intern(color,&colors,&palette)
				if !ok { return nil,too_many }
				indices[i] = id
			}
		}
		cols,rows := w,h
		for _ in 0..<2 {
			next := 0
			for y := 0; y < rows; y += 4 {
				for x := 0; x < cols; x += 4 {
					block: Block
					for &v,i in block { v = indices[min(y+i/4,rows-1)*cols+min(x+i%4,cols-1)] }
					id,ok := intern(block,&ids,&blocks)
					if !ok { return nil,too_many }
					indices[next] = id
					next += 1
				}
			}
			cols,rows = (cols+3)/4,(rows+3)/4
		}
		for id in indices[:cols*rows] { half(&tables,id) }
		if len(tables)%4 != 0 { half(&tables,0) }
		if w == 1 && h == 1 { break }
		reduce(pixels,w,h)
		w,h = (w+1)/2,(h+1)/2
	}
	out[8] = byte(len(levels))
	start := u32(5+2*len(levels))
	for level in levels {
		word(&out,level.x)
		word(&out,start+level.y)
	}
	slot := len(out)
	word(&out,0)
	append(&out,..tables[:])
	le.put_u32(out[4:],.Little,u32(len(out)/4))
	for block in blocks { for v in block { half(&out,v) } }
	le.put_u32(out[:],.Little,u32(len(out)/4))
	append(&out,..slice.reinterpret([]byte,palette[:]))
	base := len(out)
	if plot != nil {
		ok,err := vectors(&out,plot,{s.width,s.height},limit)
		if err != "" { return nil,err }
		if ok {
			out[10] |= 8
			le.put_u32(out[slot:],.Little,u32(base/4))
		} else {
			resize(&out,base)
		}
	}
	size := (len(out)+ROW-1)/ROW*ROW
	if size > limit { return nil,"print exceeds one texture upload" }
	resize(&out,size)
	return out[:],""
}
