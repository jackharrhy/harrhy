package stitch

import "computer:pins"
import cv "shared:canvas"

FE_MOD_SHIFT :: 1
FE_MOD_CTRL :: 2
FE_MOD_ALT :: 4
FE_MOD_META :: 8

// Invert the same fitted content rectangle used by the compositor. While
// captured, coordinates may extend past an edge of the window.
route_ptr_to_win :: proc(port: u32, px, py, wx, wy: f32, btns, kind: u32) {
    if port >= u32(len(wins)) { return }
    w := &wins[port]
    if !w.used || !w.visible { return }
    r := content_rect(w)
    if r.w <= 0 || r.h <= 0 { return }
    route_uv(port,(px-r.x)/r.w,(py-r.y)/r.h,wx,wy,btns,kind)
}

route_uv :: proc(port:u32,u,v,wx,wy:f32,btns,kind:u32) {
    w:=&wins[port]
    if stage_b {
        width, height := child_viewport(w)
        lx := u*f32(width)
        ly := v*f32(height)
        if shared.board!=0 && btns!=0 && port<u32(len(shared.panels)) {shared.panels[port].editing=pin_flags(port)&pins.CONTROLS==0;shared.panels[port].authoring=true}
        queue_route(w.handle, w.epoch, STITCH_ROUTE_EV_PTR, {
            transmute(u32)lx, transmute(u32)ly, transmute(u32)wx, transmute(u32)wy, btns, kind,
        })
    } else if port < STAGE_A_COUNT {
        pw, ph := pane_size(port)
        sx := u*f32(pw)
        sy := v*f32(ph)
        if 0 <= sx && sx < f32(pw) && 0 <= sy && sy < f32(ph) {
            if pane_pointer(port, u32(sx), u32(sy), btns, kind) { dirty = true }
        }
    }
}

hit_target_port :: proc(hr: ^Hit) -> u32 {
    if hr != nil && hr.a < u32(len(wins)) && wins[hr.a].used {
        switch hr.kind {
        case HIT_WIN_CONTENT, HIT_WIN_TITLE, HIT_WIN_RESIZE, HIT_OWNER,
             HIT_TASK_WIN, HIT_WIN_PLUG, HIT_PIN_OUT, HIT_PIN_IN:
            return hr.a
        }
    }
    return NO_WINDOW
}

select_view :: proc(mode: u32) {
    view, solo_active = mode, false
    if view == VIEW_CANVAS { fit_canvas_camera() }
    dirty = true
}

toggle_solo :: proc() {
    if focused_port < u32(len(wins)) && wins[focused_port].used {
        solo_active, dirty = !solo_active, true
    }
}

rio_action :: proc(action, port: u32) {
    rio_menu_open = false
    if action>=RIO_STYLE && action<RIO_STYLE+len(cv.Style) {
        wire_style,dirty=cv.Style(action-RIO_STYLE),true
        return
    }
    switch action {
    case RIO_LAUNCH,RIO_PROJECT,RIO_PREVIOUS,RIO_NEXT,RIO_TRACKER,RIO_FINISH,RIO_RESOURCES,RIO_DEVICE,RIO_CLEAR,RIO_REVEAL: run_action(action,port)
    case RIO_ACT_NEW:     open_or_focus_run()
    case RIO_ACT_PAUSE:   toggle_pause_window(port)
    case RIO_ACT_SOLO:    focus_window(port); toggle_solo()
    case RIO_ACT_RESTART: restart_window(port)
    case RIO_ACT_MOVE:    open_picker(port)
    case RIO_ACT_PLUG:    begin_plug_mode(port)
    case RIO_ACT_UNPLUG:  wires_remove_port(port)
    case RIO_ACT_CLOSE:   close_card(port)
    case RIO_ACT_TILES:   select_view(VIEW_TILES)
    case RIO_ACT_DESK:    select_view(VIEW_DESK)
    case RIO_ACT_CANVAS:  select_view(VIEW_CANVAS)
    case RIO_ROUTING: toggle_routing()
    }
}

handle_pointer_down :: proc(x, y: f32, btns, mods: u32) {
    defer {
        if shared.board!=0 && cap_kind!=CAP_NONE { shared.history.active={after=capture_field()} }
    }
    // A dropped wire still owns its asynchronous pick while a slider moves.
    if surface_query.mode!=.Bind { surface_query = {} }
    magnet={}
    hr := find_top_hit(x, y)

    mouse_x, mouse_y = x, y
    if room_audio_down(hr) {return}
    if type_down(hr) {return}
    if output_down(hr) {return}
    if plug_from < u32(len(wins)) {
        target := hit_target_port(hr)
        if btns & 2 == 0 && target != NO_WINDOW && target != plug_from {
            connect_pair_smart(plug_from, target)
        }
        plug_from, dirty = NO_WINDOW, true
        return
    }

    if field_menu!=0 && (hr==nil || hr.kind<HIT_ADD_FIELD || btns&2!=0) {
        field_menu,dirty=0,true
        return
    }

    // The live pane owns its buttons. Chrome and Alt+right-click stay with Stitch.
    content := stage_b && hr != nil && hr.kind == HIT_WIN_CONTENT && hr.a < u32(len(wins)) &&
               wins[hr.a].state == STITCH_PORT_LIVE && !wins[hr.a].paused
    if content && view==VIEW_CANVAS && mods&FE_MOD_ALT!=0 && btns&1!=0 {
        request_target(hr.a,x,y,.Inspect)
        return
    }
    if btns & 2 != 0 && (!content || mods & FE_MOD_ALT != 0) {
        run_menu=false
        picker, rio_menu_open, rio_x, rio_y = NO_WINDOW, true, x, y
        rio_target_port = max(u32)
        if hr != nil {
            switch hr.kind {
            case HIT_WIN_CONTENT, HIT_WIN_TITLE, HIT_WIN_RESIZE, HIT_OWNER, HIT_TASK_WIN, HIT_WIN_PLUG:
                rio_target_port = hr.a
                focus_window(hr.a)
            }
        }
        dirty = true
        return
    }
    if picker != NO_WINDOW && (hr == nil || hr.kind != HIT_DESTINATION) {
        picker, dirty = NO_WINDOW, true
        if hr == nil || hr.kind != HIT_OWNER { return }
    }
    if hr == nil {
        rio_menu_open, edit_note_idx, dirty = false, -1, true
        return
    }
    if rio_menu_open && hr.kind != HIT_MENU_BG && hr.kind != HIT_RIO_ACT && hr.kind != HIT_APPS_BTN {
        rio_menu_open, dirty = false, true
    }

    if shared.board!=0 && hr.kind==HIT_HISTORY { history_action(hr.a==1); return }
    if graph_down(hr,x,y) { return }
    a := hr.a
    switch hr.kind {
    case HIT_APPS_BTN, HIT_NEW_BTN: open_or_focus_run()
    case HIT_VIEW_BTN: select_view(a)
    case HIT_ROUTING: toggle_routing()
    case HIT_PAUSE_BTN:
        if focused_port < u32(len(wins)) { toggle_pause_window(focused_port) }
    case HIT_SOLO_BTN: toggle_solo()
    case HIT_MUTE_BTN:
        audio_muted = !audio_muted
        sync_audio_focus()
        dirty = true
    case HIT_THEME_BTN:
        if stage_b && !queue_ctl(0, STITCH_CTL_SET_THEME, import_handle(0), u32(dark), 0, 0) { return }
        dark = !dark
        if !stage_b { pane_theme() }
        dirty = true
    case HIT_ADD_NOTE_BTN:
        used := 0
        for &note in notes { if note.used { used += 1 } }
        if shared.board!=0 {
            col:=(used+int(shared.seat)-1)%2
            add_note(cam_x+(f32(vp_w)-30)/cam_zoom-260-276*f32(col),
                     cam_y+(f32(vp_h)-topbar_h()-24)/cam_zoom-112-128*f32((used/2)%4),"",0,true)
            return
        }
        add_note(48 + f32(used%4)*292, 840 + f32(used/4)*136, "", tick_count & 3, true)
    case HIT_GROUP:
        if a==NO_WINDOW {visit(0);return}
        if is_outlet(a) {visit(wins[a].scope if entered==0 else 0);return}
        if g:=bundle(a); g!=nil && g.foldable {
            g.folded=!g.folded
            focus_window(a)
        }
    case HIT_RACK: open_rack()
    case HIT_PATCH: open_patch(project.nodes[:project.n])
    case HIT_FIT_BTN: fit_canvas_camera()
    case HIT_TASK_WIN:
        focus_window(a)
        if view == VIEW_CANVAS && !solo_active && a < u32(len(wins)) {
            w := &wins[a]
            cam_x = w.cx + w.cw*0.5 - f32(vp_w)*0.5/cam_zoom
            cam_y = w.cy + w.ch*0.5 - (f32(vp_h)-topbar_h())*0.5/cam_zoom
        }
    case HIT_OWNER:
        open_picker(a)
        cap_kind, cap_target = CAP_OWNER, a
    case HIT_DESTINATION: choose_host(a, hr.b)
    case HIT_WIN_PAUSE: toggle_pause_window(a)
    case HIT_WIN_PLUG: begin_plug_mode(a)
    case HIT_PIN_OUT, HIT_PIN_IN:
        cap_kind, cap_target = CAP_WIRE_DRAG, a
        wire_drag_pin,cap_handle,cap_epoch = hr.b,wins[a].handle,wins[a].epoch
        dirty = true
    case HIT_WIRE_DEL: wire_del_idx(a)
    case HIT_BANNER_CLOSE: exhibit_notice_len, dirty = 0, true
    case HIT_WIN_SOLO: focus_window(a); toggle_solo()
    case HIT_WIN_CLOSE: close_card(a)
    case HIT_WIN_TITLE, HIT_WIN_RESIZE:
        if a >= u32(len(wins)) { return }
        cap_target, cap_sx, cap_sy = a, x, y
        w := &wins[a]
        if hr.kind == HIT_WIN_TITLE {
            focus_window(a)
            cap_kind = CAP_WIN_DRAG
            if view == VIEW_CANVAS { cap_ox, cap_oy = x-w.card_x, y-w.card_y }
            else { cap_ox, cap_oy = w.fx, w.fy }
        } else {
            // Resizing never takes keyboard focus from another pane.
            cap_kind = CAP_WIN_RESIZE
            if view == VIEW_CANVAS { cap_ow, cap_oh = w.cw, w.ch }
            else { cap_ow, cap_oh = w.fw, w.fh }
        }
    case HIT_WIN_WAKE: wake_dormant_window(a)
    case HIT_WIN_CONTENT:
        if a >= u32(len(wins)) { return }
        edit_note_idx = -1
        focus_window(a)
        w := &wins[a]
        if w.state == STITCH_PORT_DORMANT {
            wake_dormant_window(a)
            return
        }
        cap_kind, cap_target, cap_handle, cap_epoch = CAP_WIN_CONTENT, a, w.handle, w.epoch
        route_ptr_to_win(a, x, y, 0, 0, btns, FE_PTR_KIND_DOWN)
    case HIT_SPLIT_X: cap_kind = CAP_SPLIT_X
    case HIT_SPLIT_Y: cap_kind = CAP_SPLIT_Y
    case HIT_NOTE_BODY:
        if a >= u32(len(notes)) { return }
        edit_note_idx = int(a)
        cap_kind, cap_target, cap_sx, cap_sy = CAP_NOTE_DRAG, a, x, y
        cap_ox, cap_oy = notes[a].wx, notes[a].wy
        dirty = true
    case HIT_NOTE_CLOSE:
        if a < u32(len(notes)) {
            notes[a].used = false
            if edit_note_idx == int(a) { edit_note_idx = -1 }
            dirty = true
        }
    case HIT_DESK_BG:
        edit_note_idx = -1
        if view == VIEW_CANVAS && !solo_active {
            cap_kind, cap_sx, cap_sy = CAP_CANVAS_PAN, x, y
            cap_ox, cap_oy = cam_x, cam_y
        }
        dirty = true
    case HIT_RIO_ACT: rio_action(a, hr.b)
    }
}

route_capture :: proc(x, y: f32, btns, kind: u32) {
    if cap_target < u32(len(wins)) {
        w := &wins[cap_target]
        if w.used && w.handle == cap_handle && w.epoch == cap_epoch {
            route_ptr_to_win(cap_target, x, y, 0, 0, btns, kind)
            return
        }
    }
    cancel_target_input(cap_handle, cap_epoch)
}

update_hover :: proc(x, y: f32) {
    if routing() && wire_count!=0 {dirty=true}
    kind, a, b: u32
    if hr := find_top_hit(x, y); hr != nil { kind, a, b = hr.kind, hr.a, hr.b }
    if kind != hover_kind || a != hover_a || b != hover_b {
        hover_kind, hover_a, hover_b = kind, a, b
        dirty = true
    }
}

handle_pointer_move :: proc(x, y: f32, btns: u32) {
    mouse_x, mouse_y = x, y
    if terminal.cable!=0 {dirty=true;return}
    if typography.dragging!=0 {type_drag(x);return}
    if graph_move(x,y) { return }
    if cap_kind == CAP_WIRE_DRAG {
        hit:=resolve_pin(x,y)
        if hit!=nil && hit.kind==HIT_WIN_CONTENT && hit.a!=cap_target && is_output(cap_target,wire_drag_pin) && multiple_inputs(hit.a,wire_drag_pin) {
            request_target(hit.a,x,y,.Preview)
        } else { surface_query={} }
        dirty = true
        return
    }
    if plug_from < u32(len(wins)) {
        update_hover(x, y)
        dirty = true
        return
    }
    dx, dy := x-cap_sx, y-cap_sy
    switch cap_kind {
    case CAP_WIN_CONTENT:
        route_capture(x, y, btns, FE_PTR_KIND_MOVE)
    case CAP_WIN_DRAG:
        if cap_target >= u32(len(wins)) { return }
        w := &wins[cap_target]
        if view == VIEW_DESK {
            w.fx, w.fy = cap_ox + dx, max(topbar_h(), cap_oy + dy)
            dirty = true
        } else if view == VIEW_CANVAS {
            pos:=cv.placement({{cam_x,cam_y},cam_zoom,topbar_h()},{x,y},{cap_ox,cap_oy})
            w.cx,w.cy=pos.x,pos.y
            dirty = true
        }
    case CAP_WIN_RESIZE:
        if cap_target >= u32(len(wins)) { return }
        w := &wins[cap_target]
        if view == VIEW_DESK {
            w.fw = clamp(cap_ow + dx, WIN_MIN_W, pane_edge())
            w.fh = clamp(cap_oh + dy, WIN_MIN_H, pane_edge())
            dirty = true
        } else if view == VIEW_CANVAS {
            w.cw = clamp(cap_ow + dx/cam_zoom, WIN_MIN_W, pane_edge())
            w.ch = clamp(cap_oh + dy/cam_zoom, WIN_MIN_H, pane_edge())
            dirty = true
        }
    case CAP_CANVAS_PAN:
        cam_x, cam_y = cap_ox - dx/cam_zoom, cap_oy - dy/cam_zoom
        dirty = true
    case CAP_NOTE_DRAG:
        if cap_target >= u32(len(notes)) { return }
        note := &notes[cap_target]
        note.wx, note.wy = cap_ox + dx/cam_zoom, cap_oy + dy/cam_zoom
        dirty = true
    case CAP_SPLIT_X:
        split_x = clamp((x-1.5*tile_gap())/max(1, f32(vp_w)-3*tile_gap()), 0.22, 0.78)
        dirty = true
    case CAP_SPLIT_Y:
        split_y = clamp((y-topbar_h()-1.5*tile_gap())/max(1, f32(vp_h)-topbar_h()-3*tile_gap()), 0.22, 0.78)
        dirty = true
    case:
        update_hover(x, y)
        if hover_kind == HIT_WIN_CONTENT {
            route_ptr_to_win(hover_a, x, y, 0, 0, btns, FE_PTR_KIND_MOVE)
        }
    }
}

handle_pointer_up :: proc(x, y: f32, btns: u32) {
    mouse_x,mouse_y=x,y
    if terminal.cable!=0 {room_audio_up(x,y);return}
    if typography.dragging!=0 {type_drag(x);typography.dragging=0;return}
    if graph_up(x,y) { cap_kind=CAP_NONE; return }
    // The last motion can be coalesced into the release.
    if cap_kind == CAP_WIN_DRAG || cap_kind == CAP_WIN_RESIZE || cap_kind == CAP_NOTE_DRAG {
        handle_pointer_move(x,y,btns)
    }
    switch cap_kind {
    case CAP_WIRE_DRAG:
        hit := resolve_pin(x,y)
        target := hit_target_port(hit)
        surface_query={}
        if target != NO_WINDOW && target != cap_target && cap_target<u32(len(wins)) &&
           wins[cap_target].handle==cap_handle && wins[cap_target].epoch==cap_epoch {
            if hit.kind==HIT_WIN_CONTENT && is_output(cap_target,wire_drag_pin) && multiple_inputs(target,wire_drag_pin) {
                request_target(target,x,y,.Bind)
            } else if is_output(cap_target,wire_drag_pin) {
                connect_pins(cap_target,target,wire_drag_pin,hit.kind == HIT_PIN_IN ? hit.b : 0)
            } else {
                connect_pins(target,cap_target,hit.kind==HIT_PIN_OUT ? hit.b : output_pin(target),wire_drag_pin)
            }
        }
        dirty = true
    case CAP_WIN_CONTENT:
        route_capture(x, y, btns, FE_PTR_KIND_UP)
        cap_handle, cap_epoch = 0, 0
    case CAP_OWNER:
        hr := find_top_hit(x, y)
        if hr != nil && hr.kind == HIT_DESTINATION && hr.a == cap_target {
            choose_host(hr.a, hr.b)
        } else if hr == nil || hr.kind != HIT_OWNER {
            picker, dirty = NO_WINDOW, true
        }
    case CAP_WIN_DRAG:
        if view == VIEW_TILES {
            hr := find_top_hit(x, y)
            if hr != nil && (hr.kind == HIT_WIN_TITLE || hr.kind == HIT_WIN_CONTENT) {
                swap_tile_slots(cap_target, hr.a)
            }
        }
    }
    cap_kind = CAP_NONE
}

picker_key :: proc(code: u32) {
    if code == 41 {
        picker, cap_kind, dirty = NO_WINDOW, CAP_NONE, true
    } else if code >= 30 && code < 38 {
        n := u32(30)
        for i in u32(0)..<STITCH_MAX_EXECUTORS {
            if !eligible(&wins[picker], i) { continue }
            if n == code { choose_host(picker, i); break }
            n += 1
        }
    }
}

note_key :: proc(code: u32) {
    switch code {
    case 41, 40: edit_note_idx, dirty = -1, true // Esc, Enter
    case 42:
        note := &notes[edit_note_idx]
        if note.len > 0 {
            note.len -= 1
            note.text[note.len] = 0
            dirty = true
        }
    }
}

dismiss :: proc() -> bool {
    if typography.open {typography.open,typography.dragging,dirty=false,0,true;return true}
    if output_panel.open {output_panel.open,dirty=false,true; return true}
    if plug_from < u32(len(wins)) { plug_from = NO_WINDOW }
    else if exhibit_notice_len > 0 { exhibit_notice_len = 0 }
    else if rio_menu_open { rio_menu_open = false }
    else if solo_active { solo_active = false }
    else { return false }
    dirty = true
    return true
}

shortcut :: proc(code: u32, alt: bool) -> bool {
    switch code {
    case 15: open_or_focus_run() // L
    case 6:  select_view(view == VIEW_CANVAS ? VIEW_TILES : VIEW_CANVAS) // C
    case 25: select_view(VIEW_CANVAS) // V
    case 14:
        if focused_port < u32(len(wins)) { toggle_pause_window(focused_port) }
    case 16: toggle_solo() // M
    case 27:
        if !alt { return false }
        if focused_port < u32(len(wins)) { close_card(focused_port) }
    case 30..=37:
        if !wins[code-30].used { return false }
        focus_window(code-30)
    case 45, 46, 39:
        if view != VIEW_CANVAS || solo_active { return false }
        if code == 39 { fit_canvas_camera() }
        else {
            a:=canvas_area()
            zoom_canvas(a.x+a.w/2,topbar_h()+a.y+a.h/2,75 if code==45 else -75)
        }
    case: return false
    }
    return true
}

handle_key :: proc(code, state, mods: u32) {
    if rio_menu_open && run_menu && state!=0 {run_key(code);return}
    if state!=0 && code==41 && (cap_kind==CAP_WIRE_DRAG || cap_kind==CAP_AUDIO) {
        cap_kind,magnet,dirty=CAP_NONE,{},true
        return
    }
    if field_menu!=0 && code==41 { field_menu=0; dirty=true; return }
    if naming.active {
        if state!=0 {
            if code==41 { naming={} }
            if code==42 && naming.n>0 { naming.n-=1 }
            if code==40 { accept_name() }
            dirty=true
        }
        return
    }
    alt := mods & FE_MOD_ALT != 0
    command := mods & (FE_MOD_CTRL | FE_MOD_META) != 0
    if stage_b && alt && code == 21 {
        if state == 1 { open_picker(focused_port) }
        return
    }
    if picker < NO_WINDOW {
        if state == 1 { picker_key(code) }
        return
    }
    if shared.board!=0 && command && code==29 && view==VIEW_CANVAS {
        if state==1 { history_action(mods&FE_MOD_SHIFT!=0) }
        return
    }
    if edit_note_idx >= 0 && edit_note_idx < len(notes) {
        if state != 0 { note_key(code) }
        return
    }
    if state == 1 {
        if command && code == 14 { open_or_focus_run(); return }
        if code == 41 && !(solo_active && pin_flags(focused_port)&pins.BENTO_OUT!=0) && dismiss() { return }
        wants_keys := false
        if stage_b && focused_port < u32(len(wins)) && wins[focused_port].used {
            idx := wins[focused_port].app_idx
            wants_keys = idx < catalog_count && catalog[idx].flags & STITCH_APP_FLAG_WANTS_KEYS != 0
        }
        if (alt || (!command && !wants_keys)) && shortcut(code, alt) { return }
    }

    // A release belongs to the lease that received the press.
    if focused_port >= u32(len(wins)) || !wins[focused_port].used { return }
    w := &wins[focused_port]
    if stage_b {
        if state == 0 {
            if !consume_key_up_for(code, w.handle, w.epoch) { return }
        } else {
            if shared.board!=0 && focused_port<u32(len(shared.panels)) {shared.panels[focused_port].authoring=true}
            record_key_down(code, w.handle, w.epoch)
        }
        queue_route(w.handle, w.epoch, STITCH_ROUTE_EV_KEY, {code, state, mods, 0, 0, 0})
    } else if focused_port == 2 && nested_key(code, state) {
        dirty = true
    }
}
