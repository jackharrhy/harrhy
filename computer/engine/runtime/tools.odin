// A tool builds one candidate in borrowed storage. The document writer
// validates it before recording a history entry or changing the selection.
package simulation

import kv "computer:kv3"

terrain_tool :: proc() -> bool { return matches_name(studio.tool, "t_", true) }

studio_tool :: proc(name: string) {
    studio.count, studio.mode, studio.tool = 0, .None, name
    switch name {
    case "place":
        if studio.shape == "spawn_player" { notice("Click floor to add start. R turns, Shift+R turns 45 degrees.") }
    case "draw": notice("Click footprint, Enter extrudes, +/- height")
    case "clip": notice("Click two points, F mode, Enter cuts")
    case "vertex": notice("Drag point. I insert, Del remove")
    case: notice(terrain_tool() ? "Drag to sculpt. +/- radius" : "")
    }
}

shape_mode :: proc(name: string) {
    obj := item_value(doc.selected)
    a, b: Vec
    valid := obj != nil && object_box(obj, &a, &b)
    if name == "draw" {
        studio.plane = valid ? b.y : 0
    } else {
        if !valid { notice("Select a brush first."); return }
        studio.plane = a.y
    }
    studio_tool(name)
    if name == "vertex" && control_points(obj) == nil { shape_request(6, a, b) }
}

put_point :: proc(out: ^kv.Buffer, p: Vec) {
    kv.vector(out, f64(p.x), f64(p.y), f64(p.z))
}

set_buffer :: proc(key: string, out: ^kv.Buffer) -> b32 {
    return b32(!out.overflow && set_field(key, kv.written(out)))
}

place_item :: proc(shape: string, pos: Vec) -> b32 {
    v := editor()
    at, size := pos, studio.size
    kind := shape
    out := kv.buffer(scratch())
    switch {
    case shape == "terrain" || matches_name(shape, "t_new", true):
        size, kind = {12,1,12}, "terrain"
        kv.append(&out, "cell_size = 0.5 base_y = ")
        kv.coordinate(&out, f64(at.y-0.5))
        if shape == "t_new_hills" {
            kv.append(&out, " amplitude = 2 frequency = 0.14 seed = 1337")
        } else if shape == "t_new_bowl" {
            kv.append(&out, " sculpts = [{ pos = ")
            put_point(&out, at)
            kv.append(&out, " mode = \"add\" strength = -2 radius = 5 falloff = 4 }]")
        }
    case shape == "surf_curve":
        dir := studio_forward()
        dir.y = 0
        kv.append(&out, "pts = [")
        put_point(&out, at)
        kv.append(&out, ", ")
        put_point(&out, at+normal(dir)*12)
        kv.append(&out, "] profile = \"v_ramp\" width = 8 height = 4 angle = 48 segs = 20 mat = \"")
        kv.append(&out, studio.mat)
        kv.append(&out, "\"")
    case matches_name(shape, "spawn_", true):
        kind = "spawn"
        kv.append(&out, "role = \"")
        kv.append(&out, shape[6:])
        kv.append(&out, "\" yaw = ")
        kv.coordinate(&out, f64(studio.rotation))
    case shape == "light":
        kv.append(&out, "color = color(1,0.86,0.7,1) energy = 2 range = 8")
    case shape == "portal":
        kv.append(&out, "target_map = \"")
        kv.append(&out, string(v.first_room))
        kv.append(&out, "\" dir = \"+z\" double_sided = true")
    case matches_name(shape, "device_", true):
        kind = "device"
        preset := device_preset(shape)
        if preset == "" { return false }
        kv.append(&out,"device = ")
        kv.quote(&out,preset)
    case matches_name(shape, "ent_", true):
        kind = "ent"
        kv.append(&out, "entity_def = \"")
        kv.append(&out, shape[4:])
        kv.append(&out, "\"")
        switch shape {
        case "ent_func_door", "ent_func_glass":
            kv.append(&out, " brushes = [{kind = \"box\" min = vec3(-0.5,-0.5,-0.1) max = vec3(0.5,1.5,0.1) mat = \"steel\"}]")
        case "ent_posix_bay": kv.append(&out, " params = { cartridge = \"doom\" }")
        case "ent_path_follower": kv.append(&out, " params = { path_id = \"\" speed = 12 }")
        }
    case:
        kv.append(&out, "mat = \"")
        kv.append(&out, studio.mat)
        kv.append(&out, "\"")
        switch shape {
        case "text": kv.append(&out, " text = \"Computer\"")
        case "ramp", "stairs": kv.append(&out, " dir = \"-z\" steps = 6")
        case "cylinder", "sphere", "cone": kv.append(&out, " segs = 16")
        }
    }
    if studio.rotation != 0 && kind != "spawn" && kind != "ent" && kind != "terrain" && kind != "surf_curve" {
        kv.append(&out, " rot = ")
        put_point(&out, {0,studio.rotation,0})
    }
    return b32(create_item(kind, at, size, &out))
}

// Older maps store quarter turns from +Z. Explicit yaw is in degrees from -Z.
spawn_degrees :: proc(obj: ^kv.Value) -> f32 {
    if yaw := kv.get(obj,"yaw"); yaw != nil { return f32(kv.number(yaw)) }
    return 180+90*f32(kv.number(kv.get(obj,"dir")))
}

rotate_item :: proc(degrees: f32) -> b32 {
    obj := item_value(doc.selected)
    if obj == nil { return false }
    out := kv.buffer(scratch())
    if kind_of(obj) == "spawn" {
        kv.coordinate(&out, f64(spawn_degrees(obj)+degrees))
        return set_buffer("yaw", &out)
    }
    verts := kv.get(obj,"verts")
    points := verts != nil ? verts : kv.get(obj,"pts")
    if points != nil {
        a,b: Vec
        if !object_box(obj, &a, &b) { return false }
        center := a+(b-a)*0.5
        angle := degrees*PI/180
        s, c := sine(angle), sine(angle+HALF_PI)
        kv.append(&out, "[")
        for it := points.items; it != nil; it = it.next {
            p := kv.point(it.value, center)-center
            put_point(&out, center+Vec{p.x*c+p.z*s, p.y, p.z*c-p.x*s})
            if it.next != nil { kv.append(&out, ", ") }
        }
        kv.append(&out, "]")
        return set_buffer(verts != nil ? "verts" : "pts", &out)
    }
    rotation := rotation_of(obj)
    rotation.y += degrees
    put_point(&out, rotation)
    return set_buffer("rot", &out)
}

shape_commit :: proc() {
    switch studio.tool {
    case "clip":
        if studio.count < 2 { notice("Pick two points for a cut."); return }
        shape_request(3+studio.clip, studio.points[0], studio.points[1])
    case "draw":
        if studio.count < 3 { notice("Pick at least three points."); return }
        out := kv.buffer(scratch())
        kv.append(&out, "verts = [")
        p: Vec
        for layer in 0..<2 {
            for point, i in studio.points[:studio.count] {
                p = point
                p.y += f32(layer)*studio.rise
                if i != 0 || layer != 0 { kv.append(&out, ", ") }
                put_point(&out, p)
            }
        }
        kv.append(&out, "] mat = \"")
        kv.append(&out, studio.mat)
        kv.append(&out, "\"")
        create_item("convex", p, studio.size, &out)
    }
    studio_tool("move")
}

point_edit :: proc(op: int) {
    v := editor()
    obj := item_value(doc.selected)
    points := control_points(obj)
    if points == nil { return }
    path := kv.get(obj, "pts") != nil
    if op != 0 && !path && kind_of(obj) != "convex" {
        notice("Indexed mesh. Drag vertices instead.")
        return
    }
    if op < 0 && points.count <= (path ? 2 : 4) { return }
    picked := op != 0 ? point_pick(&v) : studio.vertex
    if picked <= 0 || picked > int(points.count) { return }
    out := kv.buffer(scratch())
    kv.append(&out, "[")
    index, first := 0, true
    for it := points.items; it != nil; it = it.next {
        index += 1
        if index == picked && op < 0 { continue }
        if !first { kv.append(&out, ", ") }
        first = false
        p := kv.point(it.value)
        if index == picked && op == 0 {
            put_point(&out, p+studio.drag)
        } else {
            kv.append(&out, string(doc.source[it.begin:it.end]))
        }
        if index == picked && op > 0 {
            q := it.next == nil ? p+studio.axis*(studio.grid*2) : kv.point(it.next.value, p)
            kv.append(&out, ", ")
            put_point(&out, p+(q-p)*0.5)
        }
    }
    kv.append(&out, "]")
    studio.vertex = 0
    set_buffer(path ? "pts" : "verts", &out)
}

tool_point :: proc(v: ^Editor_State) {
    p: Vec
    if terrain_tool() {
        g, hit := terrain_point(v)
        if g == nil || find_item(g.id) == nil {
            if studio.count == 0 { notice("Aim at terrain.") }
            return
        }
        doc.selected, p = g.id, hit
        if studio.count > 0 {
            if studio.tool == "t_flatten" { p.y = studio.points[0].y }
            if length(studio.points[studio.count-1]-p) < studio.radius*0.2 { return }
        }
    } else {
        p = on_plane(v)
        if studio.tool == "clip" && studio.count == 2 { studio.count = 0 }
    }
    if studio.count < len(studio.points) {
        studio.points[studio.count] = p
        studio.count += 1
    }
    studio.refresh = true
}

commit_span :: proc(out: ^kv.Buffer, tail: u32) {
    if tail > doc.size { return }
    kv.append(out, string(doc.source[tail:doc.size]))
    stage(out, doc.selected)
}

sculpt_commit :: proc() {
    it := find_item(doc.selected)
    if studio.count == 0 || it == nil { return }
    f := kv.field(it.value, "sculpts")
    if f != nil && f.value.kind != .Array { return }
    at := (f == nil ? it.end : f.end)-1
    if at >= doc.size { return }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:at]))
    if f == nil { kv.append(&out, " sculpts = [") }
    for p in studio.points[:studio.count] {
        kv.append(&out, " { pos = ")
        put_point(&out, p)
        kv.append(&out, " radius = ")
        kv.coordinate(&out, f64(studio.radius))
        kv.append(&out, " falloff = ")
        kv.coordinate(&out, f64(studio.radius)*0.5)
        switch studio.tool {
        case "t_smooth": kv.append(&out, " mode = \"smooth\" strength = 0.8 }")
        case "t_flatten": kv.append(&out, " mode = \"flatten\" strength = 1 }")
        case "t_lower": kv.append(&out, " mode = \"add\" strength = -0.4 }")
        case: kv.append(&out, " mode = \"add\" strength = 0.4 }")
        }
    }
    if f == nil { kv.append(&out, "]") }
    studio.count = 0
    commit_span(&out, at)
}

// Promote a face material to a dictionary without losing its original token.
paint_face :: proc(side_name: string, color: bool) {
    it := find_item(doc.selected)
    if it == nil || len(side_name) == 0 { return }
    faces := kv.field(it.value, "faces")
    if faces != nil && faces.value.kind != .Object { return }
    side := faces == nil ? nil : kv.field(faces.value, side_name)
    dict := side != nil && side.value.kind == .Object
    value := dict ? kv.field(side.value, color ? "color" : "mat") : side
    at := (side != nil ? side.end : (faces != nil ? faces.end : it.end))-1
    tail := at
    if value != nil { at, tail = value.begin, value.end }
    if at > tail || tail > doc.size { return }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:at]))
    if faces == nil { kv.append(&out, " faces = {") }
    if side == nil {
        kv.append(&out, " \"")
        kv.append(&out, side_name)
        kv.append(&out, "\" = ")
    }
    if color && !dict {
        kv.append(&out, "{")
        if side != nil {
            kv.append(&out, " mat = ")
            kv.append(&out, string(doc.source[at:tail]))
        }
    }
    if (dict && value == nil) || (color && !dict) { kv.append(&out, color ? " color = " : " mat = ") }
    if color {
        kv.append(&out, studio.color)
    } else {
        kv.append(&out, "\"")
        kv.append(&out, studio.mat)
        kv.append(&out, "\"")
    }
    if color && !dict { kv.append(&out, " }") }
    if faces == nil { kv.append(&out, " }") }
    commit_span(&out, tail)
}

paint_vertex :: proc(pick: Pick) {
    it := find_item(pick.id)
    if it == nil { return }
    p, _, ok := paint_target(pick)
    if !ok { return }
    marks := kv.field(it.value, "vpaint")
    if marks != nil && marks.value.kind != .Array { return }
    at := (marks != nil ? marks.end : it.end)-1
    tail := at
    if marks != nil {
        for mark := marks.value.items; mark != nil; mark = mark.next {
            q := kv.point(kv.get(mark.value, "p"), {-1,-1,-1})
            if length(p-q) < 0.035 {
                at, tail = mark.begin, mark.end
                break
            }
        }
    }
    if at > tail || tail > doc.size { return }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:at]))
    if marks == nil { kv.append(&out, " vpaint = [") }
    kv.append(&out, at == tail ? " { p = " : "{ p = ")
    put_point(&out, p)
    kv.append(&out, " r = ")
    kv.coordinate(&out, paint_radii[studio.falloff])
    kv.append(&out, " c = ")
    kv.append(&out, studio.color)
    kv.append(&out, " }")
    if marks == nil { kv.append(&out, "]") }
    commit_span(&out, tail)
}
