// Each attached piece owns one incoming joint. The parent can have any
// number of children. Box3D body IDs survive compaction of a mill's mesh.
package simulation

import cfg "direct:cart/config"

import "engine:physics"

import "core:math/linalg"
import "engine:mesh"

Part_Link :: struct {
    head,seat: Bore,
    hinge,running: bool,
}

find_body :: proc(body: u64) -> (^Board,^Part) {
    if body != 0 {
        for b in boards {
            pool := b.bus.scrap.parts
            if pool == nil { continue }
            for ref in pool.items[:pool.used] {
                p := part_at(ref)
                if p.body == body { return b,p }
            }
        }
    }
    return nil,nil
}

has_link :: proc(p: ^Part) -> bool {
    if p.joint != 0 { return true }
    if p.body == 0 { return false }
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            v := part_at(ref)
            if v.parent == p.body { return true }
        }
    }
    return false
}

unbolt :: proc(b: ^Board,p: ^Part) {
    if p.joint == 0 { return }
    when cfg.HAS_PHYSICS { physics.disconnect(&p.rigid) }
    p.link = {}
    b.bus.scrap.revision += 1
    wake_parts()
}

clear_mark :: proc() {
    if b,_ := find_body(dynamics.selected); b != nil { b.bus.scrap.revision += 1 }
    dynamics.selected,dynamics.notice = 0,0
}

release_links :: proc(p: ^Part) {
    if dynamics.selected == p.body { clear_mark() }
    if dynamics.grip == p.body { dynamics.grip = 0 }
    // Clear child handles before Box3D destroys the parent.
    p.link = {}
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            v := part_at(ref)
            if v.parent == p.body {
                physics.disconnect(&v.rigid)
                v.link = {}
                v.rest = false
                b.bus.scrap.revision += 1
            }
        }
    }
}

// Both ends of a through-hole belong to the same fastener.
overlaps_bore :: proc(p: ^Part,a,b: Bore) -> bool {
    extent := (a.radius+b.radius)/length(p.basis[0])
    return min(length(a.front-b.front),length(a.front-b.back)) < extent
}

hole_used :: proc(p: ^Part,seat: Bore) -> bool {
    if p.joint != 0 && overlaps_bore(p,seat,p.link.head) { return true }
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            v := part_at(ref)
            if v.parent == p.body && overlaps_bore(p,seat,v.link.seat) {
                return true
            }
        }
    }
    return false
}

// Shortest rotation between the two bore axes. Preserve the player's
// twist about the shank. Opposed axes require an explicit half turn.
align_bore :: proc(basis: ^[3]Vec,from,to: Vec) {
    k := linalg.cross(from,to)
    c := dot(from,to)
    if c < -0.99999 {
        axis := normal(linalg.cross(from,Vec{1,0,0} if abs(from.x) < 0.9 else Vec{0,1,0}))
        for &v in basis { v = 2*axis*dot(axis,v)-v }
        return
    }
    for &v in basis {
        r := linalg.cross(k,v)
        v += r+linalg.cross(k,r)/(1+c)
    }
}

add_body :: proc(pool: ^Part_Store,p: ^Part) {
    physics.create(&p.rigid,p.lo,p.hi,p.density,piece_points(pool,p),pool.geometry.faces[p.first:p.first+p.count])
}

seat_bores :: proc(scene: ^Scene,owner: ^Board,p: ^Part,head: Bore,base: ^Part,seat: Bore) -> bool {
    axis := bore_axis(base,seat)
    pivot := bore_world(base,seat.front)
    pool := owner.bus.scrap.parts
    // Seat the lower face on the chosen support. Test the final approach
    // before changing the solver, so a blocked fit leaves both bodies intact.
    old := p^
    align_bore(&p.basis,bore_axis(p,head),axis)
    p.pos = pivot+axis*0.001-transform_stock(p.basis,head.back-p.center)
    part_bounds(pool,p)
    travel := axis*0.025
    p.pos += travel
    hit: Hit
    if sweep_part(scene,pool,p,-travel,&hit) {
        p^ = old
        part_bounds(pool,p)
        return false
    }
    p.pos -= travel
    return true
}

join_parts :: proc(scene: ^Scene,owner: ^Board,p: ^Part,head: Bore,
                   base: ^Part,seat: Bore,hinge: bool) -> cstring {
    if p == base || p.body == 0 || base.body == 0 { return "Choose another loose part" }
    if has_link(p) { return "Start with a free piece" }
    if hole_used(base,seat) { return "That hole already has a bolt" }
    old := p^
    if !seat_bores(scene,owner,p,head,base,seat) { return "No room to seat the part" }
    pivot,axis := bore_world(base,seat.front),bore_axis(base,seat)
    pool := owner.bus.scrap.parts
    release_body(p)
    p.velocity,p.spin,p.rest = base.velocity,base.spin,false
    add_body(pool,p)
    if !physics.connect(&base.rigid,&p.rigid,pivot,axis,hinge) {
        release_body(p)
        p^ = old
        p.body = 0
        part_bounds(pool,p)
        add_body(pool,p)
        return "Could not fit bolt"
    }
    p.link = {head,seat,hinge,false}
    owner.bus.scrap.revision += 1
    moving_revision += 1
    wake_parts()
    return "Pivot fitted    J   Motor    F   Unbolt" if hinge else "Bolted    E   Lift    F   Unbolt"
}

joint_notice :: proc(message: cstring) -> cstring {
    dynamics.notice,dynamics.message = 125,message
    return message
}

Bore_Mark :: struct {
    selected: u64,
    hole: Bore,
}

choose_hole :: proc(scene: ^Scene,eye,ray: Vec,key: u32,mark: ^Bore_Mark) -> cstring {
    b,p,hole := pick_bore(scene,eye,ray)
    if p == nil || p.fitted { return joint_notice("Aim at a clear through-hole on a loose part") }
    if mark.selected == 0 {
        if has_link(p) { return joint_notice("Select a free piece first, then the assembly") }
        mark^ = {p.body,hole}
        if mark != &dynamics.mark { return "Hole marked" }
        dynamics.notice = 0
        b.bus.scrap.revision += 1
        return "Hole marked    H   Bolt    J   Pivot    F   Cancel"
    }
    owner,src := find_body(mark.selected)
    if src == nil || length(bore_world(src,mark.hole.front)-eye) > 3.6 {
        if mark == &dynamics.mark { clear_mark() } else { mark^ = {} }
        return joint_notice("Bring the two pieces within reach")
    }
    result := join_parts(scene,owner,src,mark.hole,p,hole,key == 13)
    if src.body != mark.selected { mark^ = {} }
    return joint_notice(result)
}

// A head sits over empty space in the picking mesh. Test its actual
// position before the ray continues through to the other body.
aim_fastener :: proc(scene: ^Scene,eye,ray: Vec) -> (^Board,^Part) {
    best := f32(3.6)
    owner: ^Board
    part: ^Part
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            p := part_at(ref)
            if p.fitted || p.joint == 0 { continue }
            h := p.link.head
            at := bore_world(p,h.front)
            delta := at-eye
            depth := dot(delta,ray)
            if depth <= 0 || depth >= best || length(delta-ray*depth) > max(0.036,1.5*h.radius) { continue }
            obstacle: ^Part
            hit: Hit
            if trace(scene,eye,delta*0.999,&hit,&obstacle) && obstacle != p { continue }
            best,owner,part = depth,b,p
        }
    }
    return owner,part
}

joint_action :: proc(scene: ^Scene,eye,ray: Vec,key: u32) -> cstring {
    d := &dynamics
    if !d.open { return nil }
    if d.grip != 0 && d.grip_owner == work_seat {
        if key == 8 || key == 9 { d.grip = 0; return "Released" }
        return "E   Release assembly"
    }
    if key == 0 && d.notice > 0 { return d.message }
    if d.selected != 0 {
        if key == 9 || key == 42 { clear_mark(); return "Cancelled" }
        if key == 11 || key == 13 { return choose_hole(scene,eye,ray,key,&dynamics.mark) }
        return "Aim at second hole    H   Bolt    J   Pivot    F   Cancel"
    }
    if key == 11 { return choose_hole(scene,eye,ray,key,&dynamics.mark) }
    b,p := aim_fastener(scene,eye,ray)
    if p == nil { return nil }
    if d.grip != 0 { return "Assembly in use" }
    if key == 8 { d.grip,d.grip_owner = p.body,work_seat; d.notice = 0; return "E   Release assembly" }
    if key == 9 { unbolt(b,p); return joint_notice("Unbolted") }
    if !p.link.hinge { return "E   Lift assembly    F   Unbolt" }
    if key == 13 {
        p.link.running = !p.link.running
        physics.motor(&p.rigid,2.0 if p.link.running else 0,12 if p.link.running else 0)
        wake_parts()
        d.notice = 0
    }
    return "J   Stop motor    F   Unbolt    E   Lift" if p.link.running else "J   Run motor    F   Unbolt    E   Lift"
}

shows_bolt :: proc(p: ^Part) -> bool {
    if p.fitted { return false }
    return p.joint != 0 || (p.body != 0 && dynamics.selected == p.body)
}

draw_link :: proc(p: ^Part,offset: Vec,dst: []byte,at: ^int,first: int) -> bool {
    h := dynamics.hole
    color := mesh.Point{0.50,1,0.35}
    if p.joint != 0 {
        h = p.link.head
        color = {0.98,0.64,0.24}
        if p.link.hinge { color = {0.23,0.86,1} }
        if p.link.running { color = {0.18,1,0.57} }
    }
    center := bore_world(p,h.front)
    n := bore_axis(p,h)
    u := normal(linalg.cross(n,Vec{1,0,0} if abs(n.x) < 0.9 else Vec{0,1,0}))
    radius := h.radius*0.58
    depth := length(center-bore_world(p,h.back))
    if _,base := find_body(p.parent); base != nil {
        radius = min(radius,p.link.seat.radius*0.85)
        depth = length(center-bore_world(base,p.link.seat.back))
    }
    return write_bolt(dst,at,first,center-offset,{u,n,linalg.cross(u,n)},radius,depth,color)
}
