// A fixture fixes the pose. Fasteners lock that pose to the driven frame.
// The drawing supplies the hole pitch and shank radius in encoder units.
package simulation

import "core:math/linalg"
import "engine:mesh"
import "engine:archive"


hardware_changed :: proc() {
    dynamics.dirty = true
    wake_parts()
    moving_revision += 1
}

loose_joint :: proc(m: ^Billet) -> bool { return m.pattern.z > 0 && m.bolts < 4 }

bolt_center :: proc(m: ^Billet,i: int) -> Vec {
    // Cross-tighten opposite corners in pairs.
    corners := [4]Vec{{-1,-1,0},{1,1,0},{-1,1,0},{1,-1,0}}
    return m.pattern*corners[i]*0.5
}

// Intersect a line parallel to the tool with the actual frozen contour.
// The highest hit determines where the washer bears on the stock.
top_at :: proc(m: ^Billet,p: Vec) -> (z: f32, hit: bool) {
    v := m.surface.vertices
    z = -1e9
    for q in m.faces {
        a,c := v[q[0]].p,v[q[2]].p
        for j in ([2]int{1,3}) {
            b := v[q[j]].p
            if p.x < min(a.x,b.x,c.x) || p.x > max(a.x,b.x,c.x) ||
               p.y < min(a.y,b.y,c.y) || p.y > max(a.y,b.y,c.y) { continue }
            u,w,r := b-a,c-a,p-a
            det := u.x*w.y-u.y*w.x
            if abs(det) < 0.00001 { continue }
            s,t := (r.x*w.y-r.y*w.x)/det,(u.x*r.y-u.y*r.x)/det
            if s < -0.0001 || t < -0.0001 || s+t > 1.0001 { continue }
            z,hit = max(z,a.z+u.z*s+w.z*t),true
        }
    }
    return
}

seat_depth :: proc(m: ^Billet,i: int) -> (height: f32, fits: bool) {
    p := bolt_center(m,i)
    if _,hit := top_at(m,p); hit { return }
    height = -1e9
    support := 0
    for axis in ([4]Vec{{1,0,0},{-1,0,0},{0,1,0},{0,-1,0}}) {
        d := axis*m.pattern.z
        if _,hit := top_at(m,p+d); hit { return height,false }
        if z,hit := top_at(m,p+d*2.5); hit {
            support += 1
            height = max(height,z)
        }
    }
    return height,support >= 3
}

tighten :: proc(m: ^Billet,key: u32) -> cstring {
    if key == 9 {
        if m.bolts > 0 { m.bolts -= 1; m.revision += 1 }
        else { m.carrier = work_seat; hardware_changed() }
        m.blocked = false
    }
    if key == 8 && loose_joint(m) {
        z,ok := seat_depth(m,int(m.bolts))
        m.blocked = !ok
        if ok {
            m.shoulder[m.bolts] = z
            m.bolts += 1
            m.revision += 1
        }
    }
    work_prompt = {}
    put(&work_prompt,string(cast(cstring)&m.code[0]))
    put(&work_prompt,"    Bolts ")
    number(&work_prompt,m.bolts)
    put(&work_prompt,"/4")
    if m.blocked { put(&work_prompt,"    Bore obstructed") }
    else if loose_joint(m) { put(&work_prompt,"    E   Tighten") }
    else { put(&work_prompt,"    P   Power on") }
    put(&work_prompt,"    F   ")
    put(&work_prompt,"Loosen" if m.bolts > 0 else "Remove")
    return terminate(&work_prompt)
}

// Each ring shares the same six sectors. Sweep from the shank up to the
// washer, over the head and down into a recessed hex socket.
BOLT_VERTICES :: 6*7*4
bolt_heads :: proc(m: ^Billet,dst: []byte,at: ^int) -> bool {
    for i in 0..<int(m.bolts) {
        center := bolt_center(m,i)
        center.z = m.shoulder[i]
        origin := m.origin+transform_stock(m.basis,center)
        if !write_bolt(dst,at,m.surface.count+i*BOLT_VERTICES,origin,m.basis,
                       m.pattern.z,f32(m.size.z)+center.z,{0.88,0.64,0.27}) { return false }
    }
    return true
}

write_bolt :: proc(dst: []byte,at: ^int,first: int,origin: Vec,basis: [3]Vec,
                   r,depth: f32,tint: mesh.Point) -> bool {
    if len(dst)-at^ < BOLT_VERTICES*6 { return false }
    vertex := first
    section := [8][2]f32{{1,-depth},{1,0},{2.9,0},{2.9,0.42},
                          {2,0.42},{2,2.1},{0.86,2.1},{0.86,1.04}}
    for side in 0..<6 {
        dirs: [2]Vec
        for &d,k in dirs {
            t := f32(side+k)*HALF_PI*(2.0/3.0)
            d = Vec{sine(t+HALF_PI),sine(t),0}*r
        }
        for layer in 0..<7 {
            pts: [4]mesh.Point
            for st,k in ([4][2]int{{0,0},{1,0},{1,1},{0,1}}) {
                spec := section[layer+st.y]
                z := spec.y if layer+st.y == 0 else spec.y*r
                local := dirs[st.x]*spec.x+Vec{0,0,z}
                pts[k] = mesh.Point(origin+transform_stock(basis,local))
            }
            n := linalg.normalize(linalg.cross(pts[3]-pts[0],pts[1]-pts[0]))
            paint := tint*(0.87+0.31*n.y+0.24*n.x)
            if layer == 6 { paint *= 0.23 }
            mesh.panel(dst[12+vertex*36:],dst[at^:],u32(vertex),pts,n,paint)
            at^ += 24
            vertex += 4
        }
    }
    return true
}

// Use the same calibrated axes for mesh instances and the collision walker.
joint_position :: proc(bus: ^Local_Bus,channel: u32) -> Vec {
    if channel == 0 { return {} }
    q := bus.axes
    axes := bus.stock.basis
    offset := axes[2]*q.y
    if channel == archive.CARRIAGE || channel == archive.TOOL { offset += axes[0]*q.x }
    if channel == archive.TOOL { offset.y += axes[1].y*q.z }
    return offset
}

fixture_bounds :: proc(bus: ^Local_Bus,w: ^Billet) -> (center,ext: Vec) {
    half := cast(Vec)w.size.xzy*0.5
    center = w.origin+joint_position(bus,w.channel)-w.basis[1]*half.y
    for a,k in w.basis {
        for d,i in a { ext[i] += abs(d)*half[k] }
    }
    return
}

Fixture_Cursor :: struct { port,slot,triangle: int }

// Mounted stock has an oriented envelope. Unlike a permanent room plane,
// a removable deck can vanish, move to another frame or return to its seat.
next_fixture :: proc(q: ^Query) -> bool {
    it := &q.fixtures
    for ; it.port < len(boards); it.port += 1 {
        bus := &boards[it.port].bus
        for ; it.slot < int(bus.seats); it.slot += 1 {
            w := &bus.fitted[it.slot]
            if w.carrier != 0 || w.bank == 0 || w.empty { continue }
            // Moving joints don't form part of the cached static triangle soup.
            if q.fixed_only && w.channel != 0 { continue }
            axes := w.basis
            half := cast(Vec)w.size.xzy*0.5
            center,ext := fixture_bounds(bus,w)
            for &a,k in axes { a *= half[k] }
            if !intersects(center-ext,center+ext,q.lo,q.hi) { continue }
            if box_triangle(q,it,center,axes) { return true }
            it.triangle = 0
        }
        it.slot = 0
    }
    return false
}

box_triangle :: proc(q: ^Query,it: ^Fixture_Cursor,center: Vec,axes: [3]Vec) -> bool {
    for it.triangle < 12 {
        t := it.triangle
        it.triangle += 1
        k := t/4
        z := axes[k]*(f32(t/2%2)*2-1)
        x,y := axes[(k+1)%3],axes[(k+2)%3]
        o := center+z
        f := Face{a=o-x-y,b=o+x-y,c=o+x+y,n=normal(z)}
        if t%2 == 1 { f.b,f.c = f.c,o-x+y }
        face_bounds(&f)
        if !intersects(f.lo,f.hi,q.lo,q.hi) { continue }
        if dot(linalg.cross(f.b-f.a,f.c-f.a),f.n) < 0 { f.b,f.c = f.c,f.b }
        q.current[0] = f
        return true
    }
    return false
}

// Follow just the mobile colliders, including on maps with thousands of actors.
first_furniture: int
next_furniture :: proc(q: ^Query) -> bool {
    it := &q.keyboards
    if it.slot == 0 { it.slot,it.port = 1,first_furniture }
    for it.port > 0 && it.port <= len(live_room.actors) {
        a := actor_at(live_room.actors[it.port-1])


        center,half := keyboard_box(a)
        keys := a.flags & archive.PANEL_KEYS != 0
        for it.slot <= (keys ? 1 : 3) {
            if !keys {
                if !q.pieces.settled_only { break }
                center = rack_center(a)
                switch it.slot {
                case 1: center += a.bay + Vec{0,0.48,0}; half = {0.69,0.87,0.39}
                case 2: center += a.offset+Vec{0,0.43,0}; half = {0.64,0.79,0.32}
                case 3: center.y -= 0.73; half = {0.64,0.6,0.51}
                }
            }
            if intersects(center-half,center+half,q.lo,q.hi) {
                axes := [3]Vec{{half.x,0,0},{0,half.y,0},{0,0,half.z}}
                if box_triangle(q,it,center,axes) { return true }
            }
            it.triangle = 0
            it.slot += 1
        }
        it.slot,it.port = 1,a.next_furniture_slot
    }
    return false
}
