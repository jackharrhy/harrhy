// Boot and interactive commands share one registry and one parser per cart.
package simulation

import cfg "direct:cart/config"

import "computer:draw"
import fe "computer:posix"

Variable :: struct {
    name: cstring,
    value: ^f32,
    lo, hi: f32,
}

CONSOLE_W :: 720
CONSOLE_H :: 240

Console_Line :: [128]u8
Console :: struct {
    open, held, created, dirty: bool,
    w, h: int,
    scroll, logged, recall, entered: int,
    caret: u32,
    input, startup: Console_Line,
    next_command: int,
    lines: [48]Console_Line,
    history: [16]Console_Line,
}
drawer := Console{dirty = true}

console_init :: proc(h: fe.Host) -> bool {
    console_log("Type goto for landmarks or help for commands. Tab completes a name.")
    console_log("Up / Down history   PgUp / PgDn scroll   Esc close")
    drawer.startup, drawer.next_command = {}, 0
    n := read_chunks(h,"mnt/exec",drawer.startup[:len(drawer.startup)-1])
    if n == 0 || n == i32(fe.Error.Not_Found) { return true }
    if n <= 0 { return false }
    return resume_commands()
}

// A preview can span many ticks. Consume each command exactly once and
// leave the suffix queued until the previous document operation commits.
resume_commands :: proc() -> bool {
    d := &drawer
    commands := line_text(d.startup[:])
    for d.next_command < len(commands) {
        if in_document() && busy() { break }
        start := d.next_command
        end := start
        for end < len(commands) && commands[end] != ';' { end += 1 }
        d.next_command = end+1
        if end > start && !run_command(commands[start:end]) {
            d.startup[0] = 0
            return false
        }
    }
    if d.next_command >= len(commands) { d.startup[0] = 0 }
    return true
}

console_log :: proc(s: string) {
    d := &drawer
    slot := &d.lines[d.logged%len(d.lines)]
    n := copy(slot[:len(slot)-1], s)
    slot[n] = 0
    d.logged += 1
    d.scroll, d.dirty = 0, true
}

parse_number :: proc(s: string, out: ^f32) -> bool {
    if len(s) == 0 { return false }
    neg := s[0] == '-'
    i := int(neg || s[0] == '+')
    x, scale := f32(0), f32(0.1)
    digits, fraction := false, false
    for ; i < len(s); i += 1 {
        ch := s[i]
        if ch == '.' && !fraction { fraction = true; continue }
        if ch < '0' || ch > '9' { return false }
        digits = true
        digit := f32(ch-'0')
        if fraction {
            x += scale*digit
            scale *= 0.1
        } else {
            x = x*10 + digit
            if x > 1000000 { return false }
        }
    }
    if !digits { return false }
    out^ = neg ? -x : x
    return true
}

verbs := [?]string{
    "help", "find", "status", "map", "goto", "getpos", "setpos", "noclip", "clear",
    "respawn", "angles", "ent", "wire", "power", "edit", "move",
    "undo", "redo", "restore", "save", "loadedit", "create", "delete",
    "duplicate", "set", "size", "rotate", "bake", "fuse", "unpack",
    "lut", "r_lut", "r_ssil", "r_ssao", "r_glow", "r_lightmap", "r_shadows", "r_msaa", "r_shadowview", "r_shadowfreeze", "r_shadowstats",
}

matches_name :: proc(name, query: string, prefix: bool) -> bool {
    if len(query) > len(name) { return false }
    end := prefix ? 0 : len(name)-len(query)
    for i in 0..=end {
        if name[i:i+len(query)] == query { return true }
    }
    return false
}

console_matches :: proc(query: string, complete: bool) {
    msg: Label
    count := 0
    last: string
    vars := variables()
    variable, game := 0, u32(0)
    for i := 0; ; i += 1 {
        name: string
        if i < len(verbs) {
            name = verbs[i]
        } else if variable < len(vars) {
            name = string(vars[variable].name)
            variable += 1
        } else {
            item := hooks.verb(game)
            if item == nil { break }
            name = string(item)
            game += 1
        }
        if !matches_name(name, query, complete) { continue }
        if msg.n+len(name) > 48 { console_log(text(&msg)); msg.n = 0 }
        put(&msg, name)
        put(&msg, "  ")
        last = name
        count += 1
    }
    if complete && count == 1 {
        n := copy(drawer.input[:len(drawer.input)-2], last)
        drawer.input[n], drawer.input[n+1] = ' ', 0
        drawer.caret = u32(n+1)
    } else if count != 0 {
        console_log(text(&msg))
    } else { console_log("No matches") }
}

run_command :: proc(input: string) -> bool {
    buf: Console_Line
    end := copy(buf[:len(buf)-1], input)
    args := [8]cstring{"", "", "", "", "", "", "", ""}
    n := 0
    for i := 0; i < end; {
        if buf[i] == ' ' { i += 1; continue }
        if n == len(args) { return false }
        args[n] = cast(cstring)&buf[i]
        n += 1
        for i < end && buf[i] != ' ' { i += 1 }
        buf[i] = 0
        i += 1
    }
    if n == 0 { return true }
    cmd := string(args[0])
    switch cmd {
    case "snd_debug":
        if n != 2 || (string(args[1])!="0" && string(args[1])!="1") { return false }
        if show_acoustics==(string(args[1])=="1") { return true }
        show_acoustics=string(args[1])=="1"
        if show_acoustics { acoustic_revision+=1 }
        return true
    case "help", "find":
        if n > 2 { return false }
        console_matches(string(args[1]), false)
        return true
    case "clear":
        if n != 1 { return false }
        drawer.logged, drawer.scroll = 0, 0
        return true
    }
    for v in variables() {
        if cmd != string(v.name) { continue }
        if n > 2 { return false }
        if n == 2 {
            x: f32
            if !parse_number(string(args[1]), &x) || x < v.lo || x > v.hi { return false }
            if (cmd == "cl_drawhud" || cmd == "r_photoadapt") && x != 0 && x != 1 { return false }
            v.value^ = x
        }
        msg: Label
        put(&msg, cmd)
        put(&msg, " = ")
        decimal(&msg, v.value^)
        console_log(text(&msg))
        return true
    }
    if engine_command(args[:n]) { return true }
    for i := u32(0); ; i += 1 {
        name := hooks.verb(i)
        if name == nil { break }
        if cmd == string(name) { return hooks.command(i, args[1:n]) }
    }
    return false
}

toggle_console :: proc() {
    release_input()
    drawer.open = !drawer.open
    drawer.dirty, drawer.scroll = true, 0
}

console_scroll :: proc(delta: int) {
    total := min(drawer.logged, len(drawer.lines))
    drawer.scroll = clamp(drawer.scroll+delta, 0, max(0, total-1))
}

console_input :: proc(e: ^Input_Event, rx: [^]u8) -> bool {
    key, state := e.u[0], e.u[1]
    d := &drawer
    if e.tag == .Key && key == 53 {
        if state == 1 && !d.held { toggle_console() }
        d.held = state != 0
        return true
    }
    if !d.open { return false }
    if e.tag == .Pointer && state == 3 {
        console_scroll(e.f[5] > 0 ? 2 : -2)
        d.dirty = true
    }
    if e.tag == .Text || (e.tag == .Key && state != 0) {
        d.dirty = true
        switch e.tag == .Text ? 0 : key {
        case 41: toggle_console()
        case 43: console_matches(line_text(d.input[:]), true)
        case 75, 78: console_scroll(key == 75 ? 5 : -5)
        case 82, 81:
            limit := min(d.entered, len(d.history))
            d.recall = clamp(d.recall+(key == 82 ? 1 : -1), 0, limit)
            d.input[0] = 0
            if d.recall != 0 { d.input = d.history[(d.entered-d.recall)%len(d.history)] }
            d.caret = u32(len(line_text(d.input[:])))
        case 40, 88:
            if state != 1 || d.input[0] == 0 { return true }
            if run_command(line_text(d.input[:])) {
                d.history[d.entered%len(d.history)] = d.input
                d.entered += 1
            } else { console_log("Unknown command or invalid value. Try help.") }
            d.input[0], d.caret, d.recall = 0, 0, 0
        case: edit_line(d.input[:], &d.caret, e, rx)
        }
    }
    return true
}

paint_console :: proc(p: Panel, title: string) {
    d := &drawer
    w, h := p.w, p.h
    ui_fill(p, 0, 0, w, 26, 0xff393027)
    ui_fill(p, 0, 26, w, h-26, 0xff221c17)
    label(p, 12, 5, title, 0xffe6dbcc)
    if !d.open && shadow_view==6 { paint_shadow_atlas(p) }
    if !d.open || h < 80 { return }
    if review.composing {
        tags := [4]string{"art","geo","bug","idea"}
        label(p,12,36,tags[review.tag],0xff92e9ab)
        label(p,72,36,"Tab category    Enter save    Esc cancel",0xffe6dbcc)
        if review.failed { label(p,12,60,"Save failed. Draft retained.",0xff9999ff) }
        start := max(0,int(review.caret)-max(1,(w-40)/8))
        label(p,12,h-22,line_text(review.text[:])[start:],0xffe8e4de)
        ui_fill(p,12+8*(int(review.caret)-start),h-23,2,17,0xff92e9ab)
        return
    }
    if w > 8*len(title)+165 { label(p, w-143, 5, "ENGINE CONSOLE", 0xffc5b096) }
    y := h-49
    for i := d.scroll; i < min(d.logged, len(d.lines)) && y >= 28; i += 1 {
        line := &d.lines[(d.logged-1-i)%len(d.lines)]
        label(p, 12, y, line_text(line[:]), 0xffe8e4de)
        y -= 18
    }
    cols := w > 48 ? (w-40)/8 : 1
    offset := max(0, int(d.caret)-cols+1)
    label(p, 12, h-22, ">", 0xff92e9ab)
    label(p, 28, h-22, line_text(d.input[offset:]), 0xfff7f7f7)
    ui_fill(p, 28+(int(d.caret)-offset)*8, h-6, 8, 1, 0xff92e9ab)
    ui_fill(p, 0, h-28, w, 1, 0xff514238)
}

// The HUD reserves this same clipped width beside the room title.
console_header :: proc(msg: ^Label) -> u32 {
    if drawer.open {
        put(msg,cfg.GAME_TITLE)
        put(msg,"  /  ")
        if room < cfg.ROOM_COUNT { put(msg,cfg.ROOM_LABEL[room]) }
        else { put(msg,string(room_name(room))) }
    } else if shadow_view!=0 {
        shadow_title(msg)
        return u32(min(f32(CONSOLE_W),max(1,session.width-24)))
    } else {
        if len(prompt) == 0 || hud == 0 { return 0 }
        put(msg,string(prompt))
    }
    msg.n = min(msg.n, len(msg.bytes)-1)
    desired := drawer.open ? CONSOLE_W : 24+8*msg.n
    return u32(min(f32(desired),CONSOLE_W,max(1,session.width-24)))
}

header_width :: proc() -> u32 {
    msg: Label
    return console_header(&msg)
}

draw_console :: proc(r: draw.Ring) -> bool {
    if session.using_screen || (!drawer.open && hud == 0) {
        drawer.dirty = true
        return true
    }
    title: Label
    width, height := console_header(&title), session.height
    d := &drawer
    if width == 0 { d.dirty = true; return true }
    w := int(width)
    h := int(min(d.open ? clamp(height*0.48, 80, CONSOLE_H) : 26, max(1, height-24)))
    if !d.open && shadow_view!=0 {
        d.dirty=true
        if shadow_view==6 { h=int(min(f32(CONSOLE_H),max(1,height-24))) }
    }
    if !d.created {
        if draw.create(r, surface(.Console), CONSOLE_W, CONSOLE_H) != .None { return false }
        d.created = true
    }
    src := draw.Source{0, 0, width, u32(h)}
    if d.dirty || d.w != w || d.h != h {
        p := Panel{ui_pixels[:w*h], w, h}
        paint_console(p, text(&title))
        if draw.upload(r, surface(.Console), src, p.pixels) != .None { return false }
        d.dirty, d.w, d.h = false, w, h
    }
    dst := draw.Rect{12, 12, width, u32(h)}
    if d.open { dst.x, dst.y = 0, 0 }
    return draw.composite(r, {surface(.Console), .Nearest, 1, src, dst, dst}) == .None
}
