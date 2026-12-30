// Stackless Flat f32 GPU BVH + 32x16x32 Patch Spatial Grid Builder.
// Built once on room load or geometry edit; powers sparse 64-ray GPU multi-bounce
// radiosity, GPU CRT screen spill, and GPU 3D Ambient Cube probe baking with zero
// stack arrays and 100% WebGPU 1.0 Core portability.
package simulation

import "core:math"
import "core:math/linalg"
import "engine:archive"

RAD_BVH_ID :: 1 + u32(archive.Resource.Rad_BVH)
RAD_EMITTERS_ID :: 1 + u32(archive.Resource.Rad_Emitters)

PATCH_GRID_X :: u32(32)
PATCH_GRID_Y :: u32(16)
PATCH_GRID_Z :: u32(32)
PATCH_GRID_CELLS :: PATCH_GRID_X * PATCH_GRID_Y * PATCH_GRID_Z // 16,384 cells
BVH_HEADER_WORDS :: u32(24)

BVH_Tri_Ref :: struct {
    tri_idx: u32,
    lo, hi, centroid: Vec,
}

@(private="file")
BVH_Build_Node :: struct {
    lo, hi: Vec,
    miss_idx: u32,
    tri_plus_1: u32, // 0 = internal, >0 = leaf triangle index + 1
}

@(private="file")
BVH_Builder :: struct {
    refs: []BVH_Tri_Ref,
    nodes: []BVH_Build_Node,
    node_count: u32,
}

@(private="file")
bvh_build_rec :: proc(b: ^BVH_Builder, start, count: u32) -> u32 {
    idx := b.node_count
    b.node_count += 1
    lo := Vec{ 1e30,  1e30,  1e30}
    hi := Vec{-1e30, -1e30, -1e30}
    clo := lo
    chi := hi
    for i in start..<start + count {
        r := &b.refs[i]
        for k in 0..<3 {
            lo[k] = min(lo[k], r.lo[k])
            hi[k] = max(hi[k], r.hi[k])
            clo[k] = min(clo[k], r.centroid[k])
            chi[k] = max(chi[k], r.centroid[k])
        }
    }
    // Pad degenerate axis-aligned triangles slightly so slabs stay numerically safe.
    lo -= Vec{0.001, 0.001, 0.001}
    hi += Vec{0.001, 0.001, 0.001}
    if count == 1 {
        b.nodes[idx] = {lo, hi, idx + 1, b.refs[start].tri_idx + 1}
        return idx + 1
    }
    span := chi - clo
    axis := 0
    if span.y > span.x && span.y >= span.z { axis = 1 }
    else if span.z > span.x && span.z >= span.y { axis = 2 }
    mid_val := (clo[axis] + chi[axis]) * 0.5
    l := start
    r := start + count
    for l < r {
        if b.refs[l].centroid[axis] < mid_val {
            l += 1
        } else {
            r -= 1
            b.refs[l], b.refs[r] = b.refs[r], b.refs[l]
        }
    }
    left_count := l - start
    if left_count == 0 || left_count == count {
        left_count = count / 2
    }
    b.nodes[idx] = {lo, hi, 0, 0}
    _ = bvh_build_rec(b, start, left_count)
    end_idx := bvh_build_rec(b, start + left_count, count - left_count)
    b.nodes[idx].miss_idx = end_idx
    return end_idx
}

@(private="file")
patch_cell_bounds :: proc(p: Vec, area: f32, grid_lo, grid_inv: Vec) -> (x0, x1, y0, y1, z0, z1: u32) {
    rad := clamp(math.sqrt(max(area, 0.01)) * 0.75, 0.35, 1.5)
    lo := (p - Vec{rad, rad, rad} - grid_lo) * grid_inv
    hi := (p + Vec{rad, rad, rad} - grid_lo) * grid_inv
    x0 = u32(clamp(int(math.floor(lo.x * f32(PATCH_GRID_X))), 0, int(PATCH_GRID_X) - 1))
    x1 = u32(clamp(int(math.floor(hi.x * f32(PATCH_GRID_X))), 0, int(PATCH_GRID_X) - 1))
    y0 = u32(clamp(int(math.floor(lo.y * f32(PATCH_GRID_Y))), 0, int(PATCH_GRID_Y) - 1))
    y1 = u32(clamp(int(math.floor(hi.y * f32(PATCH_GRID_Y))), 0, int(PATCH_GRID_Y) - 1))
    z0 = u32(clamp(int(math.floor(lo.z * f32(PATCH_GRID_Z))), 0, int(PATCH_GRID_Z) - 1))
    z1 = u32(clamp(int(math.floor(hi.z * f32(PATCH_GRID_Z))), 0, int(PATCH_GRID_Z) - 1))
    return
}

// Build flat RAD_BVH word buffer containing:
//   [Header 24w] [Nodes 8*node_count] [Tris 12*tri_count] [GridCells 2*16384] [PatchOrder refs]
build_rad_bvh :: proc(
    patch_data: [][4]f32,
    n_patches: u32,
    probe_lo, probe_inv, sky_amb: Vec,
    out_words: ^[]u32,
) -> (u32, bool) {
    active_tris := u32(0)
    for j in u32(0)..<face_count {
        if !faces[j].inactive { active_tris += 1 }
    }

    // 1. Compute tight bounds over patches for the 32x16x32 Patch Spatial Grid + count cell refs.
    grid_lo := Vec{ 1e30,  1e30,  1e30}
    grid_hi := Vec{-1e30, -1e30, -1e30}
    for i in u32(0)..<n_patches {
        p := patch_data[4 * i].xyz
        for k in 0..<3 {
            grid_lo[k] = min(grid_lo[k], p[k])
            grid_hi[k] = max(grid_hi[k], p[k])
        }
    }
    if n_patches == 0 {
        grid_lo, grid_hi = {-1, -1, -1}, {1, 1, 1}
    } else {
        grid_lo -= Vec{0.5, 0.5, 0.5}
        grid_hi += Vec{0.5, 0.5, 0.5}
    }
    grid_span := grid_hi - grid_lo
    grid_inv := Vec{
        1.0 / max(grid_span.x, 0.01),
        1.0 / max(grid_span.y, 0.01),
        1.0 / max(grid_span.z, 0.01),
    }

    refs_needed := u64(0)
    for i in u32(0)..<n_patches {
        area := patch_data[4 * i].w
        if area <= 0 { continue }
        x0, x1, y0, y1, z0, z1 := patch_cell_bounds(patch_data[4 * i].xyz, area, grid_lo, grid_inv)
        refs_needed += u64((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1))
    }

    // Worst-case binary BVH node count is 2 * active_tris - 1 (or 0 if active_tris == 0).
    need := u64(BVH_HEADER_WORDS) + max(u64(8), u64(active_tris)*28) + u64(PATCH_GRID_CELLS)*2 + max(u64(1),refs_needed)
    if need > u64(scene_storage_limit)/4 || !room_reserve(out_words,u32(need),scene_storage_limit/4) { return 0,false }
    total_patch_refs := u32(refs_needed)
    max_nodes := max(u32(1),active_tris*2)
    saved := arena.used
    defer arena.used = saved
    refs_ptr := cast([^]BVH_Tri_Ref)room_memory(max(u32(1), active_tris) * size_of(BVH_Tri_Ref))
    nodes_ptr := cast([^]BVH_Build_Node)room_memory(max_nodes * size_of(BVH_Build_Node))
    if refs_ptr == nil || nodes_ptr == nil { return 0, false }
    refs := refs_ptr[:active_tris]

    at := u32(0)
    for j in u32(0)..<face_count {
        f := &faces[j]
        if f.inactive { continue }
        ti := at
        at += 1
        t := [3]Vec{f.a,f.b,f.c}
        tlo, thi := t[0], t[0]
        for p in ([2]Vec{t[1], t[2]}) {
            for k in 0..<3 {
                tlo[k] = min(tlo[k], p[k])
                thi[k] = max(thi[k], p[k])
            }
        }
        refs[ti] = {ti, tlo, thi, (t[0] + t[1] + t[2]) * (1.0 / 3.0)}
    }

    builder := BVH_Builder{refs = refs, nodes = nodes_ptr[:max_nodes], node_count = 0}
    if active_tris > 0 {
        _ = bvh_build_rec(&builder, 0, active_tris)
    }
    node_count := builder.node_count

    tri_offset := BVH_HEADER_WORDS + node_count * 8
    grid_offset := tri_offset + active_tris * 12
    patch_order_offset := grid_offset + PATCH_GRID_CELLS * 2
    total_words := patch_order_offset + max(u32(1), total_patch_refs)
    // Pad total_words to 4-word (16-byte) multiple for clean chunked uploads.
    total_words = (total_words + 3) &~ u32(3)
    if total_words > u32(len(out_words^)) { return 0,false }
    w := out_words^[:total_words]
    for &x in w { x = 0 }

    // Write header (24 words).
    w[0] = node_count
    w[1] = active_tris
    w[2] = tri_offset
    w[3] = grid_offset
    w[4] = transmute(u32)grid_lo.x
    w[5] = transmute(u32)grid_lo.y
    w[6] = transmute(u32)grid_lo.z
    w[7] = transmute(u32)f32(PATCH_GRID_X)
    w[8] = transmute(u32)grid_inv.x
    w[9] = transmute(u32)grid_inv.y
    w[10] = transmute(u32)grid_inv.z
    w[11] = transmute(u32)f32(PATCH_GRID_Y)
    w[12] = transmute(u32)sky_amb.x
    w[13] = transmute(u32)sky_amb.y
    w[14] = transmute(u32)sky_amb.z
    w[15] = transmute(u32)f32(PATCH_GRID_Z)
    w[16] = transmute(u32)probe_lo.x
    w[17] = transmute(u32)probe_lo.y
    w[18] = transmute(u32)probe_lo.z
    w[19] = patch_order_offset
    w[20] = transmute(u32)probe_inv.x
    w[21] = transmute(u32)probe_inv.y
    w[22] = transmute(u32)probe_inv.z
    w[23] = PROBE_ROW_PITCH

    // Write stackless BVH nodes.
    for i in u32(0)..<node_count {
        nd := &builder.nodes[i]
        off := BVH_HEADER_WORDS + i * 8
        w[off + 0] = transmute(u32)nd.lo.x
        w[off + 1] = transmute(u32)nd.lo.y
        w[off + 2] = transmute(u32)nd.lo.z
        w[off + 3] = nd.miss_idx
        w[off + 4] = transmute(u32)nd.hi.x
        w[off + 5] = transmute(u32)nd.hi.y
        w[off + 6] = transmute(u32)nd.hi.z
        w[off + 7] = nd.tri_plus_1
    }

    // Write active triangles (a, e1 = b-a, e2 = c-a).
    at = 0
    for j in u32(0)..<face_count {
        f := &faces[j]
        if f.inactive { continue }
        ti := at
        at += 1
        t := [3]Vec{f.a,f.b,f.c}
        e1 := t[1] - t[0]
        e2 := t[2] - t[0]
        off := tri_offset + ti * 12
        w[off + 0] = transmute(u32)t[0].x
        w[off + 1] = transmute(u32)t[0].y
        w[off + 2] = transmute(u32)t[0].z
        w[off + 3] = 0
        w[off + 4] = transmute(u32)e1.x
        w[off + 5] = transmute(u32)e1.y
        w[off + 6] = transmute(u32)e1.z
        w[off + 7] = 0
        w[off + 8] = transmute(u32)e2.x
        w[off + 9] = transmute(u32)e2.y
        w[off + 10] = transmute(u32)e2.z
        w[off + 11] = 0
    }

    // Multi-cell counting sort of patches into the 32x16x32 Patch Spatial Grid.
    for i in u32(0)..<n_patches {
        area := patch_data[4 * i].w
        if area <= 0 { continue }
        x0, x1, y0, y1, z0, z1 := patch_cell_bounds(patch_data[4 * i].xyz, area, grid_lo, grid_inv)
        for cz in z0..=z1 {
            for cy in y0..=y1 {
                for cx in x0..=x1 {
                    c := (cz * PATCH_GRID_Y + cy) * PATCH_GRID_X + cx
                    w[grid_offset + 2 * c + 1] += 1
                }
            }
        }
    }
    cursor := u32(0)
    for c in u32(0)..<PATCH_GRID_CELLS {
        cnt := w[grid_offset + 2 * c + 1]
        w[grid_offset + 2 * c + 0] = cursor
        cursor += cnt
        w[grid_offset + 2 * c + 1] = 0
    }
    for i in u32(0)..<n_patches {
        area := patch_data[4 * i].w
        if area <= 0 { continue }
        x0, x1, y0, y1, z0, z1 := patch_cell_bounds(patch_data[4 * i].xyz, area, grid_lo, grid_inv)
        for cz in z0..=z1 {
            for cy in y0..=y1 {
                for cx in x0..=x1 {
                    c := (cz * PATCH_GRID_Y + cy) * PATCH_GRID_X + cx
                    pos := w[grid_offset + 2 * c + 0] + w[grid_offset + 2 * c + 1]
                    w[grid_offset + 2 * c + 1] += 1
                    w[patch_order_offset + pos] = i
                }
            }
        }
    }
    return total_words, true
}

// Reference CPU mirror of bvh.bento bvhTraceClosest + findHitPatch for deterministic unit testing.
bvh_trace_cpu :: proc(bvh: []u32, orig, dir: Vec, max_t: f32) -> (hit_t: f32, hit_n: Vec, hit: bool) {
    v3 :: proc(b: []u32, base: u32) -> Vec {
        return {transmute(f32)b[base], transmute(f32)b[base + 1], transmute(f32)b[base + 2]}
    }
    node_count := bvh[0]
    tri_offset := bvh[2]
    inv_dir := Vec{
        1.0 / (dir.x if abs(dir.x) > 1e-6 else (1e-6 if dir.x >= 0 else -1e-6)),
        1.0 / (dir.y if abs(dir.y) > 1e-6 else (1e-6 if dir.y >= 0 else -1e-6)),
        1.0 / (dir.z if abs(dir.z) > 1e-6 else (1e-6 if dir.z >= 0 else -1e-6)),
    }
    best_t := max_t
    best_n := Vec{0, 1, 0}
    idx := u32(0)
    for idx < node_count {
        off := BVH_HEADER_WORDS + idx * 8
        lo := v3(bvh, off)
        miss := bvh[off + 3]
        hi := v3(bvh, off + 4)
        tri_plus_1 := bvh[off + 7]
        t0 := (lo - orig) * inv_dir
        t1 := (hi - orig) * inv_dir
        tmin := Vec{min(t0.x, t1.x), min(t0.y, t1.y), min(t0.z, t1.z)}
        tmax := Vec{max(t0.x, t1.x), max(t0.y, t1.y), max(t0.z, t1.z)}
        enter := max(f32(0.0005), max(tmin.x, max(tmin.y, tmin.z)))
        exit := min(best_t, min(tmax.x, min(tmax.y, tmax.z)))
        if enter <= exit {
            if tri_plus_1 > 0 {
                toff := tri_offset + (tri_plus_1 - 1) * 12
                a := v3(bvh, toff)
                e1 := v3(bvh, toff + 4)
                e2 := v3(bvh, toff + 8)
                h := linalg.cross(dir, e2)
                det := linalg.dot(e1, h)
                if abs(det) > 1e-7 {
                    inv_det := 1.0 / det
                    s := orig - a
                    u := linalg.dot(s, h) * inv_det
                    q := linalg.cross(s, e1)
                    v := linalg.dot(dir, q) * inv_det
                    t := linalg.dot(e2, q) * inv_det
                    if u >= 0 && v >= 0 && u + v <= 1 && t > 0.002 && t < best_t {
                        best_t = t
                        gn := linalg.cross(e1, e2)
                        gl := linalg.length(gn)
                        if gl > 1e-7 {
                            best_n = gn / gl
                            if linalg.dot(best_n, dir) > 0 { best_n = -best_n }
                        }
                    }
                }
                idx = miss
            } else {
                idx += 1
            }
        } else {
            idx = miss
        }
    }
    return best_t, best_n, best_t < max_t
}

bvh_find_patch_cpu :: proc(bvh: []u32, patch_data: [][4]f32, hit_p, hit_n: Vec) -> u32 {
    grid_offset := bvh[3]
    g_lo := Vec{transmute(f32)bvh[4], transmute(f32)bvh[5], transmute(f32)bvh[6]}
    g_inv := Vec{transmute(f32)bvh[8], transmute(f32)bvh[9], transmute(f32)bvh[10]}
    order_offset := bvh[19]
    rx := u32(transmute(f32)bvh[7])
    ry := u32(transmute(f32)bvh[11])
    rz := u32(transmute(f32)bvh[15])
    ux := clamp((hit_p.x - g_lo.x) * g_inv.x, 0.0, 0.99999)
    uy := clamp((hit_p.y - g_lo.y) * g_inv.y, 0.0, 0.99999)
    uz := clamp((hit_p.z - g_lo.z) * g_inv.z, 0.0, 0.99999)
    cx := min(u32(ux * f32(rx)), rx - 1)
    cy := min(u32(uy * f32(ry)), ry - 1)
    cz := min(u32(uz * f32(rz)), rz - 1)
    cell := (cz * ry + cy) * rx + cx
    first := bvh[grid_offset + 2 * cell]
    cnt := bvh[grid_offset + 2 * cell + 1]
    best_id := u32(0xFFFFFFFF)
    best_d2 := f32(1e9)
    for k in u32(0)..<cnt {
        pid := bvh[order_offset + first + k]
        p_pos := patch_data[4 * pid].xyz
        p_norm := patch_data[4 * pid + 1].xyz
        if linalg.dot(p_norm, hit_n) > 0.25 {
            d := p_pos - hit_p
            d2 := linalg.dot(d, d)
            if d2 < best_d2 {
                best_d2 = d2
                best_id = pid
            }
        }
    }
    return best_id
}
