// FB-PIN bank. Only a matching epoch can affect the live room.
// A replacement room may borrow the same slot with entirely different pins.
package simulation

import cfg "direct:cart/config"

import le "core:encoding/endian"
import "computer:draw"
import "computer:audio"
import "engine:archive"
import fe "computer:posix"

// Local controls shared with the uploader and the console.
Board_IO :: struct {
    granted, focused: b32,
    inspecting: bool,
    grade, controller: i32,
    effects: [3]i32,
    epoch, sky, edge, bytes: u32,
}
board_io := Board_IO{grade=-1, controller=-1, effects={-1,-1,-1}}

copper_dirty :: proc() {
    for &mesh, i in live_room.meshes {
        if mesh.owner>>16 == COPPER {
            live_room.dirty[i] = 1
            changed = true
        }
    }
}

Board_Kind :: enum { None, Keypad, Registers, Terminal, Peripheral }
TRACE_ROW :: 66
REPAIR :: 65535
POWER :: archive.POWER_KEY
JACK :: archive.SOCKET
CORD :: archive.CABLE
SHELL :: archive.DISPLAY
COPPER :: archive.COPPER
FPB1 :: 0x31425046
FB_REG_GRADES := [?]cstring{"field_punch", "film_warm", "vax_crisp", "identity", "off"}

Board :: struct {
    radiance: Vec,
    scanout: []u8,
    scanout_sums: []Vec,
    scanout_size: [2]u32,
    kind: Board_Kind,
    claimed, audio_owned: bool,
    filter: audio.Filter,
    acoustic_gain, acoustic_peak: f32,
    port, epoch, image, revision, w, h: u32,
    bus: Local_Bus,
    deck: ^Card_Deck,
    authored_patch: [5]Route,
    name: [32]u8,
    sky: u32,
    powered, connected, cable, linked, entering, lifting: bool,
    lights, pressed, pushed, popped: u32,
    contacts: [32]u8,
    notice: cstring,
    open, refresh: bool,
    travel: f32,
    hover, pending, traces: u32,
    copper: [4+TRACE_ROW*cfg.ROOM_TRACES]u8,
    hint: Label,

    drive: [12+4096]u8,
    stereo: bool,
    reply: [16+8*(48000/60)+1]u8,
    typed, frames, prefix: u32,
}
// The finishing solver holds references into a board across ticks. Grow
// the index only. Stable device storage is reused when a circuit leaves.
boards: []^Board
offline_board: Board
board := &offline_board
port_reads: u32

reserve_boards :: proc(count: int) -> bool {
    if board_io.granted && (u32(count) > port_reads || u32(count) > assets.commands) { return false }
    if count <= len(boards) { return true }
    extra := count-len(boards)
    if extra > 0x7fffffff/size_of(Board) || !grow_index(&pool.sockets,u32(count)) { return false }
    added := cast([^]Board)room_memory(u32(extra)*size_of(Board))
    if added == nil { return false }
    for i in 0..<extra {
        port := len(boards)+i
        added[i] = {port=u32(port)}
        pool.sockets[port] = &added[i]
    }
    boards = pool.sockets[:count]
    return true
}

pin_file :: proc(b: ^Board, path: ^Label, suffix := "") -> cstring {
    path.n = 0
    put(path,"mnt/pin/board")
    number(path,b.port)
    put(path,suffix)
    path.bytes[path.n] = 0
    return cast(cstring)&path.bytes[0]
}

release_board :: proc() {
    if board.hover != 0 { copper_dirty() }
    board.hover, board.typed, board.entering = 0, 0, false
    board_io.focused, board_io.inspecting, board.notice = false, false, nil
    board.pushed, board.popped, board.pressed, board.lifting = 0, 0, 0, false
}

bind_board :: proc(board: ^Board, a: ^Actor, record: [^]u8) {
    board.powered, board.cable = true, true
    board_io.epoch += 1
    if board_io.epoch == 0 { board_io.epoch = 1 }
    board.epoch = board_io.epoch
    copy(board.name[:], (cast([^]u8)a.name)[:32])
    if a.flags & archive.PANEL_BUS != 0 {
        board.kind = .Peripheral
        mount_bus(board,a,record[ACTOR_BYTES:],word_at(record,8))
    } else if a.flags & 2 != 0 {
        board.kind = .Terminal
        board.refresh, board.open = true, a.flags & 4 != 0
        board.travel = board.open ? 1 : 0
    } else if a.flags & 1 != 0 {
        board.kind, board.sky = .Registers, a.flags>>8
    } else {
        board.kind = .Keypad
    }
}

clear_registers :: proc() {
    board_io.sky, board_io.grade, board_io.effects = 0, -1, {-1,-1,-1}
}

register_grade :: proc() -> u8 {
    name := cfg.grades[active_grade()].name
    for lut, i in FB_REG_GRADES { if name == string(lut) { return u8(i) } }
    return 4
}

sample_registers :: proc(board: ^Board, reply: []u8) {
    board.linked = board.connected && board.powered && board.cable &&
                   board.kind == .Registers && reply[8] == 1
    if !board.linked { return }
    labels := [3][2]cstring{
        {"SSIL off   E leave", "SSIL on   E leave"},
        {"SSAO off   E leave", "SSAO on   E leave"},
        {"Glow off   E leave", "Glow on   E leave"},
    }
    mask := reply[9]
    if mask != 0 { board.notice = nil }
    for &effect, i in board_io.effects {
        if mask & (2<<uint(i)) == 0 || reply[11+i] > 1 { continue }
        effect = i32(reply[11+i])
        if board_io.focused { board.notice = labels[i][int(effect_on(u32(i)))] }
    }
    if mask & 1 != 0 && reply[10] < len(FB_REG_GRADES) {
        if grade := find_grade(string(FB_REG_GRADES[reply[10]])); grade >= 0 { board_io.grade = grade }
    }
    if mask & 16 != 0 && reply[14] < cfg.ROOM_SUNS { board_io.sky = 1+u32(reply[14]) }
}

sample_board :: proc(h: fe.Host) {
    for b in boards { b.audio_owned = false }
    if device_audio {
        for ref in live_room.actors {
            a := actor_at(ref)
            if studio_device(a) { boards[a.port].audio_owned = true }
        }
    }
    for b in boards { if !b.audio_owned { sample_socket(h,b) } }
    resolve_mill()
    route_packets(h,live_room.actors,live_room.wires)
}

sample_socket :: proc(h: fe.Host, b: ^Board) {
    path: Label
    b.frames = 0
    if b.kind == .None || !board_io.granted { return }
    b.prefix = b.kind == .Keypad ? 8 : 16
    // A pin is one bounded message. Read one byte past the limit so an
    // oversized reply fails the word alignment check without a separate stat.
    reply, err := fe.read_at(h, pin_file(b,&path), 0, b.reply[:b.prefix+8*(48000/60)+1])
    b.connected = err == .None && u32(len(reply)) >= b.prefix && len(reply)%4 == 0 &&
                  word_at(raw_data(reply)) == b.epoch
    b.lights = 0
    if b.connected && b.powered {
        b.stereo = b.kind == .Peripheral && reply[13]&128 != 0
        if b.stereo { reply[13] &= 127 }
        b.frames = (u32(len(reply))-b.prefix)/(8 if b.stereo else 4)
        b.lights = word_at(raw_data(reply),4)
    }
    if b.kind == .Registers { sample_registers(b,reply); return }
    if b.kind == .Keypad { return }
    if b.kind == .Terminal { sample_copper(h,b) }
    else { reset_bus(b) }
    io := b
    io.revision = b.connected && b.powered ? word_at(raw_data(reply),8) : 0
    if io.revision == 0 { return }
    w, _ := le.get_u16(reply[12:14], .Little)
    height, _ := le.get_u16(reply[14:16], .Little)
    io.w, io.h = u32(w), u32(height)
    if io.w == 0 || io.h == 0 || io.w > board_io.edge || io.h > board_io.edge || io.w > board_io.bytes/4/io.h {
        io.revision, b.connected = 0, false
        b.notice = "Display exceeds texture grant   Esc leave"
    }
}

panel_payload :: proc(board: ^Board) -> u32 {
    switch board.kind {
    case .None: return 0
    case .Terminal: return 56+board.typed
    case .Peripheral: return board.bus.end+u32(len(board.bus.rom))
    case .Registers: return 64
    case .Keypad: return 24
    }
    return 0
}

prepare_boards :: proc() -> (bytes,commands: u32) {
    if !board_io.granted { return }
    lift_sensors(live_room.actors,live_room.wires)
    for b in boards {
        if b.kind == .None { continue }
        if b.kind == .Peripheral { drive_bus(b) }
        bytes += (8+panel_payload(b)+15) &~ 15
        commands += 1
    }
    return
}

// One tick between press and release. Clear pending input only after the
// complete event has landed on the ring, including split-upload frames.
drive_board :: proc(r: draw.Ring) -> i32 {
    for b in boards {
        if !b.audio_owned && drive_socket(r,b) != 0 { return 1 }
    }
    return 0
}

drive_socket :: proc(r: draw.Ring,b: ^Board) -> i32 {
    if b.kind == .None || !board_io.granted { return 0 }
    pressed: u32
    if !b.lifting && b.powered && b.popped != b.pushed {
        pressed = 1<<b.contacts[b.popped%len(b.contacts)]
    }
    n := panel_payload(b)
    msg := raw_data(b.drive[:])
    put_word(msg, 0, FPB1)
    put_word(msg, 4, b.epoch)
    put_word(msg, 8, n-12)
    put_word(msg, 12, pressed)
    put_word(msg, 16, u32(b.powered && assembled(&b.bus)) | b.pending<<16)
    put_word(msg, 20, b.port)
    if b.kind != .Keypad { copy(b.drive[24:56], b.name[:]) }
    if b.kind == .Registers {
        msg[56], msg[57] = u8(b.cable), register_grade()
        for i in 0..<3 { msg[58+i] = u8(effect_on(u32(i))) }
        msg[61] = u8(board_io.sky != 0 ? board_io.sky-1 : b.sky)
        msg[62], msg[63] = 0, 0
    }
    // The ROM is already resident in the room. Only the reset event borrows
    // it, in the ring itself, leaving the per-board input buffer small.
    if rom := b.bus.rom; len(rom) != 0 {
        packet,_ := draw.tail(r)
        if int(n) > len(packet) { return 1 }
        copy(packet,b.drive[:BUS_HEADER])
        copy(packet[BUS_HEADER:],rom)
        copy(packet[BUS_HEADER+len(rom):],b.drive[BUS_HEADER:b.bus.end])
        if draw.submit(r,.World_Event,packet[:n]) != .None { return 1 }
        b.bus.rom = nil
    } else if draw.submit(r,.World_Event,b.drive[:n]) != .None { return 1 }
    b.pressed, b.lifting = pressed, pressed != 0
    if b.lifting { b.popped += 1 }
    if b.pending != 0 { b.refresh = true }
    b.pending, b.typed = 0, 0
    b.bus.cold, b.bus.buttons = false,0
    return 0
}

press_contact :: proc(i: u32) {
    b := board
    if i >= 32 || !b.connected || !b.powered || b.pushed-b.popped >= len(b.contacts) { return }
    b.notice = nil
    b.contacts[b.pushed%len(b.contacts)] = u8(i)
    b.pushed += 1
}

switch_board :: proc(part: u32) {
    b := board
    if part == POWER {
        b.powered = !b.powered
        b.frames, b.typed, b.lights, b.revision = 0, 0, 0, 0
    } else {
        b.cable = !b.cable
    }
    b.linked, b.notice = false, nil
    b.pushed, b.popped, b.pressed, b.lifting = 0, 0, 0, false
}

press_board :: proc(key: u32) {
    if board.kind == .Peripheral { bus_key(board,key); return }
    if board.kind == .Registers {
        if key == 19 || key == 13 { switch_board(key == 19 ? POWER : JACK) }
        return
    }
    symbol: u8
    switch {
    case key >= 30 && key <= 39: symbol = '0'+u8((key-29)%10)
    case key >= 89 && key <= 98: symbol = '0'+u8((key-88)%10)
    case key == 42 || key == 76: symbol = 'C'
    case key == 40 || key == 88: symbol = 'E'
    case: return
    }
    for c, i in board.name {
        if c == 0 { return }
        if c == symbol { press_contact(u32(i)); return }
    }
}

board_instance :: proc(a: ^Actor, part, tex: u32, it: ^draw.Instance) -> bool {
    device := boards[a.port]
    if device.bus.gantry && device.bus.display_mount!=0 && (part==SHELL || part==POWER) {
        mount := &device.bus.fitted[device.bus.display_mount-1]
        if mount.bank==0 || mount.carrier!=0 || mount.empty { return false }
    }
    if a.flags & archive.PANEL_SELECTOR != 0 {
        it.pos = a.offset
        if part == SHELL { return device.image != 0 && device.revision != 0 }
        return true
    }
    if studio_device(a) {
        it.pos = a.offset
        if part == archive.BAY && rackable(a) { it.pos = a.bay; return true }
        if is_moving_control(a,part) { it.pos += control_offset(device,a,part); return true }
        if part >= archive.PATCH_IN && part <= archive.CASEWORK { return true }
        if part == SHELL { return device.image != 0 && device.revision != 0 }
    }
    if part == archive.STOCK || part >= archive.FITTED { return show_stock(device,a,part,it) }
    switch part {
    case archive.GANTRY, archive.CARRIAGE, archive.TOOL: position_tool(device,a,part,it)
    case COPPER: return true
    case SHELL:
        if tex == CRT_TEXTURE && (device.image == 0 || device.revision == 0) { return false }
        it.pos = shell_offset(a,slide(device))
    case CORD: return device.cable
    case POWER: if !device.powered { it.tint = 0xff555555 }
    case JACK: if device.linked { it.tint = 0xff81ff31 }
    case:
        if part >= archive.FIRST_BUTTON {
            bit := u32(1)<<(part-archive.FIRST_BUTTON)
            if device.kind == .Peripheral && device.bus.switches&bit != 0 { it.tint = 0xff7fffd0 }
            if device.pressed & bit != 0 {
                it.pos.x, it.pos.z = -a.axis.x*0.007, -a.axis.z*0.007
                it.tint = 0xff62cdff
            }
        } else if device.lights & (1<<(part-1)) == 0 { it.tint = 0xff271d18 }
    }
    return true
}

entity_input :: proc(key: u32, w: ^Actor_World, origin, ray: ^Vec) -> b32 {
    if board_io.focused {
        if key == 41 || key == 8 {
            release_board()
            panel_focus(false)
        } else {
            press_board(key)
        }
        return true
    }
    if key==8 && !hand.active {
        if rig_action(origin^,ray^,true)!=nil {return true}
        if take_output(origin^,ray^,true)!=nil || give_card(w,origin^,ray^,true)!=nil { return true }
        if target:=aim_actor(w,origin,ray); target>=0 && deck_action(actor_at(w.actors[target]),origin^,ray^,true)!=nil { return true }
    }
    if key == 8 && rack_grab(w,origin^,ray^,true) != nil { return true }
    if (key == 8 || key == 9 || key == 11 || key == 13 || key == 42) &&
       part_action(w,origin^,ray^,key) != nil { return true }
    inspect := key == 12
    hit := aim_actor(w,origin,ray)
    if hit < 0 || actor_at(w.actors[hit]).kind != .Board || actor_at(w.actors[hit]).flags & archive.PANEL_SELECTOR != 0 { return false }
    a := actor_at(w.actors[hit])
    b := boards[a.port]
    if !inspect {
        switch b.kind {
        case .Peripheral:
            if b.bus.gantry {
                if key != 8 && key != 9 && key != 19 && key != 27 && key != 44 { return false }
                machine_control(b,a,key)
            } else {
                if studio_device(a) {
                    if key == 8 && a.flags & archive.PANEL_KEYS != 0 && wheels.slot == 0 {
                        reach := wheel_grip(a,origin^,ray^)
                        if reach>0 && len(dynamics.memory)>0 {
                            center,_ := keyboard_box(a)
                            wheels = {slot=u32(hit)+1,reach=reach,handle=origin^+ray^*reach-center,grabbed=true}
                            return true
                        }
                    }
                    if key == 13 { patch_action(w,u32(hit)); return true }
                    if key == 8 {
                        if !touch_jack(w,u32(hit),origin^,ray^) { touch_panel(hit,b,a,origin^-a.offset,ray^) }
                        return true
                    }
                }
                if key == 13 { return b32(patch_lead(w,u32(hit))) }

                input := key == 8 ? u32(30) : key
                if input != 19 && !(input >= 30 && input < 30+b.bus.count) { return false }
                bus_key(b,input)
            }
            return true
        case .Terminal:
            if key != 8 { return false }
        case .Registers,.Keypad:
            if key != 8 && key != 19 && key != 13 && !(key >= 30 && key <= 40) && key != 42 { return false }
            board = b
            board_io.controller = hit
            if key == 8 { panel_contact(&live_room,hit,origin^,ray^) }
            else { press_board(key) }
            return true
        case .None: return false
        }
    }
    board_io.controller,board = hit,b
    board_io.focused,board_io.inspecting,board.entering = true,inspect,b.kind == .Terminal
    panel_focus(true)
    return true
}

board_hint :: proc() -> cstring {
    if board.kind == .Terminal {
        if board.notice != nil { return board.notice }
        if !board.connected { return "Board offline   Tab inspect   Esc leave" }
        if board.open { return probe_hint() }
        if !board.powered { return "Power off   Tab inspect   Esc leave" }
        return "Keyboard   Tab inspect   Esc leave"
    }
    if !board.connected { return "BOARD OFFLINE   E leave" }
    if board.notice != nil { return board.notice }
    if board.kind == .Peripheral { return bus_hint(board) }
    if board.kind == .Registers {
        if !board.powered { return "Power off   P power   E leave" }
        if !board.cable { return "J reconnect   P power   E leave" }
        if !board.linked { return "Connecting   J unplug   P power   E leave" }
        return "Click a switch   J unplug   P power   E leave"
    }
    if !board.powered { return "POWER OFF" }
    return "0-9   Backspace CLR   Enter   E leave"
}

board_step :: proc(w: ^Actor_World, player: ^Body, down: bool) {
    impact_actors(w, player.p, player.v, cfg.MOVE_RADIUS, player.duck ? cfg.MOVE_DUCK : cfg.MOVE_STAND)

    for terminal in boards {
        if terminal.kind != .Terminal { continue }
        prev := terminal.travel
        terminal.travel = approach(prev, terminal.open ? 1 : 0, 3.5*DT)
        if prev != terminal.travel { copper_dirty() }
    }
    pulling := i32(-1)
    if down && !drawer.open && !board_io.focused {
        eye,ray := player_eye(),player_gaze()
        pulling = aim_actor(w,&eye,&ray)
    }
    actuate(w,player,pulling)
}

// Resolve interaction prompts only after borrowing the local viewer.
board_prompt :: proc(w: ^Actor_World, game_hint: cstring) -> cstring {
    eye,gaze := player_eye(),player_gaze()
    hit := i32(-1)
    if !drawer.open && !board_io.focused { hit = aim_actor(w,&eye,&gaze) }
    hint := game_hint
    if board_io.focused {
        hint = board_hint()
    } else if len(game_hint) == 0 && hit >= 0 {
        a := actor_at(w.actors[hit])
        if a.kind == .Workspace {
            hint = "E   Open Stitch" if session.workspace else "Open this game in Stitch to use the workstation"
            if m:=image_mesh(a); session.workspace && m!=nil && m.input!="mnt/display/main" {hint="E   Use screen"}
            if !display_connected(a) {hint="No signal    Connect the display at the computer"}
        } else if a.kind == .Pull {
            hint = "Hold E   Pull"
        } else if a.kind == .Glass {
            hint = "Impact   Break glass"
        } else if a.kind == .Board {
            b := boards[a.port]
            switch b.kind {
            case .Terminal: hint = "Click   Type    I   Inspect"
            case .Peripheral: hint = b.bus.gantry ? machine_control(b,a,0) : patch_hint(w,u32(hit),b)
            case .Registers: hint = "Click switch    I   Inspect"
            case .Keypad: hint = "Click key    I   Inspect"
            case .None:
            }
        }
    }
    if !board_io.focused && (hit < 0 || (actor_at(w.actors[hit]).kind == .Board && actor_at(w.actors[hit]).flags & archive.PANEL_SELECTOR != 0)) {
        if lift := lift_action(w.actors,0); lift != nil { hint = lift }
    }
    if !drawer.open && !board_io.focused {
        if text := part_action(w,eye,gaze,0); text != nil { hint = text }
    }
    if !drawer.open && !board_io.focused {
        if grip_hint := rack_grab(w,eye,gaze,false); grip_hint != nil { hint = grip_hint }
    }
    if !drawer.open && !board_io.focused && hit>=0 {
        if msg:=deck_action(actor_at(w.actors[hit]),eye,gaze,false); msg!=nil { hint=msg }
    }
    if !drawer.open && !board_io.focused && !hand.active {
        if msg:=give_card(w,eye,gaze,false); msg!=nil { hint=msg }
        if msg:=take_output(eye,gaze,false); msg!=nil { hint=msg }
        if msg:=rig_action(eye,gaze,false); msg!=nil { hint=msg }
    }
    if wheels.grabbed { hint = "Release to brake" }
    return hint
}
