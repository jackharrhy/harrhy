package simulation

import "core:math"
import "core:math/linalg"
import "core:mem"
import "computer:draw"
import "engine:archive"
import "engine:irradiance"

SCENE_LIGHTS_ID :: 1 + u32(archive.Resource.Scene_Lights)
FROXEL_COLS :: irradiance.CLUSTER_GRID.x
FROXEL_ROWS :: irradiance.CLUSTER_GRID.y
FROXEL_SLICES :: irradiance.CLUSTER_GRID.z
scene_storage_limit: u32

Scene_Light :: struct {
    pos: Vec,
    range: f32,
    axis: Vec,
    cone: f32,
    rgb: Vec,
    energy: f32,
    decay: f32,
    shadows: bool,
    is_relay: bool,
    shadow_kind: u8,   // 0=none, 1=spot 2D mat, 2=6-face cube atlas, 3=2-cascade sun CSM
    shadow_slot: u32,  // spot or cascade matrix offset
    tile_x, tile_y: u16,
    tile_w, tile_h: u16,
    bias_scale: f32,
    room_index: u32,
}

Scene_Light_State :: struct {
    lights: []Scene_Light,
    shapes: []irradiance.Cluster_Shape,
    ranks: []Shadow_Rank,
    count: u32,
    sun_index: u32,
    ambient: [3]Vec,
    passes: u32,
    buffer_bytes: u32,
    words: []u32,
}

scene_lights: Scene_Light_State

scene_camera_basis :: proc(cam: ^draw.Camera) -> (right, up, fwd: Vec) {
    q := linalg.quaternion_from_euler_angles_f32(cam.yaw, cam.pitch, cam.roll, .YXZ)
    right = linalg.quaternion_mul_vector3(q, Vec{1, 0, 0})
    up = linalg.quaternion_mul_vector3(q, Vec{0, 1, 0})
    fwd = linalg.quaternion_mul_vector3(q, Vec{0, 0, -1})
    return
}

// Extract all active primary lights from the current room's lighting packet,
// applying live relay actor modulation directly to GPU light energy.
collect_scene_lights :: proc(v: ^Room_View) -> bool {
    previous := scene_lights.count
    scene_lights.count = 0
    scene_lights.sun_index = ~u32(0)
    scene_lights.ambient = {}
    packet := live_room.lighting
    if len(packet) < 13 { return true }
    sv := irradiance.view(packet)
    n := u32(len(sv.lamps))
    if !room_reserve(&scene_lights.lights, n, ~u32(0)) ||
       !room_reserve(&scene_lights.shapes, n, ~u32(0)) ||
       !room_reserve(&scene_lights.ranks, n, ~u32(0)) { return false }
    for c, i in sv.ambient {
        scene_lights.ambient[i] = {f32(c.x), f32(c.y), f32(c.z)}
    }
    relay_energy := f32(-1)
    if live_lamp >= 0 && int(live_lamp) < len(v.actors) {
        a := actor_at(v.actors[live_lamp])
        relay_energy = a.low + (a.high - a.low) * a.t
    }
    for cursor := 0; cursor < len(sv.lamps); {
        idx := cursor
        l, span := irradiance.emitter(sv.lamps[cursor:])
        cursor += span
        if l.vpl { continue }
        energy := f32(l.energy)
        is_relay := false
        // Match the single-slot live lamp relay by position when present.
        if relay_energy >= 0 && l.range > 0 && int(live_lamp) < len(v.actors) {
            a := actor_at(v.actors[live_lamp])
            center := (a.lo + a.hi) * 0.5 + a.offset
            d := Vec{f32(l.pos.x), f32(l.pos.y), f32(l.pos.z)} - center
            if dot(d, d) < 0.25 {
                energy = relay_energy
                is_relay = true
            }
        }
        if energy <= 0.0001 { continue }
        dst := &scene_lights.lights[scene_lights.count]
        dst^ = {
            pos = {f32(l.pos.x), f32(l.pos.y), f32(l.pos.z)},
            range = f32(l.range),
            axis = {f32(l.axis.x), f32(l.axis.y), f32(l.axis.z)},
            cone = f32(l.cone),
            rgb = {f32(l.rgb.x), f32(l.rgb.y), f32(l.rgb.z)},
            energy = energy,
            decay = f32(l.decay),
            shadows = l.shadows,
            is_relay = is_relay,
            room_index = u32(idx),
        }
        if dst.range == 0 && dst.cone <= -2.5 {
            scene_lights.sun_index = scene_lights.count
        }
        scene_lights.count += 1
    }
    if previous != scene_lights.count { shadow_invalidate() }
    return true
}

@(private)
put_f32_word :: proc(dst: []u32, at: u32, v: f32) {
    dst[at] = transmute(u32)v
}

@(private)
put_vec4_words :: proc(dst: []u32, at: u32, v: [4]f32) {
    for k in u32(0)..<4 { dst[at + k] = transmute(u32)v[k] }
}

// Build and upload the consolidated feSceneLights SSBO and issue FE_CMD_GPU_SCENE.
publish_scene_lights :: proc(r: draw.Ring, cam: ^draw.Camera, aspect: f32) -> bool {
    count := scene_lights.count
    mat_count := shadow_atlas.mat_count
    refl_count := u32(0)
    if reflections.ready && simple_env_maps <= 0.5 {
        for i in u32(0)..<reflections.count {
            if reflections.probes[i].captured { refl_count += 1 }
        }
    }
    if u64(count)*20+48+u64(mat_count)*16+u64(refl_count)*12 > u64(scene_storage_limit)/4 { return false }
    extra := u32(48) + count * 16
    mat_offset := extra + count*4
    refl_offset := mat_offset + mat_count * 16
    cluster_offset := refl_offset + refl_count * 12
    cam_right, cam_up, cam_fwd := scene_camera_basis(cam)
    z_near := max(cam.near_z, 0.01)
    z_far := max(cam.far_z, z_near + 1.0)
    // Cluster up to 160m so near/mid interior froxels get high depth resolution.
    cluster_far := min(z_far, f32(160.0))
    log_z_scale := f32(FROXEL_SLICES) / math.log2(max(cluster_far / z_near, 1.01))
    tan_y := math.tan(cam.fov_deg * (math.PI / 360.0))
    tan_x := tan_y * max(aspect, 0.1)
    inv_tan_x := 1.0 / max(tan_x, 0.001)
    inv_tan_y := 1.0 / max(tan_y, 0.001)

    shapes := scene_lights.shapes[:count]
    for &sh, i in shapes {
        l := &scene_lights.lights[i]
        sh = {empty = true}
        if l.range <= 0 {
            if u32(i) == scene_lights.sun_index { sh = {all = true} }
            continue
        }
        // Transform light origin and shine direction (-l.axis) into camera view space.
        rel_apex := l.pos - cam.pos
        apex := [3]f32{dot(rel_apex, cam_right), dot(rel_apex, cam_up), dot(rel_apex, cam_fwd)}
        ldir_w := -l.axis
        dir := [3]f32{dot(ldir_w, cam_right), dot(ldir_w, cam_up), dot(ldir_w, cam_fwd)}

        // Exact conservative enclosing sphere (tight spherical-sector sphere for spots, capsule for tubes).
        spos := apex
        radius := l.range
        cone_cos := f32(-2.0)
        cone_sin := f32(1.0)
        if l.cone < -1.5 && l.cone != -2.0 {
            radius += -(l.cone + 2.0)
        } else if l.cone >= 0.0 && l.cone < 0.9999 {
            cone_cos = l.cone
            cone_sin = math.sqrt(max(f32(0.0), 1.0 - l.cone * l.cone))
            if l.cone >= 0.5 {
                d := l.range / (2.0 * l.cone)
                spos = {apex.x + dir.x * d, apex.y + dir.y * d, apex.z + dir.z * d}
                radius = d + 0.02
            } else if l.cone > 0.05 {
                d := l.range * l.cone
                spos = {apex.x + dir.x * d, apex.y + dir.y * d, apex.z + dir.z * d}
                radius = l.range * cone_sin + 0.02
            }
        }
        if spos.z + radius < z_near || spos.z - radius > z_far { continue }
        sh = {
            sphere_pos = spos,
            sphere_rad = radius + 0.01,
            apex = apex,
            dir = dir,
            range = l.range + 0.01,
            cone_cos = cone_cos,
            cone_sin = cone_sin,
            z0 = max(z_near, spos.z - radius),
            z1 = min(z_far, spos.z + radius),
        }
    }

    frustum := irradiance.Cluster_Frustum{z_near, cluster_far, z_far, tan_x, tan_y}
    index: irradiance.Cluster_Index
    grid, total_words, ok := irradiance.fit_shapes(&index, shapes, frustum, cluster_offset, scene_storage_limit)
    if !ok || !room_reserve(&scene_lights.words, total_words, scene_storage_limit/4) { return false }
    w := scene_lights.words[:total_words]
    scene_lights.passes = irradiance.light_passes(&index)
    irradiance.emit_shapes(&index, shapes, frustum, w, cluster_offset, grid)
    shadows_on := shadow_atlas.ready && lens.shadows
    pcf_taps := u32(shadow_filter)
    cfg: u32 = (u32(shadows_on)) | (pcf_taps << 8) |
               (u32(grid.x) << 12) | (u32(grid.y) << 20)
    w[0] = count
    w[1] = mat_offset
    w[2] = cluster_offset
    w[3] = cfg
    put_vec4_words(w, 4, {cam.pos.x, cam.pos.y, cam.pos.z, 0})
    put_vec4_words(w, 8, {cam_fwd.x, cam_fwd.y, cam_fwd.z, z_near})
    put_vec4_words(w, 12, {cam_right.x, cam_right.y, cam_right.z, log_z_scale * f32(grid.z) / f32(FROXEL_SLICES)})
    put_vec4_words(w, 16, {cam_up.x, cam_up.y, cam_up.z, f32(grid.z)})
    put_vec4_words(w, 20, {scene_lights.ambient[0].x, scene_lights.ambient[0].y, scene_lights.ambient[0].z, inv_tan_x})
    put_vec4_words(w, 24, {scene_lights.ambient[1].x, scene_lights.ambient[1].y, scene_lights.ambient[1].z, inv_tan_y})
    put_vec4_words(w, 28, {scene_lights.ambient[2].x, scene_lights.ambient[2].y, scene_lights.ambient[2].z, 0})


    // Phase 2 volume & reflection header (words 32..47).
    vol_on := f32(1) if irradiance_vol.ready else f32(0)
    put_vec4_words(w, 32, {irradiance_vol.vol_min.x, irradiance_vol.vol_min.y, irradiance_vol.vol_min.z, vol_on})
    put_vec4_words(w, 36, {irradiance_vol.vol_inv_size.x, irradiance_vol.vol_inv_size.y, irradiance_vol.vol_inv_size.z, f32(PROBE_RES_X)})
    put_vec4_words(w, 40, {f32(PROBE_RES_Y), f32(PROBE_RES_Z), f32(REFL_MIPS - 1), simple_env_maps})
    w[44], w[45], w[46], w[47] = refl_offset, refl_count, scene_lights.sun_index, extra
    w[31] = shadow_view if shadow_view<6 else 0
    if grain_table >= 2 { w[7] = 16 }
    if probe_flat >= 1 { w[7] = 9+u32(probe_flat) }

    // Write light array.
    for i in u32(0)..<count {
        l := &scene_lights.lights[i]
        base := u32(48) + i * 16
        put_vec4_words(w, base, {l.pos.x, l.pos.y, l.pos.z, l.range})
        put_vec4_words(w, base + 4, {l.axis.x, l.axis.y, l.axis.z, l.cone})
        put_vec4_words(w, base + 8, {l.rgb.x * l.energy, l.rgb.y * l.energy, l.rgb.z * l.energy, l.decay})
        meta: u32 = u32(l.shadow_kind) | (u32(l.shadow_slot) << 8)
        aux:=extra+i*4
        w[aux],w[aux+1],w[aux+2],w[aux+3]=0,0,0,0
        if l.shadow_kind!=0 {
            p:=&shadow_atlas.lamps[i]
            if p.base.updated || p.detail.updated || p.motion.updated { meta|=8 }
            if p.detail.valid && p.weight>0 {
                t:=p.detail.rect
                w[aux]=t.x | (t.y<<16)
                w[aux+1]=t.side | (u32(255*p.weight+0.5)<<16)
            }
            if p.motion.valid {
                t:=p.motion.rect
                meta|=16 | (p.motion_faces<<25)
                w[aux+2]=t.x | (t.y<<16)
                w[aux+3]=t.side | (t.side<<16)
            }
        }
        if l.is_relay { meta |= 1 << 24 }
        w[base + 12] = meta
        w[base + 13] = u32(l.tile_x) | (u32(l.tile_y) << 16)
        w[base + 14] = u32(l.tile_w) | (u32(l.tile_h) << 16)
        put_f32_word(w, base + 15, l.bias_scale)

    }

    // Copy shadow matrices right after the light table.
    for m in u32(0)..<mat_count {
        for r_i in u32(0)..<4 {
            put_vec4_words(w, mat_offset + m * 16 + r_i * 4, shadow_atlas.mats[m][r_i])
        }
    }

    // Copy captured reflection probe descriptors right after shadow matrices.
    if refl_count > 0 {
        out_p := u32(0)
        for i in u32(0)..<reflections.count {
            pr := &reflections.probes[i]
            if !pr.captured { continue }
            off := refl_offset + out_p * 12
            put_vec4_words(w, off + 0, {pr.pos.x, pr.pos.y, pr.pos.z, pr.radius})
            put_vec4_words(w, off + 4, {pr.box_min.x, pr.box_min.y, pr.box_min.z, pr.blend_dist})
            put_vec4_words(w, off + 8, {pr.box_max.x, pr.box_max.y, pr.box_max.z, 0})
            out_p += 1
        }
    }

    bytes := mem.slice_to_bytes(w)
    if scene_lights.buffer_bytes != 0 && scene_lights.buffer_bytes != u32(len(bytes)) {
        if draw.storage(r, SCENE_LIGHTS_ID, 0) != .None { return false }
    }
    scene_lights.buffer_bytes = u32(len(bytes))
    if draw.storage(r, SCENE_LIGHTS_ID, scene_lights.buffer_bytes, data = bytes) != .None { return false }
    atlas_id := SHADOW_ATLAS_ID if shadows_on else u32(0)
    vol_id := IRRADIANCE_VOL_ID if irradiance_vol.ready else u32(0)
    refl_id := REFLECTIONS_ID if refl_count > 0 else u32(0)
    return draw.scene_lighting(r, SCENE_LIGHTS_ID, atlas_id, vol_id, refl_id) == .None
}
