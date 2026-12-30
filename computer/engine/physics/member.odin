// Each member owns its incoming joint. Disconnect children before removing
// their parent. A solver handle only lives for the current room.
package physics

import "core:math/linalg"

Member :: struct {
    body, joint, parent: u64,
    pos, velocity, spin: Vec,
    basis, initial: [3]Vec,
    radius: f32,
}

// Hull points have already been transformed into the starting orientation.
// Box3D reports rotation relative to that pose.
create :: proc(m: ^Member, lo, hi: Vec, density: f32, points: []Vec, faces: [][4]u16 = nil) -> bool {
    if m.body != 0 || density <= 0 { return false }
    low, high := lo, hi
    m.initial = m.basis
    m.radius = max(linalg.length(lo), linalg.length(hi))
    mass,valid := measure(points,faces,density)
    m.body = fb_rigid_add(&m.pos, &m.velocity, &m.spin, raw_data(points), i32(len(points)), &low, &high, density, &mass if valid else nil)
    return m.body != 0
}

place :: proc(m: ^Member, pos, half: Vec, density: f32, points: []Vec = nil) -> bool {
    if m.body != 0 { return false }
    m.pos = pos
    m.basis = {{1,0,0},{0,1,0},{0,0,1}}
    return create(m, -half, half, density, points)
}

connect :: proc(parent, child: ^Member, pivot, axis: Vec, hinge: bool) -> bool {
    if parent.body == 0 || child.body == 0 || parent == child || child.joint != 0 { return false }
    if linalg.length(axis) < 0.001 { return false }
    p, n := pivot, linalg.normalize(axis)
    child.joint = fb_rigid_join(parent.body, child.body, &p, &n, i32(hinge))
    if child.joint == 0 { return false }
    child.parent = parent.body
    return true
}

Suspension :: struct {
    hertz, damping, travel: f32,
}

suspend :: proc(parent, child: ^Member, axis: Vec, spring: Suspension) -> bool {
    if parent.body == 0 || child.body == 0 || parent == child || child.joint != 0 { return false }
    if linalg.length(axis) < 0.001 || spring.hertz <= 0 || spring.damping < 0 || spring.travel <= 0 { return false }
    n := linalg.normalize(axis)
    child.joint = fb_rigid_wheel(parent.body, child.body, &child.pos, &n, spring.hertz, spring.damping, spring.travel)
    if child.joint == 0 { return false }
    child.parent = parent.body
    return true
}

motor :: proc(m: ^Member, speed, torque: f32) {
    if m.joint != 0 { fb_rigid_motor(m.joint, speed, torque) }
}

disconnect :: proc(m: ^Member) {
    if m.joint != 0 { fb_rigid_unjoin(m.joint) }
    m.joint, m.parent = 0, 0
}

remove :: proc(m: ^Member) {
    disconnect(m)
    if m.body != 0 { fb_rigid_remove(m.body) }
    m.body = 0
}

sync :: proc(m: ^Member) -> bool {
    if m.body == 0 { return false }
    axes: [3]Vec
    active := fb_rigid_read(m.body, &m.pos, &m.velocity, &m.spin, &axes)
    for v, i in m.initial {
        m.basis[i] = axes[0]*v.x + axes[1]*v.y + axes[2]*v.z
    }
    return active != 0
}
