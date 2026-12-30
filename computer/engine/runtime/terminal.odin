// Camera, pointer and DAC use the same moving shell in world space.
package simulation

import "core:math/linalg"
import fe "computer:posix"
import "engine:archive"

slide :: proc(b: ^Board) -> f32 {
    t := b.travel
    return t*t*(3-2*t)
}

shell_offset :: proc(a: ^Actor, t: f32) -> Vec {
    right := Vec{a.axis.z,0,-a.axis.x}
    return right*(1.12*a.low*t)+a.axis*(0.01*t)
}

panel_eye :: proc(a: ^Actor, width, height: f32) -> Vec {
    center := a.lo+(a.hi-a.lo)*0.5
    if board.kind == .Terminal {
        travel := a.low*1.12*slide(board)
        w, h := a.low+0.16+travel, a.high+0.34
        center += Vec{a.axis.z,0,-a.axis.x}*(travel*0.5-a.low*0.56)
        return center+a.axis*(0.13+max(h,w*height/max(1,width)))
    }
    depth := board.kind == .Registers ? max(1.42,1.92*height/max(1,width)) : 0.9*max(1,height*0.75/max(1,width))
    return center+a.axis*depth
}

panel_speaker :: proc(a: ^Actor, dac: ^Speaker) {
    dac.frames = 0
    if a == nil { return }
    board := boards[a.port]
    if !board.powered || !board.connected || board.frames == 0 { return }
    if studio_device(a) && a.flags & archive.PANEL_MONITOR == 0 { return }
    dac.stereo = board.stereo
    dac.samples, dac.frames = &board.reply[board.prefix], board.frames
    speaker := a.lo+(a.hi-a.lo)*0.5
    right := Vec{a.axis.z,0,-a.axis.x}
    dac.unit, dac.radius, dac.gain = 2, 10, 0.3981072
    if board.kind == .Terminal {
        speaker += right*((a.low+0.075)*0.28-a.low*0.56)
        speaker.y -= (a.high+0.075)*0.21+0.22+0.033
        speaker = speaker+a.axis*0.124+shell_offset(a,slide(board))
        dac.unit, dac.radius, dac.gain = 2.6, 16, 0.6309573
    } else if a.flags & archive.PANEL_MONITOR != 0 {
        speaker += a.axis*0.21
        dac.unit,dac.radius,dac.gain = 20,MONITOR_RANGE,0.9
    } else if board.kind == .Peripheral {
        // Keep a direct path through a nearby open doorway audible.
        // The enclosure is a visual prop, so emit on the front panel.
        speaker += a.axis*0.12
        dac.radius = 16
    } else if board.kind == .Keypad {
        speaker += right*(a.low*0.28)
        speaker.y += a.high*0.36
        speaker += a.axis*0.008
    }
    dac.pos = speaker
}

sample_copper :: proc(h: fe.Host, board: ^Board) {
    path: Label
    if !board.refresh || !board.connected { return }
    board.traces, board.refresh = 0, false
    copper_dirty()
    data, err := fe.read_file(h, pin_file(board,&path,".traces"), board.copper[:])
    if err != .None || len(data) < 4 || word_at(raw_data(data)) != board.epoch ||
       (len(data)-4)%TRACE_ROW != 0 { return }
    for i := 4; i < len(data); i += TRACE_ROW {
        if data[i] >= 6 || data[i+TRACE_ROW-1] != 0 { return }
    }
    board.traces = u32(len(data)-4)/TRACE_ROW
}

probe_hint :: proc() -> cstring {
    if board.traces == 0 { return "Service pads offline   Tab close   Esc leave" }
    if board.hover == REPAIR { return "FIX   Click to repair all traces" }
    if board.hover == 0 || board.hover > board.traces { return "Probe pads   FIX repair   Tab close   Esc leave" }
    labels := [6]string{
        "Intact   Click to cut", "Cut   Click to short high",
        "Short high   Click to repair", "Intact   Click to cut D7 and D3",
        "D7 and D3 cut   Click to open RDY", "RDY open   Click to repair",
    }
    i := 4+(board.hover-1)*TRACE_ROW
    s := &board.hint
    s.n = 0
    put(s, line_text(board.copper[i+1:i+TRACE_ROW]))
    put(s, "   ")
    put(s, labels[board.copper[i]])
    return terminate(s)
}

select_pad :: proc(pad: u32) {
    if pad == board.hover { return }
    board.hover = pad
    copper_dirty()
    drawer.dirty = true
}

// The original packet stays immutable. The route and its pad take their
// colour from the same status byte. Only ribbon ends move with the grille.
copper_write :: proc(dst: [^]u8, m: ^Mesh, a: ^Actor) {
    board := boards[a.port]
    shift := shell_offset(a,slide(board)-1)
    copy(dst[:m.n], m.packet[:m.n])
    for i in 0..<word_at(dst,4) {
        v := dst[12+36*i:]
        weight, pad := float_at(v,24), u32(float_at(v,28))
        fault := pad != 0 && pad <= board.traces ? board.copper[4+TRACE_ROW*(pad-1)]%3 : 0
        if weight > 0 {
            p := vec_at(v)+shift*weight
            put_word(v,0,transmute(u32)p.x)
            put_word(v,8,transmute(u32)p.z)
        }
        put_word(v,24,0)
        put_word(v,28,0)
        if fault != 0 { put_word(v,32,fault == 1 ? 0xff333bff : 0xffea45ec) }
        else if pad == board.hover { put_word(v,32,0xff8ffeff) }
    }
}

// A route behind the substrate is reachable only through its exposed pad.
pad_hit :: proc(v: ^Room_View, a: ^Actor, origin, ray: Vec) -> u32 {
    if !board.connected || board.traces == 0 || !board.open || slide(board) < 0.99 { return 0 }
    shift := shell_offset(a,slide(board)-1)
    for &m in v.meshes {
        if m.owner>>16 != COPPER || m.owner&65535 != u32(board_io.controller)+2 { continue }
        for i in 0..<word_at(m.packet,4)/4 {
            src := m.packet[12+144*i:]
            pad := u32(float_at(src,28))
            if pad != REPAIR && pad > board.traces || float_at(src,24) == 0 && float_at(src,60) == 0 { continue }
            p: [4]Vec
            for &point, k in p {
                q := src[36*k:]
                point = vec_at(q)+shift*max(0,float_at(q,24))
            }
            n := normal(linalg.cross(p[1]-p[0],p[3]-p[0]))
            slope := dot(ray,n)
            if abs(slope) < 0.00001 { continue }
            t := dot(p[0]-origin,n)/slope
            if t <= 0 { continue }
            hit := origin+ray*t
            inside := true
            for q, k in p {
                if dot(linalg.cross(p[(k+1)%4]-q,hit-q),n) < -0.00001 { inside = false; break }
            }
            if inside { return pad }
        }
    }
    return 0
}

panel_pointer :: proc(e: ^Input_Event, width, height: f32) {
    if e.u[1] == 4 { select_pad(0); return }
    click := e.u[1] == 1
    if !click && !(board.kind == .Terminal && e.u[1] == 0) { return }
    v := live_room
    slot := board_io.controller
    if slot < 0 || u32(slot) >= u32(len(v.actors)) { return }
    a := actor_at(v.actors[slot])
    // Unproject the 60 degree panel camera and test the visible key meshes.
    unit := 1.15470054/max(height,1)
    right := Vec{sine(a.rate+HALF_PI),0,-sine(a.rate)}
    ray := Vec{0,(height*0.5-e.f[1])*unit,0}-a.axis+right*((e.f[0]-width*0.5)*unit)
    origin := panel_eye(a,width,height)
    if !board_io.inspecting {
        origin = player_eye()
        x := Vec{sine(session.heading+HALF_PI),0,-sine(session.heading)}
        y := Vec{0,sine(session.pitch+HALF_PI),0}-facing(session.heading)*sine(session.pitch)
        ray = player_gaze()+(x*(e.f[0]-width/2)+y*(height/2-e.f[1]))/max(1,focal())
    }
    if board.kind == .Terminal {
        select_pad(pad_hit(&v,a,origin,ray))
        if board.hover != 0 && click && board.pending == 0 {
            board.pending, board.notice = board.hover, nil
        }
        if board.hover != 0 || slide(board) < 0.99 { return }
    }
    if click { panel_contact(&v,slot,origin,ray) }
}

panel_contact :: proc(v: ^Room_View,slot: i32,origin,ray: Vec) {
    for &m in v.meshes {
        part := m.owner>>16
        if m.owner & 65535 != u32(slot)+2 || part < archive.FIRST_BUTTON || part > JACK || m.tex != 0 { continue }
        lo := vec_at(m.packet,12)
        hi := lo
        for j in 1..<word_at(m.packet,4) {
            p := vec_at(m.packet,12+36*j)
            for x,k in p { lo[k],hi[k] = min(lo[k],x), max(hi[k],x) }
        }
        if trace_bounds(lo-origin,hi-origin,ray,100) < 100 {
            if part >= POWER && board.kind != .Keypad { switch_board(part) }
            else if board.kind == .Peripheral { toggle_dip(board,part-archive.FIRST_BUTTON) }
            else { press_contact(part-archive.FIRST_BUTTON) }
            return
        }
    }
}

type_key :: proc(c: u8) {
    if !board.connected || !board.powered { return }
    if board.typed >= len(board.drive)-56 { board.notice = "Keyboard buffer full"; return }
    board.drive[56+board.typed] = c
    board.typed += 1
}

// Suppress only the text event paired with the key that took focus.
terminal_input :: proc(e: ^Input_Event, rx: [^]u8) -> b32 {
    if !board_io.focused || board.kind != .Terminal { return false }
    if e.tag == .Text {
        for c in rx[e.off:e.off+e.len] {
            paired := (c == 'i' || c == 'I') if board_io.inspecting else (c == 'e' || c == 'E')
            if c >= 32 && c <= 126 && !(board.entering && paired) { type_key(c) }
            board.entering = false
        }
        return true
    }
    if e.tag != .Key { return false }
    key, state := e.u[0], e.u[1]
    board.entering = false
    if state == 0 { return true }
    switch key {
    case 41: release_board(); panel_focus(false)
    case 43:
        if state == 1 { select_pad(0); board.open = !board.open }
    case 40, 88: type_key(10)
    case 42: type_key(8)
    case 6, 15: if e.u[2] & 14 == 2 { type_key(key == 6 ? 3 : 12) }
    }
    return true
}
