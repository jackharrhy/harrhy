// A game owns the member storage and construction rules. The room owns
// the solver. Only the guest ever sees body and constraint handles.
package simulation

import cfg "direct:cart/config"

import "engine:physics"

// A borrowed CNC member remains in the Thing pool. Never retain its address
// across pool growth, or integrate a second copy of its body.
Assembly_Slot :: struct {
    owned: physics.Member,
    part: Thing_Id,
}

assembly_member :: proc(slot: ^Assembly_Slot) -> ^physics.Member {
    if slot.part.generation == 0 { return &slot.owned }
    p := part_at(slot.part)
    if p == nil || !p.fitted { return nil }
    return &p.rigid
}

Assembly :: struct {
    members: []Assembly_Slot,
    next: ^Assembly,
}

open_dynamics :: proc() -> bool {
    when cfg.HAS_PHYSICS {
        if dynamics.open { return true }
        if len(dynamics.memory) == 0 {
            // No equipment in this room. Back the solver on first use.
            if !reserve_solver(0) { return false }
        }
        physics.fb_rigid_open(raw_data(dynamics.memory),u32(len(dynamics.memory)))
        dynamics.open,dynamics.dirty = true,true
        return true
    } else { return false }
}

reserve_solver :: proc(extra: int) -> bool {
    bytes := 2*1024*1024 + extra
    if bytes <= 0 || bytes > int(max(i32)) { return false }
    ptr := cast([^]byte)room_memory(u32(bytes))
    if ptr == nil { return false }
    dynamics.memory = ptr[:bytes]
    return true
}

assembly_begin :: proc(a: ^Assembly, members: []Assembly_Slot) -> bool {
    if len(a.members) != 0 || len(members) == 0 || !open_dynamics() { return false }
    for &m in members { m = {} }
    a^ = {members,dynamics.assemblies}
    dynamics.assemblies = a
    dynamics.dirty = true
    return true
}

assembly_remove :: proc(a: ^Assembly) {
    link := &dynamics.assemblies
    for link^ != nil && link^ != a { link = &link^^.next }
    if link^ == nil { return }
    for &slot in a.members {
        if m := assembly_member(&slot); m != nil { physics.disconnect(m) }
    }
    for &slot in a.members {
        if slot.part.generation == 0 { physics.remove(&slot.owned) }
        else if p := part_at(slot.part); p != nil && p.fitted { release_body(p) }
        slot = {}
    }
    link^ = a.next
    a^ = {}
    dynamics.dirty = true
}

assembly_bounds :: proc(lo,hi: ^Vec) {
    for a := dynamics.assemblies; a != nil; a = a.next {
        for &slot in a.members {
            m := &slot.owned
            if m.body == 0 { continue }
            for k in 0..<3 {
                lo[k] = min(lo[k],m.pos[k]-m.radius)
                hi[k] = max(hi[k],m.pos[k]+m.radius)
            }
        }
    }
}

assembly_sync :: proc() {
    for a := dynamics.assemblies; a != nil; a = a.next {
        for &slot in a.members {
            if slot.owned.body != 0 { physics.sync(&slot.owned) }
        }
    }
}

// A fitted part stays in its source mesh batch. Keep its generational ID
// across allocations, never a borrowed Thing pointer.
Fitting :: struct {
    id: Thing_Id,
    basis: [3]Vec,
}

assembly_fit_piece :: proc(p: ^Part, pos: Vec) -> (Fitting,bool) {
    if p == nil || p.fitted || has_link(p) { return {},false }
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            if part_at(ref) != p { continue }
            release_body(p)
            p.holder,p.fitted = 0,true
            p.pos,p.velocity,p.spin = pos,{},{}
            b.bus.scrap.revision += 1
            moving_revision += 1
            return {ref,p.basis},true
        }
    }
    return {},false
}

position_piece :: proc(f: Fitting,pos: Vec,live: bool) -> bool {
    p := part_at(f.id)
    if p == nil || !p.fitted { return false }
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            if ref != f.id { continue }
            release_body(p)
            p.pos,p.basis,p.velocity,p.spin,p.rest = pos,f.basis,{},{},false
            part_bounds(pool,p)
            b.bus.scrap.revision += 1
            moving_revision += 1
            if live { add_body(pool,p) }
            return !live || p.body != 0
        }
    }
    return false
}
