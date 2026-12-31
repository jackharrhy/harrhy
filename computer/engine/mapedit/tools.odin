package mapedit

import "core:math/linalg"
import kv "computer:kv3"

put_point :: proc(out: ^kv.Buffer, p: Vec) {
    kv.vector(out, f64(p.x), f64(p.y), f64(p.z))
}

set_buffer :: proc(doc: ^Source, key: string, out: ^kv.Buffer) -> Candidate {
    if out.overflow { return {} }
    return set_field(doc,key,kv.written(out))
}

Placement :: struct {
    shape, mat, first_room, device: string,
    pos, size, direction: Vec,
    rotation: f32,
}

place :: proc(doc: ^Source, spec: Placement) -> Candidate {
    shape,at,size := spec.shape,spec.pos,spec.size
    kind := shape
    out := kv.buffer(doc.work)
    switch {
    case shape == "terrain" || (len(shape)>=5 && shape[:5]=="t_new"):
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
        dir := spec.direction
        dir.y = 0
        kv.append(&out, "pts = [")
        put_point(&out, at)
        kv.append(&out, ", ")
        put_point(&out, at+dir*12)
        kv.append(&out, "] profile = \"v_ramp\" width = 8 height = 4 angle = 48 segs = 20 mat = \"")
        kv.append(&out, spec.mat)
        kv.append(&out, "\"")
    case (len(shape)>=6 && shape[:6]=="spawn_"):
        kind = "spawn"
        kv.append(&out, "role = \"")
        kv.append(&out, shape[6:])
        kv.append(&out, "\" yaw = ")
        kv.coordinate(&out, f64(spec.rotation))
    case shape == "light":
        kv.append(&out, "color = color(1,0.86,0.7,1) energy = 2 range = 8")
    case shape == "portal":
        kv.append(&out, "target_map = \"")
        kv.append(&out, spec.first_room)
        kv.append(&out, "\" dir = \"+z\" double_sided = true")
    case (len(shape)>=7 && shape[:7]=="device_"):
        kind = "device"
        preset := spec.device
        if preset == "" { return {} }
        kv.append(&out,"device = ")
        kv.quote(&out,preset)
    case (len(shape)>=4 && shape[:4]=="ent_"):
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
        kv.append(&out, spec.mat)
        kv.append(&out, "\"")
        switch shape {
        case "text": kv.append(&out, " text = \"Computer\"")
        case "ramp", "stairs": kv.append(&out, " dir = \"-z\" steps = 6")
        case "cylinder", "sphere", "cone": kv.append(&out, " segs = 16")
        }
    }
    if spec.rotation != 0 && kind != "spawn" && kind != "ent" && kind != "terrain" && kind != "surf_curve" {
        kv.append(&out, " rot = ")
        put_point(&out, {0,spec.rotation,0})
    }
    return create_item(doc,kind,at,size,&out)
}

rotate :: proc(doc:^Source,degrees,s,c:f32) -> Candidate {
    b:=find(doc.index,doc.selected)
    if b==nil { return {} }
    out:=kv.buffer(doc.work)
    if b.kind=="spawn" {
        kv.coordinate(&out,f64(b.yaw+degrees))
        return set_buffer(doc,"yaw",&out)
    }
    if len(b.points)>0 {
        center:=b.lo+(b.hi-b.lo)*0.5
        kv.append(&out,"[")
        for point,i in b.points {
            if i!=0 { kv.append(&out,", ") }
            p:=point-center
            put_point(&out,center+Vec{p.x*c+p.z*s,p.y,p.z*c-p.x*s})
        }
        kv.append(&out,"]")
        return set_buffer(doc,"pts" if b.path else "verts",&out)
    }
    rotation:=b.rot
    rotation.y+=degrees
    put_point(&out,rotation)
    return set_buffer(doc,"rot",&out)
}

extrude :: proc(doc:^Source,points:[]Vec,rise:f32,mat:string)->Candidate {
    out:=kv.buffer(doc.work)
    kv.append(&out,"verts = [")
    for layer in 0..<2 {
        for point,i in points {
            p:=point
            p.y+=f32(layer)*rise
            if i!=0 || layer!=0 { kv.append(&out,", ") }
            put_point(&out,p)
        }
    }
    kv.append(&out,"] mat = ")
    kv.quote(&out,mat)
    return create_item(doc,"convex",{},{},&out)
}

point :: proc(doc:^Source,picked,op:int,drag,extension:Vec)->Candidate {
    obj:=item_value(doc,doc.selected)
    points:=control_points(obj)
    if points==nil || picked<=0 || picked>int(points.count) { return {} }
    path:=kv.get(obj,"pts")!=nil
    out := kv.buffer(doc.work)
    kv.append(&out, "[")
    index, first := 0, true
    for it := points.items; it != nil; it = it.next {
        index += 1
        if index == picked && op < 0 { continue }
        if !first { kv.append(&out, ", ") }
        first = false
        p := kv.point(it.value)
        if index == picked && op == 0 {
            put_point(&out, p+drag)
        } else {
            kv.append(&out, string(doc.source[it.begin:it.end]))
        }
        if index == picked && op > 0 {
            q := it.next == nil ? p+extension : kv.point(it.next.value, p)
            kv.append(&out, ", ")
            put_point(&out, p+(q-p)*0.5)
        }
    }
    kv.append(&out, "]")
    return set_buffer(doc,path ? "pts" : "verts", &out)
}

commit_span :: proc(doc:^Source, out: ^kv.Buffer, tail: u32) -> Candidate {
    if tail > doc.size { return {} }
    kv.append(out, string(doc.source[tail:doc.size]))
    return candidate(out, doc.selected)
}

sculpt :: proc(doc:^Source, points:[]Vec,radius:f32,tool:string) -> Candidate {
    it := find_item(doc,doc.selected)
    if len(points)==0 || it == nil { return {} }
    f := kv.field(it.value, "sculpts")
    if f != nil && f.value.kind != .Array { return {} }
    at := (f == nil ? it.end : f.end)-1
    if at >= doc.size { return {} }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:at]))
    if f == nil { kv.append(&out, " sculpts = [") }
    for p in points {
        kv.append(&out, " { pos = ")
        put_point(&out, p)
        kv.append(&out, " radius = ")
        kv.coordinate(&out, f64(radius))
        kv.append(&out, " falloff = ")
        kv.coordinate(&out, f64(radius)*0.5)
        switch tool {
        case "t_smooth": kv.append(&out, " mode = \"smooth\" strength = 0.8 }")
        case "t_flatten": kv.append(&out, " mode = \"flatten\" strength = 1 }")
        case "t_lower": kv.append(&out, " mode = \"add\" strength = -0.4 }")
        case: kv.append(&out, " mode = \"add\" strength = 0.4 }")
        }
    }
    if f == nil { kv.append(&out, "]") }
    return commit_span(doc,&out, at)
}

// Promote a face material to a dictionary without losing its original token.
paint_face :: proc(doc:^Source,side_name: string, color: bool, ink,mat:string) -> Candidate {
    it := find_item(doc,doc.selected)
    if it == nil || len(side_name) == 0 { return {} }
    faces := kv.field(it.value, "faces")
    if faces != nil && faces.value.kind != .Object { return {} }
    side := faces == nil ? nil : kv.field(faces.value, side_name)
    dict := side != nil && side.value.kind == .Object
    value := dict ? kv.field(side.value, color ? "color" : "mat") : side
    at := (side != nil ? side.end : (faces != nil ? faces.end : it.end))-1
    tail := at
    if value != nil { at, tail = value.begin, value.end }
    if at > tail || tail > doc.size { return {} }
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
        kv.append(&out, ink)
    } else {
        kv.append(&out, "\"")
        kv.append(&out, mat)
        kv.append(&out, "\"")
    }
    if color && !dict { kv.append(&out, " }") }
    if faces == nil { kv.append(&out, " }") }
    return commit_span(doc,&out, tail)
}

paint_vertex :: proc(doc:^Source,id:u32,p:Vec,radius:f64,ink:string) -> Candidate {
    it := find_item(doc,id)
    if it == nil { return {} }
    marks := kv.field(it.value, "vpaint")
    if marks != nil && marks.value.kind != .Array { return {} }
    at := (marks != nil ? marks.end : it.end)-1
    tail := at
    if marks != nil {
        for mark := marks.value.items; mark != nil; mark = mark.next {
            q := kv.point(kv.get(mark.value, "p"), {-1,-1,-1})
            if linalg.dot(p-q,p-q) < 0.035*0.035 {
                at, tail = mark.begin, mark.end
                break
            }
        }
    }
    if at > tail || tail > doc.size { return {} }
    out := kv.buffer(doc.draft)
    kv.append(&out, string(doc.source[:at]))
    if marks == nil { kv.append(&out, " vpaint = [") }
    kv.append(&out, at == tail ? " { p = " : "{ p = ")
    put_point(&out, p)
    kv.append(&out, " r = ")
    kv.coordinate(&out, radius)
    kv.append(&out, " c = ")
    kv.append(&out, ink)
    kv.append(&out, " }")
    if marks == nil { kv.append(&out, "]") }
    return commit_span(doc,&out, tail)
}

control_points :: proc(obj: ^kv.Value) -> ^kv.Value {
    if points := kv.get(obj, "pts"); points != nil { return points }
    return kv.get(obj, "verts")
}
