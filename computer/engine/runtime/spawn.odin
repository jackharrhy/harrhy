// The loader checks every record length and final NUL before installation.
// The human and bots share a rotating cursor. A tag filters the chosen role.
package simulation

import kv "computer:kv3"

// Return only game-owned names. A room can be replaced during a live edit.
resolve_mode :: proc(name: string) -> cstring {
    if name == "" { return hooks.modes[0] }
    for mode in hooks.modes {
        if string(mode) == name { return mode }
    }
    return nil
}

next_mode, next_role: [32]u8
via_portal: bool

// Travel arguments can point into the outgoing bank. Copy before loading.
request_room :: proc(index: i32, mode, role: cstring, portal: bool) -> bool {
    name, tag := string(mode), string(role)
    if index < 0 || u32(index) >= room_count || len(name) >= len(next_mode) ||
       len(tag) >= len(next_role) || resolve_mode(name) == nil { return false }
    next_mode, next_role = {}, {}
    copy(next_mode[:],name)
    copy(next_role[:],tag)
    next_room, via_portal = index, portal
    return true
}

travel :: proc(a: ^Actor) -> bool {
    if request_room(find_room(string(a.name)),a.mode,a.role,true) { return true }
    msg: Label
    put(&msg,"Unavailable destination: ")
    put(&msg,string(a.name))
    put(&msg," ")
    put(&msg,string(a.mode))
    console_log(text(&msg))
    return false
}

launch_options :: proc(input: []u8) -> bool {
    pool: [2048+15]u8
    options := kv.parse(string(input),pool[:])
    if options == nil || options.kind != .Object { return false }
    mode := kv.get(options,"mode")
    name := kv.text(mode)
    if mode != nil && (name == "" || len(name) >= len(next_mode) || resolve_mode(name) == nil) {
        return false
    }
    if seed := kv.get(options,"spawn_seed"); seed != nil {
        if seed.kind != .Int || seed.negative { return false }
        spawn_seed = seed.magnitude
    }
    initial_marker = 0
    if m := kv.get(options,"start_marker"); m != nil {
        if m.kind != .Int || m.negative { return false }
        initial_marker = m.magnitude
    }
    if !hooks.options(options) { return false }
    next_mode = {}
    copy(next_mode[:],name)
    return true
}

starts: []u8
spawn_seed, spawn_cursor, initial_marker: u32
spawn_point: Vec
spawn_angle: f32
room_mode: string
game_hint: cstring = ""

Marker :: struct {
    id: u32,
    centre: Vec,
    yaw, floor: f32,
}

has_tag :: proc(record: []u8, name: string) -> bool {
    tags := record
    for len(tags) > 0 {
        tag := line_text(tags)
        if tag == name { return true }
        tags = tags[len(tag)+1:]
    }
    return false
}

// The caller keeps a byte offset only for the duration of one scan.
next_marker :: proc(at: ^int, role: string, tag: string = "") -> (Marker, bool) {
    for at^ < len(starts) {
        p := raw_data(starts[at^:])
        size := int(word_at(p))
        at^ += size
        tags := p[28:size]
        if !has_tag(tags,role) || (tag != "" && !has_tag(tags,tag)) { continue }
        return {word_at(p,4), vec_at(p,8), float_at(p,20), float_at(p,24)}, true
    }
    return {}, false
}

// Landmarks use the same records as starts without entering spawn rotation.
list_landmarks :: proc() {
    msg: Label
    put(&msg,"goto")
    at := 0
    for at < len(starts) {
        size := int(word_at(raw_data(starts[at:])))
        tags := starts[at+28:at+size]
        at += size
        if !has_tag(tags,"landmark") { continue }
        for len(tags) > 0 {
            tag := line_text(tags)
            tags = tags[len(tag)+1:]
            if tag == "landmark" || len(tag) == 0 { continue }
            if msg.n+len(tag) >= 75 { console_log(text(&msg)); msg.n = 0 }
            put(&msg," ")
            put(&msg,tag)
        }
    }
    console_log(text(&msg))
}

// A coprime step visits every marker exactly once before wrapping. No
// pointers or cached indices survive a document revision. Seed zero keeps
// direct map launches, test fixtures and recorded routes in authored order.
start_index :: proc(cursor, count, seed: u32) -> u32 {
    if seed == 0 || count <= 1 { return cursor%count }
    stride := 1 + (seed>>16)%(count-1)
    for {
        a,b := count,stride
        for b != 0 { a,b = b,a%b }
        if a == 1 { break }
        stride -= 1
    }
    return u32((u64(cursor)*u64(stride) + u64(seed))%u64(count))
}

start_for :: proc(role, tag: string, cursor: u32) -> (Marker, bool) {
    at: int
    seed := role == "player" && tag == "" ? spawn_seed : u32(0)
    count: u32
    for {
        m, ok := next_marker(&at,role,tag)
        if !ok { break }
        if seed == 0 && count == cursor { return m,true }
        count += 1
    }
    if count == 0 { return {}, false }
    at = 0
    for _ in 0..<start_index(cursor,count,seed) { next_marker(&at,role,tag) }
    return next_marker(&at,role,tag)
}

choose_start :: proc(tag: string) {
    m, ok := start_for("player",tag,spawn_cursor)
    if !ok && tag != "" { m, ok = start_for("landmark",tag,0) }
    if !ok && tag != "" { m, ok = start_for("player","",spawn_cursor) }
    if ok {
        spawn_point, spawn_angle = m.centre, m.yaw
        spawn_point.y = m.floor
        spawn_cursor += 1
    } else {
        spawn_point, spawn_angle = {0,1,8}, 0
    }
}

reset_body :: proc(portal: bool) {
    looking := portal && session.looking && !board_io.focused && !session.using_screen && !session.editing
    release_board()
    sound_reset()
    session.spectating = false
    hooks.reset(portal)
    player = {p=spawn_point}
    game_hint = ""
    session.heading = spawn_angle
    reset_controls()
    session.looking = b32(looking)
}

restart :: proc() {
    choose_start("")
    reset_body(false)
}

enter_room :: proc(mode: cstring, tag: string, portal: bool) -> bool {
    room_mode = string(mode)
    spawn_cursor = 0
    if initial_marker != 0 {
        at: int
        for {
            m,ok := next_marker(&at,"landmark")
            if !ok { return false }
            if m.id != initial_marker { continue }
            spawn_point,spawn_angle = m.centre,m.yaw
            spawn_point.y = m.floor

            break
        }
    } else { choose_start(tag) }
    if !hooks.room(true) { return false }
    initial_marker = 0
    reset_body(portal)
    return true
}
