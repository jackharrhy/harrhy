// FBRA room records are little-endian. Height samples are 14 bytes apart,
// so even the floats can be unaligned. Only validated spans reach a query.
package simulation

import le "core:encoding/endian"
import "core:math/linalg"
import "engine:mesh"

Scene :: struct {
    faces: [^]Face,
    count: u32,
    land: [^]Height_Field,
    fields: u32,
    sweeps: [^]Sweep_Set,
    sets: u32,
    parts: b32,
}


word_at :: #force_inline proc(p: [^]u8, at: u32 = 0) -> u32 {
    // Four bytes have alignment one even on strict-alignment hosts.
    bytes := (cast(^[4]u8)&p[at])^
    return u32(transmute(u32le)bytes)
}

float_at :: proc(p: [^]u8, at: u32 = 0) -> f32 {
    return transmute(f32)word_at(p, at)
}

vec_at :: proc(p: [^]u8, at: u32 = 0) -> Vec {
    return {float_at(p, at), float_at(p, at+4), float_at(p, at+8)}
}

put_word :: proc(p: [^]u8, at, v: u32) {
    le.put_u32(p[at:at+4], .Little, v)
}

Ground_Mesh :: struct {
    vertices, indices, palette: [^]u8,
    count: u32,
}

ground_mesh :: proc(dst: [^]u8, id, vertices, indices: u32, palette: [^]u8) -> Ground_Mesh {
    put_word(dst, 0, id)
    put_word(dst, 4, vertices)
    put_word(dst, 8, indices)
    return {dst[12:], dst[12+36*vertices:], palette[4:], 0}
}

ground_vertex :: proc(m: ^Ground_Mesh, p, n: Vec, u, v: f32, light: u32) {
    tint := m.palette[8*light:]
    ground_lit_vertex(m,p,n,u,v,word_at(tint),word_at(tint,4))
}

ground_lit_vertex :: proc(m: ^Ground_Mesh, p,n: Vec, u,v: f32, color,sky: u32) {
    out := m.vertices
    for x, i in p { put_word(out, 4*u32(i), transmute(u32)x) }
    mesh.ground_normal(out[12:24], n, sky)
    put_word(out, 24, transmute(u32)u)
    put_word(out, 28, transmute(u32)v)
    put_word(out, 32, color)
    m.vertices = out[36:]
    m.count += 1
}

ground_quad :: proc(m: ^Ground_Mesh, quad: [6]u32) {
    for index, i in quad { put_word(m.indices, 4*u32(i), index) }
    m.indices = m.indices[24:]
}

// A local cursor keeps independent rays reentrant. The returned generated
// face lives until the next step on this cursor.
Query :: struct {
    scene: ^Scene,
    resident: u32,
    indexed: bool,
    moving: ^Body,
    radius: f32,
    lo, hi: Vec,
    grid: Field_Cursor,
    ray_start, ray_delta: Vec,
    road: Sweep_Cursor,
    current: [1]Face,
    pieces: Part_Cursor,
    fixtures: Fixture_Cursor,
    keyboards: Fixture_Cursor,
    fixed_only, base_terrain: bool,
}

query :: proc(scene: ^Scene, start, end: Vec, radius: f32) -> Query {
    q := Query{scene = scene}
    if scene.fields != 0 || scene.sets != 0 || scene.parts {
        for i in 0..<3 {
            q.lo[i] = min(start[i], end[i])-radius
            q.hi[i] = max(start[i], end[i])+radius
        }
    }
    return q
}

face_bounds :: proc(f: ^Face) {
    for i in 0..<3 {
        f.lo[i] = min(f.a[i], f.b[i], f.c[i])
        f.hi[i] = max(f.a[i], f.b[i], f.c[i])
    }
    f.inactive = false
}

// Keep the compiler's triangle order, including contact ties. One block
// usually covers a brush. Nonlocal queries (paint anchors, sound) must
// still see the full room, even beyond their terrain query extents.
BLOCK_FACES :: 12
Contact_Block :: struct {x0, z0, x1, z1: f32}

refit_contacts :: proc(src: [^]Face, first, count: u32) {
    if src != faces || count == 0 || len(pool.blocks) == 0 {return}
    for i in first/BLOCK_FACES..<(first+count+BLOCK_FACES-1)/BLOCK_FACES {
        start := i*BLOCK_FACES
        end := min(start+BLOCK_FACES, face_count)
        b := Contact_Block{src[start].lo.x,src[start].lo.z,src[start].hi.x,src[start].hi.z}
        for &f in src[start+1:end] {
            b.x0, b.z0 = min(b.x0,f.lo.x),min(b.z0,f.lo.z)
            b.x1, b.z1 = max(b.x1,f.hi.x),max(b.z1,f.hi.z)
        }
        pool.blocks[i] = b
    }
}

index_room_contacts :: proc() {
    n := (face_count+BLOCK_FACES-1)/BLOCK_FACES
    if !room_reserve(&pool.blocks,n,~u32(0)) {
        pool.blocks = nil
        return
    }
    refit_contacts(faces,0,face_count)
}

movement_query :: proc(scene: ^Scene, start, end: Vec, radius: f32, moving: ^Body = nil) -> Query {
    q := query(scene,start,end,radius)
    if scene.faces == faces && scene.count == face_count && len(pool.blocks) > 0 {
        q.indexed, q.moving, q.radius = true, moving, radius
        q.lo.x, q.lo.z = min(start.x,end.x)-radius,min(start.z,end.z)-radius
        q.hi.x, q.hi.z = max(start.x,end.x)+radius,max(start.z,end.z)+radius
    }
    return q
}
next_batch :: proc(q: ^Query) -> ([]Face, bool) {
    if q.resident < q.scene.count {
        if !q.indexed {
            q.resident = q.scene.count
            return q.scene.faces[:q.scene.count], true
        }
        // Resolving an earlier penetration can push the body into a later block.
        for q.resident < q.scene.count {
            first := q.resident
            q.resident = min(first+BLOCK_FACES,q.scene.count)
            b := pool.blocks[first/BLOCK_FACES]
            if q.moving != nil {
                p := q.moving.p
                if p.x < b.x0-q.radius || p.x > b.x1+q.radius ||
                   p.z < b.z0-q.radius || p.z > b.z1+q.radius {continue}
            } else if q.lo.x > b.x1 || q.hi.x < b.x0 || q.lo.z > b.z1 || q.hi.z < b.z0 {continue}
            return q.scene.faces[first:q.resident], true
        }
    }
    if !next_field_face(q) && !next_sweep_face(q) {
        if q.scene.parts {
            if !q.fixed_only && next_furniture(q) { return q.current[:],true }
            if next_fixture(q) { return q.current[:],true }
            if !q.fixed_only && next_part_face(q) { return q.current[:],true }
        }
        return nil,false
    }
    f := &q.current[0]
    f.n = normal(linalg.cross(f.b-f.a, f.c-f.a))
    face_bounds(f)
    return q.current[:], true
}
