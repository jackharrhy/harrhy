// Loose bodies use the guest's fixed simulation clock. Never send physics
// handles to the host. A room owns the solver and every backing allocation.
package simulation

import cfg "direct:cart/config"

import "engine:physics"

import "core:math/linalg"

Dynamics :: struct {
    assemblies: ^Assembly,
    memory: []byte,
    open, dirty: bool,
    lo, hi: Vec,
    revision: u32,
    using mark: Bore_Mark,
    grip: u64,
    grip_owner: u32,
    message: cstring,
    notice: int,
}
dynamics: Dynamics

close_dynamics :: proc() {
    when cfg.HAS_PHYSICS { if dynamics.open { physics.fb_rigid_close() } }
    for dynamics.assemblies != nil {
        a := dynamics.assemblies
        dynamics.assemblies = a.next
        a^ = {}
    }
    dynamics = {}
    wheels = {}
}

release_body :: proc(p: ^Part) {
    when cfg.HAS_PHYSICS {
        if p.body == 0 { return }
        release_links(p)
        physics.remove(&p.rigid)
    }
}

wake_parts :: proc() {
    for b in boards {
        pool := b.bus.scrap.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            p := part_at(ref)
            if p.fitted && p.body == 0 { continue }
            if p.holder != 0 { release_body(p) }
            when cfg.HAS_PHYSICS { if p.body != 0 { physics.fb_rigid_wake(p.body) } }
            p.rest = false
        }
    }
}

// Discard solver handles before a live edit reuses the board's storage.
release_machine :: proc(bus: ^Local_Bus) {
    release_thing(bus.stock.identity)
    bus.stock.identity = {}
    if pool := bus.scrap.parts; pool != nil {
        // Links may still resolve other parts while detaching a body.
        if dynamics.open {
            for ref in pool.items[:pool.used] { release_body(part_at(ref)) }
        }
        for ref in pool.items[:pool.used] { release_thing(ref) }
        reset_pool(pool)
    }
    for &m in bus.fitted[:bus.seats] {
        if dynamics.open { release_drive(&m) }
        release_thing(m.identity)
        m.identity = {}
    }
}

release_drive :: proc(m: ^Billet) {
    when cfg.HAS_PHYSICS {
        if m.drive != 0 { physics.fb_rigid_remove(m.drive); m.drive = 0 }
    }
}

drive_mounts :: proc() -> bool {
    active := false
    for b in boards {
        bus := &b.bus
        for &m in bus.fitted[:bus.seats] {
            if m.channel == 0 { continue }
            if m.bank == 0 || m.empty || m.carrier != 0 {
                release_drive(&m)
                continue
            }
            center,_ := fixture_bounds(bus,&m)
            if m.drive == 0 {
                axes := m.basis
                half := cast(Vec)m.size.xzy*0.5
                for &a,k in axes {
                    half[k] *= length(a)
                    a = normal(a)
                }
                m.drive = physics.fb_rigid_mount(&center,&axes,&half)
            }
            // Set even a stationary target to cancel the previous velocity.
            if physics.fb_rigid_drive(m.drive,&center,DT) != 0 { active = true }
        }
    }
    return active
}

// Rebuild only when a body approaches the edge of the cached room patch.
// Feed the same triangles as player collision, with normals facing out.
// Separation and broadphase are sequential so their work buffers can alias.
ground_patch :: proc(scene: ^Scene,lo,hi: Vec) {
    d := &dynamics
    d.lo,d.hi = lo-1,hi+1
    q := query(scene,d.lo,d.hi,0)
    q.fixed_only = true
    vertices := (cast([^]Vec)raw_data(island[:]))[:size_of(island)/size_of(Vec)]
    at := 0
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive || !intersects(d.lo,d.hi,f.lo,f.hi) { continue }
            if at+3 > len(vertices) { return }
            area := dot(linalg.cross(f.b-f.a,f.c-f.a),f.n)
            if abs(area) < 1e-10 { continue }
            vertices[at],vertices[at+1],vertices[at+2] = f.a,f.b,f.c
            if area < 0 { vertices[at+1],vertices[at+2] = f.c,f.b }
            at += 3
        }
    }
    physics.fb_rigid_ground(raw_data(vertices),i32(at))
    d.dirty,d.revision = false,cutters.revision
}

move_scrap :: proc(scene: ^Scene) {
    when cfg.HAS_PHYSICS { step_parts(scene) }
}

step_parts :: proc(scene: ^Scene) {
    d := &dynamics
    if len(d.memory) == 0 { return }
    if d.notice > 0 { d.notice -= 1 }
    if d.open && d.revision != cutters.revision { d.dirty = true; wake_parts() }
    loose_active := false
    lo,hi := Vec{1e9,1e9,1e9},Vec{-1e9,-1e9,-1e9}
    for b in boards {
        batch := &b.bus.scrap
        pool := batch.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            p := part_at(ref)
            if p.fitted && p.body == 0 { continue }
            if p.holder != 0 {
                release_body(p)
                old := p.pos
                p.pos = carry_point(p.holder,0.89)
                if old != p.pos {
                    if pool.used > 1 { batch.revision += 1 }
                    moving_revision += 1
                }
                continue
            }
            if p.body == 0 {
                if !open_dynamics() { return }
                add_body(pool,p)
            }
            loose_active ||= !p.rest
            for k in 0..<3 {
                lo[k] = min(lo[k],p.pos[k]+p.lo[k])
                hi[k] = max(hi[k],p.pos[k]+p.hi[k])
            }
        }
    }
    active := loose_active
    if wheels.slot != 0 {
        a := actor_at(live_room.actors[wheels.slot-1])
        p,half := keyboard_box(a)
        if !open_dynamics() { return }
        if wheels.body == 0 { wheels.body = physics.fb_rigid_cart(&p,&half) }
        target := player_eye()+player_gaze()*wheels.reach-wheels.handle
        target.y = p.y
        if length(target-p)>2.4 { wheels.grabbed = false }
        if wheels.grabbed { physics.fb_rigid_pull(wheels.body,&target) }
        for k in 0..<3 {
            lo[k] = min(lo[k],p[k]-half[k])
            hi[k] = max(hi[k],p[k]+half[k])
        }
        active = true
    }
    assembly_bounds(&lo,&hi)
    active ||= d.assemblies != nil
    if !d.open || lo.x > hi.x { return }
    if d.grip != 0 {
        target := carry_point(d.grip_owner,1.35,0,0.12)
        physics.fb_rigid_pull(d.grip,&target)
        active = true
    }
    if !drive_mounts() && !active { return }
    for k in 0..<3 { d.dirty ||= lo[k] < d.lo[k]+0.2 || hi[k] > d.hi[k]-0.2 }
    if d.dirty { ground_patch(scene,lo,hi) }
    // Thin cut plates rock on triangle seams at 200 Hz. Keep the same
    // room clock and step once, refining only when loose bodies are awake.
    physics.fb_rigid_step(DT,3 if loose_active else 2)
    assembly_sync()
    if wheels.body != 0 {
        a := actor_at(live_room.actors[wheels.slot-1])
        old,half := keyboard_box(a)
        p,v,spin: Vec
        axes: [3]Vec
        physics.fb_rigid_read(wheels.body,&p,&v,&spin,&axes)
        // The player uses a swept hull outside Box3D. Stop before pinning it.
        low := p-half
        high := p+half
        foot := player.p
        near := Vec{clamp(foot.x,low.x,high.x),foot.y,clamp(foot.z,low.z,high.z)}
        if length(near-foot)<cfg.MOVE_RADIUS && foot.y<high.y && foot.y+cfg.MOVE_STAND>low.y {
            wheels.grabbed = false
            p = old
        }
        a.offset += p-old
        if !wheels.grabbed {
            physics.fb_rigid_remove(wheels.body)
            wheels = {}
        }
    }
    for b in boards {
        batch := &b.bus.scrap
        pool := batch.parts
        if pool == nil { continue }
        for ref in pool.items[:pool.used] {
            p := part_at(ref)
            if p.body == 0 { continue }
            old := p.pos
            before := p.basis
            p.rest = !physics.sync(&p.rigid)
            if before != p.basis { part_bounds(pool,p) }
            if before != p.basis || (pool.used > 1 && p.pos != old) { batch.revision += 1 }
            if before != p.basis || p.pos != old { moving_revision += 1 }
        }
    }
}
