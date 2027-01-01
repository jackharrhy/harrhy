package stitch

import fe "computer:posix"
import "computer:pins"
import v "computer:vector"


FE_PTR_KIND_MOVE :: 0
FE_PTR_KIND_DOWN :: 1
FE_PTR_KIND_UP :: 2
FE_PTR_KIND_WHEEL :: 3
FE_PTR_KIND_LEAVE :: 4

// A projected desktop may have no child app catalog. Discard the standalone
// demo panes before fitting or publishing any shared canvas coordinates.
enter_hosted :: proc() {
    if stage_b { return }
    stage_b, boot_spawned = true, false
    for &w in wins { w={} }
    if !have_restored_layout { init_order() }
}

accept_app :: proc(row: []u8, u: [6]u32) {
    i := u[0]
    if u[1]!=catalog_expected || i!=catalog_count || i>=catalog_expected { return }
    enter_hosted()
    app := &catalog[i]
    app.app_idx, app.category, app.def_w, app.def_h, app.flags = i, u[2], u[3], u[4], u[5]
    // Catalog payloads have 32 bytes for a title and 16 for an id.
    app.title_len = min(word(row,24),32)
    app.id_len = min(word(row,28),u32(len(row)-64))
    copy(app.title[:app.title_len],row[32:])
    copy(app.id[:app.id_len],row[64:])
    catalog_count+=1
    dirty = true
}

full_notice :: proc() {
    exhibit_notice_len=u32(copy(exhibit_notice[:],"No free pane slots. Close a pane to open another."))
    dirty=true
}

launch :: proc(app, destination: u32) {
    exhibit_notice_len = 0
    if app >= catalog_count { return }
    p := find_free_port()
    if p >= u32(len(wins)) { full_notice(); return }
    solo_active = false
    spawn_window_at(p,app)
    if destination > 0 && destination < len(hosts) && wins[p].app_idx == app {
        wins[p].pending_move_exec = destination
    }
}

accept_surface :: proc(row: []u8, u: [6]u32) {
    p, state := u[0], u[1]
    if p>=STITCH_MAX_PORTS || !reserve_windows(int(p)+1) { return }
    w := &wins[p]
    app, flags := word(row,24), word(row,28)
    if !w.used && state != STITCH_PORT_EMPTY && state != STITCH_PORT_REVOKED && app < catalog_count {
        w^ = Window{used=true, port=p, app_idx=app, paused=state == STITCH_PORT_PAUSED}
        place_window(w,true)
        boot_spawned = true
        if focused_port >= u32(len(wins)) || !wins[focused_port].used { focused_port = p }
    }
    // The host has already retired this lease. Use the normal focus, input
    // and audio cleanup path without asking the host to close it again.
    if state == STITCH_PORT_EMPTY {
        if w.used && w.handle == u[2] && w.epoch == u[3] {
            cancel_target_input(w.handle,w.epoch)
            w.handle, w.epoch = 0, 0
            close_window(p)
        }
        return
    }
    if w.handle != u[2] || w.epoch != u[3] { cancel_target_input(w.handle,w.epoch); w.score_version=0 }
    w.state, w.handle, w.epoch, w.tex_w, w.tex_h = state, u[2], u[3], u[4], u[5]
    if flags & STITCH_MOVE_DECLINED != 0 && w.notice == 0 { w.notice = tick_count }
    if w.epoch != 0 && w.to == owner(flags) && w.from != w.to && owner(flags) != owner(w.flags) {
        w.landing = tick_count
    }
    w.flags = flags
    switch state {
    case STITCH_PORT_FAULTED, STITCH_PORT_REVOKED:
        w.handle, w.epoch, w.tex_w, w.tex_h, w.pending_move_exec = 0, 0, 0, 0, 0
        // A failed local instance loses its host leases. It cannot delete
        // the room's authored routes on behalf of everyone else.
        if plug_from == p {plug_from = NO_WINDOW}
    case STITCH_PORT_LIVE:
        // Resolve the project's named terminal once per lease. No GPU
        // handle or local slot index belongs in a shared project.
        if w.terminal!="" && (w.bound_epoch!=w.epoch || w.bound_handle!=w.handle) {
            if i:=world_terminal(p); i>=0 && queue_ctl(p,STITCH_CTL_SOCKET,w.handle,w.epoch,u32(i),0) {
                w.bound_epoch,w.bound_handle=w.epoch,w.handle
            }
        }
        if w.pending_move_exec != 0 && w.tex_w != 0 {
            request_move(w,w.pending_move_exec)
            w.pending_move_exec = 0
        }
        if !w.sent_initial_route && initial_route_len > 1 && catalog_id(w.app_idx) == "docs" {
            w.sent_initial_route = true
            queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_ROUTE_OPEN,data=string(initial_route[:initial_route_len]))
        }
    }
    dirty = true
}

// Only the publisher of the bound texture receives input. A compositor
// can decide how to dispatch into its own layers, just like an ordinary pane.
image_pointer :: proc(p:fe.Pointer) {
    if vp_w==0 || vp_h==0 {return}
    for &win,i in wins {
        if !win.used || !win.visible || win.handle==0 || world_terminal(u32(i))!=int(shared.pointer_socket)-1 {continue}
        if p.kind==FE_PTR_KIND_LEAVE {cancel_target_input(win.handle,win.epoch);return}
        // World frames the material along U and V. Both hosts remove
        // the bars outside that viewport before delivering the event.
        u,v:=p.x/f32(vp_w),p.y/f32(vp_h)
        if u>=0 && u<1 && v>=0 && v<1 {route_uv(u32(i),u,v,p.wheel_x,p.wheel_y,p.buttons,p.kind)}
        return
    }
}

pointer_event :: proc(p: fe.Pointer, mods: u32) {
    if shared.board!=0 && shared.pointer_socket!=0 {image_pointer(p);return}
    switch p.kind {
    case FE_PTR_KIND_LEAVE:
        surface_query={}
        if cap_kind == CAP_WIN_CONTENT { cancel_target_input(cap_handle,cap_epoch) }
        if focused_port < u32(len(wins)) && wins[focused_port].used {
            w := &wins[focused_port]
            cancel_target_input(w.handle,w.epoch)
        }
        if cap_kind == CAP_OWNER { picker = NO_WINDOW }
        cap_kind, cap_handle, cap_epoch, hover_kind = CAP_NONE, 0, 0, HIT_NONE
        dirty = true
    case FE_PTR_KIND_DOWN: handle_pointer_down(p.x,p.y,p.buttons,mods)
    case FE_PTR_KIND_MOVE: handle_pointer_move(p.x,p.y,p.buttons)
    case FE_PTR_KIND_UP: handle_pointer_up(p.x,p.y,p.buttons)
    case FE_PTR_KIND_WHEEL:
        if rio_menu_open && run_menu && p.wheel_y!=0 {
            run_page+=1 if p.wheel_y>0 else -1
            dirty=true
            return
        }
        canvas := view == VIEW_CANVAS && !solo_active
        hit := find_top_hit(p.x,p.y)
        if canvas && mods & (FE_MOD_CTRL | FE_MOD_META) != 0 {
            zoom_canvas(p.x,p.y,p.wheel_y)
        } else if canvas && hit!=nil && hit.kind==HIT_NOTE_CELL && p.wheel_y!=0 {
            music_cell(int(hit.a),int(hit.b),p.wheel_y)
        } else if hit != nil && hit.kind == HIT_WIN_CONTENT {
            route_ptr_to_win(hit.a,p.x,p.y,p.wheel_x,p.wheel_y,p.buttons,p.kind)
        } else if canvas {
            cam_x += p.wheel_x/cam_zoom
            cam_y += p.wheel_y/cam_zoom
            dirty = true
        }
    }
}

text_event :: proc(data: []u8) {
    if rio_menu_open && run_menu {run_text(data);return}
    if picker < NO_WINDOW || len(data) == 0 { return }
    if naming.active {
        for c in data {
            if c>=32 && c<=126 && c!='/' && naming.n<len(naming.text) {
                naming.text[naming.n]=c
                naming.n+=1
            }
        }
        dirty=true
        return
    }
    if edit_note_idx >= 0 && edit_note_idx < len(notes) {
        note := &notes[edit_note_idx]
        for c in data {
            if note.len+1 >= len(note.text) { break }
            if c >= 32 && c <= 126 {
                note.text[note.len] = c
                note.len += 1
            }
        }
        note.text[note.len] = 0
        dirty = true
    } else if stage_b && focused_port < u32(len(wins)) && wins[focused_port].used {
        w := &wins[focused_port]
        queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_TEXT,data=string(data))
    }
}

CANVAS_ROUTE :: "/canvas/shared"

canvas_refresh :: proc(rx:[]u8,ev:^fe.Event) -> bool {
    return u32(ev.tag)==u32(fe.Event_Kind.Intent) && ev.u[0]==0 && string(rx[ev.off:ev.off+ev.len])==CANVAS_ROUTE
}

host_intent :: proc(kind: u32, data: []u8) {
    if kind==1 && rio_menu_open && run_menu {run_text(data);return}
    if kind==1 && stage_b && focused_port<u32(len(wins)) && pin_flags(focused_port)&STITCH_APP_FLAG_WANTS_KEYS!=0 {
        w:=&wins[focused_port]
        // A text event holds 64 bytes. Keep UTF-8 code points together.
        for at:=0; at<len(data); {
            end:=min(at+64,len(data))
            for end<len(data) && end>at && data[end]&0xc0==0x80 {end-=1}
            if end==at {return}
            queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_TEXT,data=string(data[at:end]))
            at=end
        }
        return
    }
    if kind == 4 {
        t: v.Theme
        if !v.apply_theme(&t,data) { return }
        dark = v.paper(&t) == .Graphite
        themes[int(dark)] = t
        if stage_b { queue_ctl(0,STITCH_CTL_SET_THEME,import_handle(0),u32(!dark),0,0) }
        else { pane_theme() }
        dirty = true
        return
    }
    if kind != 0 || len(data) == 0 { return }
    // Local display timing. Never publish it to the shared document.
    FRAME :: "/canvas/frame/"
    if len(data)>len(FRAME) && string(data[:len(FRAME)])==FRAME {
        us:=u32(0)
        for ch in data[len(FRAME):] {
            if ch<'0' || ch>'9' || us>500_000 { return }
            us=us*10+u32(ch-'0')
        }
        shared.frame_us=us
        return
    }
    initial_route_len = u32(copy(initial_route[:127],data))
    initial_route[initial_route_len] = 0
    path := string(initial_route[:initial_route_len])
    if path == CANVAS_ROUTE {
        initial_route_len=0
        shared.refresh=true
    } else if path == "/canvas/drop" {
        initial_route_len,drop_pending=0,true
    } else if select_preset(path) {
        initial_route_len=0
        open_rack()
    } else if path == "/canvas/music" {
        initial_route_len = 0
        select_view(VIEW_CANVAS)
        open_music()
        score.card = 2
        score.status = "Save a performance, then take the card"
    } else if path == "/canvas" {
        view = VIEW_CANVAS
        fit_canvas_camera()
    } else if path == "/desk" {
        view, dirty = VIEW_DESK, true
    } else if boot_spawned && !have_restored_layout && startup_layout(path) {
        // A full catalog can put the opening intent in the next RX batch.
        initial_route_len = 0
    } else if apply_exhibit_route(path) {
        initial_route_len = 0
    } else if stage_b && len(path) > 1 {
        for &w, i in wins {
            if w.used && catalog_id(w.app_idx) == "docs" && w.state == STITCH_PORT_LIVE {
                queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_ROUTE_OPEN,data=path)
                focus_window(u32(i))
                break
            }
        }
    }
}

process_rx :: proc(rx: []u8, ev: ^fe.Event, mods: u32) {
    u := ev.u
    data := rx[ev.off:ev.off+ev.len]
    switch u32(ev.tag) {
    case u32(fe.Event_Kind.Viewport):
        if vp_w != u[0] || vp_h != u[1] || dpr_x100 != u[2] {
            vp_w, vp_h, dpr_x100, dirty = u[0], u[1], u[2], true
        }
    case u32(fe.Event_Kind.Key): handle_key(u[0],u[1],u[2])
    case u32(fe.Event_Kind.Pointer): pointer_event(fe.pointer(ev),mods)
    case u32(fe.Event_Kind.Text): text_event(data)
    case u32(fe.Event_Kind.Intent): host_intent(u[0],data)
    case STITCH_RX_EXECUTOR:
        entry := &hosts[u[0]]
        entry.mask_lo, entry.mask_hi = u[1], u[3]
        copy(entry.name[:u[2]],data[16:])
        entry.name[u[2]] = 0
    case STITCH_RX_APP_CATALOG: accept_app(data,u)
    case STITCH_RX_SURFACE_STATE: if stage_b { accept_surface(data,u) }
    case STITCH_RX_LAUNCH_REQ: if stage_b { launch(u[0],u[1]) }
    }
}
