// Packaged rooms can move their baked cutters without a compiler service.
// Keep the current solve readable until every replacement fits in the other bank.
package simulation

import cfg "direct:cart/config"

import "core:slice"
import "engine:archive"
import "engine:csg"
import "engine:irradiance"
import "engine:mesh"

Cut_Brush :: struct {
    room, mesh, first, count: u32,
    cells: []f64,
    cuts: []int,
    paint: [3]f64,
    uv_scale, smooth_limit: f64,
    slot: u32,
}
cut_brushes: [cfg.CUT_BRUSHES]Cut_Brush

Cut_Part :: struct {
    packet, contacts: []u8,
    active: bool, // An empty result can still hide the original brush.
}
Cut_Bank :: struct {
    parts: [cfg.CUT_BRUSHES]Cut_Part,
    positions: Cut_Positions,
    packets: [cfg.CUT_FACES*192]u8,
    triangles: [cfg.CUT_FACES*48]u8,
    valid: bool,
}
Cut_Memory :: struct {
    banks: [2]Cut_Bank,
    baked: [cfg.CUT_BRUSHES]Mesh,
    workspace: []f64,
    shifted: [cfg.CUT_SHIFT]f64,
    original_faces: u32,
    live: int,
}
retained: ^Cut_Memory

cut_near :: proc(b: ^Cut_Brush, cut: ^Cut, offset: Vec) -> bool {
    delta := cast([3]f64)offset
    for src := cut.data; len(src) > 0; {
        cell := csg.next(&src)
        bounds: [7]f64
        for d,k in delta { bounds[1+k], bounds[4+k] = cell[1+k]+d, cell[4+k]+d }
        for rest := b.cells; len(rest) > 0; {
            if csg.overlap(csg.next(&rest),bounds[:]) { return true }
        }
    }
    return false
}

cut_changed :: proc(b: ^Cut_Brush, from, to: ^Cut_Positions) -> bool {
    for i in b.cuts {
        c := &cutters.items[i]
        if from[i] != to[i] && (cut_near(b,c,from[i]) || cut_near(b,c,to[i])) { return true }
    }
    return false
}

shift_cut :: proc(dst: []f64, offset: Vec) {
    delta := cast([3]f64)offset
    rest := dst
    for len(rest) > 0 {
        cell := csg.next(&rest)
        for d,k in delta { cell[1+k] += d; cell[4+k] += d }
        for sides := cell[7:]; len(sides) > 0; {
            f := csg.next(&sides)
            f[4] += f[1]*delta.x + f[2]*delta.y + f[3]*delta.z
            for j := 5; j < len(f); j += 3 {
                for d,k in delta { f[j+k] += d }
            }
        }
    }
}

// Both passes walk the same ordered faces and share the same light view.
cut_pass :: proc(b: ^Cut_Brush, cells, normals: []f64, part: ^Cut_Part = nil) -> (mesh.Counts, bool) {
    scale := live_room.meshes[b.mesh].program != 0 ? -b.uv_scale : b.uv_scale
    if len(live_room.lighting) < 13 { return {},false }
    scene := irradiance.view(live_room.lighting)
    total: mesh.Counts
    out: mesh.Buffers
    if part != nil {
        end := 12+36*word_at(raw_data(part.packet),4)
        out.vertices, out.indices, out.contacts = part.packet[12:end], part.packet[end:], part.contacts
    }
    corners := slice.reinterpret([]mesh.Point,normals)
    for rest := cells; len(rest) > 0; {
        for sides := csg.next(&rest)[7:]; len(sides) > 0; {
            f := csg.next(&sides)
            points := slice.reinterpret([]mesh.Point,f[5:])
            face := mesh.Face{points=points,normal={f[1],f[2],f[3]},paint=b.paint,scale=scale,slot=b.slot}
            if len(corners) > 0 {
                face.corners, corners = corners[:len(points)], corners[len(points):]
            }
            size := mesh.face(face,scene,total.vertices,out)
            total.vertices += size.vertices
            total.indices += size.indices
            total.faces += size.faces
            if total.vertices > 65536 || total.indices > 196608 || total.faces > cfg.CUT_FACES { return {}, false }
            if part != nil {
                out.vertices = out.vertices[36*size.vertices:]
                out.indices = out.indices[4*size.indices:]
                out.contacts = out.contacts[48*size.faces:]
            }
        }
    }
    return total,true
}

cut_surface :: proc(b: ^Cut_Brush, part: ^Cut_Part, cells, normals: []f64,
                    packets, contacts: []u8) -> bool {
    size := cut_pass(b,cells,normals) or_return
    bytes := 12+36*size.vertices+4*size.indices
    if bytes > u32(len(packets)) || size.faces > u32(len(contacts)/48) { return false }
    part.packet, part.contacts = packets[:bytes], contacts[:48*size.faces]
    p := raw_data(part.packet)
    put_word(p,0,archive.mesh_id(int(b.mesh)+1))
    put_word(p,4,size.vertices)
    put_word(p,8,size.indices)
    written := cut_pass(b,cells,normals,part) or_return
    return written == size
}

solve_brush :: proc(b: ^Cut_Brush, part: ^Cut_Part, packets, contacts: []u8) -> bool {
    shifted := retained.shifted[:]
    used := 0
    for i in b.cuts {
        cut, pos := &cutters.items[i], cutters.proposed[i]
        near := cut_near(b,cut,pos)
        if (pos != Vec{}) && (near || cut_near(b,cut,{})) { part.active = true }
        if !near { continue }
        if len(cut.data) > len(shifted)-used { return false }
        dst := shifted[used:used+len(cut.data)]
        copy(dst,cut.data)
        shift_cut(dst,pos)
        used += len(dst)
    }
    if !part.active { return true }
    work := retained.workspace[:]
    n := csg.compile(b.cells,shifted[:used],work)
    if n < 0 { return false }
    cutters.compiled += 1
    if n == 0 { return true }
    normals := work[len(work)/4:]
    smooth := csg.smooth(work[:n],b.smooth_limit,normals)
    if smooth < 0 { return false }
    return cut_surface(b,part,work[:n],normals[:smooth],packets,contacts)
}

build_cuts :: proc(back, front: ^Cut_Bank, changed: ^[cfg.CUT_BRUSHES]bool) -> bool {
    back.valid = false
    dst, contacts := back.packets[:], back.triangles[:]
    for &b,i in cut_brushes {
        if b.room != room { continue }
        part := &back.parts[i]
        part^ = {}
        if changed[i] {
            if !solve_brush(&b,part,dst,contacts) { return false }
        } else if old := &front.parts[i]; old.active {
            if len(old.packet) > len(dst) || len(old.contacts) > len(contacts) { return false }
            part^ = {dst[:len(old.packet)],contacts[:len(old.contacts)],true}
            copy(part.packet,old.packet)
            copy(part.contacts,old.contacts)
        }
        dst, contacts = dst[len(part.packet):], contacts[len(part.contacts):]
    }
    back.positions, back.valid = cutters.proposed, true
    return true
}

// Both the old and new cut fit inside the original solid. Only lights
// whose support intersects that solid can see a different depth.
dirty_cut_shadows :: proc(b:^Cut_Brush) {
    for rest:=b.cells; len(rest)>0; {
        cell:=csg.next(&rest)
        for &lamp in shadow_atlas.lamps[:shadow_atlas.count] {
            if lamp.kind==0 { continue }
            delta: Vec
            for x,k in lamp.pos {
                delta[k]=x-clamp(x,f32(cell[1+k]),f32(cell[4+k]))
            }
            if lamp.kind!=3 && dot(delta,delta)>lamp.reach*lamp.reach { continue }
            lamp.base.dirty=true
            if lamp.detail.rect.side!=0 { lamp.detail.dirty=true }
        }
    }
}

publish_cuts :: proc() -> bool {
    when cfg.CUT_COUNT == 0 { return false } else {
        m := retained
        if m == nil { return false }
        front, back := &m.banks[m.live], &m.banks[1-m.live]
        dirty: [cfg.CUT_BRUSHES]bool
        for &b,i in cut_brushes {
            if b.room == room { dirty[i] = cut_changed(&b,&front.positions,&cutters.proposed) }
        }
        if back.valid && back.positions == cutters.proposed {
            cutters.hits += 1
        } else if !build_cuts(back,front,&dirty) { return false }

        face_count = m.original_faces
        for &b,i in cut_brushes {
            if b.room != room { continue }
            mesh := &live_room.meshes[b.mesh]
            part := &back.parts[i]
            if dirty[i] {
                dirty_cut_shadows(&b)
                live_room.dirty[b.mesh] = 1
                mesh^ = m.baked[i]
                // A live packet has vertex lighting and no trailing baked charts.
                // Other receivers keep their bindings until the relight pass.
                if part.active {
                    mesh.image_bytes, mesh.image_dirty = 0, 0
                    mesh.has_bounds = false
                }
                changed, rad_pending, rad_geometry = true, true, true
                spill_dirty, coat_dirty, coat_geometry.valid = true, true, false
                live_room.pending_visibility = max_draws
            }
            if part.active {
                mesh.packet, mesh.n = raw_data(part.packet), u32(len(part.packet))
                face_count += cut_faces(faces[face_count:],part.contacts)
            }
            for &face in faces[b.first:b.first+b.count] { face.inactive = b32(part.active) }
        }
        index_room_contacts()
        m.live = 1-m.live
        if shadow_atlas.ready && shadow_atlas.revision==session.revision {
            shadow_atlas.revision+=1
        }
        session.revision += 1
        acoustic_revision += 1
        cutters.positions = cutters.proposed
        cutters.revision += 1
        drawer.dirty = true
        return true
    }
}

enter_cuts :: proc() -> bool {
    c := &cutters
    c.room, c.dragging, c.cursor, c.count = room, false, 0, 0
    m := retained
    if m == nil { return true }
    if face_count > len(local_faces)-cfg.CUT_FACES { return false }
    m.live, m.original_faces = 0, face_count
    for &b,i in cut_brushes {
        if b.room != room { continue }
        if b.mesh >= u32(len(live_room.meshes)) || b.first > face_count ||
           b.count > face_count-b.first || live_room.meshes[b.mesh].owner != 1 ||
           live_room.meshes[b.mesh].deltas != 0 { return false }
        m.baked[i] = live_room.meshes[b.mesh]
    }
    m.banks[0].parts, m.banks[0].positions = {}, {}
    m.banks[0].valid, m.banks[1].valid = true, false
    c.proposed = c.positions
    return publish_cuts()
}
