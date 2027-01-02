package simulation

import "computer:actions"

import fe "computer:posix"

Input_Event :: fe.Event

line_text :: proc(buf: []u8) -> string {
    for b, i in buf {
        if b == 0 { return string(buf[:i]) }
    }
    return string(buf)
}

continuation_byte :: proc(c: u8) -> bool { return c & 0xc0 == 0x80 }

edit_line :: proc(buf: []u8, caret: ^u32, e: ^Input_Event, rx: [^]u8, replace: ^b32 = nil) {
    n := len(line_text(buf))
    at := min(int(caret^), n)
    if e.tag == .Text {
        src := rx[e.off:e.off+e.len]
        for i := 0; i < len(src); {
            start := i
            ch := src[i]
            i += 1
            for i < len(src) && continuation_byte(src[i]) { i += 1 }
            if ch < 32 || ch == 127 { continue }
            if replace == nil && (ch > 126 || ch == 96 || ch == 126) { continue }
            if replace != nil && replace^ {
                replace^ = false
                n, at, buf[0] = 0, 0, 0
            }
            count := i-start
            if n+count >= len(buf) { break }
            copy(buf[at+count:n+count+1], buf[at:n+1])
            copy(buf[at:at+count], src[start:i])
            n += count
            at += count
        }
    } else if e.tag == .Key && e.u[1] != 0 {
        prev, next := max(at-1, 0), min(at+1, n)
        for prev > 0 && continuation_byte(buf[prev]) { prev -= 1 }
        for next < n && continuation_byte(buf[next]) { next += 1 }
        switch e.u[0] {
        case 80: at = prev
        case 79: at = next
        case 74: at = 0
        case 77: at = n
        case 42, 76:
            if replace != nil && replace^ {
                buf[0], at = 0, 0
            } else if e.u[0] == 42 {
                copy(buf[prev:], buf[at:n+1])
                at = prev
            } else {
                copy(buf[at:], buf[next:n+1])
            }
        }
        if replace != nil { replace^ = false }
    }
    caret^ = u32(at)
}

pointer_buttons: u32
consume_pointer: proc(id,kind,buttons:u32,delta:[2]f32) -> bool

movement_input :: proc(keys: ^[256]u8, yaw, pitch: f32) -> Move_Cmd {
    axis :: proc(k: ^[256]u8, positive, negative: int) -> f32 {
        return f32(k[positive]) - f32(k[negative])
    }
    return {
        yaw = wrap(yaw + DT*1.9*axis(keys,80,79)),
        pitch = clamp(pitch + DT*1.4*axis(keys,82,81), -1.5, 1.5),
        forward = axis(keys,26,22), right = axis(keys,7,4),
        jump = keys[44] != 0, duck = keys[6] != 0 || keys[224] != 0,
        flight_speed = keys[225] != 0 || keys[229] != 0 ? 28 : 14,
    }
}

release_input :: proc() {
    release_notes()
    release_board()
    session.looking = false
    session.keys = {}
}

saved_capture: bool

panel_focus :: proc(take: bool) {
    if take { saved_capture = bool(session.looking) }
    session.looking = b32(!take && saved_capture)
    if take { session.keys = {} }
}

route_key :: proc(k, state, mods: u32) {
    s := &session
    if state == 2 || k >= len(s.keys) { return }
    press := state != 0
    if !board_io.focused && !s.using_screen && finish_key(k,press) { return }
    if k == 8 && !press { release_notes() }
    if k == 29 && s.zoom_target > 0 && !s.using_screen && (!press || mods&14 == 0) {
        lens.zooming = press
    }
    if press && s.keys[k] == 0 {
        if k == 41 {
            s.using_screen, s.looking = false, false
            s.keys = {}
        } else if !s.using_screen {
            if k == 8 && sees_panel() {
                s.using_screen = true
                panel_focus(true)
                return
            }
            if consume_key != nil && consume_key(work_seat,k) { return }
            if k == 8 || k == 9 || k == 11 || k == 12 || k == 19 || k == 27 || k == 44 || k == 13 || k == 42 || (k >= 30 && k <= 40) || board_io.focused {
                w := frame_world()
                eye, ray := player_eye(), player_gaze()
                if entity_input(k,&w,&eye,&ray) { return }
            }
            if (k == 8 || (k >= 30 && k <= 38)) && lift_action(live_room.actors,k) != nil { return }
            if !s.using_screen { hooks.input(k,0,0) }

        }
    }
    s.keys[k] = u8(press)
}

route_pointer :: proc(e: ^Input_Event) {
    s := &session
    if e.u[1]==4 || e.u[1]==2 && e.u[0]&1==0 || e.u[1]==1 && e.u[0]&2!=0 {
        rig_drop(e.u[1]!=2)
    }
    if picker.id != 0 && finish_pointer(e) { return }
    if board_io.focused { panel_pointer(e,s.width,s.height); return }
    if s.using_screen { return }
    if coat_pointer(e) { return }
    if consume_pointer!=nil && (s.looking || e.u[1]==4) {
        delta := [2]f32{e.f[2],e.f[3]}
        if e.u[1]==3 { delta.y=e.f[5] }
        if consume_pointer(work_seat,e.u[1],e.u[0],delta) {
            if e.u[1]==1 || e.u[1]==2 { pointer_buttons=e.u[0] }
            return
        }
    }
    switch e.u[1] {
    case 0:
        if !s.looking { return }
        if drag_panel(e.f[3]) { return }
        gain := look_gain()
        s.heading = wrap(s.heading-e.f[2]*gain)
        s.pitch = clamp(s.pitch-e.f[3]*gain,-1.5,1.5)
        coat_sample()
    case 1, 2:
        now := e.u[0]
        if pointer_buttons&1 != 0 && now&1 == 0 { wheels.grabbed = false; release_notes(); drop_lead() }
        if s.looking {
            down := now &~ pointer_buttons
            if down&2 != 0 && (hand.active || lead != 0) {
                put_back(live_room.actors)
                lead = 0
                down &~= 2
            }
            if down&1 != 0 && !session.editing {
                w := frame_world()
                eye,ray := player_eye(),player_gaze()
                if rig_grab(eye,ray) || entity_input(8,&w,&eye,&ray) || lift_action(live_room.actors,8) != nil { down &~= 1 }
            }
            hooks.input(0,down,pointer_buttons &~ now)
        }
        pointer_buttons = now
        if e.u[1] == 1 && !board_io.focused { s.looking = true }
    case 3:
        if lens.zooming && e.f[5] != 0 {
            s.zoom_target = clamp(s.zoom_target+(e.f[5] > 0 ? 4 : -4),8,55)
        }
    case 4: s.looking = false; wheels.grabbed = false; release_notes()
    }
}

dispatch_input :: proc(e: ^Input_Event, rx: [^]u8) {
    s := &session
    if e.tag == .Viewport {
        s.width, s.height = f32(e.u[0]), f32(e.u[1])
        s.pixel_ratio = f32(e.u[2]) * 0.01
        return
    }
    if intermission.input != nil && intermission.input(e) { return }
    if in_document() && s.editing && inspect_input(e,rx) { return }
    if note_input(e,rx) { return }
    if console_input(e,rx) {
        if drawer.open && s.editing {
            if in_document() { studio_cancel_drag() } else { edit_end_drag() }
        }
        return
    }
    if terminal_input(e,rx) { return }
    if in_document() {
        if studio_input(e,s.using_screen) { return }
    } else if edit_input(e,s.using_screen,s.editing) { return }
    if e.tag != .Key && e.tag != .Pointer { return }
    if e.tag==.Key && !board_io.focused && !s.using_screen {
        slot := actions.slot(actions.bind(e.u[0]))
        if slot==0 { return }
        mapped := e^
        mapped.u[0] = slot
        if replication.control != nil { replication.control(&mapped) } else { apply_control(&mapped) }
        return
    }
    if replication.control != nil { replication.control(e) } else { apply_control(e) }
}

apply_control :: proc(e: ^Input_Event) {
    if e.tag == .Key { route_key(e.u[0],e.u[1],e.u[2]) }
    if e.tag == .Pointer { route_pointer(e) }
}

// Workspace navigation is a local display request. Replayed Use events must
// never open the other player's desktop or restore an old focus request.

open_workspace :: proc() -> bool {
    if !session.workspace || session.editing || session.using_screen || drawer.open || board_io.focused || review.composing { return false }
    if replication.journal && replication.switch_view!=nil { replication.switch_view() }
    defer if replication.journal && replication.switch_view!=nil { replication.switch_view() }
    w:=frame_world()
    eye,ray:=player_eye(),player_gaze()
    if !replication.journal && workspace_rig.inspect!=nil && workspace.visible!=0 {
        for ref in w.actors {
            board:=actor_at(ref)
            if board.gone || board.id!=workspace.visible || board.kind!=.Workspace || !display_connected(board) {continue}
            if workspace_rig.inspect(eye,ray,board.id) {
                workspace.focus=board.id
                workspace.inspecting=true
                session.looking=false
                return true
            }
        }
    }
    if rig_action(eye,ray,false)!=nil {return false}
    hit:=aim_actor(&w,&eye,&ray)
    if hit<0 { return false }
    a:=actor_at(w.actors[hit])
    if a.kind!=.Workspace || take_output(eye,ray,false)!=nil || give_card(&w,eye,ray,false)!=nil { return false }
    if a.id!=workspace.visible || !display_connected(a) { return false }
    workspace.focus=a.id
    session.looking=false
    return true
}

// Losing capture cancels the held action. A synthetic button release
// here would fire a shot when the player opened the editor.
route_input :: proc(e: ^Input_Event, rx: [^]u8) {
    s := &session
    if workspace.focus!=0 && e.tag==.Key && e.u[0]==41 { workspace.focus=0; session.looking=false; return }
    if e.tag==.Key && e.u[0]==actions.Use_Key && e.u[1]==1 && e.u[2]==0 && open_workspace() { return }
    if e.tag==.Text && studio_packet(rx[e.off:e.off+e.len]) { return }
    if e.tag==.Text && bind_face(rx[e.off:e.off+e.len]) { return }
    if replication.journal {
        if !replication.visitor && (e.tag==.Key || e.tag==.Text || review.composing) {
            if replication.switch_view!=nil { replication.switch_view() }
            consumed:=note_input(e,rx)
            if replication.switch_view!=nil { replication.switch_view() }
            if consumed { return }
        }
        // Viewport and capture belong to this display. World input is ordered.
        if e.tag == .Viewport { dispatch_input(e,rx) }
        if e.tag == .Pointer && e.u[1] == 1 { s.looking = true }
        if (e.tag == .Pointer && e.u[1] == 4) || (e.tag == .Key && e.u[0] == 41) { s.looking = false }
        return
    }
    captured := s.looking && !s.editing
    dispatch_input(e,rx)
    blocked := s.editing || drawer.open || s.using_screen
    if blocked || (captured && !s.looking) || (e.tag == .Key && e.u[0] == 41) {
        if !drawer.open && (s.editing || s.using_screen || e.tag == .Key && e.u[0] == 41) { put_back(live_room.actors) }
        wheels.grabbed = false
        lead = 0
        release_notes()
        lens.zooming = false
        if blocked { lens.zoom = 0 }
    }
    if captured && (!s.looking || blocked) {
        pointer_buttons = 0
        hooks.cancel()
    }
}
