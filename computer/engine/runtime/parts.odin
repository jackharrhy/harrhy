// Detached material uses a range of one mesh, with its own world pose.
// Both the collision walker and the draw writer borrow the same vertices.
package simulation

import cfg "direct:cart/config"

import "engine:physics"

import "core:math/linalg"
import "engine:archive"
import "engine:mesh"
import "engine:csg"

Part :: struct {
    density:f32,
    material: [2]u32,
    start,n,first,count: int,
    using rigid: physics.Member,
    lo,hi,center,paint: Vec,
    code: [archive.PART_CODE]u8,
    size: [3]int,
    holder: u32,
    rest,fitted: bool,
    link: Part_Link,
}

// Geometry stays packed for upload. Removing a piece moves only vertex
// ranges and IDs. Its pose, joints and physics state live in things.
POINT_SLOTS :: MILL_VERTICES
Part_Store :: struct {
    geometry: Frozen,
    points: [POINT_SLOTS]Vec,
    items: []Thing_Id,
    used,nv,nf: int,
}

reset_pool :: proc(pool: ^Part_Store) {
    pool.used,pool.nv,pool.nf = 0,0,0
}

piece_points :: proc(pool: ^Part_Store,p: ^Part) -> []Vec {
    end := POINT_SLOTS-p.start
    return pool.points[end-p.n:end]
}

Part_Cursor :: struct {
    port,index,triangle: int,
    current,ignore: ^Part,
    settled_only: bool,
}

part_bounds :: proc(pool: ^Part_Store,p: ^Part) {
    p.lo,p.hi = Vec{1e9,1e9,1e9},Vec{-1e9,-1e9,-1e9}
    for &point,i in piece_points(pool,p) {
        v := transform_stock(p.basis,pool.geometry.vertices[p.start+i].p-p.center)
        point = v
        for x,k in v {
            p.lo[k] = min(p.lo[k],x)
            p.hi[k] = max(p.hi[k],x)
        }
    }
}

add_piece :: proc(pool: ^Part_Store,w: ^Billet,id:u32,split := false) -> ^Part {
    tmp: Billet
    vertices := pool.geometry.vertices[pool.nv:]
    faces := pool.geometry.faces[pool.nf:]
    if w.bank == archive.FACTORY_PART {
        if !factory_piece(w,&tmp,vertices,faces) { return nil }
    } else if w.bank != 0 {
        // A fitted part is already a frozen mesh, independent of its mill.
        if w.surface.count == 0 || w.surface.count > len(vertices) || len(w.faces) > len(faces) { return nil }
        tmp.surface = {vertices=vertices[:w.surface.count],count=w.surface.count}
        tmp.faces = faces[:len(w.faces)]
        copy(tmp.surface.vertices,w.surface.vertices)
        copy(tmp.faces,w.faces)
    } else if !freeze(w,&tmp,id,vertices,faces) { return nil }
    if !grow_index(&pool.items,u32(pool.used+1)) { return nil }
    ref := w.identity
    if split { ref = {} }
    if ref.slot == 0 { ref = new_thing(Part{}) }
    if part_at(ref) == nil { return nil }
    pool.items[pool.used] = ref
    p := part_at(ref)
    p^ = Part{start=pool.nv,n=tmp.surface.count,first=pool.nf,count=len(tmp.faces),
             density=w.density,paint=w.paint,rigid={basis=w.basis},size=w.size}
    for &m in live_room.meshes {
        if stock_mesh(&live_room,m.owner) == w {
            p.material = {m.tex,m.finish}
            break
        }
    }
    for v in tmp.surface.vertices { p.center += v.p }
    p.center /= f32(p.n)
    part_bounds(pool,p)
    pool.used += 1
    pool.nv += p.n
    pool.nf += p.count
    return p
}

stock_groups :: proc(w: ^Billet) -> (u32,u32) {
    if w.resolved.pieces != 0 { return w.resolved.pieces,w.resolved.main }
    return csg.components(&w.solid,island[:],remap[:])
}

finish_stock :: proc(b: ^Board) {
    w := &b.bus.stock
    csg.refine(&w.solid)
    // The controller finishes after this tick's resolver. Keep the
    // full-field crossing solve separate from separation and upload.
    w.finishing = csg.update(&w.solid,&w.surface)
}

// Advance only one walk per tick. The bed keeps its preview until a
// complete surface and all its material components can be committed.
resolve_mill :: proc() {
    if refinement != nil && refinement.owner != nil && !refinement.owner.finishing {
        refinement.owner = nil
    }
    for b in boards {
        w := &b.bus.stock
        if !w.finishing { continue }
        if !w.solid.detail || w.resolved.pieces != 0 {
            w.finishing = false
            separate_stock(b)
            return
        }
        if refinement == nil {
            refinement = shop_pages(Refinement)
            if refinement != nil { refinement.owner = nil }
        }
        storage := w.store
        if storage.resolved == nil { storage.resolved = shop_pages(Frozen) }
        if refinement == nil || storage.resolved == nil || w.solid.lost {
            w.finishing,w.unresolved,w.done = false,true,true
            return
        }
        r := refinement
        if r.owner == nil { r.owner,r.scale,r.started = w,1,false }
        if r.owner != w { continue }
        if !r.started {
            result := storage.resolved
            if !csg.begin_walk(&r.job,&w.solid,&w.surface,r.cells[:],r.local[:],result.vertices[:],result.faces[:],r.scale) {
                r.owner = nil
                w.finishing,w.unresolved,w.done = false,true,true
                return
            }
            r.started = true
        }
        switch csg.advance(&r.job,65536) {
        case .More: return
        case .Short:
            if r.scale == 1 { r.scale,r.started = 2,false; return }
            r.owner = nil
            w.finishing,w.unresolved,w.done = false,true,true
        case .Done:
            r.owner = nil
            w.resolved = r.job.result
        }
        return
    }
}

// Only publish the separation if the complete set fits. A player can
// clear loose stock and retry without rerunning the tool path.
separate_stock :: proc(b: ^Board) {
    w := &b.bus.stock
    w.revision += 1
    w.done,w.full = true,false
    count,main := stock_groups(w)
    if count < 2 { return }
    batch := &b.bus.scrap
    pool := batch.parts
    used,nv,nf := pool.used,pool.nv,pool.nf
    for id in 1..=count {
        if id == main { continue }
        p := add_piece(pool,w,id,split=true)
        if p == nil {
            for ref in pool.items[used:pool.used] { release_thing(ref) }
            pool.used,pool.nv,pool.nf = used,nv,nf
            w.full = true
            return
        }
        p.pos = w.origin+transform_stock(w.basis,p.center)
        p.pos.y = w.origin.y-p.lo.y+0.002
        p.velocity = normal(w.basis[2])*2.25+Vec{0,2.0,0}
        p.spin = normal(w.basis[0])*3.5+normal(w.basis[2])*1.2
    }
    if w.resolved.pieces == 0 {
        for &node,i in w.solid.nodes {
            if island[i] != 0 && island[i] != main { node.d = -node.d }
        }
        w.solid.lo,w.solid.hi = {},w.solid.dim-1
    }
    batch.revision += 1
    moving_revision += 1
}

parts_packet :: proc(pool: ^Part_Store,material: [2]u32,id: u32,dst: []u8) -> ([]u8,bool) {
    if pool.used == 0 { return nil,true }
    heads,points,faces := 0,0,0
    for ref in pool.items[:pool.used] {
        p := part_at(ref)
        if p.material != material { continue }
        points += p.n
        faces += p.count
        if shows_bolt(p) { heads += 1 }
    }
    if points == 0 { return nil,true }
    nv := points+heads*BOLT_VERTICES
    ni := 6*faces+heads*(BOLT_VERTICES/4)*6
    at := 12+36*nv
    if at+4*ni > len(dst) { return nil,false }
    base := raw_data(dst)
    put_word(base,0,id)
    put_word(base,4,u32(nv))
    put_word(base,8,u32(ni))
    first := 0
    for ref in pool.items[:pool.used] {
        p := part_at(ref)
        if p.material != material { continue }
        delta := p.pos-part_at(pool.items[0]).pos
        for point,j in piece_points(pool,p) {
            i := p.start+j
            vertex := pool.geometry.vertices[i]
            n := normal(transform_stock(p.basis,cast(Vec)vertex.n))
            paint := p.paint*(f32(vertex.finish)/255)
            v := dst[12+36*(first+j):][:36]
            mesh.put_point(v,mesh.Point(point+delta))
            mesh.put_point(v[12:],mesh.Point(n))
            mesh.put_stock_uv(v[24:],vertex.p)
            for c,k in paint { v[k+32] = u8(clamp(c*255,0,255)) }
            v[35] = mesh.stock_depth(vertex.p.z,f32(p.size.z)) if material[1] != 0 else 255
        }
        for q in pool.geometry.faces[p.first:p.first+p.count] {
            if !emit_quad(dst,&at,cast([4]u32)q+u32(first)) { return nil,false }
        }
        first += p.n
    }
    surface_end := at
    for ref in pool.items[:pool.used] {
        p := part_at(ref)
        if p.material != material || !shows_bolt(p) { continue }
        if !draw_link(p,part_at(pool.items[0]).pos,dst,&at,first) { return nil,false }
        first += BOLT_VERTICES
    }
    return shade_stock(dst,points,surface_end,at)
}

intersects :: proc(a,b,c,d: Vec) -> bool {
    return a.x <= d.x && a.y <= d.y && a.z <= d.z && b.x >= c.x && b.y >= c.y && b.z >= c.z
}

part_triangle :: proc(pool: ^Part_Store,p: ^Part,i: int) -> Face {
    q := pool.geometry.faces[p.first+i/2]
    v := piece_points(pool,p)
    a,c := p.pos+v[q[0]],p.pos+v[q[2]]
    if i%2 == 0 { return Face{a=a,b=c,c=p.pos+v[q[1]]} }
    return Face{a=a,b=p.pos+v[q[3]],c=c}
}

next_part_face :: proc(q: ^Query) -> bool {
    it := &q.pieces
    for ; it.port < len(boards); it.port += 1 {
        pool := boards[it.port].bus.scrap.parts
        if pool == nil { continue }
        for ; it.index < pool.used; it.index += 1 {
            p := part_at(pool.items[it.index])
            if p.holder != 0 || p == it.ignore || (it.settled_only && !p.rest) || !intersects(q.lo,q.hi,p.pos+p.lo,p.pos+p.hi) { continue }
            for it.triangle < 2*p.count {
                f := part_triangle(pool,p,it.triangle)
                it.triangle += 1
                face_bounds(&f)
                if !intersects(q.lo,q.hi,f.lo,f.hi) { continue }
                // A sharp crease can collapse a dual triangle to a line.
                // Tiny non-unit normals there would pin a falling piece.
                n := linalg.cross(f.b-f.a,f.c-f.a)
                area := length(n)
                if area <= 1e-6*max(dot(f.b-f.a,f.b-f.a),dot(f.c-f.a,f.c-f.a)) { continue }
                f.n = n/area
                q.current[0],it.current = f,p
                return true
            }
            it.triangle = 0
        }
        it.index = 0
    }
    return false
}


// Temporary bins for one sweep. A dense pair of contours can have hundreds
// of millions of vertex/triangle pairs. Index only if another part is near.
Part_Grid :: struct {
    scale: Vec,
    head: [16*16*16]u16,
    next: [MILL_VERTICES]u16,
}
sweep_grid: Part_Grid

part_cell :: proc(grid: ^Part_Grid,v: Vec) -> [3]int {
    cell: [3]int
    for x,i in v { cell[i] = int(clamp(x*grid.scale[i],0,15)) }
    return cell
}

index_points :: proc(grid: ^Part_Grid,p: ^Part,points: []Vec) {
    grid.head = {}
    for d,i in p.hi-p.lo { grid.scale[i] = 16/max(d,0.00001) }
    for v,i in points {
        cell := part_cell(grid,v-p.lo)
        k := cell.x+16*cell.y+256*cell.z
        grid.next[i],grid.head[k] = grid.head[k],u16(i+1)
    }
}

sweep_point :: proc(f: ^Face,at,delta: Vec,speed: f32,hit: ^Hit) -> bool {
    height := dot(at-f.a,f.n)
    if height < -0.00001 || height > hit.t*speed { return false }
    t := max(0,height/speed)
    target := at+delta*t
    if outside(f,target,1e-8) { return false }
    hit^ = {target,f.n,t}
    return true
}

// Sweep the contour against nearby faces. Reverse the displacement to
// bound the initial positions that could meet each triangle this tick.
sweep_part :: proc(scene: ^Scene,pool: ^Part_Store,p: ^Part,delta: Vec,hit: ^Hit) -> bool {
    a,b := p.pos+p.lo,p.pos+p.hi
    for x,k in delta { a[k] += min(x,0); b[k] += max(x,0) }
    latest_origin := b-(p.hi-p.lo)
    q := query(scene,a,b,0)
    q.pieces.ignore = p
    hit.t = 1
    grid := &sweep_grid
    points := piece_points(pool,p)
    found,indexed := false,false
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive || !intersects(a,b,f.lo,f.hi) { continue }
            speed := -dot(delta,f.n)
            if speed <= 1e-8 { continue }
            if q.pieces.current == nil || p.n < 64 {
                for v in points { if sweep_point(&f,p.pos+v,delta,speed,hit) { found = true } }
                continue
            }
            if !indexed {
                index_points(grid,p,points)
                indexed = true
            }
            lo := part_cell(grid,f.lo-latest_origin-0.00001)
            hi := part_cell(grid,f.hi-a+0.00001)
            for z in lo.z..=hi.z {
                for y in lo.y..=hi.y {
                    for x in lo.x..=hi.x {
                        i := grid.head[x+16*y+256*z]
                        for i != 0 {
                            if sweep_point(&f,p.pos+points[i-1],delta,speed,hit) { found = true }
                            i = grid.next[i-1]
                        }
                    }
                }
            }
        }
    }
    return found
}

// Released ranges can be recycled. Keep each surviving part's local
// triangle indices invariant when compacting the shared vertex bank.
remove_piece :: proc(b: ^Board,p: ^Part,seat: ^Billet = nil) {
    batch := &b.bus.scrap
    pool := batch.parts
    release_body(p)
    nv,nf := p.n,p.count
    copy(pool.geometry.vertices[p.start:],pool.geometry.vertices[p.start+nv:pool.nv])
    first := POINT_SLOTS-pool.nv
    copy(pool.points[first+nv:],pool.points[first:POINT_SLOTS-p.start-nv])
    copy(pool.geometry.faces[p.first:],pool.geometry.faces[p.first+nf:pool.nf])
    shift := false
    for ref,i in pool.items[:pool.used] {
        other := part_at(ref)
        if shift {
            other.start -= nv
            other.first -= nf
            pool.items[i-1] = ref
        }
        if other == p {
            if seat == nil {
                release_thing(ref)
            } else {
                // The fixture owns the frozen geometry until it is removed.
                // Keep the generation, dropping offsets into the compacted pool.
                seat.identity = ref
                p^ = Part{fitted=true,code=seat.code,size=seat.size,density=seat.density,paint=seat.paint}
            }
            shift = true
        }
    }
    pool.used -= 1
    pool.nv -= nv
    pool.nf -= nf
    batch.revision += 1
    moving_revision += 1
    if b.bus.stock.full { finish_stock(b) }
    wake_parts()
}

// Seat one is the local player. Borrow the sender during ordered input
// and the viewer during presentation. Never move a part with the camera.
work_seat: u32 = 1

carry_point :: proc(owner: u32, reach: f32, lateral: f32 = 0.27, drop: f32 = 0.24) -> Vec {
    eye,gaze,yaw := player_eye(),player_gaze(),session.heading
    if owner != work_seat && replication.carry_pose != nil {
        eye,gaze,yaw = replication.carry_pose(owner)
    }
    right := Vec{sine(yaw+HALF_PI),0,-sine(yaw)}
    return eye+gaze*reach+right*lateral-Vec{0,drop,0}
}

held_piece :: proc() -> (^Board,^Part) {
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            p := part_at(ref)
            if p.holder == work_seat { return b,p }
        }
    }
    return nil,nil
}

turn_piece :: proc(pool: ^Part_Store,p: ^Part,key: u32) {
    for &axis in p.basis {
        if key == 9 { axis.x,axis.z = axis.z,-axis.x }
        else { axis.y,axis.z = -axis.z,axis.y }
    }
    part_bounds(pool,p)
}

reset_bed :: proc(w: ^Billet) {
    w.identity = {}
    w.carrier,w.done = 0,false
    w.resolved,w.unresolved,w.finishing = {},false,false
    csg.blank(&w.solid)
    w.chart^ = {}
    w.revision += 1
}

// Preserve the original vertices and code when a finished part leaves
// its fixture. Scrap has no blueprint code and cannot satisfy a machine.
unseat_stock :: proc(w: ^Billet) -> (^Board,^Part) {
    if w.bolts > 0 || (w.carrier != 0 && w.carrier != work_seat) { return nil,nil }
    for b in boards {
        main: u32
        if w.bank == 0 {
            if &b.bus.stock != w { continue }
            if !csg.update(&w.solid,&w.surface) { return nil,nil }
            _,main = stock_groups(w)
            if main == 0 { return nil,nil }
        } else {
            found := false
            for &m in b.bus.fitted[:b.bus.seats] { if &m == w { found = true; break } }
            if !found { continue }
        }
        p := add_piece(b.bus.scrap.parts,w,main)
        if p == nil { return nil,nil }
        p.code,p.holder = w.code,work_seat
        b.bus.scrap.revision += 1
        if w.bank == 0 { reset_bed(w) } else { vacate(w) }
        return b,p
    }
    return nil,nil
}

fit_piece :: proc(src: ^Board,p: ^Part,seat: ^Billet) -> bool {
    if p.holder != 0 && p.holder != work_seat { return false }
    if !fits_drawing(seat,p.size,p.basis) { return false }
    bank,id := free_mount()
    if bank == nil || p.code != seat.code || p.code[0] == 0 || seat.bank != 0 { return false }
    pool := src.bus.scrap.parts
    copy(bank.vertices[:],pool.geometry.vertices[p.start:][:p.n])
    copy(bank.faces[:],pool.geometry.faces[p.first:][:p.count])
    seat.surface = {vertices=bank.vertices[:p.n],count=p.n}
    seat.faces = bank.faces[:p.count]
    seat.density=p.density
    seat.size,seat.paint = p.size,p.paint
    seat.bank,seat.empty = id,false
    hardware_changed()
    seat.revision += 1
    remove_piece(src,p,seat)
    return true
}

// Lower the complete contour onto the support. A ray through a bolt hole
// may see the bench below, while the carried plate spans the opening.
place_piece :: proc(scene: ^Scene,pool: ^Part_Store,p: ^Part,target: Vec,eye_height: f32) {
    lift := max(0,eye_height-target.y)
    p.pos = target+Vec{0,lift+0.001-p.lo.y,0}
    down := Vec{0,-lift,0}
    contact: Hit
    if sweep_part(scene,pool,p,down,&contact) {
        p.pos += down*contact.t+contact.normal*0.0001
    } else {
        p.pos += down
    }
    p.velocity,p.rest,p.holder = {},false,0
}

part_action :: proc(w: ^Actor_World,eye,ray: Vec,key:u32) -> cstring {
    b,p := held_piece()
    stock := carried_stock()
    if p == nil && stock == nil {
        when cfg.HAS_PHYSICS {
            if text := joint_action(&w.scene,eye,ray,key); text != nil { return text }
        }
        if key != 0 && key != 8 { return nil }
        contact: Hit
        if !trace(&w.scene,eye,ray*2.9,&contact,&p) || p == nil { return nil }
        if p.fitted { return nil }
        if has_link(p) {
            if key == 8 && dynamics.grip == 0 { dynamics.grip,dynamics.grip_owner,dynamics.notice = p.body,work_seat,0 }
            return "E   Lift assembly    Aim at bolt for controls"
        }
        if key == 8 {
            release_body(p)
            p.holder,p.rest,p.velocity,p.spin = work_seat,false,{},{}
            wake_parts()
        }
        return "E   Pick up part    H   Mark hole"
    }
    if p != nil && key == 42 {
        remove_piece(b,p)
        return "Recycled"
    }
    if key == 9 || key == 13 {
        if p == nil { b,p = unseat_stock(stock) }
        if p == nil { return "No free part storage" }
        turn_piece(b.bus.scrap.parts,p,key)
        b.bus.scrap.revision += 1
        return "Turn part"
    }
    origin,gaze := eye,ray
    if actor := aim_actor(w,&origin,&gaze); actor >= 0 {
        a := actor_at(w.actors[actor])
        if a.kind == .Board && boards[a.port].bus.gantry {
            if p == nil { return nil }
            bus := &boards[a.port].bus
            for &seat in bus.fitted[:bus.seats] {
                if seat.bank == 0 && seat.code == p.code {
                    if !fits_drawing(&seat,p.size,p.basis) { return "Stock dimensions do not match fixture" }
                    if key == 8 && !fit_piece(b,p,&seat) { return "No free mount storage" }
                    return "E   Fit workpiece"
                }
            }
        }
    }
    if key != 0 && key != 8 { return nil }
    hit: Hit
    if !trace(&w.scene,eye,ray*3.6,&hit) || hit.normal.y < 0.7 {
        return "Aim at a surface    F Turn    J Flip"
    }
    if key == 8 {
        if p == nil { b,p = unseat_stock(stock) }
        if p == nil { return "No free part storage" }
        place_piece(&w.scene,b.bus.scrap.parts,p,hit.p,eye.y)
        b.bus.scrap.revision += 1
        moving_revision += 1
    }
    return "E   Place part    F Turn    J Flip"
}

// Factory drawings already own an indexed triangle mesh. Recover cutter
// coordinates from the orthogonal mount basis once, on first detachment.
// A repeated last corner encodes a triangle in the contour quad stream.
factory_piece :: proc(w,out: ^Billet, vertices: []csg.Dual, faces: [][4]u16) -> bool {
    for &m in live_room.meshes {
        if stock_mesh(&live_room,m.owner) == w {
            return unpack_factory(w,out,m.packet[:m.n],vertices,faces)
        }
    }
    return false
}

unpack_factory :: proc(w,out: ^Billet,packet: []u8,vertices: []csg.Dual,faces: [][4]u16) -> bool {
    if len(packet) < 12 { return false }
    data := raw_data(packet)
    nv,ni := int(word_at(data,4)),int(word_at(data,8))
    if nv <= 0 || nv > len(vertices) || nv > 65536 || ni <= 0 || ni%3 != 0 ||
       ni/3 > len(faces) || 12+36*nv+4*ni > len(packet) { return false }
    inverse: [3]Vec
    for axis,i in w.basis {
        d := dot(axis,axis)
        if !(d > 0) { return false }
        inverse[i] = axis/d
    }
    for &vertex,i in vertices[:nv] {
        p := vec_at(data,12+36*u32(i))-w.origin
        n := vec_at(data,24+36*u32(i))
        v,g: Vec
        for axis,k in inverse {
            v[k] = dot(p,axis)
            g[k] = dot(n,w.basis[k])
        }
        vertex = {p=v.xzy,n=cast([3]i8)(normal(g.xzy)*127),finish=255}
    }
    indices := data[12+36*nv:]
    for &q,i in faces[:ni/3] {
        a,b,c := word_at(indices,u32(i*12)),word_at(indices,u32(i*12+4)),word_at(indices,u32(i*12+8))
        if max(a,b,c) >= u32(nv) { return false }
        q = {u16(a),u16(c),u16(b),u16(b)}
    }
    out.surface = {vertices=vertices[:nv],count=nv}
    out.faces = faces[:ni/3]
    return true
}
