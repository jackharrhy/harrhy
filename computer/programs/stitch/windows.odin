package stitch

open_win_count :: proc() -> u32 {
    count: u32
    for &w in wins { count += u32(w.used) }
    return count
}

bring_to_front :: proc(port: u32) {
    for p, i in z_order {
        if port == p {
            copy(z_order[i:], z_order[i+1:])
            z_order[len(z_order)-1] = port
            return
        }
    }
}

swap_tile_slots :: proc(a,b: u32) {
    if a == b || a >= u32(len(wins)) || b >= u32(len(wins)) { return }
    for &p in tile_order {
        if p == a { p = b } else if p == b { p = a }
    }
    dirty = true
}

mute_sent:bool
sync_audio_focus :: proc() {
    if !stage_b { return }
    want := u32(STITCH_AUDIO_MUTE_ALL)
    if (pin_flags(focused_port)&STITCH_APP_FLAG_WANTS_KEYS!=0 || !audio_muted && !(score.running && !music_live(score.destination) && tracker_output()==NO_WINDOW)) && focused_port < u32(len(wins)) && wins[focused_port].used && !wins[focused_port].paused {
        want = focused_port
    }
    if (want != audio_sent_port || mute_sent!=audio_muted) && queue_ctl(0, STITCH_CTL_AUDIO_FOCUS, import_handle(0), want, u32(audio_muted), 0) {
        mute_sent=audio_muted
        audio_sent_port = want
    }
}

focus_window :: proc(port: u32) {
    if port >= u32(len(wins)) || !wins[port].used { return }
    if focused_port < u32(len(wins)) && focused_port != port && wins[focused_port].used {
        old := &wins[focused_port]
        cancel_target_input(old.handle, old.epoch)
    }
    focused_port = port
    bring_to_front(port)
    sync_audio_focus()
    dirty = true
}

find_free_port :: proc() -> u32 {
    for &w, i in wins { if !w.used { return u32(i) } }
    i:=len(wins)
    if reserve_windows(i+1) { return u32(i) }
    return max(u32)
}

catalog_id :: proc(i: u32) -> string {
    if i >= catalog_count { return "" }
    return string(catalog[i].id[:catalog[i].id_len])
}

find_catalog_by_id :: proc(id: string) -> u32 {
    for i in 0..<catalog_count { if catalog_id(i) == id { return i } }
    return max(u32)
}

default_size :: proc(app: u32) -> (w,h: u32) {
    w, h = 480, 320
    if stage_b && app < catalog_count {
        if catalog[app].def_w >= 160 { w = catalog[app].def_w }
        if catalog[app].def_h >= 120 { h = catalog[app].def_h }
    }
    return
}

place_window :: proc(w: ^Window, restored: bool) {
    positions := [?][2]f32{
        {36,46}, {564,74}, {88,356}, {632,384}, {140,96}, {420,146}, {200,220}, {480,260},
    }
    i := w.port
    g := &restored_geom[i]
    if restored && g.valid {
        w.fx, w.fy, w.fw, w.fh = g.fx, g.fy, g.fw, g.fh
        w.cx, w.cy, w.cw, w.ch = g.cx, g.cy, g.cw, g.ch
        return
    }
    width, height := default_size(w.app_idx)
    col, row := f32(i%2), f32(i/2)
    pos := positions[i%len(positions)] + f32(i/len(positions))*24
    w.fx, w.fy = pos.x,pos.y
    if restored { w.fx, w.fy = 36+520*col, 46+310*row }
    w.fw, w.fh = min(f32(width)+8,560), min(f32(height)+win_title_h()+4,380)
    w.cx, w.cy = 48+580*col, 48+410*row
    w.cw, w.ch = min(f32(width)+16,520), min(f32(height)+win_title_h()+6,360)
}

spawn_window_at :: proc(port, app_idx: u32) {
    if port >= u32(len(wins)) || (stage_b && app_idx >= catalog_count) { return }
    if stage_b {
        width, height := default_size(app_idx)
        if !queue_ctl(port, STITCH_CTL_SPAWN, import_handle(port), app_idx, width, height) { return }
    }
    w := &wins[port]
    cancel_target_input(w.handle, w.epoch)
    old := w^
    w^ = Window{used=true, port=port, app_idx=app_idx, state=STITCH_PORT_BOOTING}
    if old.used {
        w.fx, w.fy, w.fw, w.fh = old.fx, old.fy, old.fw, old.fh
        w.cx, w.cy, w.cw, w.ch = old.cx, old.cy, old.cw, old.ch
    } else {
        place_window(w,false)
    }
    if stage_b { w.flags = catalog[app_idx].flags }
    focus_window(port)
}

close_window :: proc(port: u32) {
    if port >= u32(len(wins)) || !wins[port].used { return }
    w := &wins[port]
    if stage_b && w.handle != 0 && w.epoch != 0 && w.state != STITCH_PORT_FAULTED {
        if !queue_ctl(port, STITCH_CTL_CLOSE, w.handle, w.epoch, 0, 0) { return }
    } else if !stage_b && port < STAGE_A_COUNT && sa_created[port] {
        sa_pending_destroy[port] = true
    }
    cancel_target_input(w.handle, w.epoch)
    forget_member(port)
    wires_remove_port(port)
    w.used, w.visible, w.paused, w.state = false, false, false, STITCH_PORT_EMPTY
    if focused_port == port {
        solo_active, focused_port = false, max(u32)
        for i := len(z_order)-1; i >= 0; i -= 1 {
            if wins[z_order[i]].used { focused_port = z_order[i]; break }
        }
    }
    sync_audio_focus()
    dirty = true
}

wake_dormant_window :: proc(port: u32) {
    if !stage_b || port >= u32(len(wins)) || !wins[port].used { return }
    w := &wins[port]
    if w.state != STITCH_PORT_DORMANT || w.handle == 0 || w.epoch == 0 { return }
    action := u32(STITCH_RESUME_DEFAULT)
    if w.flags & STITCH_DORMANT_REMOTE != 0 {
        status := probe_status(w.flags)
        if status == STITCH_PROBE_OFFLINE || status == STITCH_PROBE_CHECKING { return }
        action = status == STITCH_PROBE_LIVE_REMOTE ? STITCH_RESUME_REATTACH : STITCH_RESUME_RELAUNCH
    }
    if !queue_ctl(port, STITCH_CTL_RESUME, w.handle, w.epoch, action, 0) { return }
    w.paused, w.last_sent_vp_w, w.last_sent_vp_h, w.state = false, 0, 0, STITCH_PORT_BOOTING
    focus_window(port)
}

toggle_pause_window :: proc(port: u32) {
    if port >= u32(len(wins)) || !wins[port].used { return }
    w := &wins[port]
    if w.state == STITCH_PORT_DORMANT { wake_dormant_window(port); return }
    if stage_b && w.handle != 0 && w.epoch != 0 {
        op := u32(w.paused ? STITCH_CTL_RESUME : STITCH_CTL_PAUSE)
        if !queue_ctl(port, op, w.handle, w.epoch, 0, 0) { return }
    } else if !stage_b && port == 1 {
        stitch_cube_toggle_pause(&cube)
    }
    w.paused = !w.paused
    if w.paused { cancel_target_input(w.handle, w.epoch) }
    sync_audio_focus()
    dirty = true
}

restart_window :: proc(port: u32) {
    if port >= u32(len(wins)) || !wins[port].used { return }
    w := &wins[port]
    if !stage_b {
        init_pane(port)
    } else if w.state == STITCH_PORT_FAULTED {
        spawn_window_at(port,w.app_idx)
    } else if w.handle != 0 && w.epoch != 0 {
        width, height := w.sw >= 64 ? u32(w.sw) : 480, w.sh >= 64 ? u32(w.sh) : 320
        if !queue_ctl(port, STITCH_CTL_RESTART, w.handle, w.epoch, width, height) { return }
        cancel_target_input(w.handle,w.epoch)
        w.paused, w.last_sent_vp_w, w.state = false, 0, STITCH_PORT_BOOTING
    }
    dirty = true
}
