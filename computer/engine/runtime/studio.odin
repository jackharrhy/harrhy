// The editor owns interaction. Only the document writer publishes a revision.
package simulation

import kv "computer:kv3"

Editor_State :: struct {
    first_room: cstring,
    keys: ^[256]u8,
    looking: ^b32,
    editing: b32,
    width, height, focal, sensitivity, heading: f32,
    eye: Vec,
}

Drag :: enum i32 { None, Move, Resize, Vertex, Sculpt }
Studio :: struct {
    eye, axis, ghost, drag, size: Vec,
    points: [128]Vec,
    count: int,
    vertex: int,
    clip: u32,
    radius, rise, plane, rotation: f32,
    yaw, tilt, x, y, grid, start_x, start_y: f32,
    mode: Drag,
    look, refresh, per_face, blocked: bool,
    scope, falloff: int,
    // These names borrow literals or entries in the persistent tool catalog.
    tool, shape, mat, color: string,
    title, notice, shape_name: Label,
}
studio: Studio
paint_radii := [?]f64{0, 0.22, 0.38, 0.58, 0.8}

editor :: proc() -> (v: Editor_State) {
    s := &session
    return {room_name(0), &s.keys, &s.looking, s.editing, s.width, s.height,
            focal(), lens.sensitivity, s.heading, player_eye()}
}

editor_prompt :: proc(s: cstring) { prompt = s }

editor_toggle :: proc(on: b32) {
    release_input()
    session.editing, pointer_buttons, prompt = on, 0, ""
}

item_value :: proc(id: u32) -> ^kv.Value {
    it := find_item(id)
    return it == nil ? nil : it.value
}

kind_of :: proc(obj: ^kv.Value) -> string { return kv.text(kv.get(obj, "kind")) }
item_id :: proc(obj: ^kv.Value) -> u32 { return kv.unsigned(kv.get(obj, "id")) }
rotation_of :: proc(obj: ^kv.Value) -> Vec { return kv.point(kv.get(obj, "rot")) }

caption :: proc() {
    v := editor()
    s := &studio.title
    s.n = 0
    if unsaved() || doc.pending != .Idle { put(s, "* ") }
    put(s, studio.tool)
    switch studio.tool {
    case "color":
        put(s, studio.scope == 2 ? " vertex" : (studio.scope == 1 ? " face" : " object"))
        if studio.scope == 2 {
            put(s, " radius ")
            decimal(s, f32(paint_radii[studio.falloff]))
        }
    case "place":
        put(s, " ")
        put(s, studio.shape)
        if placing_start() { put(s, studio.blocked ? "  need clear floor" : "  R turn") }
    case:
        if obj := item_value(doc.selected); obj != nil {
            kind := kind_of(obj)
            put(s, "  ")
            put(s, kind[:min(len(kind), 23)])
            put(s, " \x23")
            number(s, doc.selected)
        }
    }
    put(s, "  ")
    if studio.notice.n != 0 {
        put(s, text(&studio.notice))
    } else if busy() {
        put(s, doc.pending != .Idle ? "Updating..." : "Saving...")
    } else {
        decimal(s, studio.grid)
        put(s, "m  Hold Q for tools  RMB actions  Shift+E play")
    }
    if v.editing { editor_prompt(terminate(s)) }
    studio.refresh, drawer.dirty = true, true
}

notice :: proc(s: string) {
    studio.notice.n = 0
    put(&studio.notice, s)
    if len(s) != 0 { console_log(s) }
    caption()
}

studio_reset :: proc() {
    v := editor()
    studio = {
        grid=0.5, radius=2, rise=1, eye=v.eye, yaw=v.heading, tilt=-0.23,
        x=v.width*0.5, y=v.height*0.5, axis={1,0,0}, size={1,1,1},
        tool="move", shape="box", mat=line_text(catalog.library[0][:]),
        color="color(0.82, 0.39, 0.27, 1)",
    }
    inspector = {}
    editor_prompt("")
    wheel_close()
}

toggle_editor :: proc(on: bool) {
    v := editor()
    editor_toggle(b32(on))
    inspector.open = false
    studio.count, studio.mode, studio.look = 0, .None, false
    wheel_close()
    if on {
        studio.eye, studio.yaw, studio.tilt = v.eye, v.heading, session.pitch
        studio.x, studio.y = v.width*0.5, v.height*0.5
        notice("")
    } else { drawer.dirty = true }
}

focus_item :: proc(id: u32) {
    obj := item_value(id)
    if obj == nil { notice("Unknown object."); return }
    v := editor()
    if !v.editing { toggle_editor(true) }
    doc.selected = id
    lo, hi: Vec
    if object_box(obj, &lo, &hi) {
        size := hi-lo
        wide := size.x > size.z
        studio.axis = wide ? Vec{0,0,-1} : Vec{1,0,0}
        studio.yaw, studio.tilt = wide ? HALF_PI : 0, 0
        depth := wide ? size.x : size.z
        studio.eye = lo+size*0.5 + studio_forward()*(-3.5-depth*0.5)
    }
    notice("")
}

next_object :: proc(cutter: bool) {
    first, found := u32(0), false
    for it := doc.list.items; it != nil; it = it.next {
        if cutter && kv.text(kv.get(it.value, "csg")) != "sub" { continue }
        id := item_id(it.value)
        if first == 0 { first = id }
        if found || (cutter && id > first) { focus_item(id); return }
        if id == doc.selected { found = true }
    }
    if first != 0 { focus_item(first) } else { toggle_editor(true) }
}

axis_delta :: proc(axis: string, x: f32) -> (Vec, bool) {
    switch axis {
    case "x": return {x,0,0}, true
    case "y": return {0,x,0}, true
    case "z": return {0,0,x}, true
    }
    return {}, false
}

studio_command :: proc(args: [^]cstring, n: u32) -> b32 {
    v := editor()
    cmd := string(args[0])
    if cmd == "save" { doc.saving = true; return true }
    if busy() { notice("Waiting for the current edit."); return true }
    x, y, z: f32
    switch cmd {
    case "edit":
        if n == 1 {
            toggle_editor(!bool(v.editing))
        } else if string(args[1]) == "stats" {
            msg: Label
            put(&msg, "revision ")
            number(&msg, doc.history.revision)
            put(&msg, "  objects ")
            number(&msg, doc.list.count)
            console_log(text(&msg))
        } else if parse_number(string(args[1]), &x) && x > 0 {
            focus_item(u32(x))
        } else { return false }
        return true
    case "undo", "redo":
        return b32(doc_undo(cmd == "redo"))
    case "restore", "loadedit":
        doc.recall = cmd == "restore" ? .Original : .Saved
        return true
    case "create":
        if n != 5 || !parse_number(string(args[2]), &x) || !parse_number(string(args[3]), &y) ||
           !parse_number(string(args[4]), &z) { return false }
        return place_item(string(args[1]), {x,y,z})
    }
    if n > 1 && (!parse_number(string(args[1]), &x) || x < 1) { return false }
    id := n > 1 ? u32(x) : doc.selected
    switch cmd {
    case "unpack":
        it := find_item(id)
        if it==nil || kind_of(it.value)!="gen" || len(doc.draft)-len(source())<8 { return false }
        doc.selected = id
        copy(doc.draft,"FBU1")
        put_word(raw_data(doc.draft),4,id)
        copy(doc.draft[8:],source())
        doc.used,doc.cursor,doc.pending = doc.size+8,0,.Shape
        return true
    case "bake", "fuse":
        doc.selected = id
        return b32(shape_request(cmd == "bake" ? 1 : 2, studio.eye, studio.eye))
    case "duplicate": return b32(transform_item(id, {studio.grid,0,0}, .Copy))
    case "delete": return b32(remove_item(id))
    case "rotate":
        if n != 3 || !parse_number(string(args[2]), &y) { return false }
        doc.selected = id
        return rotate_item(y)
    case "set":
        if n == 4 { return b32(modify_field(id, string(args[2]), string(args[3]), true)) }
    case "size", "move":
        if n != 4 || !parse_number(string(args[3]), &x) { return false }
        delta, ok := axis_delta(string(args[2]), x)
        if !ok { return false }
        return b32(transform_item(id, delta, cmd == "size" ? .Resize : .Move))
    }
    return false
}

studio_view :: proc(p: ^Vec, yaw, tilt: ^f32) {
    p^, yaw^, tilt^ = studio.eye, studio.yaw, studio.tilt
}

studio_cancel_drag :: proc() { studio.mode = .None }

begin_drag :: proc(mode: Drag) {
    studio.mode = mode
    studio.start_x, studio.start_y = studio.x, studio.y
    studio.drag = {}
}

studio_click :: proc(v: ^Editor_State) {
    switch studio.tool {
    case "draw", "clip":
        tool_point(v)
        return
    case "vertex":
        studio.vertex = point_pick(v)
        begin_drag(studio.vertex != 0 ? .Vertex : .None)
        return
    case "place":
        if placing_start() {
            p, valid := start_under_cursor(v)
            if !valid { notice("Choose a walkable spot with headroom."); return }
            place_item(studio.shape,p)
        } else { place_item(studio.shape, pick_item(v, true).at) }
        return
    }
    if terrain_tool() {
        studio.count = 0
        tool_point(v)
        studio.mode = .Sculpt
        return
    }
    pick := pick_item(v, false)
    doc.selected = pick.id
    notice("")
    if pick.id == 0 { return }
    shifted := v.keys[225] != 0 || v.keys[229] != 0
    switch studio.tool {
    case "delete": remove_item(pick.id)
    case "paint":
        if studio.per_face || shifted {
            paint_face(pick.side, false)
        } else {
            modify_field(pick.id, "mat", studio.mat, true)
        }
    case "color":
        if studio.scope == 2 {
            paint_vertex(pick)
        } else if studio.scope != 0 || shifted {
            paint_face(pick.side, true)
        } else {
            set_field("color", studio.color)
        }
    case:
        doc.approved = false
        begin_drag(studio.tool == "resize" ? .Resize : .Move)
    }
}

studio_pointer :: proc(v: ^Editor_State, e: ^Input_Event) {
    buttons, state := e.u[0], e.u[1]
    if studio.mode != .None && studio.mode != .Sculpt && (state == 0 || state == 2) {
        x := (studio.x-studio.start_x)*10/max(1, v.width)
        y := (studio.start_y-studio.y)*8/max(1, v.height)
        studio.drag = snapped(studio.axis*x + Vec{0,y,0})
    }
    switch state {
    case 0:
        if studio.look {
            studio.yaw = wrap(studio.yaw-e.f[2]*v.sensitivity)
            studio.tilt = clamp(studio.tilt-e.f[3]*v.sensitivity, -1.53, 1.53)
        } else if studio.mode == .Sculpt { tool_point(v) }
    case 1:
        if buttons & 4 != 0 { studio.look, v.looking^ = true, true }
        else if buttons & 1 != 0 { studio_click(v) }
    case 2, 4:
        if state == 2 {
            switch studio.mode {
            case .Sculpt: sculpt_commit()
            case .Vertex:
                if length(studio.drag) > 0 { point_edit(0) }
            case .Move, .Resize:
                if length(studio.drag) > 0 { end_drag(studio.drag, studio.mode == .Resize ? .Resize : .Move) }
            case .None:
            }
        }
        studio.mode, studio.look, v.looking^ = .None, false, false
    case 3: studio.eye += mouse_ray(v)*(e.f[5]*-0.04)
    }
    studio.refresh = true
}

nudge :: proc(id, key: u32, shifted: bool) {
    axis := studio_forward()
    if axis.x*axis.x > axis.z*axis.z { axis = {axis.x > 0 ? 1 : -1,0,0} }
    else { axis = {0,0,axis.z > 0 ? 1 : -1} }
    if key < 81 { axis = {-axis.z,0,axis.x} } else if shifted { axis = {0,1,0} }
    axis *= (key == 79 || key == 82) ? studio.grid : -studio.grid
    transform_item(id, axis, studio.tool == "resize" ? .Resize : .Move)
}

adjust_tool :: proc(key: u32) {
    step := key == 45 || key == 47 ? -1 : 1
    delta := f32(step)*studio.grid
    if terrain_tool() {
        studio.radius = clamp(studio.radius+delta, 0.25, 64)
    } else if key >= 47 && studio.tool == "color" {
        studio.falloff = clamp(studio.falloff+step, 0, len(paint_radii)-1)
        notice("Tab scope  [ ] radius")
    } else if key >= 47 {
        studio.grid = clamp(studio.grid*(key == 47 ? 0.5 : 2), 0.0625, 2)
        notice("")
    } else if studio.tool == "draw" {
        studio.rise = clamp(studio.rise+delta, studio.grid, 64)
    } else {
        size := clamp(studio.size.x+delta, studio.grid, 64)
        studio.size = {size,size,size}
    }
    studio.refresh = true
}

// USB HID page 7. Only arrows repeat. The wheel and inspector have priority.
studio_key :: proc(v: ^Editor_State, key, state, mods: u32) {
    cmd, shifted := mods & 10 != 0, mods & 1 != 0
    if key < len(v.keys) { v.keys[key] = u8(state != 0) }
    if state == 0 || studio.look { return }
    if key >= 79 && key <= 82 { nudge(doc.selected, key, shifted); return }
    if state != 1 { return }
    switch key {
    case 41:
        if studio.mode != .None { studio.mode, studio.refresh = .None, true }
        else if studio.tool != "move" { studio_tool("move") }
        else { toggle_editor(false) }
    case 43:
        switch studio.tool {
        case "color":
            studio.scope = (studio.scope+1)%3
            notice("Tab scope  [ ] radius")
        case "paint":
            studio.per_face = !studio.per_face
            notice(studio.per_face ? "Paint one face" : "Paint entire brush")
        case: next_object(false)
        }
    case 23:
        inspect_open("text")
        inspector.opener = key
    case 28, 29:
        if cmd { doc_undo(key == 28 || shifted) }
        else if key == 29 { studio.axis = {0,0,1}; notice("Z axis") }
    case 7:
        if cmd { transform_item(doc.selected, {studio.grid,0,0}, .Copy) }
    case 12:
        if studio.tool == "vertex" { point_edit(1) }
        else { inspect_open("name"); inspector.opener = key }
    case 25: shape_mode("vertex")
    case 5: shape_mode("draw")
    case 6:
        if !cmd { shape_mode("clip") }
        else { studio.axis = {0,0,1}; notice("Z axis") }
    case 40: shape_commit()
    case 27:
        if cmd && shifted { shape_request(1, studio.eye, studio.eye) }
        else { studio.axis = {1,0,0}; notice("X axis") }
    case 9:
        if studio.tool == "clip" {
            studio.clip = (studio.clip+1)%3
            notice(studio.clip == 0 ? "split" : (studio.clip == 1 ? "front" : "back"))
        } else { focus_item(doc.selected) }
    case 42, 76:
        if studio.tool == "vertex" { point_edit(-1) }
        else if studio.count > 0 { studio.count -= 1; studio.refresh = true }
        else { remove_item(doc.selected) }
    case 45, 46, 47, 48: adjust_tool(key)
    case 21:
        degrees := shifted ? f32(45) : f32(90)
        if studio.tool == "place" {
            studio.refresh = true
            studio.rotation += degrees
            if studio.rotation >= 360 { studio.rotation -= 360 }
        } else { rotate_item(degrees) }
    }
}

studio_input :: proc(e: ^Input_Event, screen_active: b32) -> b32 {
    key, state, mods := e.u[0], e.u[1], e.u[2]
    v := editor()
    if e.tag == .Key && state == 1 && !screen_active {
        if (key == 8 && mods & 1 != 0) {
            if v.editing { toggle_editor(false) }
            else { toggle_editor(true) }
            return true
        }
        if key == 22 && mods & 10 != 0 {
            if studio.mode != .None { notice("Release the drag before saving.") }
            else { doc.saving = true }
            return true
        }
    }
    if !v.editing { return false }
    if e.tag == .Pointer { studio.x, studio.y = e.f[0], e.f[1] }
    if busy() {
        if e.tag == .Key && key < len(v.keys) && state == 0 { v.keys[key] = 0 }
        return true
    }
    if studio.mode != .None {
        if e.tag == .Key && state != 0 && key != 41 { return true }
        if e.tag == .Pointer && state == 1 { return true }
    }
    if wheel_input(&v, e) { return true }
    if e.tag == .Pointer { studio_pointer(&v, e) }
    if e.tag == .Key { studio_key(&v, key, state, mods) }
    return true
}
