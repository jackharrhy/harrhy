// The packaged editor moves precompiled cutters even without a live compiler.
// Only successful solves enter the gesture history and the per-room positions.
package simulation

import cfg "direct:cart/config"

Cut :: struct {
    room, id: u32,
    data: []f64,
}
CUT_SLOTS :: max(1, cfg.CUT_COUNT)
Cut_Positions :: [CUT_SLOTS]Vec
Cut_Move :: struct { slot: int, before, after: Vec }
Cut_Editor :: struct {
    items: [cfg.CUT_COUNT]Cut,
    room, revision, compiled, hits: u32,
    positions, proposed: Cut_Positions,
    steps: [64]Cut_Move,
    cursor, count, selected: int,
    eye, axis, start: Vec,
    dragging: bool,
    drag_x: f32,
    title: Label,
}
cutters: Cut_Editor

cut_caption :: proc(tail: string) {
    c := &cutters
    line := &c.title
    line.n = 0
    for cut, i in c.items {
        if cut.room == c.room && c.positions[i] != snapshot.saved[i] {
            put(line, "* ")
            break
        }
    }
    put(line, "Cut ")
    number(line, c.items[c.selected].id)
    put(line, "  ")
    for v in c.positions[c.selected] { put(line, " "); decimal(line, v) }
    put(line, "   ")
    put(line, tail)
    editor_prompt(terminate(line))
    drawer.dirty = true
}

cut_notice :: proc(message: string) {
    console_log(message)
    if editor().editing { cut_caption(message) }
}

cut_help :: proc() {
    if snapshot.mounted && cutters.room == snapshot.room {
        cut_caption("Drag  Tab next  Z/Y undo  S save  F2 play")
    } else {
        cut_caption("Drag  Tab next  Z/Y undo  S snapshot  F2 play")
    }
}

cut_open :: proc(slot: int) -> bool {
    c := &cutters
    cut := c.items[slot]
    if cut.room != c.room || session.using_screen { return false }
    editor_toggle(true)
    c.selected, c.dragging = slot, false
    p := cut.data
    for i in 0..<3 { c.eye[i] = f32(p[1+i]+p[4+i])*0.5 }
    if p[4]-p[1] > p[6]-p[3] {
        c.axis = {0,0,-1}
        c.eye.x += f32(p[4]-p[1])*0.5+3.5
    } else {
        c.axis = {1,0,0}
        c.eye.z += f32(p[6]-p[3])*0.5+3.5
    }
    cut_help()
    return true
}

edit_view :: proc(p: ^Vec, yaw, tilt: ^f32) {
    p^, yaw^, tilt^ = cutters.eye, cutters.axis.x != 0 ? 0 : HALF_PI, 0
}

cycle_cut :: proc(editing: bool) {
    c := &cutters
    n := len(c.items)
    for i in 0..<n {
        j := editing ? (c.selected+1+i)%n : n-1-i
        if c.items[j].room == c.room { cut_open(j); return }
    }
    console_log("No editable cutters in this room.")
}

record_cut :: proc(slot: int, before, after: Vec) {
    if before == after { return }
    c := &cutters
    if c.cursor == len(c.steps) { c.cursor = copy(c.steps[:], c.steps[1:]) }
    c.steps[c.cursor] = {slot, before, after}
    c.cursor += 1
    c.count = c.cursor
}

place_cut :: proc(slot: int, next: Vec, record: bool) -> bool {
    c := &cutters
    previous := c.positions[slot]
    if previous == next { return true }
    c.proposed = c.positions
    c.proposed[slot] = next
    if !publish_cuts() {
        console_log("Edit exceeds the room scratch offer. Kept previous geometry.")
        if editor().editing { cut_caption("Too large. Kept previous geometry.") }
        return false
    }
    if record { record_cut(slot, previous, next) }
    if editor().editing { cut_help() }
    return true
}

finish_cut :: proc() {
    c := &cutters
    if c.dragging { record_cut(c.selected, c.start, c.positions[c.selected]) }
    c.dragging = false
}

edit_end_drag :: proc() {
    finish_cut()
}

undo_cut :: proc(redo: bool) {
    finish_cut()
    c := &cutters
    i := redo ? c.cursor : c.cursor-1
    if i < 0 || i >= c.count { console_log("End of edit history."); return }
    step := c.steps[i]
    if place_cut(step.slot, redo ? step.after : step.before, false) {
        c.cursor += redo ? 1 : -1
        if editor().editing && c.selected != step.slot { cut_open(step.slot) }
    }
}

toggle_cut :: proc() {
    finish_cut()
    if editor().editing {
        editor_toggle(false)
        drawer.dirty = true
    } else { cycle_cut(false) }
}

edit_command :: proc(args: [^]cstring, n: u32) -> b32 {
    c := &cutters
    if cfg.CUT_COUNT == 0 || n == 0 { return false }
    cmd := string(args[0])
    id, d: f32
    if cmd == "edit" {
        if n == 1 { toggle_cut(); return true }
        finish_cut()
        if string(args[1]) == "stats" {
            msg: Label
            put(&msg, "revision ")
            number(&msg, c.revision)
            put(&msg, "   rebuilds ")
            number(&msg, c.compiled)
            put(&msg, "   cache hits ")
            number(&msg, c.hits)
            console_log(text(&msg))
            return true
        }
        if n != 2 || !parse_number(string(args[1]), &id) { return false }
        for cut, i in c.items {
            if cut.room == c.room && f32(cut.id) == id { return b32(cut_open(i)) }
        }
        console_log("Unknown cutter in this room.")
        return true
    }
    if cmd == "move" && n == 4 && parse_number(string(args[1]), &id) && parse_number(string(args[3]), &d) {
        finish_cut()
        for cut, i in c.items {
            if cut.room != c.room || f32(cut.id) != id { continue }
            delta, ok := axis_delta(string(args[2]), d)
            if !ok { return false }
            place_cut(i, c.positions[i]+delta, true)
            return true
        }
        return false
    }
    if n != 1 { return false }
    switch cmd {
    case "undo", "redo": undo_cut(cmd == "redo")
    case "save": finish_cut(); save_snapshot()
    case "restore", "loadedit":
        finish_cut()
        c.proposed = c.positions
        for cut, i in c.items {
            if cut.room == c.room { c.proposed[i] = cmd == "restore" ? Vec{} : snapshot.saved[i] }
        }
        if publish_cuts() {
            c.cursor, c.count = 0, 0
            if editor().editing { cut_caption("Restored. F2 play") }
        } else { console_log("Restore refused. Kept previous geometry.") }
    case: return false
    }
    return true
}

edit_input :: proc(e: ^Input_Event, screen_active, editing: b32) -> b32 {
    c := &cutters
    if cfg.CUT_COUNT == 0 { return false }
    key, state := e.u[0], e.u[1]
    if !editing { return false }
    i := c.selected
    if e.tag == .Pointer {
        if state == 1 && key & 1 != 0 {
            c.dragging, c.start, c.drag_x = true, c.positions[i], e.f[0]
        } else if state == 0 && c.dragging {
            place_cut(i, c.start+c.axis*((e.f[0]-c.drag_x)*10/max(editor().width,1)), false)
        } else if state == 2 || state == 4 { finish_cut() }
    } else if e.tag == .Key && state != 0 {
        if state == 1 && key == 41 && c.dragging {
            c.dragging = false
            place_cut(i, c.start, false)
            return true
        }
        finish_cut()
        if key >= 79 && key <= 82 {
            axis := key < 81 ? c.axis : Vec{0,1,0}
            place_cut(i, c.positions[i]+axis*(key == 79 || key == 82 ? 0.25 : -0.25), true)
        } else if state == 1 {
            switch key {
            case 41: toggle_cut()
            case 22: save_snapshot()
            case 43: cycle_cut(true)
            case 28, 29: undo_cut(key == 28)
            }
        }
    }
    return true
}
