// Cached Single-Texture 2D Depth32Float Reverse-Z Shadow Atlas.
// Packs Sun CSM (2x 512x512), Spot lights (256x256), and 6-Face Omni/Tube lights
// (6x 256x256) into one 2048x2048 D32F atlas (8x8 tile grid).
// Uses Godot-style 2->1->0 dirty state so static scenes issue 0 shadow draws at rest.
package simulation

import cfg "direct:cart/config"

import "core:math"
import "core:math/linalg"
import "core:mem"
import "core:slice"
import "computer:draw"
import "engine:archive"

SHADOW_ATLAS_ID :: 1 + u32(archive.Resource.Shadow_Atlas)
SHADOW_MAT_BUF_ID :: 1 + u32(archive.Resource.Shadow_Mats)
MAX_SHADOW_MATS :: SHADOW_GRID*SHADOW_GRID
Shadow_Rank :: struct { idx: u32, score: f32 }

shadow_before :: proc(a,b: Shadow_Rank) -> bool {
    return a.score>b.score || (a.score==b.score && a.idx<b.idx)
}
SHADOW_GRID :: 8
CUBE_SHADOW_NEAR :: f32(0.15)

Cached_Shadow_Tile :: struct {
    room_index: u32,
    shadow_kind, shadow_slot: u8,
    tile_x, tile_y, tile_w, tile_h: u16,
    bias_scale: f32,
}

Shadow_Job :: struct {
    viewport: [4]u32,
    mat_index: u32,
    planes: [6]Clip_Plane,
    light_pos: Vec,
    light_range: f32,
    light_index: u32,
}

Shadow_Atlas_State :: struct {
    edge: u32,
    ready: bool,
    room_id: u32,
    revision: u32,
    last_moving_rev: u32,
    sun_centre: Vec,
    rank_centre: Vec,
    dirty_count: u8, // 2 = moving, 1 = settled final pass, 0 = clean cache
    mats: [MAX_SHADOW_MATS][4][4]f32,
    mat_count: u32,
    mat_buf_bytes: u32,
    jobs: [MAX_SHADOW_MATS]Shadow_Job,
    job_count: u32,
    cached: [MAX_SHADOW_MATS]Cached_Shadow_Tile,
    cached_count: u32,
}

shadow_atlas: Shadow_Atlas_State

shadow_invalidate :: proc() {
    shadow_atlas.dirty_count = 1
}

// Right-handed Reverse-Z perspective matrix (near -> 1.0, far -> 0.0).
// Matches the engine's camera convention: up = cross(right, forward).
shadow_persp_rz :: proc(pos, right, up, forward: Vec, fov_x, fov_y, near, far: f32) -> [4][4]f32 {
    sx := 1.0 / max(fov_x, 0.001)
    sy := 1.0 / max(fov_y, 0.001)
    span := max(far - near, 0.001)
    a := -near / span
    b := (near * far) / span
    return {
        {right.x * sx, right.y * sx, right.z * sx, -dot(right, pos) * sx},
        {up.x * sy, up.y * sy, up.z * sy, -dot(up, pos) * sy},
        {forward.x * a, forward.y * a, forward.z * a, -dot(forward, pos) * a + b},
        {forward.x, forward.y, forward.z, -dot(forward, pos)},
    }
}

// Right-handed Reverse-Z orthographic matrix (d in [-half_z, +half_z] -> [1.0, 0.0]).
shadow_ortho_rz :: proc(pos, right, up, forward: Vec, half_xy, half_z: f32) -> [4][4]f32 {
    s := 1.0 / max(half_xy, 0.001)
    sz := -0.5 / max(half_z, 0.001)
    return {
        {right.x * s, right.y * s, right.z * s, -dot(right, pos) * s},
        {up.x * s, up.y * s, up.z * s, -dot(up, pos) * s},
        {forward.x * sz, forward.y * sz, forward.z * sz, -dot(forward, pos) * sz + 0.5},
        {0, 0, 0, 1},
    }
}

@(private)
shadow_frustum_planes :: proc(pos, right, up, forward: Vec, fov_x, fov_y, near, far: f32, ortho: bool) -> (planes: [6]Clip_Plane) {
    for axis, i in ([2]Vec{right, up}) {
        half := fov_x if i == 0 else fov_y
        for sign, j in ([2]f32{1, -1}) {
            n := axis * sign
            if !ortho { n += forward * half }
            planes[2 * i + j] = clip_plane(n, (half if ortho else 0) - dot(n, pos))
        }
    }
    if ortho {
        planes[4] = clip_plane(forward, half_z_near(near) - dot(forward, pos))
        planes[5] = clip_plane(-forward, far + dot(forward, pos))
    } else {
        planes[4] = clip_plane(forward, -near - dot(forward, pos))
        planes[5] = clip_plane(-forward, far + dot(forward, pos))
    }
    return
}

@(private)
half_z_near :: proc(v: f32) -> f32 { return -v }

// 6 cube-face bases matching lighting.bento sampleCubeShadow bit-for-bit.
// Every face satisfies up == cross(right, forward) so CCW back-face culling stays intact.
CUBE_FWD := [6]Vec{
    { 1,  0,  0}, {-1,  0,  0},
    { 0,  1,  0}, { 0, -1,  0},
    { 0,  0,  1}, { 0,  0, -1},
}
CUBE_RIGHT := [6]Vec{
    { 0,  0,  1}, { 0,  0, -1},
    { 1,  0,  0}, { 1,  0,  0},
    {-1,  0,  0}, { 1,  0,  0},
}
CUBE_UP := [6]Vec{
    { 0,  1,  0}, { 0,  1,  0},
    { 0,  0,  1}, { 0,  0, -1},
    { 0,  1,  0}, { 0,  1,  0},
}

// Allocate atlas tiles for Sun CSM + highest-priority shadow-casting local lights.
// Returns true if the atlas must be redrawn this frame.
plan_shadow_atlas :: proc(eye: Vec) -> bool {
    edge := projection_edge
    if edge < SHADOW_GRID { shadow_atlas.ready = false; shadow_atlas.mat_count = 0; return false }
    tile := edge / SHADOW_GRID // 256px at 2048 atlas

    if moving_revision != shadow_atlas.last_moving_rev {
        shadow_atlas.last_moving_rev = moving_revision
        shadow_atlas.dirty_count = 2
    }

    need_redraw := !shadow_atlas.ready || shadow_atlas.edge != edge ||
                   shadow_atlas.room_id != room || shadow_atlas.revision != session.revision ||
                   shadow_atlas.dirty_count > 0

    // Snap Sun CSM center to 8m grid so small walks do not invalidate the atlas.
    snapped_sun := shadow_atlas.sun_centre
    has_sun := scene_lights.sun_index < scene_lights.count &&
               scene_lights.lights[scene_lights.sun_index].shadows
    if has_sun {
        for k in 0..<3 {
            if !shadow_atlas.ready || abs(eye[k] - snapped_sun[k]) > 8.0 {
                snapped_sun[k] = math.floor(eye[k] / 8.0 + 0.5) * 8.0
                need_redraw = true
            }
        }
    }
    if shadow_atlas.ready && length(eye - shadow_atlas.rank_centre) > 12.0 {
        need_redraw = true
    }

    for i in u32(0)..<scene_lights.count {
        l := &scene_lights.lights[i]
        l.shadow_kind, l.shadow_slot = 0, 0
        l.tile_x, l.tile_y, l.tile_w, l.tile_h = 0, 0, 0, 0
        l.bias_scale = 0
    }

    if !lens.shadows || scene_lights.count == 0 {
        shadow_atlas.ready = false
        shadow_atlas.mat_count = 0
        shadow_atlas.cached_count = 0
        return false
    }

    // Reuse cached tile assignments and matrices verbatim when clean (0 GPU draws at rest).
    if !need_redraw {
        for c in shadow_atlas.cached[:shadow_atlas.cached_count] {
            for i in u32(0)..<scene_lights.count {
                l := &scene_lights.lights[i]
                if l.room_index == c.room_index {
                    l.shadow_kind, l.shadow_slot = c.shadow_kind, c.shadow_slot
                    l.tile_x, l.tile_y = c.tile_x, c.tile_y
                    l.tile_w, l.tile_h = c.tile_w, c.tile_h
                    l.bias_scale = c.bias_scale
                    break
                }
            }
        }
        return false
    }

    shadow_atlas.mat_count = 0
    shadow_atlas.job_count = 0
    shadow_atlas.cached_count = 0

    // Track 8x8 occupancy grid (64 cells of size tile x tile).
    used: [MAX_SHADOW_MATS]bool

    // 1. Directional Sun CSM (2 cascades of 2x2 cells = 512x512 at (0,0) and (512,0)).
    if has_sun && shadow_atlas.mat_count + 2 <= MAX_SHADOW_MATS {
        sl := &scene_lights.lights[scene_lights.sun_index]
        fwd := normal(-sl.axis) // direction FROM sun TOWARD scene
        ref := Vec{0, 1, 0}
        if abs(fwd.y) > 0.98 { ref = {1, 0, 0} }
        right := normal(linalg.cross(fwd, ref))
        up := linalg.cross(right, fwd)
        csm_px := tile * 2
        slot := shadow_atlas.mat_count
        halves := [2]f32{24.0, 96.0}
        for c in u32(0)..<2 {
            half_xy := halves[c]
            texel := (2.0 * half_xy) / f32(csm_px)
            // Snap cascade origin to texel increments to prevent shadow swimming.
            cx := math.floor(dot(snapped_sun, right) / texel + 0.5) * texel
            cy := math.floor(dot(snapped_sun, up) / texel + 0.5) * texel
            cz := dot(snapped_sun, fwd)
            centre := right * cx + up * cy + fwd * cz
            half_z := f32(160.0)
            m := shadow_ortho_rz(centre, right, up, fwd, half_xy, half_z)
            mi := shadow_atlas.mat_count
            shadow_atlas.mats[mi] = m
            shadow_atlas.mat_count += 1
            vp := [4]u32{c * csm_px, 0, csm_px, csm_px}
            planes := shadow_frustum_planes(centre, right, up, fwd, half_xy, half_xy, -half_z, half_z, true)
            shadow_atlas.jobs[shadow_atlas.job_count] = {vp, mi, planes, centre, half_xy * 2.0, scene_lights.sun_index}
            shadow_atlas.job_count += 1
        }
        for gy in 0..<2 {
            for gx in 0..<4 { used[gy * 8 + gx] = true }
        }
        sl.shadow_kind = 3
        sl.shadow_slot = u8(slot)
        sl.tile_x, sl.tile_y = 0, 0
        sl.tile_w, sl.tile_h = u16(csm_px), u16(csm_px)
        sl.bias_scale = (2.0 * halves[0]) / f32(csm_px)
    }

    // 2. Prioritize shadow-casting local lights by visual importance.
    ranked := scene_lights.ranks
    n_ranked := u32(0)
    for i in u32(0)..<scene_lights.count {
        if i == scene_lights.sun_index { continue }
        l := &scene_lights.lights[i]
        if !l.shadows || l.range <= 0 || l.energy <= 0 { continue }
        dist := max(1.0, length(l.pos - eye))
        lum := l.energy * (0.2126 * l.rgb.x + 0.7152 * l.rgb.y + 0.0722 * l.rgb.z)
        ranked[n_ranked] = {i, lum * l.range / dist}
        n_ranked += 1
    }
    slice.sort_by(ranked[:n_ranked],shadow_before)

    // 3. Assign atlas tiles (1 cell for spots, 6 contiguous cells for omni/tube/hemisphere).
    for r_idx in u32(0)..<n_ranked {
        if shadow_atlas.mat_count == MAX_SHADOW_MATS { break }
        l := &scene_lights.lights[ranked[r_idx].idx]
        // Rank first so an early dim bulb cannot evict its brighter neighbour.
        duplicate := false
        for job in shadow_atlas.jobs[:shadow_atlas.job_count] {
            other := &scene_lights.lights[job.light_index]
            delta := l.pos - other.pos
            if dot(delta,delta) < 0.75*0.75 && dot(l.axis,other.axis) > 0.95 {
                duplicate = true
                break
            }
        }
        if duplicate { continue }
        is_spot := l.cone > 0.15
        if is_spot {
            if shadow_atlas.mat_count + 1 > MAX_SHADOW_MATS || shadow_atlas.job_count + 1 > MAX_SHADOW_MATS { continue }
            cell := -1
            for c in 0..<64 {
                if !used[c] { cell = c; break }
            }
            if cell < 0 { continue }
            used[cell] = true
            fwd := normal(-l.axis) // l.axis points from receiver toward light in the engine
            ref := Vec{0, 1, 0}
            if abs(fwd.y) > 0.98 { ref = {1, 0, 0} }
            right := normal(linalg.cross(fwd, ref))
            up := linalg.cross(right, fwd)
            cos_a := clamp(l.cone, 0.15, 0.999)
            tan_half := math.sqrt(max(0.0001, 1.0 - cos_a * cos_a)) / cos_a
            near := CUBE_SHADOW_NEAR
            far := max(l.range, near + 0.08)
            mi := shadow_atlas.mat_count
            shadow_atlas.mats[mi] = shadow_persp_rz(l.pos, right, up, fwd, tan_half, tan_half, near, far)
            shadow_atlas.mat_count += 1
            tx := u32(cell & 7) * tile
            ty := u32(cell >> 3) * tile
            planes := shadow_frustum_planes(l.pos, right, up, fwd, tan_half, tan_half, near, far, false)
            shadow_atlas.jobs[shadow_atlas.job_count] = {{tx, ty, tile, tile}, mi, planes, l.pos, far, ranked[r_idx].idx}
            shadow_atlas.job_count += 1
            l.shadow_kind = 1
            l.shadow_slot = u8(mi)
            l.tile_x, l.tile_y = u16(tx), u16(ty)
            l.tile_w, l.tile_h = u16(tile), u16(tile)
            l.bias_scale = 1.65
        } else {
            if shadow_atlas.mat_count + 6 > MAX_SHADOW_MATS || shadow_atlas.job_count + 6 > MAX_SHADOW_MATS { continue }
            base := -1
            for c in 0..=58 {
                ok := true
                for f in 0..<6 {
                    if used[c + f] { ok = false; break }
                }
                if ok { base = c; break }
            }
            if base < 0 { continue }
            for f in 0..<6 { used[base + f] = true }
            near := CUBE_SHADOW_NEAR
            far := max(l.range, near + 0.08)
            for f in 0..<6 {
                mi := shadow_atlas.mat_count
                shadow_atlas.mats[mi] = shadow_persp_rz(l.pos, CUBE_RIGHT[f], CUBE_UP[f], CUBE_FWD[f], 1.0, 1.0, near, far)
                shadow_atlas.mat_count += 1
                cell := base + f
                tx := u32(cell & 7) * tile
                ty := u32(cell >> 3) * tile
                planes := shadow_frustum_planes(l.pos, CUBE_RIGHT[f], CUBE_UP[f], CUBE_FWD[f], 1.0, 1.0, near, far, false)
                shadow_atlas.jobs[shadow_atlas.job_count] = {{tx, ty, tile, tile}, mi, planes, l.pos, far, ranked[r_idx].idx}
                shadow_atlas.job_count += 1
            }
            l.shadow_kind = 2
            l.shadow_slot = u8(base)
            l.tile_x, l.tile_y = 0, 0
            l.tile_w, l.tile_h = u16(tile), u16(tile)
            l.bias_scale = 1.65
        }
    }

    if shadow_atlas.job_count == 0 {
        shadow_atlas.ready = false
        return false
    }
    for i in u32(0)..<scene_lights.count {
        l := &scene_lights.lights[i]
        if l.shadow_kind == 0 { continue }
        shadow_atlas.cached[shadow_atlas.cached_count] = {
            l.room_index, l.shadow_kind, l.shadow_slot,
            l.tile_x, l.tile_y, l.tile_w, l.tile_h, l.bias_scale,
        }
        shadow_atlas.cached_count += 1
    }
    shadow_atlas.edge = edge
    shadow_atlas.room_id = room
    shadow_atlas.revision = session.revision
    shadow_atlas.sun_centre = snapped_sun
    shadow_atlas.rank_centre = eye
    return true
}

// Emit or count shadow-casting draws across one shadow job's frustum.
@(private)
shadow_job_draws :: proc(r: draw.Ring, v: ^Room_View, job: ^Shadow_Job, block: ^draw.GPU_Range,
                         state: ^draw.GPU_State, count_only: bool) -> (count: u32, payload_bytes: u64, inst_count: u32, ok: bool) {
    for index in 0..<len(v.meshes) + int(optics_count) {
        id, tex, finish: u32
        rows: []u8
        it := draw.instance({})
        if index < len(v.meshes) {
            m := &v.meshes[index]
            if m.owner == PORTAL_MESH || is_sky(m.owner) || (m.owner & WIRE_MESH) != 0 || m.display { continue }
            if m.owner >= DECAL_MESH && m.owner < DECAL_MESH + 4096 { continue }
            id = archive.mesh_id(index + 1)
            if m.finish != 0 { tex, finish = m.tex, m.finish }
            if m.repeated.count > 0 {
                rows = sun_rows(v, index, &job.planes)
                if len(rows) == 0 { continue }
            } else {
                if m.prototype != 0 { id = archive.mesh_id(int(m.prototype)) }
                else if m.n == 0 { continue }
                if m.field != 0 && m.sweep == 0 && index < len(v.selection) {
                    b := v.selection[index].strip
                    if !inside_planes(&job.planes, b.centre, b.half) { continue }
                }
                if !entity_instance(v, m, &it) { continue }
                if m.prototype != 0 { it.pos += m.translation }
                source := int(m.prototype) - 1 if m.prototype != 0 else index
                if !optics_intersects(v, source, it, &job.planes) { continue }
            }
        } else {
            b := optics_batches[index - len(v.meshes)]
            id, rows = b.mesh, b.rows
        }
        count += 1
        n_inst := u32(len(rows) / INSTANCE_BYTES) if len(rows) > 0 else u32(1)
        inst_count += n_inst
        // Each shadow draw emits 3 commands (gpu_view + mesh_program + draw_instances);
        // account for both raw TX payload and the 256-byte decoded reserve per command.
        payload_bytes += u64(len(rows) if len(rows) > 0 else INSTANCE_BYTES) + 1024
        if count_only { continue }
        vp := job.viewport
        if draw.gpu_view(r, viewport = &vp, scissor = &vp, state = state) != .None { return }
        if draw.mesh_program(r, cfg.SHADOW_CAST_PROGRAM, args = {f32(job.mat_index * 4), f32(finish), 0, 0}, block = block) != .None { return }
        opts := draw.Options{.Linear, .Repeat} if finish != 0 else draw.Options{}
        if len(rows) > 0 {
            if draw.encoded_instances(r, id, rows, tex, opts, 1) != .None { return }
        } else {
            batch, valid := draw.begin(r, id, 1, tex, opts, 1)
            if !valid { return }
            draw.push(&batch, it)
            if draw.finish(&batch) != .None { return }
        }
    }
    ok = true
    return
}

// Render all scheduled shadow atlas jobs in ONE Depth_Only Reverse-Z pass when dirty.
// At rest (dirty_count == 0), performs ZERO GPU work and reuses the cached D32F atlas.
render_shadow_atlas :: proc(r: draw.Ring, v: ^Room_View, eye: Vec) -> bool {
    if !plan_shadow_atlas(eye) { return true }

    mat_bytes := shadow_atlas.mat_count * 64
    if shadow_atlas.mat_buf_bytes != 0 && shadow_atlas.mat_buf_bytes != mat_bytes {
        if draw.storage(r, SHADOW_MAT_BUF_ID, 0) != .None { return false }
    }
    shadow_atlas.mat_buf_bytes = mat_bytes
    if draw.storage(r, SHADOW_MAT_BUF_ID, mat_bytes, data = mem.slice_to_bytes(shadow_atlas.mats[:shadow_atlas.mat_count])) != .None {
        return false
    }
    block := draw.GPU_Range{SHADOW_MAT_BUF_ID, 0, mat_bytes}

    // Reverse-Z depth state with negative hardware depth bias + slope bias.
    state := draw.gpu_state()
    state.format = .D32
    state.compare = .Greater_Equal
    state.depth_write = true
    state.color_mask = 0
    state.clear_depth = 0.0
    state.depth_bias = -2
    state.depth_bias_slope = -16 // -2.0 in 1/8 units

    // Keep ample TX ring headroom (commands, bytes, and per-frame instances) for the
    // main scene pass on giant scatter maps (e.g. relay_island). Accept lights atomically.
    space, sent := draw.tail(r)
    cmd_budget := (assets.commands - sent) / 2 if assets.commands > sent + 256 else u32(0)
    byte_budget := u64(len(space)) / 2
    inst_budget := instances_left(r) / 2

    total_batches := u32(0)
    run_jobs := u32(0)
    est_cmds := u32(4)
    est_bytes := u64(0)
    est_insts := u32(0)
    last_sight_valid = false
    j := u32(0)
    for j < shadow_atlas.job_count {
        li := shadow_atlas.jobs[j].light_index
        end := j + 1
        for end < shadow_atlas.job_count && shadow_atlas.jobs[end].light_index == li {
            end += 1
        }
        grp_batches, grp_cmds, grp_insts := u32(0), u32(0), u32(0)
        grp_bytes := u64(0)
        for k in j..<end {
            n, jb, ji, ok := shadow_job_draws(r, v, &shadow_atlas.jobs[k], &block, &state, true)
            if !ok { return false }
            grp_batches += n
            grp_cmds += n * 3
            grp_insts += ji
            grp_bytes += jb
        }
        if est_cmds + grp_cmds > cmd_budget ||
           est_bytes + grp_bytes > byte_budget ||
           est_insts + grp_insts > inst_budget {
            break
        }
        total_batches += grp_batches
        est_cmds += grp_cmds
        est_bytes += grp_bytes
        est_insts += grp_insts
        run_jobs = end
        j = end
    }
    if run_jobs < shadow_atlas.job_count {
        for k in run_jobs..<shadow_atlas.job_count {
            li := shadow_atlas.jobs[k].light_index
            if li < scene_lights.count {
                l := &scene_lights.lights[li]
                l.shadow_kind, l.shadow_slot = 0, 0
                l.tile_x, l.tile_y, l.tile_w, l.tile_h = 0, 0, 0, 0
                l.bias_scale = 0
            }
        }
        shadow_atlas.cached_count = 0
        for i in u32(0)..<scene_lights.count {
            l := &scene_lights.lights[i]
            if l.shadow_kind == 0 { continue }
            shadow_atlas.cached[shadow_atlas.cached_count] = {
                l.room_index, l.shadow_kind, l.shadow_slot,
                l.tile_x, l.tile_y, l.tile_w, l.tile_h, l.bias_scale,
            }
            shadow_atlas.cached_count += 1
        }
    }
    if total_batches == 0 {
        // Defer redraw cleanly to next frame (e.g. texture-streaming frame) without crashing.
        shadow_atlas.dirty_count = max(shadow_atlas.dirty_count, 1)
        return true
    }

    if draw.mesh_target(r, {SHADOW_ATLAS_ID, shadow_atlas.edge, shadow_atlas.edge, .Depth_Only, 1},
                        total_batches, retain = .D32, load = .Clear) != .None {
        return false
    }
    drawn := u32(0)
    for k in u32(0)..<run_jobs {
        n, _, _, ok := shadow_job_draws(r, v, &shadow_atlas.jobs[k], &block, &state, false)
        if !ok { return false }
        drawn += n
    }
    if drawn != total_batches { return false }
    shadow_atlas.ready = true
    if shadow_atlas.dirty_count > 0 { shadow_atlas.dirty_count -= 1 }
    return true
}
