package vector

import fe "computer:posix"
import "computer:draw"
import le "core:encoding/endian"

import "../fgs"

Sheet :: fgs.Sheet

foreign import sheet "footbag.o"
@(private, default_calling_convention="c")
foreign sheet {
    fb_vec_finish :: proc(b: Canvas, dst: [^]u8, cap: u32, written: ^u32) -> i32 ---
    fb_vec_validate :: proc(src: [^]u8, n: u32, result: ^Sheet) -> i32 ---
    fb_vec_asset_charge :: proc(n, curves, shapes: u32) -> u32 ---
    fb_ui_clip :: proc(b: Canvas) -> u32 ---
    fb_ui_clip_space :: proc(b: Canvas) -> u32 ---
    fb_ui_overflowed :: proc(b: Canvas) -> i32 ---
    fb_ui_space :: proc(b: Canvas) -> u32 ---
}

@(default_calling_convention="c")
foreign sheet {
    @(link_name="fb_vec_begin_font")
    begin_font :: proc(work: rawptr, bytes: u32) -> Canvas ---
    @(link_name="fb_vec_set_font_metrics")
    font_metrics :: proc(b: Canvas, ascender, descender, gap: f32) ---
    @(link_name="fb_vec_add_glyph_metric")
    glyph_metric :: proc(b: Canvas, ch, shape: u32, advance, bearing: f32) ---
    @(link_name="fb_vec_shape_begin")
    shape_begin :: proc(b: Canvas, pen: u32) ---
    @(link_name="fb_vec_contour_move")
    move_to :: proc(b: Canvas, x,y: f32) ---
    @(link_name="fb_vec_contour_line")
    line_to :: proc(b: Canvas, x,y: f32) ---
    @(link_name="fb_vec_contour_quad")
    quad_to :: proc(b: Canvas, cx,cy,x,y: f32) ---
    @(link_name="fb_vec_contour_close")
    close_path :: proc(b: Canvas) ---
    @(link_name="fb_vec_shape_end")
    shape_end :: proc(b: Canvas) -> u32 ---
}

open :: proc(src: []u8) -> (s: Sheet, ok: bool) {
    if len(src) == 0 || u64(len(src)) > u64(max(u32)) { return }
    if fb_vec_validate(raw_data(src), u32(len(src)), &s) == 0 { return {}, false }
    return s, true
}

// A standalone drawing can be validated or printed without a presenter.
finish :: proc(b: Canvas, storage: []u8) -> []u8 {
    if b == nil || len(storage) == 0 || u64(len(storage)) > u64(max(u32)) { return nil }
    n: u32
    if fb_vec_finish(b,raw_data(storage),u32(len(storage)),&n) == 0 { return nil }
    return storage[:n]
}

charge :: proc(s: ^Sheet) -> u32 {
    return fb_vec_asset_charge(s.bytes.count, s.curves.count, s.shapes.count)
}

upload :: proc(r: draw.Ring, id: u32, s: ^Sheet) -> fe.Error {
    return fe_cmd_push_vector_slab(r, id, 0, 0, 0, s.bytes.data, s.bytes.count)
}

release :: proc(r: draw.Ring, id: u32) -> fe.Error {
    return fe_cmd_push_vector_slab(r, id, 3, 0, 0, nil, 0)
}

overflowed :: proc(b: Canvas) -> bool { return fb_ui_overflowed(b) != 0 }
space :: proc(b: Canvas) -> u32 { return fb_ui_space(b) }

@(private)
word :: proc(row: []u8, at: int) -> u32 {
    n, _ := le.get_u32(row[at:], .Little)
    return n
}

@(private)
scalar :: proc(row: []u8, at: int) -> f32 { return transmute(f32)word(row, at) }

// Build once per canvas and reuse with different translations and radii.
unit_disc :: proc(canvas: Canvas) -> u32 {
    corners := [8]f32{1,0.70710678,0,-0.70710678,-1,-0.70710678,0,0.70710678}
    controls := [8]f32{1,0.41421356,-0.41421356,-1,-1,-0.41421356,0.41421356,1}
    shape_begin(canvas,0)
    move_to(canvas,1,0)
    for i in 0..<8 {
        quad_to(canvas,controls[i],controls[(i+6)%8],corners[(i+1)%8],corners[(i+7)%8])
    }
    close_path(canvas)
    return shape_end(canvas)
}

Box :: struct { left, top, right, bottom: f32 }

// Fit and center an immutable print, intersecting every sheet clip with
// both the paper and the reader viewport. Restore the caller's clip.
place :: proc(b: Canvas, id: u32, s: ^Sheet, paper, viewport: Box, zoom: f32 = 1) -> bool {
    w, h := paper.right-paper.left, paper.bottom-paper.top
    sw := s.width_x10 > 0 ? f32(s.width_x10)*0.1 : f32(210)
    sh := s.height_x10 > 0 ? f32(s.height_x10)*0.1 : f32(148)
    scale := min(w/sw, h/sh)*zoom
    x := paper.left+(w-sw*scale)*0.5
    y := paper.top+(h-sh*scale)*0.5
    x0, y0 := max(paper.left, viewport.left), max(paper.top, viewport.top)
    x1, y1 := min(paper.right, viewport.right), min(paper.bottom, viewport.bottom)
    if x1 <= x0 || y1 <= y0 || scale <= 0.0001 { return true }
    if s.instances.count > space(b) || s.clips.count > 256 || s.clips.count >= fb_ui_clip_space(b) { return false }
    previous := fb_ui_clip(b)
    defer fb_vec_set_clip(b, previous)
    clips: [257]u32
    clips[0] = fb_vec_add_clip(b, x0, y0, x1, y1)
    for i in 0..<s.clips.count {
        r := s.clips.data[i*16:i*16+16]
        l, t := max(x0, x+scalar(r,0)*scale), max(y0, y+scalar(r,4)*scale)
        right, bottom := min(x1, x+scalar(r,8)*scale), min(y1, y+scalar(r,12)*scale)
        if right > l && bottom > t { clips[i+1] = fb_vec_add_clip(b,l,t,right,bottom) }
    }
    for i in 0..<s.instances.count {
        r := s.instances.data[i*40:i*40+40]
        cid := clips[word(r,36) & 0xffff]
        if cid == 0 { continue }
        fb_vec_set_clip(b, cid)
        instance(b, id, word(r,4), x+scalar(r,8)*scale, y+scalar(r,12)*scale,
                 scalar(r,16)*scale, scalar(r,20)*scale, scalar(r,24)*scale, scalar(r,28)*scale, word(r,32))
    }
    return true
}

@(private, default_calling_convention="c")
foreign sheet {
    fb_vec_to_rgba_layers :: proc(src: [^]u8, n: u32, paper: u8, pixels: [^]u8, w,h: u32, sheets: [^]Sheet, count: u32) -> i32 ---
}

// Rasterize the same validated FGS1 curves into a caller's RGBA8 texture
// when a display can draw meshes but has no vector command.
rasterize :: proc(src: []u8, w,h: u32, rgba: []u8, fonts: ^Fonts = nil) -> bool {
    if len(src) == 0 || u64(len(src)) > u64(max(u32)) || w == 0 || h == 0 ||
       u64(w)*u64(h) > u64(len(rgba))/4 || u64(w)*u64(h) > u64(max(u32))/4 { return false }
    views: [4]Sheet
    n: u32
    if fonts != nil && fonts.ready {
        for &f, face in fonts.faces { views[int(face)] = f.sheet }
        n = len(views)
    }
    return fb_vec_to_rgba_layers(raw_data(src),u32(len(src)),0,raw_data(rgba),w,h,&views[0],n) != 0
}
