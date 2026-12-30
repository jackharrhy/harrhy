// One borrowed builder per drawing. The C codec owns all FGS1 records.
package vector

import "core:math"
import "computer:draw"
import fe "computer:posix"

VECTOR_SLAB :: 8192
Canvas :: distinct rawptr
// Set instances to zero to use all remaining work space for drawing.
Limits :: struct { curves, shapes, instances, clips: u32 }
Paper :: enum u32 { Bond = 0, Graphite = 4 }

foreign import vector "footbag.o"
@(private, default_calling_convention="c")
foreign vector {
    fb_ui_begin :: proc(work: rawptr, bytes, w, h, paper, curves, shapes, instances, clips: u32) -> Canvas ---
    fb_ui_submit :: proc(r: draw.Ring, b: Canvas, slot, flags, features: u32, dst: [^]u8, cap: u32, views: [^]Sheet, count: u32) -> fe.Error ---
    fb_vec_rect_fill :: proc(b: Canvas, x, y, w, h, radius: f32, pen: u8) ---
    fb_vec_add_clip :: proc(b: Canvas, left, top, right, bottom: f32) -> u32 ---
    fb_vec_set_clip :: proc(b: Canvas, id: u32) ---
}

foreign vector {
    @(link_name="fb_vec_add_instance")
    instance :: proc "c" (b: Canvas, slab, shape: u32, x, y, a, b01, b10, d: f32, color: u32) ---
}

// Using words keeps the native builder and its scratch arrays aligned.
begin :: proc(work: []u64, w, h: u32, paper: Paper, limits: Limits) -> Canvas {
    if len(work) == 0 || u64(len(work)) > u64(max(u32))/8 { return nil }
    return fb_ui_begin(raw_data(work), u32(len(work))*8, w, h, u32(paper),
                       limits.curves, limits.shapes, limits.instances, limits.clips)
}

submit :: proc(r: draw.Ring, b: Canvas, out: []u8, paper: Paper, features: u32, fonts: ^Fonts = nil, sheets: []Sheet = nil, clear := true) -> fe.Error {
    if b == nil || len(out) == 0 || u64(len(out)) > u64(max(u32)) { return .Invalid }
    flags := clear ? ((1+u32(paper)) << 1) | 1 : u32(0)
    sources := sheets
    stack: [4]Sheet
    if fonts != nil && fonts.ready {
        if features & VECTOR_SLAB != 0 {
            if err := upload_fonts(fonts, r); err != .None { return err }
        } else {
            if len(sources) == 0 { sources = stack[:] }
            if len(sources) < len(stack) { return .Invalid }
            for &f, face in fonts.faces { sources[int(face)] = f.sheet }
        }
    }
    if len(sources) >= 64 { return .Invalid }
    return fb_ui_submit(r, b, 0, flags, features, raw_data(out), u32(len(out)), raw_data(sources), u32(len(sources)))
}

rect :: proc(b: Canvas, x, y, w, h: f32, color: u32) {
    if w > 0.05 && h > 0.05 { instance(b, 0, 0, x, y, w, 0, 0, h, color) }
}

pen_rect :: proc(b: Canvas, x, y, w, h: f32, pen: u8) {
    fb_vec_rect_fill(b, x, y, w, h, 0, pen)
}

border :: proc(b: Canvas, x, y, w, h, thickness: f32, color: u32) {
    rect(b, x, y, w, thickness, color)
    rect(b, x, y+h-thickness, w, thickness, color)
    rect(b, x, y, thickness, h, color)
    rect(b, x+w-thickness, y, thickness, h, color)
}

clip :: proc(b: Canvas, left, top, right, bottom: f32) {
    fb_vec_set_clip(b, fb_vec_add_clip(b, left, top, right, bottom))
}

unclip :: proc(b: Canvas) { fb_vec_set_clip(b, 0) }

// Desktop layers use the same paper for pen colors, including transparent overlays.
submit_layer :: proc(r: draw.Ring, b: Canvas, out: []u8, paper: Paper, features: u32, clear := false) -> fe.Error {
    if b == nil || len(out) == 0 || u64(len(out)) > u64(max(u32)) { return .Invalid }
    if features & VECTOR_SLAB == 0 { return .Unsupported }
    flags := ((1+u32(paper)) << 1) | u32(clear)
    return fb_ui_submit(r, b, 0, flags, features, raw_data(out), u32(len(out)), nil, 0)
}

@(private)
foreign vector {
    fb_vec_raster_layer :: proc "c" (data: [^]u8, n: u32, paper: u8, rgba: [^]u8, w,h: u32,
                                     views: [^]Sheet, count: u32, clear: i32) -> i32 ---
}

// A display with a single texture can interleave local vector layers and
// pixel surfaces. Only the first layer clears the destination.
raster_layer :: proc(b: Canvas, out: []u8, paper: Paper, w,h: u32, pixels: []u8,
                     fonts: ^Fonts, clear: bool) -> fe.Error {
    n := u64(w)*u64(h)
    if n == 0 || n > u64(max(u32))/4 || n*4 != u64(len(pixels)) { return .Invalid }
    data := finish(b,out)
    if len(data) == 0 { return .Overflow }
    faces: [4]Sheet
    count: u32
    if fonts != nil && fonts.ready {
        for &f, face in fonts.faces { faces[int(face)] = f.sheet }
        count = len(faces)
    }
    if fb_vec_raster_layer(raw_data(data), u32(len(data)), u8(paper)+1,
                           raw_data(pixels), w,h, raw_data(faces[:]), count, i32(clear)) == 0 {
        return .Invalid
    }
    return .None
}

// Place a unit rectangle along a segment. Half-width overlap closes joins.
segment :: proc(b:Canvas,x,y,u,w,width:f32,color:u32) {
    dx,dy:=u-x,w-y
    length:=math.sqrt(dx*dx+dy*dy)
    if length<0.001 || width<=0 { return }
    a,c:=dx*width/length,dy*width/length
    instance(b,0,0,x-(a-c)*0.5,y-(c+a)*0.5,dx+a,-c,dy+c,a,color)
}
