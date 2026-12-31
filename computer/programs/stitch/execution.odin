package stitch

host_label :: proc(id: u32) -> string {
    if id == 0 { return "This computer" }
    if id >= len(hosts) { return "" }
    name := hosts[id].name[:]
    for c, i in name { if c == 0 { return string(name[:i]) } }
    return string(name)
}

eligible :: proc(w: ^Window, dest: u32) -> bool {
    if !stage_b || !w.used || w.app_idx >= catalog_count || w.state != STITCH_PORT_LIVE ||
       w.paused || w.handle == 0 || w.epoch == 0 || w.flags & STITCH_APP_FLAG_MOVABLE == 0 ||
       w.flags & (STITCH_APP_FLAG_FOREIGN | STITCH_MOVE_PENDING) != 0 ||
       dest >= len(hosts) || dest == owner(w.flags) { return false }
    if dest == 0 { return true }
    // An executor's two advertised words grant only their explicit indices.
    if w.app_idx>=64 { return false }
    mask := w.app_idx < 32 ? hosts[dest].mask_lo : hosts[dest].mask_hi
    return mask & (1 << (w.app_idx%32)) != 0
}

open_picker :: proc(p: u32) {
    if !stage_b || p >= u32(len(wins)) || !wins[p].used { return }
    focus_window(p)
    edit_note_idx, rio_menu_open, picker = -1, false, p
}

request_move :: proc(w: ^Window, dest: u32) {
    if eligible(w,dest) && queue_ctl(w.port, STITCH_CTL_MOVE, w.handle, w.epoch, dest, 0) {
        w.move_start, w.from, w.to = tick_count, owner(w.flags), dest
        w.landing, w.notice = 0, 0
    }
}

choose_host :: proc(p,id: u32) {
    if p != picker || p >= u32(len(wins)) { return }
    request_move(&wins[p],id)
    picker, cap_kind, dirty = NO_WINDOW, CAP_NONE, true
}

// Placement and the inverse pointer transform share one half-open rectangle.
content_rect :: proc(w: ^Window) -> Rect {
    r := Rect{w.sx,w.sy,w.sw,w.sh}
    width, height := w.tex_w, w.tex_h
    if !stage_b && w.port < STAGE_A_COUNT {
        width, height = pane_size(w.port)
    }
    if width != 0 && height != 0 {
        // Reflow can arrive a frame late or stop at a device limit. Fit the
        // actual image until it matches. Only allow device pixel rounding.
        if stage_b && w.flags & STITCH_APP_FLAG_CONTAIN == 0 {
            scale := min(f32(width)/max(1,r.w), f32(height)/max(1,r.h))
            if abs(f32(width)-r.w*scale) <= 0.5 && abs(f32(height)-r.h*scale) <= 0.5 { return r }
        }
        k := min(r.w/f32(width), r.h/f32(height))
        r.w = f32(u32(max(1,k*f32(width)+0.5)))
        r.h = f32(u32(max(1,k*f32(height)+0.5)))
        r.x = f32(i32(w.sx+(w.sw-r.w)*0.5))
        r.y = f32(i32(w.sy+(w.sh-r.h)*0.5))
    }
    return r
}

// Stop at the midpoint until the host commits the new lease.
move_fraction :: proc(w: ^Window) -> f32 {
    if w.flags & STITCH_MOVE_PENDING != 0 { return min(0.5,f32(tick_count-w.move_start)/28) }
    if w.landing != 0 && tick_count-w.landing < 30 {
        a := min(0.5,f32(w.landing-w.move_start)/28)
        return min(1,a+f32(tick_count-w.landing)/28)
    }
    return 1
}

moving_rect :: proc(w: ^Window) -> Rect {
    r := content_rect(w)
    t := move_fraction(w)
    if t < 1 {
        arc := 4*t*(1-t)
        k := 1-0.84*arc
        side: f32 = w.to > w.from ? 1 : -1
        r.x += r.w*((1-k)*0.5+side*arc*(t-0.5)*0.65)
        r.y += r.h*((1-k)*0.5-arc*0.15)
        r.w *= k
        r.h *= k
    }
    return r
}
