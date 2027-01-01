// 6-Face Ambient Cube texture_3d<f32> Irradiance Volume (Valve / Bevy basis).
// Packs +X, -X, +Y, -Y, +Z, -Z along Z slices of one 16x8x96 RGBA16Float 3D texture
// (~192 KiB staged, 0 ms/frame at rest). Gives static props, dynamic actors, and
// CNC exhibits smooth spatial GI in 3 hardware trilinear taps.
// When GPU radiosity is ready (rad_ready && rad_bvh_live), bakes all 2,048 probes
// directly on the GPU via PROBE_BAKE_PROGRAM reading live multi-bounce radiosity
// (0 ms CPU, 0 readback). Falls back cleanly to CPU eval_ambient_cube on outdoor/unbaked maps.
package simulation

import cfg "direct:cart/config"

import "core:math"
import "core:math/linalg"
import "core:mem"
import "computer:draw"
import fe "computer:posix"
import "engine:archive"
import "engine:irradiance"

IRRADIANCE_VOL_ID :: 1 + u32(archive.Resource.Irradiance_Vol)
PROBE_STAGE_ID :: 1 + u32(archive.Resource.Probe_Stage)

PROBE_RES_X :: u32(16)
PROBE_RES_Y :: u32(8)
PROBE_RES_Z :: u32(16)
PROBE_DEPTH :: PROBE_RES_Z * 6 // 96 slices = 6 faces x 16 Z
// 32 RGBA16F texels * 8 bytes = 256 bytes per row (exact WebGPU copy alignment).
PROBE_ROW_PITCH :: u32(32)
PROBE_STAGE_BYTES :: PROBE_ROW_PITCH * PROBE_RES_Y * PROBE_DEPTH * 8

PROBE_RAYS :: PROBE_RES_X*PROBE_RES_Y*PROBE_RES_Z*24
PROBE_BUFFER_BYTES :: PROBE_STAGE_BYTES + 16*PROBE_RAYS

Irradiance_Vol_State :: struct {
    page: u32,
    ready: bool,
    allocated: bool,
    stage_allocated: bool,
    gpu_baked: bool,
    dirty: bool,
    room_id: u32,
    revision: u32,
    vol_min: Vec,
    vol_size: Vec,
    vol_inv_size: Vec,
    anchor: Vec,
    clipmap: bool,
    stage: []u16, // 4 x f16 per texel (RGBA16F), CPU fallback only
}

irradiance_vol: Irradiance_Vol_State

probes_invalidate :: proc() {
    irradiance_vol.page = 0
    irradiance_vol.dirty = true
}

probes_room_reset :: proc() {
    irradiance_vol.stage = nil
    irradiance_vol.gpu_baked = false
    irradiance_vol.page = 0
    irradiance_vol.dirty = true
}

// Average indirect irradiance around world point p from the cached Ambient Cube volume.
probe_ambient_at :: proc(p: Vec) -> Vec {
    if !irradiance_vol.ready || irradiance_vol.gpu_baked || len(irradiance_vol.stage) < int(PROBE_STAGE_BYTES / 2) {
        return scene_lights.ambient[0]
    }
    uvw := (p - irradiance_vol.vol_min) * irradiance_vol.vol_inv_size
    ix := u32(clamp(int(uvw.x * f32(PROBE_RES_X)), 0, int(PROBE_RES_X) - 1))
    iy := u32(clamp(int(uvw.y * f32(PROBE_RES_Y)), 0, int(PROBE_RES_Y) - 1))
    iz := u32(clamp(int(uvw.z * f32(PROBE_RES_Z)), 0, int(PROBE_RES_Z) - 1))
    f16_to_f32 :: proc(h: u16) -> f32 {
        exp := i32((h >> 10) & 0x1F)
        mant := u32(h & 0x03FF)
        if exp == 0 { return f32(mant) * (1.0 / 16777216.0) }
        if exp == 31 { return 65504.0 }
        bits := (u32(exp + 112) << 23) | (mant << 13)
        return transmute(f32)bits
    }
    sum: Vec
    for f in u32(0)..<6 {
        z_slice := f * PROBE_RES_Z + iz
        idx := ((z_slice * PROBE_RES_Y + iy) * PROBE_ROW_PITCH + ix) * 4
        if int(idx + 3) < len(irradiance_vol.stage) {
            sum += {f16_to_f32(irradiance_vol.stage[idx]), f16_to_f32(irradiance_vol.stage[idx+1]), f16_to_f32(irradiance_vol.stage[idx+2])}
        }
    }
    return sum * (1.0 / 6.0)
}

@(private="file")
f32_to_f16 :: proc(val: f32) -> u16 {
    bits := transmute(u32)val
    sign := u16((bits >> 16) & 0x8000)
    exp := i32((bits >> 23) & 0xFF) - 127
    mant := bits & 0x007FFFFF
    if exp > 15 { return sign | 0x7BFF } // clamp HDR max to 65504 (no Inf/NaN)
    if exp < -14 {
        if exp < -24 { return sign }
        mant |= 0x00800000
        shift := u32(-14 - exp)
        return sign | u16(mant >> (13 + shift))
    }
    return sign | u16((exp + 15) << 10) | u16(mant >> 13)
}

compute_probe_bounds :: proc(v: ^Room_View, eye: Vec) -> (lo, hi: Vec, clipmap: bool) {
    lo = { 1e9,  1e9,  1e9}
    hi = {-1e9, -1e9, -1e9}
    found := false
    for &m, i in v.meshes {
        if m.owner == PORTAL_MESH || is_sky(m.owner) || (m.owner & WIRE_MESH) != 0 || m.input!="" { continue }
        // Optics lazily caches padded, local-space culling bounds in strip.
        // Only terrain owns a world-space strip. Use decoded bounds for brushes.
        b := m.material_bounds
        if m.field != 0 && i < len(v.selection) { b = v.selection[i].strip }
        if b.half != (Vec{}) {
            for k in 0..<3 {
                lo[k] = min(lo[k], b.centre[k] - b.half[k])
                hi[k] = max(hi[k], b.centre[k] + b.half[k])
            }
            found = true
            continue
        }
        if m.n >= 48 && m.sweep == 0 && m.field == 0 && m.prototype == 0 {
            nv := word_at(m.packet, 4)
            step := max(u32(1), nv / 64)
            for j := u32(0); j < nv; j += step {
                if 12 + u64(j + 1) * 36 > u64(m.n) { break }
                p := vec_at(m.packet, 12 + 36 * j)
                for k in 0..<3 {
                    lo[k] = min(lo[k], p[k])
                    hi[k] = max(hi[k], p[k])
                }
                found = true
            }
        }
    }
    for i in u32(0)..<scene_lights.count {
        l := &scene_lights.lights[i]
        if l.range <= 0 { continue }
        for k in 0..<3 {
            lo[k] = min(lo[k], l.pos[k] - 2.0)
            hi[k] = max(hi[k], l.pos[k] + 2.0)
        }
        found = true
    }
    if !found {
        lo = eye - Vec{24, 8, 24}
        hi = eye + Vec{24, 12, 24}
        return lo, hi, true
    }
    lo -= Vec{0.5, 0.5, 0.5}
    hi += Vec{0.5, 0.5, 0.5}
    span := hi - lo
    // Huge outdoor maps use a camera-centered 64x24x64m clipmap snapped to 8m steps.
    if span.x > 64.0 || span.z > 64.0 || span.y > 32.0 {
        snap := Vec{
            math.floor(eye.x / 8.0 + 0.5) * 8.0,
            math.floor(eye.y / 4.0 + 0.5) * 4.0,
            math.floor(eye.z / 8.0 + 0.5) * 8.0,
        }
        half := Vec{min(span.x * 0.5, 32.0), min(span.y * 0.5, 12.0), min(span.z * 0.5, 32.0)}
        lo = snap - half
        hi = snap + half
        return lo, hi, true
    }
    for k in 0..<3 {
        if hi[k] - lo[k] < 1.0 {
            c := (lo[k] + hi[k]) * 0.5
            lo[k], hi[k] = c - 0.5, c + 0.5
        }
    }
    return lo, hi, false
}

// Fast 6-face Ambient Cube indirect evaluation (CPU fallback for rooms without radiosity patches).
@(private="file")
eval_ambient_cube :: proc(sv: irradiance.View, p_in: Vec, vpls: []irradiance.Light) -> [6]Vec {
    p := irradiance.depenetrate({f64(p_in.x), f64(p_in.y), f64(p_in.z)}, sv.nodes, 0.08)
    axes := [6]irradiance.Point{
        { 1,  0,  0}, {-1,  0,  0},
        { 0,  1,  0}, { 0, -1,  0},
        { 0,  0,  1}, { 0,  0, -1},
    }
    amb_side := Vec{f32(sv.ambient[0].x), f32(sv.ambient[0].y), f32(sv.ambient[0].z)}
    amb_up   := Vec{f32(sv.ambient[1].x), f32(sv.ambient[1].y), f32(sv.ambient[1].z)}
    amb_down := Vec{f32(sv.ambient[2].x), f32(sv.ambient[2].y), f32(sv.ambient[2].z)}
    base_amb := [6]Vec{amb_side, amb_side, amb_up, amb_down, amb_side, amb_side}
    out: [6]Vec
    for f in 0..<6 {
        ao := f32(1.0)
        if sv.contact > 0 && len(sv.nodes) > 0 {
            if irradiance.blocked(p, axes[f], sv.contact, sv.nodes) { ao = 0.35 }
        }
        out[f] = base_amb[f] * ao
    }
    for &l in vpls {
        dx := l.pos.x - p.x
        dy := l.pos.y - p.y
        dz := l.pos.z - p.z
        dist2 := dx * dx + dy * dy + dz * dz
        r2 := l.range * l.range
        if dist2 >= r2 || dist2 < 1e-6 { continue }
        dist := math.sqrt(dist2)
        inv_d := 1.0 / dist
        dir := irradiance.Point{dx * inv_d, dy * inv_d, dz * inv_d}
        angle := f64(1.0)
        if l.cone >= -1.0 {
            c := linalg.dot(dir, l.axis)
            if c <= l.cone { continue }
            if l.cone == 0.0 { angle = c }
            else {
                t := clamp((c - l.cone) / max(1e-4, 1.0 - l.cone), 0, 1)
                angle = t * t * (3.0 - 2.0 * t)
            }
        }
        nd2 := dist2 / r2
        win := max(0.0, 1.0 - nd2 * nd2)
        r0 := min(0.12, 0.05 * l.range)
        scale := l.energy * angle * win * win / math.pow(math.sqrt(dist2 + r0 * r0), l.decay)
        if scale <= 1e-4 { continue }
        if l.shadows && len(sv.nodes) > 0 && irradiance.blocked(p, dir, max(0.0, dist - 0.02), sv.nodes) {
            continue
        }
        e := Vec{f32(l.rgb.x * scale), f32(l.rgb.y * scale), f32(l.rgb.z * scale)}
        if dir.x > 0 { out[0] += e * f32(dir.x) } else { out[1] += e * f32(-dir.x) }
        if dir.y > 0 { out[2] += e * f32(dir.y) } else { out[3] += e * f32(-dir.y) }
        if dir.z > 0 { out[4] += e * f32(dir.z) } else { out[5] += e * f32(-dir.z) }
    }
    return out
}

// Update the 6-face texture_3d Ambient Cube volume when room/geometry/clipmap changes.
// Performs zero GPU work and zero CPU evaluation at rest.
update_irradiance_vol :: proc(r: draw.Ring, v: ^Room_View, eye: Vec) -> fe.Error {
    packet := live_room.lighting
    if len(packet) < 13 && !rad_ready {
        irradiance_vol.ready = false
        return .None
    }
    need := !irradiance_vol.ready || irradiance_vol.dirty ||
            irradiance_vol.room_id != room || irradiance_vol.revision != session.revision
    if !need && irradiance_vol.clipmap {
        d := eye - irradiance_vol.anchor
        if abs(d.x) > 8.0 || abs(d.y) > 4.0 || abs(d.z) > 8.0 { need = true }
    }
    if !need { return .None }

    lo, hi, is_clip := compute_probe_bounds(v, eye)
    size := hi - lo
    inv_size := Vec{1.0 / size.x, 1.0 / size.y, 1.0 / size.z}

    if !irradiance_vol.allocated {
        vol_img := draw.GPU_Image{IRRADIANCE_VOL_ID, PROBE_RES_X, PROBE_RES_Y, .RGBA16F, 1}
        draw.attachment_slice(r, vol_img, .Volume, PROBE_DEPTH, 0, level = 0, batches = 0, load = .Clear) or_return
        irradiance_vol.allocated = true
    }

    // GPU Path: bake all 2,048 3D Ambient Cube probes directly from live multi-bounce radiosity.
    if rad_ready && rad_count > 0 && rad_bvh_live && rad_scene_live && rad_final_live {
        if !irradiance_vol.stage_allocated {
            draw.storage(r, PROBE_STAGE_ID, PROBE_BUFFER_BYTES) or_return
            irradiance_vol.stage_allocated = true
        }
        // If clipmap bounds moved since BVH build (and BVH wasn't already bound this frame),
        // patch the 7 header words (probe_lo + probe_inv) in RAD_BVH_ID in place.
        if irradiance_vol.page != 0 {
            lo, inv_size = rad_probe_lo, rad_probe_inv
            size = 1.0 / inv_size
        } else if lo != rad_probe_lo || inv_size != rad_probe_inv {
            patch: [8]u32 = {
                transmute(u32)lo.x, transmute(u32)lo.y, transmute(u32)lo.z, rad_bvh_words[19] if len(rad_bvh_words) > 19 else 0,
                transmute(u32)inv_size.x, transmute(u32)inv_size.y, transmute(u32)inv_size.z, PROBE_ROW_PITCH,
            }
            if !rad_bvh_bound_this_frame && len(rad_bvh_words) > 23 {
                draw.storage(r, RAD_BVH_ID, rad_bvh_bytes, 16 * 4, mem.slice_to_bytes(patch[:])) or_return
                rad_probe_lo, rad_probe_inv = lo, inv_size
            } else {
                // Keep exact bounds stored in the BVH header this frame.
                lo, inv_size = rad_probe_lo, rad_probe_inv
                size = {1.0 / max(inv_size.x, 1e-5), 1.0 / max(inv_size.y, 1e-5), 1.0 / max(inv_size.z, 1e-5)}
            }
        }
        bvh_range := draw.GPU_Range{RAD_BVH_ID, 0, rad_bvh_bytes}
        // Reuse the same nearest-hit continuation as the patch solver. Keep
        // sampling the last complete volume until every ray has finished.
        for _ in 0..<8 {
            mode: f32 = -1 if irradiance_vol.page == 0 else -2
            draw.dispatch_buffer(r,cfg.PROBE_BAKE_PROGRAM,PROBE_STAGE_ID,PROBE_RAYS,{RAD_SCENE,RAD_FINAL},
                {f32(PROBE_RES_X),f32(PROBE_RES_Y),f32(PROBE_RES_Z),mode},&bvh_range) or_return
            irradiance_vol.page += 1
            if irradiance_vol.page >= rad_trace_pages { break }
        }
        if irradiance_vol.page < rad_trace_pages { return .None }
        irradiance_vol.page = 0
        total_probes := PROBE_RES_X * PROBE_RES_Y * PROBE_RES_Z
        draw.dispatch_buffer(r, cfg.PROBE_BAKE_PROGRAM, PROBE_STAGE_ID, total_probes, {RAD_SCENE, RAD_FINAL},
            {f32(PROBE_RES_X), f32(PROBE_RES_Y), f32(PROBE_RES_Z), f32(rad_count)}, &bvh_range) or_return
        src := draw.GPU_Location{PROBE_STAGE_ID, 0, 0, 0}
        dst := draw.GPU_Location{IRRADIANCE_VOL_ID, 0, 0, 0}
        box := draw.GPU_Box{PROBE_RES_X, PROBE_RES_Y, PROBE_DEPTH, PROBE_ROW_PITCH, PROBE_RES_Y}
        draw.copy_box(r, src, dst, box) or_return

        irradiance_vol.vol_min = lo
        irradiance_vol.vol_size = size
        irradiance_vol.vol_inv_size = inv_size
        irradiance_vol.anchor = eye
        irradiance_vol.clipmap = is_clip
        irradiance_vol.room_id = room
        irradiance_vol.revision = session.revision
        irradiance_vol.gpu_baked = true
        irradiance_vol.dirty = false
        irradiance_vol.ready = true
        return .None
    }

    // CPU Fallback: used only on unlightmapped outdoor maps (rad_count == 0) or frame 1 while BVH traces.
    if len(packet) < 13 { return .None }
    texel_u16s := PROBE_STAGE_BYTES / 2
    if !room_reserve(&irradiance_vol.stage, texel_u16s, 0x3fffffff) { return .No_Memory }
    stage := irradiance_vol.stage[:texel_u16s]
    for &u in stage { u = 0 }

    sv := irradiance.view(packet)
    needed := u32(0)
    for row in sv.lamps { if irradiance.light(row).vpl { needed += 1 } }
    if !room_reserve(&pool.vpls,needed,~u32(0)) { return .No_Memory }
    vpl_buf := pool.vpls
    vpl_count := 0
    for row in sv.lamps {
        l := irradiance.light(row)
        if !l.vpl || l.energy <= 0.0001 || l.range <= 0 { continue }
        vpl_buf[vpl_count] = l
        vpl_count += 1
    }
    vpls := vpl_buf[:vpl_count]

    one_h := f32_to_f16(1.0)
    for iz in u32(0)..<PROBE_RES_Z {
        wz := lo.z + (f32(iz) + 0.5) / f32(PROBE_RES_Z) * size.z
        for iy in u32(0)..<PROBE_RES_Y {
            wy := lo.y + (f32(iy) + 0.5) / f32(PROBE_RES_Y) * size.y
            for ix in u32(0)..<PROBE_RES_X {
                wx := lo.x + (f32(ix) + 0.5) / f32(PROBE_RES_X) * size.x
                cube := eval_ambient_cube(sv, {wx, wy, wz}, vpls)
                for f in u32(0)..<6 {
                    z_slice := f * PROBE_RES_Z + iz
                    idx := ((z_slice * PROBE_RES_Y + iy) * PROBE_ROW_PITCH + ix) * 4
                    c := cube[f]
                    stage[idx + 0] = f32_to_f16(max(0.0, c.x))
                    stage[idx + 1] = f32_to_f16(max(0.0, c.y))
                    stage[idx + 2] = f32_to_f16(max(0.0, c.z))
                    stage[idx + 3] = one_h
                }
            }
        }
    }

    draw.storage(r, PROBE_STAGE_ID, PROBE_BUFFER_BYTES, data = mem.slice_to_bytes(stage)) or_return
    irradiance_vol.stage_allocated = true
    src := draw.GPU_Location{PROBE_STAGE_ID, 0, 0, 0}
    dst := draw.GPU_Location{IRRADIANCE_VOL_ID, 0, 0, 0}
    box := draw.GPU_Box{PROBE_RES_X, PROBE_RES_Y, PROBE_DEPTH, PROBE_ROW_PITCH, PROBE_RES_Y}
    draw.copy_box(r, src, dst, box) or_return

    irradiance_vol.vol_min = lo
    irradiance_vol.vol_size = size
    irradiance_vol.vol_inv_size = inv_size
    irradiance_vol.anchor = eye
    irradiance_vol.clipmap = is_clip
    irradiance_vol.room_id = room
    irradiance_vol.revision = session.revision
    irradiance_vol.gpu_baked = false
    irradiance_vol.dirty = false
    irradiance_vol.ready = true
    return .None
}
