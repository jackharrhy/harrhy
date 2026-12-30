package graphics

// The validator supplies the source and destination in logical units. Round
// both edges independently so adjacent regions share a physical boundary.
Composite :: struct {
	handle, src_x, src_y, src_w, src_h: u32,
	dst_x, dst_y: i32,
	dst_w, dst_h: u32,
	clip_x, clip_y: i32,
	clip_w, clip_h, filter: u32,
	args: [4]f32,
	epoch: u32,
}

Blit :: struct {
	uniforms: [16]f32,
	scissor: [4]u32,
	program: u32,
	linear, visible: bool,
}

@(private)
edge :: proc(x: i64, logical, physical: u32) -> u32 {
	if logical == 0 { return 0 }
	n := u64(clamp(x,0,i64(logical)))
	return u32((n*u64(physical)+u64(logical/2))/u64(logical))
}

clip :: proc(start: i32, length, logical, physical: u32) -> [2]u32 {
	lo := edge(i64(start),logical,physical)
	hi := edge(i64(start)+i64(length),logical,physical)
	return {lo,hi-lo}
}

IMPORT :: 128

fragment :: proc(filter: u32) -> u32 { return filter >> 8 }

composite :: proc(c: ^Composite, logical, physical, image: [2]u32) -> Blit {
	h := clip(c.clip_x,c.clip_w,logical[0],physical[0])
	v := clip(c.clip_y,c.clip_h,logical[1],physical[1])
	if min(h[1],v[1],c.src_w,c.src_h,image[0],image[1]) == 0 { return {} }
	b := Blit{scissor={h[0],v[0],h[1],v[1]},program=fragment(c.filter),linear=c.filter&127==1,visible=true}
	w,height := f32(logical[0]),f32(logical[1])
	sw,sh := f32(image[0]),f32(image[1])
	x,y := f32(c.src_x),f32(c.src_y)
	right,bottom := x+f32(c.src_w),y+f32(c.src_h)
	dx,dy := f32(c.dst_x),f32(c.dst_y)
	b.uniforms = {
		2*dx/w-1,1-2*dy/height,2*(dx+f32(c.dst_w))/w-1,1-2*(dy+f32(c.dst_h))/height,
		x/sw,y/sh,right/sw,bottom/sh,
		(x+0.5)/sw,(y+0.5)/sh,(right-0.5)/sw,(bottom-0.5)/sh,
		transmute(f32)(c.filter &~ IMPORT),0,0,0,
	}
	if b.program != 0 { copy(b.uniforms[12:],c.args[:]) }
	return b
}

Layer :: enum u32 { Invalid, Slug, Surface }
layer :: proc(op: u32) -> Layer {
	switch op {
	case 1: return .Slug
	case 2: return .Surface
	}
	return .Invalid
}
