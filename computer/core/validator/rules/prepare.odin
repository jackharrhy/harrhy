package rules

import "../../abi"

tx_limit_kind :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.limit_kind
}

tx_limit_need :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.limit_need
}

tx_limit_cap :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.limit_cap
}

live_assets :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.live_asset_bytes
}

prepared_assets :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prepared_assets
}

asset_limit :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_max_live_assets
}

command_limit :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.budget.max_commands
}

over :: proc "contextless"(lease: ^Inventory, kind: u32, need: u32, cap: u32) -> i32 {
    lease.limit_kind = kind
    lease.limit_need = need
    lease.limit_cap = cap
    return FE_ERR_OVERFLOW
}

new_target :: proc "contextless"(lease: ^Inventory, table: [^]tracked_tex_t, id: u32, w: u32, h: u32, format: u32, charge: u32, assets: [^]u32, fresh: [^]u32) -> i32 {
    idx: i32 = find_free_tex(lease, table)
    t: [^]tracked_tex_t
    if idx < 0 {
        return FE_ERR_NOMEM
    }
    if charge == 0 {
        return FE_ERR_INVALID
    }
    if (charge > (lease.prov_max_live_assets - assets[0])) {
        return over(lease, 3, charge, (lease.prov_max_live_assets - assets[0]))
    }
    if (charge > (lease.prov_max_live_assets - fresh[0])) {
        return over(lease, 4, charge, (lease.prov_max_live_assets - fresh[0]))
    }
    assets[0] += charge
    fresh[0] += charge
    t = table[idx:]
    fb_mem_zero(rawptr(t), size_of(tracked_tex_t))
    t[0].target = 1
    t[0].resident = t[0].target
    t[0].used = t[0].resident
    t[0].id = id
    t[0].format = format
    t[0].w = w
    t[0].h = h
    t[0].charge_bytes = charge
    return idx
}

resolve_target :: proc "contextless"(lease: ^Inventory, table: [^]tracked_tex_t, id: u32, control: u32, w: u32, h: u32, format: u32, assets: [^]u32, fresh: [^]u32) -> i32 {
    level: u32 = ((control >> 8) & 255)
    plane: u32 = (control >> 16)
    idx: i32 = find_tracked_tex(lease, table, id)
    t: [^]tracked_tex_t
    if idx < 0 {
        if (level != 0 || plane != 0) {
            return FE_ERR_INVALID
        }
        return new_target(lease, table, id, w, h, format, fe_gpu_image_bytes(format, 1, w, h), assets, fresh)
    }
    t = table[idx:]
    if ((((((((u32(t[0].target) != 1) || i32(t[0].msaa) != 0) || (t[0].format != format)) || (level > t[0].last_level)) || ((t[0].shape >> 14) == FE_IMAGE_VOLUME)) || (plane >= ((t[0].shape & 16383) if t[0].shape != 0 else 1))) || (max_u32(1, (t[0].w >> level)) != w)) || (max_u32(1, (t[0].h >> level)) != h)) {
        return FE_ERR_INVALID
    }
    return idx
}

// Build a tentative inventory. Reject the whole transaction before publishing any prefix.
tx_prepare :: proc "contextless"(lease: ^Inventory, initial_tx_len: u32) -> i32 {
    tx_len := initial_tx_len
    cmd_count: i32 = 0
    sb_count: i32 = 0
    cursor: u32
    v: fe_view_t
    sim_present: [64]u8
    sim_drawn: [64]u8
    sim_charge: [64]u32
    sim_curves: [64]u32
    sim_shapes: [64]u32
    sim_band_pay: [64]u32
    sim_insts: [64]u32
    sim_clips: [64]u32
    sim_paper: [64]u32
    sim_w_mm: [64]u32
    sim_h_mm: [64]u32
    sim_med: [64]u32
    sim_from_tx: [FE_MAX_VEC_STATIC_SLABS]bool
    sim_shapes_ptr: [64][^]u8
    sim_insts_ptr: [64][^]u8
    sim_tex: [^]tracked_tex_t
    bound: [^]u8
    passes: u32 = 0
    draws: u32 = 0
    destination: u32 = 0
    dest_level: u32 = 0
    dest_plane: u32 = 0
    pane_written: u32 = 0
    mesh_started: u32 = 0
    target_batches: u32 = 0
    target_colors: u32 = 1
    resolve_id: u32 = 0
    scene_ids: [4]u32
    geometry: [^]u8 = nil
    primitive: u32 = 0
    geometry_used: u32 = 0
    project_conflict: u32 = 0
    repeat: u32 = 0
    index_left := u64(lease.budget.max_frame_instances)*max(u64(3), u64(lease.prov_max_live_assets)/4)
    pending_mesh: u32 = 0
    compute_bytes: u32 = 0
    after_dispatch: u32 = 0
    shared: i32 = i32(((lease.prov_coproc & FE_COPROC_TARGET) != 0))
    sim_assets: u32
    new_texture_bytes: u32 = 0
    work_image: u32 = 0
    pass_bytes: u32 = 0
    peak: [8]u32
    sim_static_curves: u32
    sim_static_shapes: u32
    sim_static_band_pay: u32
    sim_static_insts: u32
    sim_static_clips: u32
    sim_frame_curves: u32 = 0
    sim_frame_shapes: u32 = 0
    sim_frame_band_pay: u32 = 0
    sim_frame_clips: u32 = 0
    sim_frame_insts: u32 = 0
    sim_frame_batches: u32 = 0
    sim_draw_ops: u32 = 0
    sim_composites: u32 = 0
    sim_last_was_slug: u32 = 0
    sim_last_paper: u32 = 0
    sim_last_w_mm: u32 = 0
    sim_last_h_mm: u32 = 0
    sim_last_med: u32 = 0
    any_static_change: u32 = 0
    any_vec_draw: u32 = 0
    any_ordered_draw: u32 = 0
    i: u32
    lease.prepared_valid = 0
    lease.prepared_len = 0
    lease.prepared_cmds = 0
    lease.prep_create_count = 0
    lease.prep_sb_route_count = 0
    lease.prep_sb_vp_count = 0
    lease.prep_sb_ctl_count = 0
    lease.prepared_bytes = 0
    lease.prepared_tag = lease.prepared_bytes
    lease.limit_cap = 0
    lease.limit_need = lease.limit_cap
    lease.limit_kind = lease.limit_need
    lease.prepared_assets = 0
    lease.prepared_any_static = 0
    lease.prepared_any_vec_draw = 0
    lease.prepared_any_ordered_draw = 0
    if lease.provisioned == 0 {
        return FE_ERR_INVALID
    }
    if tx_len == 0 {
        return 0
    }
    if ((tx_len > lease.budget.max_tx_bytes) || (tx_len > lease.staging_bytes)) {
        return over(lease, 1, tx_len, min_u32(lease.budget.max_tx_bytes, lease.staging_bytes))
    }
    if lease.stage_b_parent != 0 {
        sb_count = split_stage_b_tx(lease, cast([^]u32)(&tx_len))
        if sb_count < 0 {
            return sb_count
        }
    }
    if tx_len > 0 {
        cmd_count = fe_tx_validate_features(lease.tx_buf, tx_len, lease.prov_features, lease.prov_authority, cast([^]fe_budget_t)(&lease.budget), FE_POSIX_ABI_VERSION)
        if cmd_count < 0 {
            return cmd_count
        }
    }
    // One ordered draw and at most one composite per validated record.
    // The index, serialized directory and working tables never overlap.
    records := u32(cmd_count)
    offset := u64(lease.scene_at) + 104 + u64(records)*(8+76+64) +
              u64(lease.prep_sb_route_count)*44 + u64(lease.prep_sb_vp_count)*20 + u64(lease.prep_sb_ctl_count)*24
    end := offset + u64(records)*(size_of(draw_op_t)+size_of(surf_comp_t))
    if end > u64(max(u32)) { return FE_ERR_NOMEM }
    work := u32(offset)
    if stage_reserve(lease,u32(end)) == 0 { return FE_ERR_NOMEM }
    lease.draw_ops = cast([^]draw_op_t)lease.tx_buf[work:]
    lease.composites = cast([^]surf_comp_t)lease.draw_ops[records:]
    sim_assets = lease.live_asset_bytes
    lease.prepared_mesh_count = lease.mesh_count
    if lease.mesh_count != 0 {
        fb_mem_copy(rawptr(lease.prepared_mesh), rawptr(lease.mesh), (lease.mesh_count * size_of(mesh_binding_t)))
        for i = 0; (i < lease.mesh_count); i += 1 {
            lease.prepared_mesh[i].drawn = 0
        }
    }
    sim_static_curves = lease.static_curves
    sim_static_shapes = lease.static_shapes
    sim_static_band_pay = (lease.static_band_end - lease.band_base)
    peak[1] = sim_static_band_pay
    sim_static_insts = lease.static_inst_used
    sim_static_clips = lease.static_clip_used
    lease.prepared_tex_count = 0
    if !(reserve_tail(lease, lease.pack_capacity, lease.mesh_capacity, ((lease.tex_count + u32(cmd_count)) + 1)) != 0) {
        return FE_ERR_NOMEM
    }
    sim_tex = lease.prepared_tex
    slab_base := uintptr(lease.tx_buf)
    bound = cast([^]u8)(sim_tex[lease.tex_capacity:])
    lease.prepared_tex_count = lease.tex_count
    fb_mem_copy(rawptr(sim_tex), rawptr(lease.tex), (lease.tex_count * size_of(tracked_tex_t)))
    fb_mem_zero(rawptr(bound), lease.tex_capacity)
    for j: u32 = 1; j < lease.slot_count; j += 1 {
        lease.slots[j].pending = lease.slots[j].live
        lease.slots[j].sealed = 0
    }
    for i = 0; i < FE_MAX_VEC_STATIC_SLABS; i += 1 {
        sim_present[i] = lease.slabs[i].present
        sim_drawn[i] = 0
        sim_charge[i] = lease.slabs[i].charge_bytes
        sim_curves[i] = lease.slabs[i].curve_count
        sim_shapes[i] = lease.slabs[i].shape_count
        sim_band_pay[i] = lease.slabs[i].band_payload_words
        sim_insts[i] = lease.slabs[i].inst_count
        sim_clips[i] = lease.slabs[i].clip_count
        sim_paper[i] = lease.slabs[i].paper_id
        sim_w_mm[i] = lease.slabs[i].w_mm_x10
        sim_h_mm[i] = lease.slabs[i].h_mm_x10
        sim_med[i] = lease.slabs[i].medium_id
    }
    cursor = 0
    for (cursor < tx_len) {
        if (fe_tx_next_validated(lease.tx_buf, tx_len, lease.prov_authority, cast([^]u32)(&cursor), cast([^]fe_view_t)(&v)) != FE_OK) {
            return FE_ERR_INVALID
        }
        if (pending_mesh != 0 && (v.op != FE_CMD_DRAW_INSTANCES)) {
            return FE_ERR_INVALID
        }
        if v.op == FE_CMD_GPU_QUERY {
            times: u32 = (passes if (v.u[1] & FE_QUERY_TIME) != 0 else 0)
            visible: u32 = (draws if (v.u[1] & FE_QUERY_VISIBILITY) != 0 else 0)
            if ((lease.prov_coproc & FE_COPROC_QUERY) == 0) {
                return FE_ERR_UNSUPPORTED
            }
            if ((times == 0) && (visible == 0)) {
                return FE_ERR_INVALID
            }
            if v.u[2] != 0 {
                slot: i32 = find_tracked_tex(lease, sim_tex, v.u[2])
                if (((((visible == 0) || (slot < 0)) || (u32(sim_tex[slot].target) != RESOURCE_BUFFER)) || (v.u[3] > sim_tex[slot].charge_bytes)) || (visible > ((sim_tex[slot].charge_bytes - v.u[3]) / 8))) {
                    return FE_ERR_INVALID
                }
            }
            if v.u[0] != 0 {
                if (lease.pending_tag != 0 || lease.prepared_tag != 0) {
                    return FE_ERR_INVALID
                }
                lease.prepared_tag = v.u[0]
                lease.prepared_bytes = (FE_QUERY_HEADER_BYTES + (8 * (times + visible)))
            }
            lease.query_passes = times
            lease.query_draws = visible
            continue
        }
        if v.op == FE_CMD_GPU_VIEW {
            if (((lease.prov_coproc & FE_COPROC_VIEW) == 0) || (v.len[0] != 0 && ((lease.prov_coproc & FE_COPROC_STATE) == 0))) {
                return FE_ERR_UNSUPPORTED
            }
            continue
        }
        if v.op == FE_CMD_GPU_IMAGE {
            image: fe_gpu_image_t
            layout: fe_gpu_layout_t = fe_gpu_layout_t{0, 1, 1, 0, 0}
            plan: fe_gpu_plan_t
            idx: i32
            if ((shared == 0) || ((lease.prov_coproc & FE_COPROC_COPY) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if ((mesh_started != 0 || (find_tracked_tex(lease, sim_tex, v.u[0]) >= 0)) || (work_image == v.u[0])) {
                return FE_ERR_INVALID
            }
            image.id = v.u[0]
            image.w = v.u[1]
            image.h = v.u[2]
            image.format = v.u[3]
            image.levels = v.u[4]
            if v.u[5] != 0 {
                layout.kind, layout.layers = FE_IMAGE_ARRAY, v.u[5]
            }
            idx = fe_gpu_plan(cast([^]fe_gpu_caps_t)(&lease.gpu_caps), cast([^]fe_gpu_image_t)(&image), cast([^]fe_gpu_layout_t)(&layout), cast([^]fe_gpu_plan_t)(&plan))
            if idx != 0 {
                return idx
            }
            idx = new_target(lease, sim_tex, image.id, image.w, image.h, image.format, plan.bytes, cast([^]u32)(&sim_assets), cast([^]u32)(&new_texture_bytes))
            if idx < 0 {
                return idx
            }
            sim_tex[idx].last_level = image.levels-1
            if layout.kind != 0 { sim_tex[idx].shape = layout.kind<<14 | layout.layers }
            bound[idx] = 1
            continue
        }
        if v.op == FE_CMD_GPU_SCENE {
            if shared == 0 || (lease.prov_coproc & FE_COPROC_PROGRAM) == 0 {
                return FE_ERR_UNSUPPORTED
            }
            if v.u[0] != 0 {
                idx := find_tracked_tex(lease, sim_tex, v.u[0])
                if idx < 0 || u32(sim_tex[idx].target) != RESOURCE_BUFFER {
                    return FE_ERR_INVALID
                }
                bound[idx] = 1
            }
            if v.u[1] != 0 {
                idx := find_tracked_tex(lease, sim_tex, v.u[1])
                if idx < 0 || u32(sim_tex[idx].target) == RESOURCE_BUFFER || u32(sim_tex[idx].msaa) == 2 || sim_tex[idx].depth == 0 || (sim_tex[idx].shape >> 14) != 0 {
                    return FE_ERR_INVALID
                }
                bound[idx] = 1
            }
            if v.u[2] != 0 {
                idx := find_tracked_tex(lease, sim_tex, v.u[2])
                if idx < 0 || u32(sim_tex[idx].target) == RESOURCE_BUFFER || (sim_tex[idx].shape >> 14) != FE_IMAGE_VOLUME {
                    return FE_ERR_INVALID
                }
                bound[idx] = 1
            }
            if v.u[3] != 0 {
                idx := find_tracked_tex(lease, sim_tex, v.u[3])
                if idx < 0 || u32(sim_tex[idx].target) == RESOURCE_BUFFER || sim_tex[idx].format == FE_FORMAT_DEPTH_ONLY || (sim_tex[idx].shape >> 14) != FE_IMAGE_ARRAY {
                    return FE_ERR_INVALID
                }
                bound[idx] = 1
            }
            scene_ids = {v.u[0], v.u[1], v.u[2], v.u[3]}
            continue
        }
        if v.op == FE_CMD_GPU_COPY {
            src: i32 = find_tracked_tex(lease, sim_tex, v.u[0])
            dst: i32 = find_tracked_tex(lease, sim_tex, v.u[1])
            box: i32 = i32((v.len[0] == 16))
            a: i32 = i32(((src >= 0) && (u32(sim_tex[src].target) == RESOURCE_BUFFER)))
            b: i32 = i32(((dst >= 0) && (u32(sim_tex[dst].target) == RESOURCE_BUFFER)))
            extra: [^]u8 = lease.tx_buf[v.off[0]:]
            levels: u32 = (fb_rd_u32(extra) if v.len[0] != 0 else 0)
            z: u32 = (fb_rd_u32(extra[4:]) if box != 0 else 0)
            layout: u32 = (fb_rd_u32(extra[12:]) if box != 0 else 0)
            charge: u32
            row: u32
            region: copy_box_t
            if (box != 0 && ((lease.prov_coproc & FE_COPROC_LAYERS) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if (levels != 0 && ((lease.prov_coproc & FE_COPROC_LEVELS) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if ((shared == 0) || ((lease.prov_coproc & FE_COPROC_COPY) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if ((mesh_started != 0 || (layout != 0 && (a == b))) || ((box != 0 && a != 0) && (b != 0 || !(v.u[1] != 0)))) {
                return FE_ERR_INVALID
            }
            region.block = copy_block(sim_tex, src, dst)
            if (((((region.block.bytes == 0) || (v.u[4] % region.block.w) != 0) || (v.u[5] % region.block.h) != 0) || ((layout & 65535) % region.block.w) != 0) || ((layout >> 16) % region.block.h) != 0) {
                return FE_ERR_INVALID
            }
            region.w = (v.u[4] / region.block.w)
            region.h = (v.u[5] / region.block.h)
            region.d = (fb_rd_u32(extra[8:]) if box != 0 else 1)
            row = (region.w * region.block.bytes)
            region.pitch = ((((layout & 65535) / region.block.w) * region.block.bytes) if (layout & 65535) != 0 else ((row + 255) & ~u32(255)))
            region.rows = (((layout >> 16) / region.block.h) if (layout >> 16) != 0 else region.h)
            if (v.u[0] != 0 && (region.d > ((lease.prov_max_live_assets / row) / region.h))) {
                return over(lease, 8, 4294967295, lease.prov_max_live_assets)
            }
            charge = ((row * region.h) * region.d)
            if v.u[0] != 0 {
                if ((src < 0) || !(copy_region(cast([^]tracked_tex_t)(&sim_tex[src]), cast([^]copy_box_t)(&region), v.u[2], (z & 65535), (levels & 255), 0) != 0)) {
                    return FE_ERR_INVALID
                }
                bound[src] = 1
            }
            if !(v.u[1] != 0) {
                if ((lease.prov_coproc & FE_COPROC_DOWNLOAD) == 0) {
                    return FE_ERR_UNSUPPORTED
                }
                if (lease.pending_tag != 0 || lease.prepared_tag != 0) {
                    return FE_ERR_INVALID
                }
                lease.prepared_tag = v.u[3]
                lease.prepared_bytes = charge
                charge = ((charge + 3) & ~u32(3))
                if ((region.h > 1) || (region.d > 1)) {
                    if (a != 0 || (region.d > ((lease.prov_max_live_assets / region.pitch) / region.h))) {
                        return FE_ERR_INVALID
                    }
                    charge = ((region.pitch * region.h) * region.d)
                }
            } else {
                if (((dst < 0) || (work_image == v.u[1])) || !(copy_region(cast([^]tracked_tex_t)(&sim_tex[dst]), cast([^]copy_box_t)(&region), v.u[3], (z >> 16), (levels >> 8), 1) != 0)) {
                    return FE_ERR_INVALID
                }
                if (((region.h != 1) && a != 0) && b != 0) {
                    return FE_ERR_INVALID
                }
                if (((region.pitch & 255) != 0 || (a != 0 && (v.u[2] & 3) != 0)) || (b != 0 && (v.u[3] & 3) != 0)) {
                    padded: u32 = ((row + 255) & ~u32(255))
                    cap: u32 = min_u32(lease.prov_max_live_assets, lease.storage_bytes)
                    if (region.d > ((cap / padded) / region.h)) {
                        return over(lease, 8, 4294967295, cap)
                    }
                    charge = ((padded * region.h) * region.d)
                }
                bound[dst] = 1
            }
            if (charge > (lease.prov_max_live_assets - compute_bytes)) {
                return over(lease, 8, charge, (lease.prov_max_live_assets - compute_bytes))
            }
            compute_bytes += charge
            after_dispatch = 1
            continue
        }
        if v.op == FE_CMD_GPU_BUFFER {
            id: u32 = v.u[0]
            cap: u32 = v.u[1]
            if cap > lease.storage_bytes { return over(lease,8,cap,lease.storage_bytes) }
            idx: i32 = find_tracked_tex(lease, sim_tex, id)
            if ((lease.prov_coproc & FE_COPROC_STORAGE) == 0) {
                return FE_ERR_UNSUPPORTED
            }
            if idx >= 0 {
                if (i32(bound[idx]) != 0 || (u32(sim_tex[idx].target) != RESOURCE_BUFFER)) {
                    return FE_ERR_INVALID
                }
                if cap == 0 {
                    sim_assets -= sim_tex[idx].charge_bytes
                    fb_mem_zero(rawptr(cast([^]tracked_tex_t)(&sim_tex[idx])), size_of(tracked_tex_t))
                } else if (cap != sim_tex[idx].charge_bytes) {
                    return FE_ERR_INVALID
                }
                continue
            }
            if cap == 0 {
                return FE_ERR_INVALID
            }
            idx = find_free_tex(lease, sim_tex)
            if idx < 0 {
                return FE_ERR_NOMEM
            }
            if (cap > (lease.prov_max_live_assets - sim_assets)) {
                return over(lease, 3, cap, (lease.prov_max_live_assets - sim_assets))
            }
            if (cap > (lease.prov_max_live_assets - new_texture_bytes)) {
                return over(lease, 4, cap, (lease.prov_max_live_assets - new_texture_bytes))
            }
            sim_assets += cap
            new_texture_bytes += cap
            sim_tex[idx].used = 1
            sim_tex[idx].target = u8(RESOURCE_BUFFER)
            sim_tex[idx].id = id
            sim_tex[idx].charge_bytes = cap
            continue
        }
        if ((v.op == FE_CMD_GPU_RUN) || (v.op == FE_CMD_GPU_TARGET)) {
            dispatch: u32 = u32(i32((v.op == FE_CMD_GPU_RUN)))
            program: u32 = (v.u[0] & FE_PROGRAM_MASK)
            w: u32 = v.u[(1 + dispatch)]
            h: u32 = v.u[(2 + dispatch)]
            charge: u32
            load: u32 = 0
            format: u32 = 0
            msaa: u32 = 0
            last: u32 = 0
            depth: u32 = 0
            store: u32 = 0
            shape: u32 = 0
            grid: i32 = i32((dispatch != 0 && (v.len[2] == 8)))
            idx: i32
            if shared == 0 {
                return FE_ERR_UNSUPPORTED
            }
            if dispatch != 0 {
                unit: u32
                stage: u32 = (FE_PROGRAM_GRID if grid != 0 else ((FE_PROGRAM_COMPUTE if h != 0 else FE_PROGRAM_STORAGE) if v.u[1] != 0 else FE_PROGRAM_MESH))
                if ((v.len[2] == 16) && ((lease.prov_coproc & FE_COPROC_DRAW) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                if ((((v.len[2] == 4) || (grid != 0 && (h & FE_GPU_INDIRECT) != 0)) || ((v.len[2] == 16) && (h & FE_PRIM_LIST) != 0)) && ((lease.prov_coproc & FE_COPROC_INDIRECT) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                if program > lease.program_count || u32(lease.program_kind[program]) != stage {
                    return FE_ERR_UNSUPPORTED
                }
                if ((v.u[0] >> 12) != 0 && ((lease.prov_coproc & FE_COPROC_SAMPLERS) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                if v.len[1] != 0 {
                    ref: [^]u8 = lease.tx_buf[v.off[1]:]
                    offset: u32 = fb_rd_u32(ref[4:])
                    bytes: u32 = fb_rd_u32(ref[8:])
                    if ((lease.prov_coproc & FE_COPROC_ARGUMENTS) == 0) {
                        return FE_ERR_UNSUPPORTED
                    }
                    idx = find_tracked_tex(lease, sim_tex, fb_rd_u32(ref))
                    if ((((idx < 0) || (u32(sim_tex[idx].target) != RESOURCE_BUFFER)) || (offset > sim_tex[idx].charge_bytes)) || (bytes > (sim_tex[idx].charge_bytes - offset))) {
                        return FE_ERR_INVALID
                    }
                    bound[idx] = 1
                }
                for unit = 4; (unit <= 5); unit += 1 {
                    view: u32 = ((lease.program_inputs[program] >> (4 + (3 * (unit - 4)))) & 7)
                    image_shape: u32
                    actual: u32
                    mask: u32 = (lease.program_inputs[program] >> (unit - 4))
                    filter: u32 = (((v.u[0] >> (16 + (8 * (unit - 4)))) & 255) | ((v.u[0] >> (4 + (2 * (unit - 4)))) & 768))
                    needs_depth: i32 = i32((mask & 1))
                    if (filter != 0 && ((mask & 4) == 0)) {
                        return FE_ERR_INVALID
                    }
                    if (i32((filter >= FE_SAMPLE_COMPARE)) != i32(!(((mask & FE_INPUT_COMPARE) == 0)))) {
                        return FE_ERR_INVALID
                    }
                    if (((filter < FE_SAMPLE_COMPARE) && (filter >> 8) != 0) && (view != FE_IMAGE_VOLUME)) {
                        return FE_ERR_INVALID
                    }
                    if ((!(v.u[unit] != 0) && (needs_depth == 0)) && (view == 0)) {
                        continue
                    }
                    idx = find_tracked_tex(lease, sim_tex, v.u[unit])
                    if (((idx < 0) || (u32(sim_tex[idx].msaa) == 2)) || (needs_depth != 0 && !(sim_tex[idx].depth != 0))) {
                        return FE_ERR_INVALID
                    }
                    if ((sim_tex[idx].format == FE_FORMAT_DEPTH_ONLY) && ((needs_depth == 0) || (mask & FE_INPUT_BOTH) != 0)) {
                        return FE_ERR_INVALID
                    }
                    image_shape = sim_tex[idx].shape
                    actual = (image_shape >> 14)
                    if ((actual == FE_IMAGE_ARRAY) && (sim_tex[idx].format == FE_FORMAT_DEPTH_ONLY)) {
                        actual = FE_VIEW_DEPTH_ARRAY
                    }
                    if ((actual == FE_IMAGE_CUBE) && ((image_shape & 16383) > 6)) {
                        actual = FE_VIEW_CUBES
                    }
                    if actual != view {
                        return FE_ERR_INVALID
                    }
                    if ((mask & 4) != 0 && (u32(sim_tex[idx].target) == RESOURCE_BUFFER)) {
                        return FE_ERR_INVALID
                    }
                    bound[idx] = 1
                }
                if stage == FE_PROGRAM_MESH {
                    if (lease.program_inputs[program] & FE_PROGRAM_SCENE) != 0 && target_batches != 0 {
                        for k in 1..<4 {
                            sid := scene_ids[k]
                            if sid != 0 && (sid == destination || (resolve_id != 0 && sid == resolve_id)) {
                                return FE_ERR_INVALID
                            }
                        }
                    }
                    if ((1 + ((lease.program_inputs[program] >> 10) & 7)) != target_colors) {
                        return FE_ERR_INVALID
                    }
                    if (w != 0 && ((lease.prov_coproc & FE_COPROC_STORAGE) == 0)) {
                        return FE_ERR_UNSUPPORTED
                    }
                    primitive = h
                    geometry = (lease.tx_buf[v.off[2]:] if (v.len[2] == 16) else nil)
                    if ((geometry != nil || w != 0) || target_batches != 0) {
                        geometry_used = 1
                    }
                    repeat = w
                    pending_mesh = 1
                    continue
                }
            } else {
                load = v.u[3]
                if (v.u[5] != 0 && ((lease.prov_coproc & FE_COPROC_FORMATS) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                format = (v.u[5] & 255)
                msaa = u32(i32((((v.u[5] >> 8) & 63) == 4)))
                depth = ((v.u[5] >> 14) & 3)
                if (depth != 0 && ((lease.prov_coproc & FE_COPROC_SAMPLED_DEPTH) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                if (v.len[0] == 8) {
                    msaa = 2
                    store = fb_rd_u32(rawptr_offset(lease.tx_buf[v.off[0]:], int(4)))
                } else if v.len[0] != 0 {
                    slice: u32
                    if ((lease.prov_coproc & FE_COPROC_LAYERS) == 0) {
                        return FE_ERR_UNSUPPORTED
                    }
                    slice = fb_rd_u32(lease.tx_buf[v.off[0]:])
                    dest_plane = (slice & 65535)
                    shape = (slice >> 16)
                }
                last = (v.u[5] >> 20)
                if (last != 0 && ((lease.prov_coproc & FE_COPROC_LEVELS) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
            }
            if mesh_started != 0 {
                return FE_ERR_INVALID
            }
            target_batches = (v.u[4] if ((dispatch == 0) && v.u[5] != 0) else 0)
            if (target_batches != 0 && ((lease.prov_coproc & FE_COPROC_MESH_TARGET) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if target_batches == FE_TARGET_MORE {
                target_colors += 1
                target_batches = 0
            } else {
                passes += 1
            }
            after_dispatch = u32(i32((dispatch != 0 || target_batches != 0)))
            destination = v.u[dispatch]
            resolve_id = (fb_rd_u32(lease.tx_buf[v.off[0]:]) if (msaa == 2) else 0)
            dest_level = (0 if dispatch != 0 else ((v.u[5] >> 16) & 15))
            if (work_image != 0 && ((destination == work_image) || (resolve_id == work_image))) {
                return FE_ERR_INVALID
            }
            if destination == 0 {
                if ((load == FE_TARGET_LOAD) && (pane_written == 0)) {
                    return FE_ERR_INVALID
                }
                pane_written = 1
                continue
            }
            if (dispatch != 0 && (grid != 0 || (h == 0))) {
                left: u32 = (lease.prov_max_live_assets - compute_bytes)
                idx = find_tracked_tex(lease, sim_tex, destination)
                if ((idx < 0) || (u32(sim_tex[idx].target) != RESOURCE_BUFFER)) {
                    return FE_ERR_INVALID
                }
                if grid != 0 {
                    x: u32 = (w & 65535)
                    y: u32 = (w >> 16)
                    z: u32 = (h & 65535)
                    unit: u32 = lease.grid_group_bytes[program]
                    charge = 0
                    if ((x != 0 && y != 0) && z != 0) {
                        if (unit > (((4294967295 / x) / y) / z)) {
                            return over(lease, 8, 4294967295, left)
                        }
                        charge = (((unit * x) * y) * z)
                    }
                } else {
                    if (w > (sim_tex[idx].charge_bytes / 4)) {
                        return FE_ERR_INVALID
                    }
                    charge = (w * 4)
                }
                if charge > left {
                    return over(lease, 8, charge, left)
                }
                compute_bytes += charge
                bound[idx] = 1
                continue
            }
            if ((w > lease.gpu_caps.max_edge) || (h > lease.gpu_caps.max_edge)) {
                return over(lease, 5, (w if (w > h) else h), lease.gpu_caps.max_edge)
            }
            idx = find_tracked_tex(lease, sim_tex, destination)
            if dispatch != 0 {
                info: fe_gpu_format_t
                if idx >= 0 {
                    format = sim_tex[idx].format
                    last = sim_tex[idx].last_level
                    depth = sim_tex[idx].depth
                }
                if (fe_gpu_format(cast([^]fe_gpu_caps_t)(&lease.gpu_caps), format, cast([^]fe_gpu_format_t)(&info)) != 0 || ((info.uses & FE_IMAGE_STORAGE) == 0)) {
                    return FE_ERR_INVALID
                }
                charge = fe_gpu_image_bytes(format, 1, w, h)
                if (charge > (lease.prov_max_live_assets - compute_bytes)) {
                    return over(lease, 8, (compute_bytes + charge), lease.prov_max_live_assets)
                }
                compute_bytes += charge
            }
            if idx < 0 {
                image: fe_gpu_image_t
                layout: fe_gpu_layout_t
                plan: fe_gpu_plan_t
                status: i32
                if ((load != FE_TARGET_CLEAR) || dest_level != 0) {
                    return FE_ERR_INVALID
                }
                image.id = destination
                image.w = w
                image.h = h
                image.format = format
                image.levels = (last + 1)
                layout.kind = (shape >> 14)
                layout.layers = ((shape & 16383) if shape != 0 else 1)
                layout.samples = (4 if msaa != 0 else 1)
                layout.retain = depth
                layout.separate = u32(i32((msaa == 2)))
                status = fe_gpu_plan(cast([^]fe_gpu_caps_t)(&lease.gpu_caps), cast([^]fe_gpu_image_t)(&image), cast([^]fe_gpu_layout_t)(&layout), cast([^]fe_gpu_plan_t)(&plan))
                if status != 0 {
                    return status
                }
                idx = new_target(lease, sim_tex, destination, w, h, format, plan.bytes, cast([^]u32)(&sim_assets), cast([^]u32)(&new_texture_bytes))
                if idx < 0 {
                    return idx
                }
                sim_tex[idx].msaa = u16(msaa)
                sim_tex[idx].depth = depth
                sim_tex[idx].shape = shape
                sim_tex[idx].last_level = last
            } else if (((((((((sim_tex[idx].shape != shape) || (sim_tex[idx].format != format)) || (u32(sim_tex[idx].msaa) != msaa)) || (sim_tex[idx].depth != depth)) || (u32(sim_tex[idx].target) == RESOURCE_MIP_CHAIN)) || (sim_tex[idx].last_level != last)) || i32(sim_tex[idx].has_palette) != 0) || (sim_tex[idx].w != w)) || (sim_tex[idx].h != h)) {
                return FE_ERR_INVALID
            }
            if msaa == 2 {
                op: u32 = (store & 255)
                if (load != 0 && i32(sim_tex[idx].discarded) != 0) {
                    return FE_ERR_INVALID
                }
                sim_tex[idx].discarded = u16(i32(((op == FE_STORE_DISCARD) || (op == FE_STORE_RESOLVE))))
                if resolve_id != 0 {
                    dst: i32 = resolve_target(lease, sim_tex, resolve_id, store, w, h, format, cast([^]u32)(&sim_assets), cast([^]u32)(&new_texture_bytes))
                    if dst < 0 {
                        return dst
                    }
                    bound[dst] = 1
                }
            }
            if !(sim_tex[idx].target != 0) {
                sim_tex[idx].target = 1
            }
            if ((u32(sim_tex[idx].target) == 2) && i32(lease.slots[(destination & 65535)].sealed) != 0) {
                return FE_ERR_INVALID
            }
            bound[idx] = 1
        } else if v.op == FE_CMD_GPU_WORK {
            if ((lease.prov_coproc & FE_COPROC_GPU_WORK) == 0) {
                return FE_ERR_UNSUPPORTED
            }
            if (((v.u[0] >> 24) == FE_GPU_RESOLVE_DEPTH) && ((lease.prov_coproc & FE_COPROC_DEPTH) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if v.u[5] != 0 {
                if ((lease.prov_coproc & FE_COPROC_PASS) == 0) {
                    return FE_ERR_UNSUPPORTED
                }
                if (v.u[5] > lease.gpu_caps.max_edge) {
                    return over(lease, 5, v.u[5], lease.gpu_caps.max_edge)
                }
                pass_bytes = ((4 * v.u[5]) * v.u[5])
            }
            work_image = v.u[4]
            if work_image != 0 {
                idx: i32 = find_tracked_tex(lease, sim_tex, work_image)
                if ((((((idx < 0) || sim_tex[idx].shape != 0) || (u32(sim_tex[idx].target) == RESOURCE_BUFFER)) || (u32(sim_tex[idx].msaa) == 2)) || (sim_tex[idx].format == FE_FORMAT_DEPTH_ONLY)) || i32(sim_tex[idx].has_palette) != 0) {
                    return FE_ERR_INVALID
                }
                bound[idx] = 1
            }
        } else if ((v.op == FE_CMD_DRAW_DYNAMIC_TRIS) && (v.u[1] & FE_TRI_CLIP) != 0) {
            select: u32 = ((v.u[1] >> FE_TRI_LEVEL_SHIFT) & 15)
            slice: u32 = (v.u[3] if (v.u[1] & FE_TRI_SLICE) != 0 else 0)
            if ((lease.prov_coproc & FE_COPROC_CLIP_TRIS) == 0) {
                return FE_ERR_UNSUPPORTED
            }
            if (slice != 0 && ((lease.prov_coproc & FE_COPROC_LAYERS) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if ((select != 0 || (v.u[1] & FE_TRI_CLAMP) != 0) && ((lease.prov_coproc & FE_COPROC_LEVELS) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if (mesh_started != 0 || after_dispatch != 0) {
                return FE_ERR_INVALID
            }
            if passes == 0 {
                passes += 1
            }
            draws += 1
            if destination == 0 {
                pane_written = 1
            }
            if (lease.prov_coproc & FE_COPROC_TARGET) != 0 {
                unit: u32
                for unit = 0; (unit < (1 if slice != 0 else 2)); unit += 1 {
                    src: u32 = v.u[(3 if unit != 0 else 0)]
                    idx: i32
                    if src == 0 {
                        continue
                    }
                    idx = find_tracked_tex(lease, sim_tex, src)
                    if ((((((idx < 0) || (src == resolve_id)) || (u32(sim_tex[idx].msaa) == 2)) || (sim_tex[idx].shape != (slice >> 16))) || (sim_tex[idx].format == FE_FORMAT_DEPTH_ONLY)) || (u32(sim_tex[idx].target) == RESOURCE_BUFFER)) {
                        return FE_ERR_INVALID
                    }
                    if (((unit == 0) && select != 0) && ((select - 1) > sim_tex[idx].last_level)) {
                        return FE_ERR_INVALID
                    }
                    if src == destination {
                        if (unit != 0 || (select == 0)) {
                            return FE_ERR_INVALID
                        }
                        if (((select - 1) == dest_level) && (((slice == 0) || ((slice >> 30) == FE_IMAGE_VOLUME)) || ((slice & 65535) == dest_plane))) {
                            return FE_ERR_INVALID
                        }
                    }
                    bound[idx] = 1
                }
            }
        } else if v.op == FE_CMD_MESH_UPLOAD {
            charge: u32 = ((36 * v.u[1]) + (4 * v.u[2]))
            slot: u32 = mesh_position(lease, v.u[0])
            j: u32
            found: i32 = i32(((slot < lease.prepared_mesh_count) && (lease.prepared_mesh[slot].id == v.u[0])))
            if (target_batches != 0 || (found != 0 && lease.prepared_mesh[slot].drawn != 0)) {
                return FE_ERR_INVALID
            }
            if ((charge != 0 && (!(v.u[2] != 0) || (v.u[2] % 3) != 0)) && ((lease.prov_coproc & FE_COPROC_DRAW) == 0)) {
                return FE_ERR_UNSUPPORTED
            }
            if charge == 0 {
                if found != 0 {
                    sim_assets -= lease.prepared_mesh[slot].bytes
                    lease.prepared_mesh_count -= 1
                    for j = slot; (j < lease.prepared_mesh_count); j += 1 {
                        lease.prepared_mesh[j] = lease.prepared_mesh[(j + 1)]
                    }
                }
                continue
            }
            if v.u[3] != 0 {
                if ((lease.prov_coproc & FE_COPROC_DRAW) == 0) {
                    return FE_ERR_UNSUPPORTED
                }
                if (((found == 0) || (lease.prepared_mesh[slot].vertices != v.u[1])) || (lease.prepared_mesh[slot].indices != v.u[2])) {
                    return FE_ERR_INVALID
                }
            }
            if found == 0 {
                if !(reserve_tail(lease, lease.pack_capacity, (lease.prepared_mesh_count + 1), 0) != 0) {
                    return FE_ERR_NOMEM
                }
                sim_tex = lease.prepared_tex
                bound = cast([^]u8)(sim_tex[lease.tex_capacity:])
                for j = lease.prepared_mesh_count; (j > slot); j -= 1 {
                    lease.prepared_mesh[j] = lease.prepared_mesh[(j - 1)]
                }
                lease.prepared_mesh[slot].id = v.u[0]
                lease.prepared_mesh_count += 1
            } else {
                sim_assets -= lease.prepared_mesh[slot].bytes
            }
            if (charge > (lease.prov_max_live_assets - sim_assets)) {
                return over(lease, 3, (4294967295 if (charge > (4294967295 - sim_assets)) else (sim_assets + charge)), lease.prov_max_live_assets)
            }
            lease.prepared_mesh[slot].bytes = charge
            lease.prepared_mesh[slot].indices = v.u[2]
            lease.prepared_mesh[slot].vertices = v.u[1]
            sim_assets += charge
        } else if v.op == FE_CMD_DRAW_INSTANCES {
            if target_batches != 0 {
                if !(pre_dec(&target_batches) != 0) {
                    target_colors = 1
                }
            } else if mesh_started == 0 {
                passes += 1
                mesh_started = 1
            }
            draws += 1
            if v.op == FE_CMD_DRAW_INSTANCES {
                custom: i32 = i32((pending_mesh != 0))
                if custom != 0 {
                    available: u32
                    vertices: u32
                    if (v.u[2] & FE_DRAW_PROGRAM_1) != 0 {
                        return FE_ERR_INVALID
                    }
                    if !(v.len[0] != 0) {
                        if ((lease.prov_coproc & FE_COPROC_PULL) == 0) {
                            return FE_ERR_UNSUPPORTED
                        }
                        available = 4294967295
                        vertices = available
                        if v.u[0] != 0 {
                            idx: i32 = find_tracked_tex(lease, sim_tex, v.u[0])
                            if ((((idx < 0) || (u32(sim_tex[idx].target) != RESOURCE_BUFFER)) || (v.u[3] > sim_tex[idx].charge_bytes)) || (v.u[4] > (sim_tex[idx].charge_bytes - v.u[3]))) {
                                return FE_ERR_INVALID
                            }
                            bound[idx] = 1
                            available = (v.u[4] / v.u[5])
                        }
                    } else {
                        mi: u32
                        mi = mesh_position(lease, v.u[0])
                        if ((mi == lease.prepared_mesh_count) || (lease.prepared_mesh[mi].id != v.u[0])) {
                            return FE_ERR_INVALID
                        }
                        vertices = lease.prepared_mesh[mi].vertices
                        available = (vertices if (primitive & FE_PRIM_PLAIN) != 0 else lease.prepared_mesh[mi].indices)
                        lease.prepared_mesh[mi].drawn = 1
                    }

                    {
                        elements: u32 = available
                        instances: u32 = (repeat if repeat != 0 else v.u[4])
                        if ((available == 0) || ((geometry == nil) && (available % 3) != 0)) {
                            return FE_ERR_INVALID
                        }
                        if (primitive & FE_PRIM_LIST) != 0 {
                            if instances != 0 && fb_rd_u32(geometry[4:]) > max(u32)/instances { return FE_ERR_OVERFLOW }
                            instances *= fb_rd_u32(geometry[4:])
                            draws += (fb_rd_u32(geometry[4:]) - 1)
                            elements = fb_rd_u32(geometry[12:])
                            if elements > available {
                                return FE_ERR_INVALID
                            }
                        } else if geometry != nil {
                            first: u32 = fb_rd_u32(geometry)
                            base: u32 = fb_rd_u32(geometry[8:])
                            elements = fb_rd_u32(geometry[4:])
                            if (((first > available) || (elements > (available - first))) || ((base >= vertices) && ((0 - base) >= vertices))) {
                                return FE_ERR_INVALID
                            }
                        }
                        if (repeat != 0 || geometry != nil) {
                            cost := u64(instances)*u64(elements)
                            if cost > index_left { return over(lease, 9, instances, u32(index_left/u64(elements))) }
                            index_left -= cost
                            if target_batches == 0 && (v.u[3] & 2) != 0 {
                                project_conflict = 1
                            }
                        }
                    }
                    pending_mesh = 0
                } else if (lease.prov_coproc & FE_COPROC_DRAW) != 0 {
                    mi: u32
                    mi = mesh_position(lease, v.u[0])
                    if mi < lease.prepared_mesh_count {
                        m: [^]mesh_binding_t = cast([^]mesh_binding_t)(&lease.prepared_mesh[mi])
                        if ((m[0].id == v.u[0]) && (!(m[0].indices != 0) || (m[0].indices % 3) != 0)) {
                            return FE_ERR_INVALID
                        }
                        m[0].drawn = 1
                    }
                }
                if v.u[2] & abi.DRAW_INPUT != 0 {
                    // Input pins are borrowed from this submission, never resident assets.
                    if v.u[1] == 0 { return FE_ERR_INVALID }
                } else if shared != 0 && v.u[1] != 0 {
                    idx: i32 = find_tracked_tex(lease, sim_tex, v.u[1])
                    if ((idx >= 0) && (((sim_tex[idx].shape != 0 || (u32(sim_tex[idx].msaa) == 2)) || (sim_tex[idx].format == FE_FORMAT_DEPTH_ONLY)) || (u32(sim_tex[idx].target) == RESOURCE_BUFFER))) {
                        return FE_ERR_INVALID
                    }
                    if idx >= 0 {
                        bound[idx] = 1
                    } else {
                        return FE_ERR_INVALID
                    }
                }
                if ((v.u[2] & FE_DRAW_SAMPLE4) != 0 && ((lease.prov_coproc & FE_COPROC_FORMATS) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                if ((v.u[2] & FE_DRAW_SAMPLER_MASK) != 0 && ((lease.prov_coproc & FE_COPROC_MESH_SAMPLER) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                if ((v.u[2] & FE_DRAW_BLEND_MASK) != 0 && ((lease.prov_coproc & FE_COPROC_BLEND) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
                if ((v.u[2] & FE_DRAW_PROGRAM_1) != 0 && ((lease.prov_coproc & FE_COPROC_RASTER) == 0)) {
                    return FE_ERR_UNSUPPORTED
                }
            }
        } else if ((v.op == FE_CMD_TEX_UPLOAD_RGBA8) || (v.op == FE_CMD_TEX_UPLOAD_INDEXED)) {
            tid: u32 = v.u[0]
            tw: u32 = v.u[1]
            th: u32 = v.u[2]
            charge: u32
            idx: i32
            prev: u32 = 0
            if (work_image != 0 && (tid == work_image)) {
                return FE_ERR_INVALID
            }
            if ((v.op == FE_CMD_TEX_UPLOAD_RGBA8) && v.u[3] != 0) {
                if ((lease.prov_coproc & FE_COPROC_CLIP_TRIS) == 0) {
                    return FE_ERR_UNSUPPORTED
                }
                if (v.u[3] == FE_TEX_RELEASE) {
                    idx = find_tracked_tex(lease, sim_tex, tid)
                    if ((((idx < 0) || (u32(sim_tex[idx].target) == 2)) || (u32(sim_tex[idx].target) == RESOURCE_BUFFER)) || i32(bound[idx]) != 0) {
                        return FE_ERR_INVALID
                    }
                    sim_assets -= sim_tex[idx].charge_bytes
                    fb_mem_zero(rawptr(cast([^]tracked_tex_t)(&sim_tex[idx])), size_of(tracked_tex_t))
                    continue
                }
                th = (v.u[3] >> 16)
            }
            charge = ((4 * tw) * th)
            if ((v.op == FE_CMD_TEX_UPLOAD_RGBA8) && (v.u[4] == FE_TEX_MIPMAPS)) {
                if ((lease.prov_coproc & FE_COPROC_MIPMAPS) == 0) {
                    return FE_ERR_UNSUPPORTED
                }
                charge = fe_gpu_chain_bytes(FE_FORMAT_RGBA8, tw, th, fe_gpu_levels(tw, th))
                if charge == 0 {
                    return FE_ERR_INVALID
                }
            }
            if (((tw > lease.gpu_caps.max_edge) || (th > lease.gpu_caps.max_edge)) || (v.len[0] > FE_MAX_TEX_UPLOAD_BYTES)) {
                return over(lease, 5, (tw if (tw > th) else th), lease.gpu_caps.max_edge)
            }
            idx = find_tracked_tex(lease, sim_tex, tid)
            if ((v.op == FE_CMD_TEX_UPLOAD_INDEXED) && (v.len[1] == 0)) {
                if ((((idx < 0) || !(sim_tex[idx].has_palette != 0)) || (sim_tex[idx].w != tw)) || (sim_tex[idx].h != th)) {
                    return FE_ERR_INVALID
                }
            }
            if idx >= 0 {
                if (i32(sim_tex[idx].target) != 0 || i32(bound[idx]) != 0) {
                    return FE_ERR_INVALID
                }
                if (i32(sim_tex[idx].resident) != i32(((v.op == FE_CMD_TEX_UPLOAD_RGBA8) && (v.u[3] != 0)))) {
                    return FE_ERR_INVALID
                }
                prev = sim_tex[idx].charge_bytes
            } else {
                idx = find_free_tex(lease, sim_tex)
                if idx < 0 {
                    return FE_ERR_NOMEM
                }
            }
            if (charge > (lease.prov_max_live_assets - (sim_assets - prev))) {
                return over(lease, 3, (4294967295 if (charge > (4294967295 - (sim_assets - prev))) else ((sim_assets - prev) + charge)), lease.prov_max_live_assets)
            }
            if ((v.op == FE_CMD_TEX_UPLOAD_RGBA8) && v.u[3] != 0) {
                if (((prev == 0) || (tw != sim_tex[idx].w)) || (th != sim_tex[idx].h)) {
                    if (charge > (lease.prov_max_live_assets - new_texture_bytes)) {
                        return over(lease, 4, (4294967295 if (charge > (4294967295 - new_texture_bytes)) else (new_texture_bytes + charge)), lease.prov_max_live_assets)
                    }
                    new_texture_bytes += charge
                }
            }
            sim_assets = ((sim_assets - prev) + charge)
            sim_tex[idx].used = 1
            sim_tex[idx].resident = u8(i32(((v.op == FE_CMD_TEX_UPLOAD_RGBA8) && (v.u[3] != 0))))
            sim_tex[idx].id = tid
            sim_tex[idx].w = tw
            sim_tex[idx].h = th
            sim_tex[idx].charge_bytes = charge
            if ((v.op == FE_CMD_TEX_UPLOAD_RGBA8) && (v.u[4] == FE_TEX_MIPMAPS)) {
                sim_tex[idx].target = u8(RESOURCE_MIP_CHAIN)
                sim_tex[idx].last_level = (fe_gpu_levels(tw, th) - 1)
                bound[idx] = 1
            }
            sim_tex[idx].has_palette = u8((1 if (v.op == FE_CMD_TEX_UPLOAD_INDEXED) else 0))
        } else if v.op == FE_CMD_HOST_INTENT {
            if (v.u[0] == FE_INTENT_PRINT_FGS1) {
                pv: fb_vec_view_t
                if ((!(fb_vec_validate(lease.tx_buf[v.off[0]:], v.len[0], cast([^]fb_vec_view_t)(&pv)) != 0) || (pv.w_mm_x10 == 0)) || (pv.h_mm_x10 == 0)) {
                    return FE_ERR_INVALID
                }
            }
        } else if v.op == FE_CMD_SURFACE {
            action: u32 = v.u[0]
            handle: u32 = v.u[1]
            slot: u32 = (handle & 65535)
            gen: u32 = ((handle >> 16) & 65535)
            if (((slot < 1) || (slot > FE_MAX_SURFACES)) || (gen == 0)) {
                return FE_ERR_INVALID
            }
            if action == FE_SURF_ACT_COMPOSITE && v.u[2]&FE_SURF_IMPORT != 0 {
                if lease.stage_b_parent == 0 { return FE_ERR_INVALID }
                port: u32 = 0
                soft_blank: i32 = 0
                filter: u32 = v.u[2] &~ FE_SURF_IMPORT
                epoch: u32 = v.u[3]
                rp: [^]u8 = lease.tx_buf[v.off[0]:]
                sx: u32 = fb_rd_u32(rp)
                sy: u32 = fb_rd_u32(rp[4:])
                sw: u32 = fb_rd_u32(rp[8:])
                sh: u32 = fb_rd_u32(rp[12:])
                if ((action != FE_SURF_ACT_COMPOSITE) || (filter > FE_SURF_FILTER_LINEAR)) {
                    return FE_ERR_INVALID
                }
                if !(sb_handle_matches_port(lease, handle, epoch, cast([^]u32)(&port), cast([^]i32)(&soft_blank)) != 0) {
                    return FE_ERR_INVALID
                }
                if soft_blank == 0 {
                    ip: [^]import_port_t = cast([^]import_port_t)(&lease.import_ports[port])
                    if ((((((sw == 0) || (sh == 0)) || (sx >= ip[0].w)) || (sw > (ip[0].w - sx))) || (sy >= ip[0].h)) || (sh > (ip[0].h - sy))) {
                        return FE_ERR_INVALID
                    }
                    if ((sim_composites >= lease.budget.max_commands) || (sim_draw_ops >= lease.budget.max_commands)) {
                        return FE_ERR_OVERFLOW
                    }
                    sim_composites += 1
                    sim_draw_ops += 1
                    sim_last_was_slug = 0
                    any_ordered_draw = 1
                }
                continue
            }
            if !ensure_slot(lease,slot) { return FE_ERR_NOMEM }
            sim_tex = lease.prepared_tex
            bound = cast([^]u8)(sim_tex[lease.tex_capacity:])
            if (u32(lease.slots[slot].pending.generation) == 0) {
                return FE_ERR_OVERFLOW
            }
            if ((gen != u32(lease.slots[slot].pending.generation)) || i32(lease.slots[slot].sealed) != 0) {
                return FE_ERR_INVALID
            }
            if action == FE_SURF_ACT_CREATE {
                sw: u32 = v.u[2]
                sh: u32 = v.u[3]
                max_edge: u32 = lease.gpu_caps.max_edge
                charge: u32
                if lease.slots[slot].pending.present != 0 {
                    return FE_ERR_INVALID
                }
                if sw == 0 || sh == 0 { return FE_ERR_INVALID }
                if max(sw,sh) > max_edge { return over(lease,5,max(sw,sh),max_edge) }
                if sw > max(u32)/4/sh { return FE_ERR_OVERFLOW }
                charge = 4*sw*sh
                if (charge > (lease.prov_max_live_assets - sim_assets)) {
                    return over(lease,3,charge,lease.prov_max_live_assets-sim_assets)
                }
                sim_assets += charge

                {
                    idx: i32 = find_free_tex(lease, sim_tex)
                    if idx < 0 {
                        return FE_ERR_NOMEM
                    }
                    if (find_tracked_tex(lease, sim_tex, handle) >= 0) {
                        return FE_ERR_INVALID
                    }
                    sim_tex[idx].resident = 1
                    sim_tex[idx].used = sim_tex[idx].resident
                    sim_tex[idx].target = 2
                    sim_tex[idx].id = handle
                    sim_tex[idx].w = sw
                    sim_tex[idx].h = sh
                    sim_tex[idx].charge_bytes = charge
                }
                lease.slots[slot].pending.present = 1
                lease.slots[slot].pending.w = sw
                lease.slots[slot].pending.h = sh
                lease.slots[slot].pending.charge_bytes = charge
            } else if action == FE_SURF_ACT_UPLOAD_RECT {
                ux: u32 = v.u[2]
                uy: u32 = v.u[3]
                uw: u32 = v.u[4]
                uh: u32 = v.u[5]

                {
                    idx: i32 = find_tracked_tex(lease, sim_tex, handle)
                    if ((idx < 0) || i32(bound[idx]) != 0) {
                        return FE_ERR_INVALID
                    }
                }
                if !(lease.slots[slot].pending.present != 0) {
                    return FE_ERR_INVALID
                }
                if ((((((uw == 0) || (uh == 0)) || (ux >= lease.slots[slot].pending.w)) || (uw > (lease.slots[slot].pending.w - ux))) || (uy >= lease.slots[slot].pending.h)) || (uh > (lease.slots[slot].pending.h - uy))) {
                    return FE_ERR_INVALID
                }
                if ((v.len[0] > FE_MAX_TEX_UPLOAD_BYTES) || (v.len[0] != ((4 * uw) * uh))) {
                    return FE_ERR_OVERFLOW
                }
            } else if action == FE_SURF_ACT_COMPOSITE {
                filter: u32 = v.u[2]
                epoch: u32 = v.u[3]
                rp: [^]u8 = lease.tx_buf[v.off[0]:]
                sx: u32 = fb_rd_u32(rp)
                sy: u32 = fb_rd_u32(rp[4:])
                sw: u32 = fb_rd_u32(rp[8:])
                sh: u32 = fb_rd_u32(rp[12:])
                if (filter >> FE_SURF_PROGRAM_SHIFT) > lease.program_count || ((filter >> FE_SURF_PROGRAM_SHIFT) != 0 && (u32(lease.program_kind[(filter >> FE_SURF_PROGRAM_SHIFT)]) != FE_PROGRAM_SURFACE)) {
                    return FE_ERR_UNSUPPORTED
                }
                if (!(lease.slots[slot].pending.present != 0) || (epoch != 1)) {
                    return FE_ERR_INVALID
                }
                if ((((((sw == 0) || (sh == 0)) || (sx >= lease.slots[slot].pending.w)) || (sw > (lease.slots[slot].pending.w - sx))) || (sy >= lease.slots[slot].pending.h)) || (sh > (lease.slots[slot].pending.h - sy))) {
                    return FE_ERR_INVALID
                }
                if ((sim_composites >= lease.budget.max_commands) || (sim_draw_ops >= lease.budget.max_commands)) {
                    return FE_ERR_OVERFLOW
                }
                lease.slots[slot].sealed = 1
                sim_composites += 1
                sim_draw_ops += 1
                sim_last_was_slug = 0
                any_ordered_draw = 1
            } else if action == FE_SURF_ACT_DESTROY {
                if !(lease.slots[slot].pending.present != 0) {
                    return FE_ERR_INVALID
                }

                {
                    idx: i32 = find_tracked_tex(lease, sim_tex, handle)
                    if ((idx < 0) || i32(bound[idx]) != 0) {
                        return FE_ERR_INVALID
                    }
                    fb_mem_zero(rawptr(cast([^]tracked_tex_t)(&sim_tex[idx])), size_of(tracked_tex_t))
                }
                sim_assets -= lease.slots[slot].pending.charge_bytes
                lease.slots[slot].pending.present = 0
                lease.slots[slot].pending.w = 0
                lease.slots[slot].pending.h = 0
                lease.slots[slot].pending.charge_bytes = 0
                lease.slots[slot].pending.generation = u16((0 if (u32(lease.slots[slot].pending.generation) == 65535) else u32(u16((u32(lease.slots[slot].pending.generation) + 1)))))
            } else {
                return FE_ERR_INVALID
            }
        } else if v.op == FE_CMD_VECTOR_SLAB {
            slab_id: u32 = v.u[0]
            action: u32 = v.u[1]
            slab_bytes: u32 = v.u[2]
            draw_cnt: u32 = v.u[3]
            flags: u32 = v.u[4]
            clear_flag: u32 = (flags & 1)
            paper_ov: u32 = ((flags >> 1) & 7)
            is_draw: i32 = i32(((action == FE_VEC_ACT_DRAW_FRAME) || (action == FE_VEC_ACT_UPLOAD_AND_DRAW)))
            is_mut: i32 = i32((((action == FE_VEC_ACT_UPLOAD_STATIC) || (action == FE_VEC_ACT_UPLOAD_AND_DRAW)) || (action == FE_VEC_ACT_DESTROY_STATIC)))
            // Surface and mesh growth can move the retained pools between commands.
            // Uploaded slabs follow the current staging buffer on relocation.
            for j in 0..<FE_MAX_VEC_STATIC_SLABS {
                if sim_present[j] == 0 {continue}
                if sim_from_tx[j] {
                    if slab_base!=uintptr(lease.tx_buf) {
                        if sim_shapes_ptr[j]!=nil {sim_shapes_ptr[j]=lease.tx_buf[uintptr(sim_shapes_ptr[j])-slab_base:]}
                        if sim_insts_ptr[j]!=nil {sim_insts_ptr[j]=lease.tx_buf[uintptr(sim_insts_ptr[j])-slab_base:]}
                    }
                    continue
                }
                slab := &lease.slabs[j]
                sim_shapes_ptr[j] = raw_data(lease.pool_shapes[:])[slab.shape_off*FB_VEC_SHAPE_STRIDE:]
                if slab.inst_count > 0 {
                    sim_insts_ptr[j] = raw_data(lease.static_insts[:])[slab.inst_off*FB_VEC_INSTANCE_STRIDE:]
                }
            }
            slab_base=uintptr(lease.tx_buf)
            if slab_id >= FE_MAX_VEC_STATIC_SLABS {
                return FE_ERR_INVALID
            }
            if (((slab_id > 0) && i32(sim_drawn[slab_id]) != 0) && is_mut != 0) {
                return FE_ERR_INVALID
            }
            if action == FE_VEC_ACT_DESTROY_STATIC {
                if !(sim_present[slab_id] != 0) {
                    return FE_ERR_INVALID
                }
                sim_assets -= sim_charge[slab_id]
                sim_static_curves -= sim_curves[slab_id]
                sim_static_shapes -= sim_shapes[slab_id]
                sim_static_band_pay -= sim_band_pay[slab_id]
                sim_static_insts -= sim_insts[slab_id]
                sim_static_clips -= sim_clips[slab_id]
                sim_present[slab_id] = 0
                sim_charge[slab_id] = 0
                sim_curves[slab_id] = 0
                sim_shapes[slab_id] = 0
                sim_band_pay[slab_id] = 0
                sim_insts[slab_id] = 0
                sim_clips[slab_id] = 0
                sim_paper[slab_id] = 0
                sim_w_mm[slab_id] = 0
                sim_h_mm[slab_id] = 0
                sim_med[slab_id] = 0
                sim_shapes_ptr[slab_id] = nil
                sim_insts_ptr[slab_id] = nil
                any_static_change = 1
                continue
            }
            if slab_bytes > 0 {
                raw: [^]u8 = lease.tx_buf[v.off[0]:]
                allow_ext: i32 = i32((action != FE_VEC_ACT_UPLOAD_STATIC))
                vv: fb_vec_view_t
                dry: fb_vec_gpu_pack_t
                band_pay: u32 = 0
                if !(fb_vec_validate_ex(raw, slab_bytes, allow_ext, cast([^]fb_vec_view_t)(&vv)) != 0) {
                    return FE_ERR_INVALID
                }
                if (is_draw != 0 && (vv.instance_count != draw_cnt)) {
                    return FE_ERR_INVALID
                }
                if ((vv.instance_count > 0) && !(validate_instances_cross_slab(vv.instances_ptr, vv.instance_count, vv.shapes_ptr, vv.shape_count, raw_data(sim_present[:]), raw_data(sim_shapes[:]), raw_data(sim_shapes_ptr[:]), (raw_data(sim_drawn[:]) if is_draw != 0 else nil)) != 0)) {
                    return FE_ERR_INVALID
                }
                if vv.shape_count > 0 {
                    fb_mem_zero(&dry, size_of(fb_vec_gpu_pack_t))
                    if (!(fb_vec_pack_gpu(raw, slab_bytes, cast([^]fb_vec_gpu_pack_t)(&dry)) != 0) || (dry.band_words_written < vv.shape_count)) {
                        return FE_ERR_INVALID
                    }
                    peak[5] = max(peak[5], dry.band_words_written)
                    band_pay = (dry.band_words_written - vv.shape_count)
                }
                if ((action == FE_VEC_ACT_UPLOAD_STATIC) || (action == FE_VEC_ACT_UPLOAD_AND_DRAW)) {
                    charge: u32 = fb_vec_asset_charge(slab_bytes, vv.curve_count, vv.shape_count)
                    prev_charge: u32 = (sim_charge[slab_id] if i32(sim_present[slab_id]) != 0 else 0)
                    prev_c: u32 = (sim_curves[slab_id] if i32(sim_present[slab_id]) != 0 else 0)
                    prev_s: u32 = (sim_shapes[slab_id] if i32(sim_present[slab_id]) != 0 else 0)
                    prev_b: u32 = (sim_band_pay[slab_id] if i32(sim_present[slab_id]) != 0 else 0)
                    prev_i: u32 = (sim_insts[slab_id] if i32(sim_present[slab_id]) != 0 else 0)
                    prev_cl: u32 = (sim_clips[slab_id] if i32(sim_present[slab_id]) != 0 else 0)
                    if (charge > (lease.prov_max_live_assets - (sim_assets - prev_charge))) {
                        return FE_ERR_OVERFLOW
                    }
                    if (((((vv.curve_count > (lease.storage_bytes/24 - (sim_static_curves - prev_c))) || (vv.shape_count > (lease.storage_bytes/32 - (sim_static_shapes - prev_s)))) || (band_pay > ((lease.storage_bytes/4) - (sim_static_band_pay - prev_b)))) || (vv.instance_count > (lease.storage_bytes/40 - (sim_static_insts - prev_i)))) || (vv.clip_count > (lease.storage_bytes/16 - (sim_static_clips - prev_cl)))) {
                        return FE_ERR_OVERFLOW
                    }
                    sim_assets = ((sim_assets - prev_charge) + charge)
                    sim_static_curves = ((sim_static_curves - prev_c) + vv.curve_count)
                    sim_static_shapes = ((sim_static_shapes - prev_s) + vv.shape_count)
                    sim_static_band_pay = ((sim_static_band_pay - prev_b) + band_pay)
                    sim_static_insts = ((sim_static_insts - prev_i) + vv.instance_count)
                    sim_static_clips = ((sim_static_clips - prev_cl) + vv.clip_count)
                    peak[0] = max(peak[0], sim_static_curves)
                    peak[1] = max(peak[1], sim_static_band_pay)
                    peak[2] = max(peak[2], sim_static_shapes)
                    peak[6] = max(peak[6], sim_static_insts)
                    peak[7] = max(peak[7], sim_static_clips)
                    sim_present[slab_id] = 1
                    sim_charge[slab_id] = charge
                    sim_curves[slab_id] = vv.curve_count
                    sim_shapes[slab_id] = vv.shape_count
                    sim_band_pay[slab_id] = band_pay
                    sim_insts[slab_id] = vv.instance_count
                    sim_clips[slab_id] = vv.clip_count
                    sim_paper[slab_id] = vv.paper_id
                    sim_w_mm[slab_id] = vv.w_mm_x10
                    sim_h_mm[slab_id] = vv.h_mm_x10
                    sim_med[slab_id] = vv.medium_id
                    sim_from_tx[slab_id] = true
                    sim_shapes_ptr[slab_id] = vv.shapes_ptr
                    sim_insts_ptr[slab_id] = vv.instances_ptr
                    any_static_change = 1
                }
                if is_draw != 0 {
                    eff_paper: u32 = ((paper_ov - 1) if ((paper_ov >= 1) && (paper_ov <= 6)) else vv.paper_id)
                    if ((clear_flag != 0) && (any_ordered_draw != 0)) {
                        return FE_ERR_INVALID
                    }
                    if slab_id == 0 {
                        if (((vv.curve_count > ((lease.storage_bytes/24 - sim_static_curves) - sim_frame_curves)) || (vv.shape_count > ((lease.storage_bytes/32 - sim_static_shapes) - sim_frame_shapes))) || (band_pay > (((lease.storage_bytes/4) - sim_static_band_pay) - sim_frame_band_pay))) {
                            return FE_ERR_OVERFLOW
                        }
                        sim_frame_curves += vv.curve_count
                        sim_frame_shapes += vv.shape_count
                        sim_frame_band_pay += band_pay
                    }
                    if ((vv.clip_count > (lease.storage_bytes/16 - sim_frame_clips)) || (vv.instance_count > (lease.storage_bytes/40 - sim_frame_insts))) {
                        return FE_ERR_OVERFLOW
                    }
                    if !(((((((sim_last_was_slug != 0 && (sim_frame_batches > 0)) && (clear_flag == 0)) && (sim_last_paper == eff_paper)) && (sim_last_w_mm == vv.w_mm_x10)) && (sim_last_h_mm == vv.h_mm_x10)) && (sim_last_med == vv.medium_id))) {
                        if sim_draw_ops >= lease.budget.max_commands {
                            return FE_ERR_OVERFLOW
                        }
                        sim_frame_batches += 1
                        sim_draw_ops += 1
                        sim_last_paper = eff_paper
                        sim_last_w_mm = vv.w_mm_x10
                        sim_last_h_mm = vv.h_mm_x10
                        sim_last_med = vv.medium_id
                    }
                    sim_frame_clips += vv.clip_count
                    sim_frame_insts += vv.instance_count
                    sim_last_was_slug = 1
                    any_vec_draw = 1
                    any_ordered_draw = 1
                }
            } else if action == FE_VEC_ACT_DRAW_FRAME {
                eff_paper: u32
                if (!(sim_present[slab_id] != 0) || (sim_insts[slab_id] != draw_cnt)) {
                    return FE_ERR_INVALID
                }
                if ((sim_insts[slab_id] > 0) && !(validate_instances_cross_slab(sim_insts_ptr[slab_id], sim_insts[slab_id], sim_shapes_ptr[slab_id], sim_shapes[slab_id], raw_data(sim_present[:]), raw_data(sim_shapes[:]), raw_data(sim_shapes_ptr[:]), raw_data(sim_drawn[:])) != 0)) {
                    return FE_ERR_INVALID
                }
                if ((clear_flag != 0) && (any_ordered_draw != 0)) {
                    return FE_ERR_INVALID
                }
                eff_paper = ((paper_ov - 1) if ((paper_ov >= 1) && (paper_ov <= 6)) else sim_paper[slab_id])
                if ((sim_clips[slab_id] > (lease.storage_bytes/16 - sim_frame_clips)) || (sim_insts[slab_id] > (lease.storage_bytes/40 - sim_frame_insts))) {
                    return FE_ERR_OVERFLOW
                }
                if !(((((((sim_last_was_slug != 0 && (sim_frame_batches > 0)) && (clear_flag == 0)) && (sim_last_paper == eff_paper)) && (sim_last_w_mm == sim_w_mm[slab_id])) && (sim_last_h_mm == sim_h_mm[slab_id])) && (sim_last_med == sim_med[slab_id]))) {
                    if sim_draw_ops >= lease.budget.max_commands {
                        return FE_ERR_OVERFLOW
                    }
                    sim_frame_batches += 1
                    sim_draw_ops += 1
                    sim_last_paper = eff_paper
                    sim_last_w_mm = sim_w_mm[slab_id]
                    sim_last_h_mm = sim_h_mm[slab_id]
                    sim_last_med = sim_med[slab_id]
                }
                sim_frame_clips += sim_clips[slab_id]
                sim_frame_insts += sim_insts[slab_id]
                sim_last_was_slug = 1
                any_vec_draw = 1
                any_ordered_draw = 1
            }
            if (is_draw != 0 && (slab_id > 0)) {
                sim_drawn[slab_id] = 1
            }
        }
    }
    if ((((sim_static_curves + sim_frame_curves) > lease.storage_bytes/24) || ((sim_static_shapes + sim_frame_shapes) > lease.storage_bytes/32)) || (((sim_static_shapes + sim_frame_shapes + sim_static_band_pay) + sim_frame_band_pay) > lease.storage_bytes/4)) {
        return FE_ERR_OVERFLOW
    }
    peak[0] = max(peak[0],sim_static_curves+sim_frame_curves)
    peak[1] = max(peak[1],sim_static_band_pay+sim_frame_band_pay)
    peak[2] = max(peak[2],sim_static_shapes+sim_frame_shapes)
    peak[3],peak[4] = sim_frame_clips,sim_frame_insts
    if !reserve_slug(lease,peak,sim_frame_batches) { return FE_ERR_NOMEM }
    sim_tex = lease.prepared_tex
    lease.prep_create_count = 0
    for i = 1; (i < lease.slot_count); i += 1 {
        if (i32(lease.slots[i].pending.present) != 0 && (!(lease.slots[i].live.present != 0) || (i32(lease.slots[i].live.generation) != i32(lease.slots[i].pending.generation)))) {
            lease.slots[lease.prep_create_count].create.handle = (((u32(lease.slots[i].pending.generation) & 65535) << 16) | (i & 65535))
            lease.slots[lease.prep_create_count].create.w = lease.slots[i].pending.w
            lease.slots[lease.prep_create_count].create.h = lease.slots[i].pending.h
            lease.prep_create_count += 1
        }
    }
    if (pass_bytes > (lease.prov_max_live_assets - sim_assets)) {
        return over(lease, 3, (4294967295 if (pass_bytes > (4294967295 - sim_assets)) else (sim_assets + pass_bytes)), lease.prov_max_live_assets)
    }
    if (((project_conflict != 0 && pass_bytes != 0) || pending_mesh != 0) || (mesh_started != 0 && pane_written != 0)) {
        return FE_ERR_INVALID
    }

    {
        used: u32 = lease.prepared_tex_count
        lease.prepared_tex_count = 0
        for i = 0; i < used; i += 1 {
            if sim_tex[i].used != 0 {
                sim_tex[post_inc(&lease.prepared_tex_count)] = sim_tex[i]
            }
        }
    }
    lease.prepared_assets = sim_assets
    lease.prepared_any_static = any_static_change
    lease.prepared_any_vec_draw = any_vec_draw
    lease.prepared_any_ordered_draw = any_ordered_draw
    lease.prepared_len = tx_len
    lease.prepared_cmds = (cmd_count + sb_count)
    lease.prepared_valid = 1
    return lease.prepared_cmds
}

tx_discard :: proc "contextless"(lease: ^Inventory) -> i32 {
    lease.prepared_valid = 0
    lease.prepared_len = 0
    lease.prepared_cmds = 0
    lease.prep_create_count = 0
    lease.prep_sb_route_count = 0
    lease.prep_sb_vp_count = 0
    lease.prep_sb_ctl_count = 0
    lease.limit_cap = 0
    lease.limit_need = lease.limit_cap
    lease.limit_kind = lease.limit_need
    lease.prepared_assets = 0
    lease.prepared_any_static = 0
    lease.prepared_any_vec_draw = 0
    lease.prepared_any_ordered_draw = 0
    return FE_OK
}

surf_is_live :: proc "contextless"(lease: ^Inventory, handle: u32) -> u32 {
    slot: u32 = (handle & 65535)
    gen: u32 = ((handle >> 16) & 65535)
    if (((slot < 1) || (slot > FE_MAX_SURFACES)) || (gen == 0)) {
        return 0
    }
    if slot >= lease.slot_count { return 0 }
    return (1 if (i32(lease.slots[slot].live.present) != 0 && (u32(lease.slots[slot].live.generation) == gen)) else 0)
}

tx_index_row :: proc "contextless"(lease: ^Inventory, p: [^]u8, v: [^]fe_view_t) {
    i: u32
    aux: u32 = 0
    fb_wr_u32(p, v[0].op)
    for i = 0; i < 6; i += 1 {
        fb_wr_u32(rawptr_offset(p[4:], int((i * 4))), v[0].u[i])
    }
    for i = 0; i < 10; i += 1 {
        fb_wr_f32(rawptr_offset(p[28:], int((i * 4))), v[0].f[i])
    }
    for i = 0; i < 3; i += 1 {
        fb_wr_u32(rawptr_offset(p[68:], int((i * 4))), v[0].off[i])
        fb_wr_u32(rawptr_offset(p[80:], int((i * 4))), v[0].len[i])
    }
    if (v[0].op == FE_CMD_GPU_QUERY) {
        fb_wr_u32(p[20:], lease.query_passes)
        fb_wr_u32(p[24:], lease.query_draws)
    } else if (v[0].op == FE_CMD_GPU_COPY) {
        src: i32 = find_tracked_tex(lease, lease.tex, v[0].u[0])
        dst: i32 = find_tracked_tex(lease, lease.tex, v[0].u[1])
        block: fe_gpu_block_t = copy_block(lease.tex, src, dst)
        aux = ((block.w | (block.h << 8)) | (block.bytes << 16))
    } else if (v[0].op == FE_CMD_SURFACE) {
        aux = surf_is_live(lease, v[0].u[1])
    }
    fb_wr_u32(p[92:], aux)
}

tx_scene_ptr :: proc "contextless"(lease: ^Inventory) -> u32 {
    return u32(int(uintptr(lease.tx_buf[lease.scene_at:]) - address_base(lease)))
}

tx_scene :: proc "contextless"(lease: ^Inventory, length: u32, index_bytes: u32) {
    base: [^]u8 = lease.tx_buf[lease.scene_at:]
    p: [^]u8 = base[104:]
    i: u32
    j: u32
    ops: u32 = (lease.draw_op_count if lease.draw_op_dirty != 0 else 0)
    composites: u32 = (lease.composite_count if lease.draw_op_dirty != 0 else 0)
    batches: u32 = (lease.batch_count if lease.pool_draw_dirty != 0 else 0)
    fb_wr_u32(base[4:], length)
    fb_wr_u32(base[8:], index_bytes)
    fb_wr_u32(base[12:], lease.draw_op_dirty)
    fb_wr_u32(base[16:], lease.pool_geom_dirty)
    fb_wr_u32(base[20:], lease.pool_draw_dirty)
    fb_wr_u32(base[24:], ops)
    fb_wr_u32(base[28:], composites)
    fb_wr_u32(base[32:], batches)
    fb_wr_u32(base[36:], lease.sb_route_count)
    fb_wr_u32(base[40:], lease.sb_vp_count)
    fb_wr_u32(base[44:], lease.sb_ctl_count)
    fb_wr_u32(base[48:], lease.total_curves)
    fb_wr_u32(base[52:], lease.total_shapes)
    fb_wr_u32(base[56:], lease.total_band_words)
    fb_wr_u32(base[60:], lease.total_clips)
    fb_wr_u32(base[64:], lease.total_instances)
    // Geometry mode 2 publishes a complete immutable prefix. Mode 1
    // replaces only the private drawing after it.
    fb_wr_u32(base[68:], lease.static_curves)
    fb_wr_u32(base[72:], lease.static_shapes)
    fb_wr_u32(base[76:], lease.static_band_end)
    fb_wr_u32(base[80:], lease.band_base)
    fb_wr_u32(base[84:], u32(int(uintptr(cast([^]u8)(raw_data(lease.pool_curves[:]))) - address_base(lease))))
    fb_wr_u32(base[88:], u32(int(uintptr(raw_data(lease.pool_shapes[:])) - address_base(lease))))
    fb_wr_u32(base[92:], u32(int(uintptr(cast([^]u8)(raw_data(lease.pool_bands[:]))) - address_base(lease))))
    fb_wr_u32(base[96:], u32(int(uintptr(raw_data(lease.pool_clips[:])) - address_base(lease))))
    fb_wr_u32(base[100:], u32(int(uintptr(raw_data(lease.pool_instances[:])) - address_base(lease))))
    for i = 0; (i < ops); i, p = i+1, rawptr_offset(p, 8) {
        fb_wr_u32(p, u32(lease.draw_ops[i].kind))
        fb_wr_u32(p[4:], lease.draw_ops[i].index)
    }
    for i = 0; (i < composites); i, p = i+1, rawptr_offset(p, 76) {
        c: [^]surf_comp_t = cast([^]surf_comp_t)(&lease.composites[i])
        fb_wr_u32(p, c[0].handle)
        fb_wr_u32(p[4:], c[0].filter)
        fb_wr_u32(p[8:], c[0].epoch)
        fb_wr_u32(p[12:], c[0].src_x)
        fb_wr_u32(p[16:], c[0].src_y)
        fb_wr_u32(p[20:], c[0].src_w)
        fb_wr_u32(p[24:], c[0].src_h)
        fb_wr_u32(p[28:], u32(c[0].dst_x))
        fb_wr_u32(p[32:], u32(c[0].dst_y))
        fb_wr_u32(p[36:], c[0].dst_w)
        fb_wr_u32(p[40:], c[0].dst_h)
        fb_wr_u32(p[44:], u32(c[0].clip_x))
        fb_wr_u32(p[48:], u32(c[0].clip_y))
        fb_wr_u32(p[52:], c[0].clip_w)
        fb_wr_u32(p[56:], c[0].clip_h)
        for j = 0; j < 4; j += 1 {
            fb_wr_u32(rawptr_offset(p[60:], int((j * 4))), c[0].args[j])
        }
    }
    for i = 0; (i < batches); i, p = i+1, rawptr_offset(p, 64) {
        b: [^]vec_draw_batch_t = cast([^]vec_draw_batch_t)(&lease.batches[i])
        paper: u8 = u8(b[0].paper_id)
        fb_wr_u32(p, b[0].first_instance)
        fb_wr_u32(p[4:], b[0].instance_count)
        fb_wr_u32(p[8:], b[0].clear_to_paper)
        fb_wr_u32(p[12:], b[0].paper_id)
        fb_wr_u32(p[16:], b[0].w_mm_x10)
        fb_wr_u32(p[20:], b[0].h_mm_x10)
        fb_wr_u32(p[24:], b[0].medium_id)
        fb_wr_u32(p[28:], fb_vec_paper_rgba8(paper))
        for j = 0; j < 8; j += 1 {
            fb_wr_u32(rawptr_offset(p[32:], int((j * 4))), fb_vec_pen_rgba8(paper, u8(j)))
        }
    }
    for i = 0; (i < lease.sb_route_count); i, p = i+1, rawptr_offset(p, 44) {
        r: [^]sb_route_t = cast([^]sb_route_t)(&lease.sb_routes[i])
        fb_wr_u32(p, r[0].handle)
        fb_wr_u32(p[4:], r[0].epoch)
        fb_wr_u32(p[8:], r[0].ev_kind)
        for j = 0; j < 6; j += 1 {
            fb_wr_u32(rawptr_offset(p[12:], int((j * 4))), r[0].u[j])
        }
        fb_wr_u32(p[36:], u32(int(uintptr(raw_data(r[0].data[:])) - address_base(lease))))
        fb_wr_u32(p[40:], r[0].data_len)
    }
    for i = 0; (i < lease.sb_vp_count); i, p = i+1, rawptr_offset(p, 20) {
        v: [^]sb_vp_t = cast([^]sb_vp_t)(&lease.sb_vps[i])
        fb_wr_u32(p, v[0].handle)
        fb_wr_u32(p[4:], v[0].epoch)
        fb_wr_u32(p[8:], v[0].w)
        fb_wr_u32(p[12:], v[0].h)
        fb_wr_u32(p[16:], v[0].dpr_x100)
    }
    for i = 0; (i < lease.sb_ctl_count); i, p = i+1, rawptr_offset(p, 24) {
        c: [^]sb_ctl_t = cast([^]sb_ctl_t)(&lease.sb_ctls[i])
        fb_wr_u32(p, c[0].port)
        fb_wr_u32(p[4:], c[0].ctl_op)
        fb_wr_u32(p[8:], c[0].handle)
        for j = 0; j < 3; j += 1 {
            fb_wr_u32(rawptr_offset(p[12:], int((j * 4))), c[0].arg[j])
        }
    }
    fb_wr_u32(base, u32(int(uintptr(p) - uintptr(base))))
}
