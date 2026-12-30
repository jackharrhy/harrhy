// A fixture owns its blank. An installed part keeps the cut surface,
// independently of later jobs on the original mill.
package simulation

import "engine:archive"
import "engine:csg"
import "engine:mesh"
import "core:math/linalg"
import "computer:draw"

MILL_NODES :: 112*1024
MILL_VERTICES :: 32768
Mill_Storage :: struct {
    chart: csg.Finish,
    nodes: [MILL_NODES]csg.Sample,
    crossings: [MILL_VERTICES][3]csg.Crossing,
    cells: [MILL_NODES]u32,
    vertices: [MILL_VERTICES]csg.Dual,
    strokes: []csg.Stroke,
    resolved: ^Frozen,
}
// End-of-job workspace is shared. Every octree split reserves eight
// siblings. The returned vertex and face arrays belong to the billet.
Refinement :: struct {
    cells: [MILL_NODES+8*MILL_VERTICES]csg.Octant,
    local: [MILL_VERTICES]csg.Stroke,
    job: csg.Walk,
    owner: ^Billet,
    scale: f32,
    started: bool,
}
refinement: ^Refinement
Frozen :: struct {
    vertices: [MILL_VERTICES]csg.Dual,
    faces: [MILL_VERTICES+1024][4]u16,
}
Mill_Memory :: struct {
    stock: Mill_Storage,
    loose: Part_Store,
    seats: []Billet,
    next: ^Mill_Memory,
    claimed: bool,
}

// These are backing pages, never a second table of machine identities.
// Reuse an idle allocation when a device is removed or replaced.
shop_pages_head: ^Mill_Memory
bed_preview: ^Frozen
Attachment :: struct { mesh: Frozen, next: ^Attachment }
attachments: ^Attachment

reset_shop :: proc() {
    shop_pages_head,attachments,bed_preview,refinement = nil,nil,nil,nil
}

machine_pages :: proc(seats: u32) -> ^Mill_Memory {
    m := shop_pages_head
    for m != nil && m.claimed { m = m.next }
    if m == nil {
        m = shop_pages(Mill_Memory)
        if m == nil { return nil }
        m.stock.strokes,m.stock.resolved,m.seats = nil,nil,nil
        m.loose.items = nil
        m.next,shop_pages_head = shop_pages_head,m
    }
    m.claimed = true
    if !room_reserve(&m.seats,seats,65536-archive.FITTED) { return nil }
    return m
}

// Keep cuts attached by ID even if insertion shifts every slot. Reserve
// every required page before releasing a board or publishing the new room.
prepare_shop :: proc(records: [][^]u8,revising: bool) -> bool {
    for m := shop_pages_head; m != nil; m = m.next { m.claimed = false }
    count, ports := 0,0
    needed := u32(len(records))
    for p,i in records {
        pool.machines[i] = nil
        if word_at(p,4) == u32(Entity_Kind.Board) {
            ports += 1
            if word_at(p,8)&archive.PANEL_GANTRY != 0 { count += 1 }
        }
        if !revising { continue }
        j := previous_slot(live_room.actors,i,word_at(p))
        if j < 0 { continue }
        old := actor_at(live_room.actors[j])
        if !same_actor(old,p) { continue }
        needed -= 1
        if old.machine != nil {
            pool.machines[i] = old.machine
            old.machine.claimed = true
        }
    }
    if !reserve_things(needed) || !reserve_boards(ports) { return false }
    if count == 0 { return true }
    if board_io.granted && bed_preview == nil {
        bed_preview = shop_pages(Frozen)
        if bed_preview == nil { return false }
    }
    if board_io.granted && len(dynamics.memory) == 0 {
        // Box3D holds pointers into this block until the room is closed.
        if !reserve_solver(count*size_of(Frozen)) { return false }
    }
    for p,i in records {
        if pool.machines[i] != nil || word_at(p,4) != u32(Entity_Kind.Board) ||
           word_at(p,8)&archive.PANEL_GANTRY == 0 { continue }
        pool.machines[i] = machine_pages(word_at(p,8)>>8)
        if pool.machines[i] == nil { return false }
    }
    return true
}

// The arena has a stable base for the life of the room. A room visit
// costs no octree pages. Only machines that cut material need a log.
shop_pages :: proc($T: typeid) -> ^T {
    return cast(^T)room_memory(size_of(T))
}
island, remap: [MILL_NODES]u32

Billet :: struct {
    identity: Thing_Id, // Retained while a loose part occupies this fixture.
    density:f32,
    solid: csg.Field,
    resolved: csg.Finished,
    finishing,unresolved: bool,
    chart: ^csg.Finish,
    surface: csg.Surface,
    faces: [][4]u16,
    size: [3]int,
    code: [archive.PART_CODE]u8,
    origin, paint: Vec,
    basis: [3]Vec,
    radius: f32,
    job: [17]u8,
    revision, uploaded: u32,
    bank, channel: u32,
    store: ^Mill_Storage,
    empty, done: bool,
    carrier: u32,
    parts: ^Part_Store,
    full: bool,
    pattern: Vec,
    bolts: u32,
    drive: u64,
    shoulder: [4]f32,
    blocked: bool,
}

mount_stock :: proc(b: ^Board,a: ^Actor,config,rom: [^]u8) {
    work := &b.bus.stock
    work.origin,work.paint = vec_at(config,0),vec_at(config,12)
    work.density = float_at(config,24)
    work.radius = a.high
    copy(work.job[:16],rom[12:28])
    work.basis = {Vec{a.axis.z,0,-a.axis.x}*a.low,{0,a.low,0},a.axis*a.low}
    copy(work.code[:],config[28:][:archive.PART_CODE])
    size: [3]int
    for &v,i in size { v = int(rom[4+2*i])*256+int(rom[5+2*i]) }
    work.size = size
    memory := a.machine
    work.store = &memory.stock
    b.bus.display_mount = 0
    b.bus.fitted = memory.seats[:b.bus.seats]
    for i in 0..<b.bus.seats {
        m := &b.bus.fitted[i]
        m^ = {}
        p := config[archive.FIXTURE+i*archive.SEAT_BYTES:]
        copy(m.code[:],p[:archive.PART_CODE])
        m.channel = word_at(p,16) &~ (archive.FACTORY_PART | archive.DISPLAY_MOUNT)
        if word_at(p,16) & archive.DISPLAY_MOUNT != 0 { b.bus.display_mount = i+1 }
        m.bank = word_at(p,16) & archive.FACTORY_PART
        m.origin = vec_at(p,20)
        m.size = cast([3]int)vec_at(p,68)
        m.pattern = vec_at(p,80)
        m.paint,m.density = vec_at(p,92),float_at(p,104)
        for &axis,j in m.basis { axis = vec_at(p,32+12*u32(j)) }
    }
    if refinement != nil && refinement.owner == work { refinement.owner = nil }
    pool := &memory.loose
    reset_pool(pool)
    b.bus.scrap = Billet{parts=pool,empty=true}
}

// A closed, uncut blank already has a mesh in the room. Touch its field
// pages only when a tool first needs to write the material.
prepare_blank :: proc(w: ^Billet) {
    if w.chart != nil { return }
    store := w.store
    w.chart = &store.chart
    w.chart^ = {}
    w.solid = csg.field(store.nodes[:],w.size,w.radius)
    w.solid.history = store.strokes
    for &cell in store.cells[:len(w.solid.nodes)] { cell = 0 }
    w.surface = {cells=store.cells[:],vertices=store.vertices[:],edges=store.crossings[:]}
}

mill :: proc(s: ^Local_Bus,previous: Vec) {
    if s.aux&6 != 4 || s.spindle&0x3fff <= 50 || s.stock.carrier != 0 { return }
    w := &s.stock
    if w.finishing || w.unresolved { return }
    prepare_blank(w)
    if len(w.solid.history) == 0 && !w.solid.lost {
        log := shop_pages([MILL_VERTICES]csg.Stroke)
        if log != nil {
            w.store.strokes = log[:]
            w.solid.history = log[:]
        } else { w.solid.lost = true }
    }
    profile := csg.Profile((s.aux>>4)-4) if s.aux >= 0x40 && s.aux <= 0x8f else csg.Profile.Flat
    radius := w.radius
    if s.aux&8 != 0 {
        types := [4]csg.Profile{.Ball,.Chamfer,.Flat,.Drill}
        profile = types[s.spindle>>14]
        radius = f32((s.strobe&0x70)|(s.aux>>4)) if s.strobe&8 != 0 else f32(s.aux>>4)*5
    }
    if csg.cut(&w.solid,previous,s.axes,radius,profile,&w.surface,defer_vertices=true) {
        if profile != .Sphere { csg.toolmark(w.chart,w.size,previous.xy,s.axes.xy,radius,profile,sine) }
        w.revision += 1
        w.done = false
        w.resolved,w.unresolved = {},false
    }
}

assembled :: proc(s: ^Local_Bus) -> bool {
    for &m in s.fitted[:s.seats] { if m.bank == 0 || m.carrier != 0 || loose_joint(&m) { return false } }
    return true
}

carried_stock :: proc() -> ^Billet {
    for b in boards {
        if b.bus.stock.carrier == work_seat { return &b.bus.stock }
        for &seat in b.bus.fitted[:b.bus.seats] { if seat.carrier == work_seat { return &seat } }
    }
    return nil
}

free_mount :: proc() -> (^Frozen,u32) {
    id := u32(1)
    for it := &attachments; ; it = &it^.next {
        if it^ == nil {
            it^ = shop_pages(Attachment)
            if it^ == nil { return nil,0 }
            it^.next = nil
        }
        taken := false
        for b in boards {
            for &m in b.bus.fitted { if m.bank == id { taken = true; break } }
        }
        if !taken { return &it^.mesh,id }
        id += 1
    }
}

// Keep the same handle while a piece moves between a bed, hands,
// a loose body and a fixture. Unused factory stock needs no pool slot.
identify_stock :: proc(w: ^Billet) -> bool {
    if w.identity.slot != 0 { return part_at(w.identity) != nil }
    w.identity = new_thing(Part{fitted=true,code=w.code,size=w.size,density=w.density,paint=w.paint})
    return w.identity.slot != 0
}

vacate :: proc(part: ^Billet) {
    part.identity = {}
    part.bolts,part.blocked = 0,false
    hardware_changed()
    part.bank,part.surface,part.faces,part.carrier = 0,{},nil,0
    part.revision,part.uploaded = 0,0
}

// A fixture may rotate a part. It cannot resize the stock on insertion.
fits_drawing :: proc(target: ^Billet, size: [3]int, basis: [3]Vec) -> bool {
    if target.size != size { return false }
    for axis,i in basis {
        pitch := length(axis)
        if !(pitch > 0 && abs(length(target.basis[i])-pitch) <= pitch*0.0001) { return false }
    }
    return true
}

fit_work :: proc(target,part: ^Billet) -> bool {
    if part.carrier != 0 && part.carrier != work_seat { return false }
    if !fits_drawing(target,part.size,part.basis) || part.bolts != 0 || part.code != target.code || target.bank != 0 { return false }
    hardware_changed()
    if part.bank != 0 {
        // A removable factory plate uses the drawing at the receiving mount.
        // A player-made plate transfers ownership of its frozen contour mesh.
        target.bank,target.surface,target.faces = part.bank,part.surface,part.faces
        target.density,target.identity = part.density,part.identity
        target.size,target.paint = part.size,part.paint
        target.revision += 1
        target.empty = false
        vacate(part)
        return true
    }
    bank,id := free_mount()
    if bank == nil || !csg.update(&part.solid,&part.surface) { return false }
    total,main := stock_groups(part)
    if total == 0 || !freeze(part,target,main,bank.vertices[:],bank.faces[:]) { return false }
    target.identity = part.identity
    target.bank,target.empty = id,false
    target.revision += 1
    reset_bed(part)
    return true
}

work_prompt: Label

machine_control :: proc(b: ^Board,actor: ^Actor,key: u32) -> cstring {
    s := &b.bus
    if s.scrap.parts == nil { return "Machine offline" }
    held := carried_stock()
    use := key == 8
    if held != nil {
        if held == &s.stock {
            if use { held.carrier = 0 }
            return "E   Return workpiece"
        }
        for &seat in s.fitted[:s.seats] {
            if held == &seat {
                if use { seat.carrier = 0; hardware_changed() }
                return "E   Refit part"
            }
            if seat.bank != 0 || seat.code != held.code { continue }
            if !fits_drawing(&seat,held.size,held.basis) { return "Stock dimensions do not match fixture" }
            if use && !fit_work(&seat,held) { return "No free part storage" }
            return "E   Fit workpiece"
        }
        return "No matching open mount"
    }
    for &seat in s.fitted[:s.seats] {
        if seat.bank != 0 && loose_joint(&seat) { return tighten(&seat,key) }
    }
    if s.seats > 0 && (!b.powered || (key == 9 && !assembled(s))) {
        eye,gaze := player_eye(),player_gaze()
        nearest: ^Billet
        score := f32(-1)
        for &seat in s.fitted[:s.seats] {
            if seat.bank == 0 || seat.carrier != 0 { continue }
            it := draw.instance({})
            if seat.channel != 0 { position_tool(b,actor,seat.channel,&it) }
            delta := seat.origin+it.pos-eye
            alignment := dot(delta,gaze)/max(length(delta),0.001)
            if alignment > score { nearest,score = &seat,alignment }
        }
        if nearest != nil {
            if nearest.bolts > 0 && key != 19 { return tighten(nearest,key) }
            if key == 9 {
                if !identify_stock(nearest) { return "No free part storage" }
                nearest.carrier = work_seat
                hardware_changed()
            }
            if key == 19 && assembled(s) { bus_key(b,key) }
            work_prompt = {}
            put(&work_prompt,"F   Remove ")
            put(&work_prompt,string(cast(cstring)&nearest.code[0]))
            if assembled(s) { put(&work_prompt,"    P   Power on") }
            return cast(cstring)&work_prompt.bytes[0]
        }
    }
    if !assembled(s) {
        work_prompt = {}
        put(&work_prompt,"Requires")
        for &seat in s.fitted[:s.seats] {
            if seat.bank == 0 { put(&work_prompt,"  "); put(&work_prompt,string(cast(cstring)&seat.code[0])) }
        }
        if b.powered {
            for &seat in s.fitted[:s.seats] {
                if seat.bank != 0 { put(&work_prompt,"    F   Remove"); break }
            }
        }
        work_prompt.bytes[len(work_prompt.bytes)-1] = 0
        return cast(cstring)&work_prompt.bytes[0]
    }
    if key == 19 { bus_key(b,key) }
    if s.stock.finishing { return "Resolving cut surfaces" }
    if s.stock.unresolved {
        if key == 27 { release_thing(s.stock.identity); reset_bed(&s.stock) }
        return "Stock detail could not be resolved    X   Replace blank"
    }
    if s.stock.full { return "Geometry storage full    Clear loose parts" }
    if s.stock.carrier != 0 { return "Workpiece in use" }
    if s.stock.done && !s.stock.empty {
        if use {
            if !identify_stock(&s.stock) { return "No free part storage" }
            s.stock.carrier = work_seat
        }
        return "E   Take finished part"
    }
    if !b.powered || !s.servo { return bus_hint(b) }
    if use { s.buttons = 1 }
    if key == 44 || key == 27 { bus_key(b,key) }
    work_prompt = {}
    put(&work_prompt,string(cast(cstring)&s.stock.job[0]))
    put(&work_prompt,"    E   Run    X   Stop    P   Power")
    return cast(cstring)&work_prompt.bytes[0]
}

mutable_stock :: proc(owner: u32) -> bool {
    part := owner>>16
    return owner < SKY_MESH && (part == archive.STOCK || part >= archive.SCRAP)
}

stock_mesh :: proc(v: ^Room_View,owner: u32) -> ^Billet {
    part := owner>>16
    if !mutable_stock(owner) { return nil }
    slot := owner & 65535
    if slot < 2 || slot-2 >= u32(len(v.actors)) { return nil }
    actor := actor_at(v.actors[slot-2])
    if actor.kind != .Board { return nil }
    s := &boards[actor.port].bus
    if part == archive.STOCK { return &s.stock }
    if part < archive.FITTED { return &s.scrap }
    if part-archive.FITTED >= s.seats { return nil }
    return &s.fitted[part-archive.FITTED]
}

show_stock :: proc(b: ^Board,a: ^Actor,part: u32,it: ^draw.Instance) -> bool {
    w := &b.bus.stock
    if part >= archive.FITTED {
        w = &b.bus.fitted[part-archive.FITTED]
        if w.bank == 0 { return false }
        if w.channel != 0 { position_tool(b,a,w.channel,it) }
    }
    if w.carrier != 0 {
        k := f32(0.32)
        if w.size.x > 0 { k = min(1,0.45/(f32(w.size.x)*length(w.basis[0]))) }
        it.scale = Vec{1,1,1}*k
        it.pos = carry_point(w.carrier,0.71)-w.origin*k
    }
    return !w.empty
}

// Snapshot in machine coordinates. A detached mesh owns no pointer into
// the mill's mutable field, and can be fitted in a different orientation.
freeze :: proc(w,out: ^Billet, group: u32, vertices: []csg.Dual, faces: [][4]u16) -> bool {
    if w.resolved.pieces != 0 {
        piece := w.resolved.main if group == 0 else group
        n,f := 0,0
        for v,i in w.resolved.vertices {
            if v.cell != piece { continue }
            if n == len(vertices) { return false }
            vertices[n] = v
            vertices[n].finish = csg.finish_gain(w.chart,w.size,v)
            remap[i] = u32(n)
            n += 1
        }
        for q in w.resolved.faces {
            if w.resolved.vertices[q[0]].cell != piece { continue }
            if f == len(faces) { return false }
            for j,k in q { faces[f][k] = u16(remap[j]) }
            f += 1
        }
        if f == 0 { return false }
        out.surface = {vertices=vertices[:n],count=n}
        out.faces = faces[:f]
        out.size,out.paint,out.density = w.size,w.paint,w.density
        return true
    }
    m := &w.surface
    n,f := 0,0
    for &id in remap[:m.count] { id = 0 }
    // Assign a quad to the material endpoint of its sign-changing edge.
    // At a diagonal contact, two islands can share a dual vertex.
    for v in m.vertices[:m.count] {
        material: [3]int
        quads,count := csg.quads(&w.solid,m,v,&material)
        for q,k in quads[:count] {
            if group != 0 && island[material[k]] != group { continue }
            if f >= len(faces) { return false }
            for j,l in q {
                if remap[j] == 0 {
                    if n >= len(vertices) { return false }
                    x := m.vertices[j]
                    vertices[n] = x
                    vertices[n].finish = csg.finish_gain(w.chart,w.size,x)
                    n += 1
                    remap[j] = u32(n)
                }
                faces[f][l] = u16(remap[j]-1)
            }
            f += 1
        }
    }
    if f == 0 { return false }
    // Vertex remapping is complete. Keep component labels intact for
    // subsequent pieces, and reuse only the queue as ring scratch.
    links := (cast([^]csg.Wall_Link)&remap[0])[:size_of(remap)/size_of(csg.Wall_Link)]
    n,f = csg.round_bores(&w.solid,m,vertices,faces,n,f,links)
    out.surface = {vertices=vertices[:n],count=n}
    out.faces = faces[:f]
    out.size,out.paint,out.density = w.size,w.paint,w.density
    return true
}

transform_stock :: proc(basis: [3]Vec, p: Vec) -> Vec {
    return basis[0]*p.x+basis[2]*p.y+basis[1]*p.z
}

stock_packet :: proc(source: ^Billet,mount: ^Mesh,id: u32,dst: []u8) -> ([]u8,bool) {
    work := source
    if work.parts != nil { return parts_packet(work.parts,{mount.tex,mount.finish},id,dst) }
    m := &work.surface
    live := len(work.solid.nodes) > 0
    if live && !csg.update(&work.solid,m) { return nil,false }
    work.empty = m.count == 0
    if work.empty { return nil,true }
    snapshot: Billet
    if live && work.done {
        snapshot = work^
        if !freeze(work,&snapshot,0,bed_preview.vertices[:],bed_preview.faces[:]) { return nil,false }
        work,m,live = &snapshot,&snapshot.surface,false
    }
    // At inspection distance split creases. Smaller moving previews
    // already have the SDF gradient at every vertex. Final parts always
    // receive the full finish, regardless of camera position.
    delta := work.origin-player_eye()
    gradient := live && dot(delta,delta) > 2.9*2.9
    vertex_count := m.count + int(work.bolts)*BOLT_VERTICES
    first := 12+36*vertex_count
    if first > len(dst) { return nil,false }
    base := raw_data(dst)
    put_word(base,0,id)
    put_word(base,4,u32(vertex_count))
    at := first
    for vertex,i in m.vertices[:m.count] {
        p := work.origin+transform_stock(work.basis,vertex.p)
        n := normal(transform_stock(work.basis,cast(Vec)vertex.n))
        paint := work.paint
        finish := csg.finish_gain(work.chart,work.size,vertex) if live else vertex.finish
        paint *= f32(finish)/255
        if gradient { paint *= csg.metal_gain(n) }
        v := dst[12+36*i:][:36]
        for f,k in p { put_word(raw_data(v),4*u32(k),transmute(u32)f) }
        for f,k in n { put_word(raw_data(v),12+4*u32(k),transmute(u32)f) }
        mesh.put_stock_uv(v[24:],vertex.p)
        for c,k in paint { v[k+32] = u8(clamp(c*255,0,255)) }
        v[35] = mesh.stock_depth(vertex.p.z,f32(work.size.z)) if mount.finish != 0 else 255
        if live {
            quads,count := csg.quads(&work.solid,m,vertex)
            for q in quads[:count] {
                if !emit_quad(dst,&at,q) { return nil,false }
            }
        }
    }
    if !live {
        for q in work.faces { if !emit_quad(dst,&at,cast([4]u32)q) { return nil,false } }
    }
    surface_end := at
    if !bolt_heads(work,dst,&at) { return nil,false }
    put_word(base,8,u32((at-first)/4))
    if gradient { return dst[:at],true }
    return shade_stock(dst,m.count,surface_end,at,!live || work.done)
}

// Transforming from machine XYZ to game XZY reverses winding.
emit_quad :: proc(dst: []u8,at: ^int,q: [4]u32) -> bool {
    if len(dst)-at^ < 24 { return false }
    start := raw_data(dst[at^:])
    for j,i in ([6]int{0,2,1,0,3,2}) { put_word(start,4*u32(i),q[j]) }
    at^ += 24
    return true
}

engrave :: proc(w: ^Billet,x,y: f32) {
    prepare_blank(w)
    csg.burn(w.chart,w.size,{x,y},6)
    w.revision += 1
}

// Collision keeps one vertex per cell. In the draw packet a deck and
// the vertical wall of a bore need separate normals at the same point.
// Split only across creases. Reuse the separation scratch for normal fans.
shade_stock :: proc(dst: []byte,count,surface_end,end: int,finished := true) -> ([]byte,bool) {
    data := raw_data(dst)
    nv := int(word_at(data,4))
    begin := 12+36*nv
    indices := dst[len(dst)-(end-begin):]
    copy(indices,dst[begin:end])
    ix := raw_data(indices)
    for i in 0..<count { island[i],remap[i] = 0,0 }
    corners := [4]int{0,2,1,4}
    for off := 0; off < surface_end-begin; off += 24 {
        points: [4]Vec
        ids: [4]u32
        for j,k in corners {
            ids[k] = word_at(ix,u32(off+4*j))
            points[k] = vec_at(data,12+36*ids[k])
        }
        n := linalg.cross(points[2]-points[0],points[1]-points[3])
        if dot(n,n) < 1e-18 { continue }
        // Area weighting prevents a sliver of a cell from bending the
        // surrounding highlight as much as a full face.
        area := length(n)
        n /= area
        for &id in ids {
            for island[id] != 0 {
                sum := vec_at(data,24+36*id)
                if csg.same_fan(sum,n) { break }
                if remap[id] == 0 {
                    if nv >= len(remap) || 12+36*(nv+1)+len(indices) > len(dst) { return nil,false }
                    copy(dst[12+36*nv:][:36],dst[12+36*id:][:36])
                    remap[id] = u32(nv)
                    remap[nv],island[nv] = 0,0
                    nv += 1
                }
                id = remap[id]
            }
            sum := n*area
            if island[id] != 0 { sum += vec_at(data,24+36*id) }
            mesh.put_point(dst[24+36*id:],mesh.Point(sum))
            island[id] = 1
        }
        for k,j in ([6]int{0,2,1,0,3,2}) { put_word(ix,u32(off+4*j),ids[k]) }
    }
    original := int(word_at(data,4))
    if finished {
        // Filter the short-period reflections left by successive tool
        // tracks. Hard edges already have disjoint index sets.
        for _ in 0..<3 { smooth_fans(data,ix,nv,surface_end-begin,count,original) }
    }
    for i in 0..<nv {
        if i >= count && i < original { continue } // hardware
        v := dst[12+36*i:][:36]
        sum := vec_at(raw_data(v),12)
        n := sum/max(length(sum),1e-16)
        mesh.put_point(v[12:],mesh.Point(n))
        gain := csg.metal_gain(n)
        for k in 0..<3 { v[32+k] = u8(f32(v[32+k])*gain) }
    }
    put_word(data,4,u32(nv))
    copy(dst[12+36*nv:],indices)
    return dst[:12+36*nv+len(indices)],true
}

// Average adjacent shading normals within each split fan. The indexed
// positions remain identical to the surface used for gauging and contact.
smooth_fans :: proc(data,ix: [^]u8,nv,bytes,count,original: int) {
    for i in 0..<nv {
        if i >= count && i < original { continue }
        v := vec_at(data,24+36*u32(i))
        n := v/max(length(v),1e-16)
        // Symmetric encoding leaves axis-aligned faces exactly flat.
        code := cast([3]u32)(n*127+127.5)
        island[i] = code.x | code.y<<8 | code.z<<16
        mesh.put_point(data[24+36*i:][:12],mesh.Point(n*2))
    }
    for off := 0; off < bytes; off += 24 {
        ids: [4]u32
        total: Vec
        for j,k in ([4]int{0,2,1,4}) {
            id := word_at(ix,u32(off+4*j))
            ids[k] = id
            c := island[id]
            total += (Vec{f32(c&255),f32((c>>8)&255),f32((c>>16)&255)}-127)/127
        }
        for id in ids {
            at := 24+36*id
            mesh.put_point(data[at:][:12],mesh.Point(vec_at(data,at)+total))
        }
    }
}
