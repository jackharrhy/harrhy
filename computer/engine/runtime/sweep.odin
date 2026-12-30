// A swept road consists of runs of cross sections. Each run has its own
// bounds and material. Only the ends of the whole profile have caps.
package simulation

import "core:math/linalg"

Sweep_Set :: struct {
    data: [^]u8,
    bytes: u32,
}

SWEEP_HEADER :: 40
SOLID_ROW :: 68
ROAD_SOLID :: 1
ROAD_START :: 2
ROAD_END :: 4
ROAD_FLAT :: 8

Run :: struct {
    rows: [^]u8,
    n, flags, stride, sides, caps: u32,
}

read_run :: proc(p: [^]u8) -> Run {
    flags := word_at(p, 4)
    flat := flags & ROAD_FLAT != 0
    caps := u32(flags & ROAD_START != 0) + u32(flags & ROAD_END != 0)
    return {p[SWEEP_HEADER:], word_at(p), flags, flat ? 32 : SOLID_ROW, flat ? 1 : 4, caps}
}

run_size :: proc(r: Run) -> u32 { return SWEEP_HEADER+(r.n+1)*r.stride }

sweep_valid :: proc(src: []u8, nv, ni, colors: u32) -> bool {
    bytes := u32(len(src))
    data := raw_data(src)
    if nv == 0 || nv > 65536 || ni == 0 || ni > 196608 { return false }
    left, vertices, indices := bytes, nv, ni
    for left != 0 {
        if left < SWEEP_HEADER { return false }
        p := data[bytes-left:]
        r := read_run(p)
        if r.n == 0 || r.flags > 15 || (r.sides == 1 && r.flags != ROAD_FLAT) ||
           r.n >= (left-SWEEP_HEADER)/r.stride { return false }
        v := (r.n+1)*2*r.sides + 4*r.caps
        k := (r.n*r.sides+r.caps)*6
        if v > vertices || k > indices { return false }
        vertices -= v
        indices -= k
        for j in 2..<10 {
            a := float_at(p, u32(j)*4)
            if !(a >= -1e10 && a <= 1e10) { return false }
        }
        lo, hi := vec_at(p, 16), vec_at(p, 28)
        for i in 0..=r.n {
            row := r.rows[i*r.stride:]
            n := r.sides == 1 ? u32(2) : u32(4)
            for j in 0..<n {
                for a, axis in vec_at(row, j*12) {
                    if !(lo[axis] <= a && a <= hi[axis]) { return false }
                }
            }
            d := float_at(row, n*12)
            if !(d >= 0 && d <= 1e10) { return false }
            for j in 0..<r.sides {
                if word_at(row, n*12+4+4*j) >= colors { return false }
            }
        }
        left -= run_size(r)
    }
    return vertices == 0 && indices == 0
}

profile_row :: proc(m: ^Ground_Mesh, row: [^]u8, width, height: f32) {
    a, b, c, d := vec_at(row), vec_at(row,12), vec_at(row,24), vec_at(row,36)
    up, right := normal(a-d), normal(b-a)
    corners := [4]Vec{a, b, c, d}
    normals := [4]Vec{up, right, -up, -right}
    t := float_at(row,48)*0.25
    u := f32(0)
    for n, j in normals {
        light := word_at(row, 52+4*u32(j))
        ground_vertex(m, corners[j], n, u, t, light)
        u += j%2 == 0 ? width : height
        ground_vertex(m, corners[(j+1)%4], n, u, t, light)
    }
}

profile_cap :: proc(m: ^Ground_Mesh, row: [^]u8, last: bool) {
    base := m.count
    a, b, c := vec_at(row), vec_at(row,12), vec_at(row,24)
    n := normal(linalg.cross(c-a, b-a))
    if last { n = -n }
    t := last ? float_at(row,48)*0.25 : 0
    for j in 0..<4 {
        u := (j == 1 || j == 2) ? f32(1) : f32(0)
        v := j >= 2 ? t+1 : t
        ground_vertex(m, vec_at(row, 12*u32(j)), n, u, v, word_at(row,56))
    }
    if last {
        ground_quad(m, {base, base+2, base+3, base, base+1, base+2})
    } else {
        ground_quad(m, {base, base+2, base+1, base, base+3, base+2})
    }
}

sweep_write :: proc(out, packet: [^]u8, bytes: u32, palette: [^]u8) {
    m := ground_mesh(out, word_at(packet), word_at(packet,4), word_at(packet,8), palette)
    for offset := u32(0); offset < bytes; {
        p := packet[12+offset:]
        r := read_run(p)
        width, height := float_at(p,8)*0.25, float_at(p,12)*0.25
        pitch := r.sides*2
        for i in 0..=r.n {
            base := m.count
            row := r.rows[i*r.stride:]
            if r.sides == 1 {
                t, light := float_at(row,24)*0.25, word_at(row,28)
                ground_vertex(&m, vec_at(row), {0,1,0}, 0, t, light)
                ground_vertex(&m, vec_at(row,12), {0,1,0}, 1, t, light)
            } else {
                profile_row(&m, row, width, height)
            }
            if i == 0 { continue }
            for j in 0..<r.sides {
                k := base+2*j
                // Walk the same diagonal and winding as next_sweep_face.
                ground_quad(&m, {k, k+1-pitch, k+1, k, k-pitch, k+1-pitch})
            }
        }
        if r.flags & ROAD_START != 0 { profile_cap(&m, r.rows, false) }
        if r.flags & ROAD_END != 0 { profile_cap(&m, r.rows[r.n*r.stride:], true) }
        offset += run_size(r)
    }
}

Sweep_Cursor :: struct {
    set, offset, face, count: u32,
    run: Run,
}

// Skip decorative strips and out-of-range runs before reading a vertex.
next_sweep_face :: proc(q: ^Query) -> bool {
    s := &q.road
    for s.face == s.count {
        if s.set >= q.scene.sets { return false }
        set := q.scene.sweeps[s.set]
        p := set.data[s.offset:]
        r := read_run(p)
        s.offset += run_size(r)
        if s.offset == set.bytes {
            s.offset = 0
            s.set += 1
        }
        if r.flags & ROAD_SOLID == 0 || q.lo.x > float_at(p,28) || q.hi.x < float_at(p,16) ||
           q.lo.z > float_at(p,36) || q.hi.z < float_at(p,24) { continue }
        s.run, s.face, s.count = r, 0, 8*r.n + 2*r.caps
    }
    r, i := s.run, s.face
    s.face += 1
    f := &q.current[0]
    second := i%2 != 0
    if i < 8*r.n {
        row := r.rows[(i/8)*SOLID_ROW:]
        j := (i/2)%4
        k := (j+1)%4
        f.a = vec_at(row, SOLID_ROW+j*12)
        f.b = vec_at(row, (second ? j : k)*12)
        f.c = vec_at(row, (second ? 0 : SOLID_ROW)+k*12)
    } else {
        last := r.flags & ROAD_START == 0 || i >= 8*r.n+2
        row := last ? r.rows[r.n*SOLID_ROW:] : r.rows
        f.a = vec_at(row)
        f.b = vec_at(row, second ? (last ? 12 : 36) : 24)
        f.c = vec_at(row, second ? 24 : (last ? 36 : 12))
    }
    return true
}
