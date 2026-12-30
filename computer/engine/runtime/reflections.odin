// Octahedral texture_2d_array<f32> Reflection Probes with GGX Roughness Prefiltering.
// Captures up to 4 room probes progressively (1 probe/frame on load or edit, 0 ms at rest),
// encodes each into 6 octahedral mips (128..4) in REFLECTIONS_ID (WebGPU 1.0 Core,
// zero texture_cube_array, 1 storage texture at a time).
package simulation

import cfg "direct:cart/config"

import "core:math/linalg"
import "core:mem"
import "computer:draw"
import "engine:archive"

REFLECTIONS_ID :: 1 + u32(archive.Resource.Reflections)
REFL_CAPTURE_ID :: 1 + u32(archive.Resource.Refl_Capture)
REFL_PARAMS_ID :: 1 + u32(archive.Resource.Refl_Params)

MAX_REFL_PROBES :: u32(4)
REFL_FACE_SIZE :: u32(64)
REFL_SIZE :: u32(128)
REFL_MIPS :: u32(6) // 128, 64, 32, 16, 8, 4

Reflection_Probe :: struct {
    pos: Vec,
    radius: f32,
    box_min: Vec,
    box_max: Vec,
    blend_dist: f32,
    captured: bool,
}

Reflection_State :: struct {
    probes: [MAX_REFL_PROBES]Reflection_Probe,
    count: u32,
    allocated: bool,
    scratch_ready: bool,
    ready: bool,
    dirty: bool,
    room_id: u32,
    revision: u32,
    next_probe: u32,
}

reflections: Reflection_State
simple_env_maps := f32(0) // Console toggle r_simple_env (1 = Tier-0 SimpleEnvMaps fallback)

reflections_invalidate :: proc() {
    reflections.dirty = true
}

@(private="file")
plan_reflection_probes :: proc(eye: Vec) {
    reflections.count = 0
    lo := irradiance_vol.vol_min if irradiance_vol.ready else eye - Vec{16, 4, 16}
    hi := (irradiance_vol.vol_min + irradiance_vol.vol_size) if irradiance_vol.ready else eye + Vec{16, 8, 16}
    clamp_box :: proc(p, lo, hi: Vec, reach: f32) -> (bmin, bmax: Vec) {
        for k in 0..<3 {
            bmin[k] = max(lo[k], p[k] - reach)
            bmax[k] = min(hi[k], p[k] + reach)
            if bmax[k] - bmin[k] < 2.0 {
                bmin[k], bmax[k] = p[k] - 2.0, p[k] + 2.0
            }
        }
        return
    }
    // Probe 0: anchored near the player/room viewpoint so local reflections are always sharp.
    p0 := eye
    bmin0, bmax0 := clamp_box(p0, lo, hi, 14.0)
    reflections.probes[0] = {p0, 18.0, bmin0, bmax0, 2.5, false}
    reflections.count = 1

    // Add up to 3 additional probes near distinct bright local lights (>= 7m apart).
    for i in u32(0)..<scene_lights.count {
        if reflections.count >= MAX_REFL_PROBES { break }
        if i == scene_lights.sun_index { continue }
        l := &scene_lights.lights[i]
        if l.range <= 0 || l.energy < 0.5 { continue }
        cand := l.pos - Vec{0, 0.8, 0} // slightly below ceiling fixtures
        too_close := false
        for j in u32(0)..<reflections.count {
            d := cand - reflections.probes[j].pos
            if dot(d, d) < 7.0 * 7.0 { too_close = true; break }
        }
        if too_close { continue }
        bmin, bmax := clamp_box(cand, lo, hi, max(8.0, min(l.range, 16.0)))
        reflections.probes[reflections.count] = {cand, max(10.0, min(l.range * 1.2, 20.0)), bmin, bmax, 2.5, false}
        reflections.count += 1
    }
    reflections.next_probe = 0
}

@(private="file")
refl_face_vp :: proc(pos, right, up, forward: Vec, near, far: f32) -> [4][4]f32 {
    inv_span := 1.0 / max(far - near, 0.001)
    a := far * inv_span
    b := -far * near * inv_span
    return {
        {right.x, right.y, right.z, -dot(right, pos)},
        {up.x, up.y, up.z, -dot(up, pos)},
        {forward.x * a, forward.y * a, forward.z * a, -dot(forward, pos) * a + b},
        {forward.x, forward.y, forward.z, -dot(forward, pos)},
    }
}

@(private="file")
refl_face_draws :: proc(r: draw.Ring, v: ^Room_View, planes: ^[6]Clip_Plane, block: ^draw.GPU_Range,
                        face: u32, count_only: bool) -> (count: u32, payload_bytes: u64, inst_count: u32, ok: bool) {
    for index in 0..<len(v.meshes) {
        m := &v.meshes[index]
        if m.owner == PORTAL_MESH || is_sky(m.owner) || (m.owner & WIRE_MESH) != 0 || m.display { continue }
        if m.owner >= DECAL_MESH && m.owner < DECAL_MESH + 4096 { continue }
        id := archive.mesh_id(index + 1)
        tex := m.tex
        rows: []u8
        it := draw.instance({})
        if m.repeated.count > 0 {
            rows = sun_rows(v, index, planes)
            if len(rows) == 0 { continue }
        } else {
            if m.prototype != 0 { id = archive.mesh_id(int(m.prototype)) }
            else if m.n == 0 { continue }
            if m.field != 0 && m.sweep == 0 && index < len(v.selection) {
                b := v.selection[index].strip
                if !inside_planes(planes, b.centre, b.half) { continue }
            }
            if !entity_instance(v, m, &it) { continue }
            if m.prototype != 0 { it.pos += m.translation }
            source := int(m.prototype) - 1 if m.prototype != 0 else index
            if !optics_intersects(v, source, it, planes) { continue }
        }
        if (!tile_texture(tex) && !sheet_texture(tex)) || !assets.resident[image_index(tex)][int(sheet_texture(tex))] {
            tex = 0
        }
        count += 1
        n_inst := u32(len(rows) / INSTANCE_BYTES) if len(rows) > 0 else u32(1)
        inst_count += n_inst
        // Each reflection draw emits 2 commands (mesh_program + draw_instances) plus 256B decoded reserve each.
        payload_bytes += u64(len(rows) if len(rows) > 0 else INSTANCE_BYTES) + 768
        if count_only { continue }
        is_mapped := f32(1) if mapped(m) else f32(0)
        finish := f32(m.finish)
        if is_mapped > 0.5 && finish == 0 { finish = 1 }
        opts := draw.Options{.Linear, .Repeat} if (sheet_texture(tex) || tile_texture(tex)) else draw.Options{}
        if draw.mesh_program(r, cfg.CAPTURE_PROGRAM, args = {f32(face), finish, is_mapped, 0}, block = block) != .None { return }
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

// Progressively capture and GGX-prefilter reflection probes (1 probe/frame when dirty,
// 0 draws and 0 dispatches at rest).
update_reflections :: proc(r: draw.Ring, v: ^Room_View, eye: Vec) -> bool {
    if simple_env_maps > 0.5 {
        return true
    }
    if reflections.dirty || reflections.room_id != room || reflections.revision != session.revision || reflections.count == 0 {
        plan_reflection_probes(eye)
        reflections.room_id = room
        reflections.revision = session.revision
        reflections.dirty = false
        reflections.ready = false
    }
    if reflections.next_probe >= reflections.count {
        reflections.ready = true
        return true
    }

    // Allocate the persistent RGBA16F octahedral array and per-mip compute scratch targets once.
    if !reflections.allocated {
        refl_img := draw.GPU_Image{REFLECTIONS_ID, REFL_SIZE, REFL_SIZE, .RGBA16F, REFL_MIPS}
        if draw.attachment_slice(r, refl_img, .Array, MAX_REFL_PROBES, 0, level = 0, batches = 0, load = .Clear) != .None {
            return false
        }
        reflections.allocated = true
    }
    if !reflections.scratch_ready {
        for m in u32(0)..<REFL_MIPS {
            sz := REFL_SIZE >> m
            if draw.attachment(r, resource(.Refl_Scratch, m), sz, sz, .RGBA16F, 1, .Clear) != .None {
                return false
            }
        }
        reflections.scratch_ready = true
    }

    p_idx := reflections.next_probe
    probe := &reflections.probes[p_idx]

    // Pre-check command, TX byte, and per-frame instance headroom so progressive probe captures
    // never crowd out the main room pass on giant scatter maps (defer cleanly to next frame).
    REFL_FAR :: f32(36.0)
    face_planes: [6][6]Clip_Plane
    face_batches: [6]u32
    total_face_batches := u32(0)
    total_face_bytes := u64(0)
    total_face_insts := u32(0)
    for f in u32(0)..<6 {
        face_planes[f] = shadow_frustum_planes(probe.pos, CUBE_RIGHT[f], CUBE_UP[f], CUBE_FWD[f], 1.0, 1.0, 0.12, REFL_FAR, false)
        b_cnt, b_bytes, b_insts, ok := refl_face_draws(r, v, &face_planes[f], nil, f, true)
        if !ok { return false }
        face_batches[f] = b_cnt
        total_face_batches += b_cnt
        total_face_bytes += b_bytes
        total_face_insts += b_insts
    }
    space, sent := draw.tail(r)
    left_insts := instances_left(r)
    need_cmds := total_face_batches * 2 + 6 + REFL_MIPS * 2 + 32
    if sent + need_cmds + 512 >= assets.commands ||
       total_face_bytes + 2 * 1024 * 1024 > u64(len(space)) ||
       total_face_insts > left_insts / 2 {
        // If even an empty frame couldn't fit this probe, skip it so it doesn't stall later probes.
        if total_face_insts > max_draws / 2 {
            reflections.next_probe += 1
            reflections.ready = true
        }
        return true
    }

    // Pack all 6 cube face transforms + local indirect ambient into REFL_PARAMS_ID (6 * 7 vec4s = 672 bytes).
    params: [6][7][4]f32
    amb := probe_ambient_at(probe.pos)
    for f in u32(0)..<6 {
        vp := refl_face_vp(probe.pos, CUBE_RIGHT[f], CUBE_UP[f], CUBE_FWD[f], 0.12, REFL_FAR)
        params[f][0] = vp[0]
        params[f][1] = vp[1]
        params[f][2] = vp[2]
        params[f][3] = vp[3]
        params[f][4] = {probe.pos.x, probe.pos.y, probe.pos.z, amb.x}
        params[f][5] = {CUBE_FWD[f].x, CUBE_FWD[f].y, CUBE_FWD[f].z, amb.y}
        params[f][6] = {0.12, REFL_FAR, 2.0, amb.z} // mode = 2.0 -> linear HDR probe capture
    }
    param_bytes := u32(size_of(params))
    if draw.storage(r, REFL_PARAMS_ID, param_bytes, data = mem.slice_to_bytes(params[:])) != .None {
        return false
    }
    block := draw.GPU_Range{REFL_PARAMS_ID, 0, param_bytes}

    // 1. Render all 6 faces of the probe into REFL_CAPTURE_ID (64x64x6 RGBA16F array).
    clear_sky := [4]f32{amb.x, amb.y, amb.z, 1.0}
    cap_img := draw.GPU_Image{REFL_CAPTURE_ID, REFL_FACE_SIZE, REFL_FACE_SIZE, .RGBA16F, 1}
    last_sight_valid = false
    for f in u32(0)..<6 {
        batches := face_batches[f]
        if draw.attachment_slice(r, cap_img, .Array, 6, f, level = 0, batches = batches, load = .Clear, clear = &clear_sky) != .None {
            return false
        }
        if batches > 0 {
            drawn, _, _, valid := refl_face_draws(r, v, &face_planes[f], &block, f, false)
            if !valid || drawn != batches { return false }
        }
    }

    // 2. Encode + GGX-prefilter each roughness mip (0..5) into octahedral slice p_idx of REFLECTIONS_ID.
    prog := draw.sampled(cfg.PREFILTER_PROGRAM, {.Min_Linear, .Mag_Linear})
    for m in u32(0)..<REFL_MIPS {
        sz := REFL_SIZE >> m
        scratch_id := resource(.Refl_Scratch, m)
        rough := f32(m) / f32(REFL_MIPS - 1)
        if draw.dispatch(r, prog, scratch_id, sz, sz, inputs = {REFL_CAPTURE_ID, 0}, args = {rough, f32(sz), 0, 0}) != .None {
            return false
        }
        src := draw.GPU_Location{scratch_id, 0, 0, 0}
        dst := draw.GPU_Location{REFLECTIONS_ID, 0, m, p_idx}
        if draw.copy_box(r, src, dst, {sz, sz, 1, 0, 0}) != .None { return false }
    }

    probe.captured = true
    reflections.next_probe += 1
    reflections.ready = true // Probe 0 is usable immediately while probes 1..3 stream in
    return true
}
