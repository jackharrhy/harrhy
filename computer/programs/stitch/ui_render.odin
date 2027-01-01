package stitch

import fe "computer:posix"
import "computer:draw"
import "core:math"
import v "computer:vector"

// Submitting a vector slab copies its bytes into the command ring. All
// windows and overlays can share this one pair of working buffers.
layer_arena: [SLAB0_ARENA_CAP/8]u64
layer_out: [SLAB0_OUT_CAP]u8

begin_layer :: proc(paper: v.Paper, instances: u32) -> (v.Canvas, fe.Error) {
    limits := v.Limits{256,32,instances,16}
    if !fonts.ready { limits.curves, limits.shapes = 4096,512 }
    if instances == 1024 {
        limits.curves /= 2
        limits.shapes = fonts.ready ? 24 : 256
        limits.clips = 8
    }
    b := v.begin(layer_arena[:],vp_w,vp_h,paper,limits)
    if b == nil { return nil, .No_Memory }
    return b, .None
}

use_layers :: proc() -> bool {
    required :: v.VECTOR_SLAB | FE_FEATURE_SURFACES
    return caps.feature_bits & required == required
}

// Layered displays consume the draw list directly. A texture-only
// display borrows one unpublished packet for the same ordered draws.
Display :: struct {
    ring: draw.Ring,
    paper: v.Paper,
    pixels: []u8,
    width, height: u32,
}

// A large viewport may exceed a single upload. Keep layout and input in
// logical coordinates and reduce only the raster resolution.
texture_size :: proc(room: int) -> (u32,u32) {
    if room <= 16 || vp_w == 0 || vp_h == 0 { return 0,0 }
    bytes := min(u32(room-16),caps.max_texture_bytes)
    scale := min(1,f32(caps.max_texture_edge)/f32(max(vp_w,vp_h)),
                 math.sqrt(f32(bytes/4)/(f32(vp_w)*f32(vp_h))))
    return u32(f32(vp_w)*scale),u32(f32(vp_h)*scale)
}

submit_layer :: proc(dst: Display, b: v.Canvas, clear := false) -> fe.Error {
    if dst.pixels != nil {
        return v.raster_layer(b,layer_out[:],dst.paper,dst.width,dst.height,dst.pixels,&fonts,clear)
    }
    return v.submit_layer(dst.ring,b,layer_out[:],dst.paper,caps.feature_bits,clear)
}

// The local panes expose opaque pixels. Use the FE nearest rule from
// fe_surface_locate, retaining the original origin when clipped.
paint_local :: proc(dst: Display, port: u32, rect: draw.Rect, x0,y0,x1,y1: i32) -> fe.Error {
    sx, sy := f32(dst.width)/f32(vp_w), f32(dst.height)/f32(vp_h)
    x, y := i32(f32(rect.x)*sx), i32(f32(rect.y)*sy)
    end_x := i32(f32(rect.x+i32(rect.w))*sx)
    end_y := i32(f32(rect.y+i32(rect.h))*sy)
    left, top := max(i32(f32(x0)*sx),x), max(i32(f32(y0)*sy),y)
    right, bottom := min(i32(f32(x1)*sx),end_x), min(i32(f32(y1)*sy),end_y)
    if left >= right || top >= bottom { return .None }
    sw, sh := pane_size(port)
    src := render_pane(port)
    if sw == 0 || sh == 0 || u64(sw)*u64(sh) > u64(len(src))/4 { return .Invalid }
    for py in top..<bottom {
        source_y := u32(py-y)*sh/u32(end_y-y)
        row := src[source_y*sw*4:(source_y+1)*sw*4]
        out := dst.pixels[u32(py)*dst.width*4:(u32(py)+1)*dst.width*4]
        for px in left..<right {
            i := u32(px-x)*sw/u32(end_x-x)*4
            j := u32(px)*4
            out[j],out[j+1],out[j+2],out[j+3] = row[i],row[i+1],row[i+2],255
        }
    }
    return .None
}

composite_window :: proc(dst: Display, w: ^Window) -> fe.Error {
    if w.state == STITCH_PORT_FAULTED || w.state == STITCH_PORT_REVOKED { return .None }
    x0, y0 := max(0,i32(w.sx)), max(i32(topbar_h()),i32(w.sy))
    x1, y1 := min(i32(vp_w),i32(w.sx+w.sw)), min(i32(vp_h),i32(w.sy+w.sh))
    if x1 <= x0 || y1 <= y0 { return .None }

    pic := moving_rect(w)
    rect := draw.Rect{i32(pic.x),i32(pic.y),u32(max(1,pic.w)),u32(max(1,pic.h))}
    if dst.pixels != nil { return paint_local(dst,w.port,rect,x0,y0,x1,y1) }
    if w.handle == 0 || w.epoch == 0 || w.tex_w == 0 || w.tex_h == 0 { return .None }
    pw, ph := pic.w*f32(dpr_x100)*0.01, pic.h*f32(dpr_x100)*0.01
    exact := w.tex_w == u32(pw+0.5) && w.tex_h == u32(ph+0.5)
    pixel_art := w.tex_w <= 640 && w.tex_h <= 480 && pw >= f32(w.tex_w) && ph >= f32(w.tex_h)
    // Only a parent compositor imports a child surface. Ordinary carts own
    // their uploaded textures and use the local generation and epoch.
    filter:draw.Filter=.Nearest if exact || pixel_art else .Linear
    if stage_b { filter=.Import_Nearest if exact || pixel_art else .Import_Linear }
    return draw.composite(dst.ring,{
        handle = w.handle,
        filter = filter,
        epoch = w.epoch,
        src = {0,0,w.tex_w,w.tex_h},
        dst = rect,
        clip = {x0,y0,u32(x1-x0),u32(y1-y0)},
    })
}

draw_desktop :: proc(r: draw.Ring) -> fe.Error {
    if !trace_routes() {return .Overflow}
    hit_count = 0
    t := active_theme()
    paper := v.paper(t)
    dst := Display{ring=r,paper=paper}
    packet: []u8
    if !use_layers() {
        // Child leases are opaque. Only Stage A owns the pixels it paints.
        if stage_b { return .Unsupported }
        room, _ := draw.tail(r)
        dst.width, dst.height = texture_size(len(room))
        packet, dst.pixels = draw.texture_packet(room,1,dst.width,dst.height)
        if packet == nil { return .Overflow }
    }
    desk := begin_layer(paper,6144) or_return
    draw_slab0(desk,t)
    submit_layer(dst,desk,true) or_return

    // Interleave each frame and its surface so a front window occludes
    // both the title bar and pixels of every window behind it.
    // The physical sockets stay accessible when a pane is panned underneath.
    fixed:=view==VIEW_CANVAS && !solo_active && world_count!=0
    for layer in 0..<(2 if fixed else 1) {
        for p in z_order {
            w := &wins[p]
            if !w.used || !w.visible { continue }
            if (fixed && world_socket(p)!=nil)!=(layer==1) {continue}
            frame := begin_layer(paper,1024) or_return
            draw_window_chrome(frame,t,p)
            submit_layer(dst,frame) or_return
            composite_window(dst,w) or_return
        }
    }

    bar := begin_layer(paper,2048) or_return
    draw_resize_handles(bar,t,f32(vp_w),f32(vp_h),open_win_count())
    if routing() && view!=VIEW_CANVAS {
        disc := v.unit_disc(bar)
        v.clip(bar,0,topbar_h(),f32(vp_w),f32(vp_h))
        draw_graph(bar,t,disc)
        for p in z_order {
            if wins[p].used && wins[p].visible { draw_pins(bar,t,disc,p) }
        }
        v.unclip(bar)
    }
    draw_topbar_slab(bar,t)
    draw_field_bar(bar,t)
    submit_layer(dst,bar) or_return
    if typography.open || output_panel.open || rio_menu_open || picker < NO_WINDOW || plug_from < STITCH_MAX_PORTS ||
       cap_kind == CAP_WIRE_DRAG || exhibit_notice_len != 0 {
        overlay := begin_layer(paper,3072) or_return
        disc := v.unit_disc(overlay)
        draw_rio_menu(overlay,t)
        draw_picker(overlay,t)
        draw_plug_overlay(overlay,t,disc)
        draw_exhibit_notice(overlay,t)
        draw_output(overlay,t)
        draw_type(overlay,t)
        submit_layer(dst,overlay) or_return
    }
    if packet != nil { return draw.submit(r,.Texture,packet) }
    return .None
}
