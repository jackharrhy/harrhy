package rules

// Publish the prepared inventory and write the scene index for the presenter.
tx_commit :: proc "contextless"(lease: ^Inventory) -> i32 {
    indexed: u32 = 0
    tx_len: u32
    cmd_count: i32
    cursor: u32
    v: fe_view_t
    i: u32
    if ((lease.provisioned == 0) || (lease.prepared_valid == 0)) {
        return FE_ERR_INVALID
    }
    publish_directory(lease)
    tx_len = lease.prepared_len
    cmd_count = lease.prepared_cmds
    lease.sb_route_count = lease.prep_sb_route_count
    if lease.sb_route_count > 0 {
        fb_mem_copy(rawptr(raw_data(lease.sb_routes[:])), rawptr(raw_data(lease.prep_sb_routes[:])), (lease.sb_route_count * size_of(sb_route_t)))
    }
    lease.sb_vp_count = lease.prep_sb_vp_count
    if lease.sb_vp_count > 0 {
        fb_mem_copy(rawptr(raw_data(lease.sb_vps[:])), rawptr(raw_data(lease.prep_sb_vps[:])), (lease.sb_vp_count * size_of(sb_vp_t)))
    }
    lease.sb_ctl_count = lease.prep_sb_ctl_count
    if lease.sb_ctl_count > 0 {
        fb_mem_copy(rawptr(raw_data(lease.sb_ctls[:])), rawptr(raw_data(lease.prep_sb_ctls[:])), (lease.sb_ctl_count * size_of(sb_ctl_t)))
    }
    lease.pool_geom_dirty = 0
    lease.pool_draw_dirty = 0
    lease.draw_op_dirty = 0
    lease.mesh_count = lease.prepared_mesh_count
    if lease.mesh_count != 0 {
        fb_mem_copy(rawptr(lease.mesh), rawptr(lease.prepared_mesh), (lease.mesh_count * size_of(mesh_binding_t)))
    }
    lease.tex_count = lease.prepared_tex_count
    fb_mem_copy(rawptr(lease.tex), rawptr(lease.prepared_tex), (lease.tex_count * size_of(tracked_tex_t)))
    for j: u32 = 1; j < lease.slot_count; j += 1 { lease.slots[j].live = lease.slots[j].pending }
    cursor = 0
    for (cursor < tx_len) {
        if ((indexed >= lease.budget.max_commands) || (fe_tx_next_validated(lease.tx_buf, tx_len, lease.prov_authority, cast([^]u32)(&cursor), cast([^]fe_view_t)(&v)) != FE_OK)) {
            return FE_ERR_INVALID
        }
        tx_index_row(lease, rawptr_offset(lease.tx_buf[tx_len:], int((indexed * 96))), cast([^]fe_view_t)(&v))
        indexed += 1
        if v.op != FE_CMD_VECTOR_SLAB {
            continue
        }

        {
            slab_id: u32 = v.u[0]
            action: u32 = v.u[1]
            slab_bytes: u32 = v.u[2]
            if action == FE_VEC_ACT_DESTROY_STATIC {
                remove_static_slab(lease, slab_id)
                continue
            }
            if ((action == FE_VEC_ACT_UPLOAD_STATIC) || (action == FE_VEC_ACT_UPLOAD_AND_DRAW)) {
                raw: [^]u8 = lease.tx_buf[v.off[0]:]
                vv: fb_vec_view_t
                s: [^]static_slab_t
                band_pay: u32 = 0
                fb_vec_validate_ex(raw, slab_bytes, i32((action != FE_VEC_ACT_UPLOAD_STATIC)), cast([^]fb_vec_view_t)(&vv))
                if lease.slabs[slab_id].present != 0 {
                    remove_static_slab(lease, slab_id)
                }
                s = cast([^]static_slab_t)(&lease.slabs[slab_id])
                s[0].present = 1
                s[0].slab_bytes = slab_bytes
                s[0].charge_bytes = fb_vec_asset_charge(slab_bytes, vv.curve_count, vv.shape_count)
                s[0].paper_id = vv.paper_id
                s[0].medium_id = vv.medium_id
                s[0].w_mm_x10 = vv.w_mm_x10
                s[0].h_mm_x10 = vv.h_mm_x10
                s[0].curve_off = lease.static_curves
                s[0].curve_count = vv.curve_count
                s[0].shape_off = lease.static_shapes
                s[0].shape_count = vv.shape_count
                s[0].band_off = lease.static_band_end
                s[0].inst_off = lease.static_inst_used
                s[0].inst_count = vv.instance_count
                s[0].clip_off = lease.static_clip_used
                s[0].clip_count = vv.clip_count
                if vv.shape_count > 0 {
                    pk: fb_vec_gpu_pack_t
                    fb_mem_zero(&pk, size_of(fb_vec_gpu_pack_t))
                    pk.curves_f32 = rawptr_offset(raw_data(lease.pool_curves[:]), int((s[0].curve_off * 6)))
                    pk.curves_cap_floats = ((u32(len(lease.pool_curves))/6 - s[0].curve_off) * 6)
                    pk.band_words = raw_data(lease.pack_bands[:])
                    pk.band_words_cap = u32(len(lease.pack_bands))
                    fb_vec_pack_gpu(raw, slab_bytes, cast([^]fb_vec_gpu_pack_t)(&pk))
                    band_pay = (pk.band_words_written - vv.shape_count)
                    copy_and_rebase_shapes(lease, s[0].shape_off, s[0].curve_off, vv.shapes_ptr, vv.shape_count)
                    rebase_bands_into_pool(lease, s[0].shape_off, s[0].curve_off, s[0].band_off, vv.shape_count, raw_data(lease.pack_bands[:]))
                }
                s[0].band_payload_words = band_pay
                if vv.instance_count > 0 {
                    fb_mem_copy(rawptr(rawptr_offset(raw_data(lease.static_insts[:]), int((s[0].inst_off * FB_VEC_INSTANCE_STRIDE)))), rawptr(vv.instances_ptr), (vv.instance_count * FB_VEC_INSTANCE_STRIDE))
                }
                if vv.clip_count > 0 {
                    fb_mem_copy(rawptr(rawptr_offset(raw_data(lease.static_clips[:]), int((s[0].clip_off * FB_VEC_CLIP_STRIDE)))), rawptr(vv.clips_ptr), (vv.clip_count * FB_VEC_CLIP_STRIDE))
                }
                lease.slab_order[post_inc(&lease.slab_order_len)] = u8(slab_id)
                lease.static_curves += s[0].curve_count
                lease.static_shapes += s[0].shape_count
                lease.static_band_end += s[0].band_payload_words
                lease.static_inst_used += s[0].inst_count
                lease.static_clip_used += s[0].clip_count
                lease.live_asset_bytes += s[0].charge_bytes
            }
        }
    }
    if lease.prepared_any_ordered_draw != 0 {
        last_was_slug: u32 = 0
        lease.total_curves = lease.static_curves
        lease.total_shapes = lease.static_shapes
        lease.total_band_words = lease.static_band_end
        lease.total_clips = 0
        lease.total_instances = 0
        lease.batch_count = 0
        lease.composite_count = 0
        lease.draw_op_count = 0
        cursor = 0
        for (cursor < tx_len) {
            fe_tx_next_validated(lease.tx_buf, tx_len, lease.prov_authority, cast([^]u32)(&cursor), cast([^]fe_view_t)(&v))
            if ((v.op == FE_CMD_SURFACE) && (v.u[0] == FE_SURF_ACT_COMPOSITE)) {
                rp: [^]u8 = lease.tx_buf[v.off[0]:]
                slot: u32 = (v.u[1] & 65535)
                ci: u32
                cp: [^]surf_comp_t
                op: [^]draw_op_t
                if v.u[2]&FE_SURF_IMPORT != 0 {
                    port: u32 = (slot - STITCH_IMPORT_SLOT_BASE)
                    if ((((port >= u32(len(lease.import_ports))) || !(lease.import_ports[port].present != 0)) || (lease.import_ports[port].handle != v.u[1])) || (lease.import_ports[port].epoch != v.u[3])) {
                        continue
                    }
                }
                ci = post_inc(&lease.composite_count)
                cp = cast([^]surf_comp_t)(&lease.composites[ci])
                op = cast([^]draw_op_t)(&lease.draw_ops[post_inc(&lease.draw_op_count)])
                cp[0].handle = v.u[1]
                cp[0].filter = v.u[2]
                if v.len[1] != 0 {
                    fb_mem_copy(rawptr(raw_data(cp[0].args[:])), rawptr(lease.tx_buf[v.off[1]:]), 16)
                }
                cp[0].epoch = v.u[3]
                cp[0].src_x = fb_rd_u32(rp)
                cp[0].src_y = fb_rd_u32(rp[4:])
                cp[0].src_w = fb_rd_u32(rp[8:])
                cp[0].src_h = fb_rd_u32(rp[12:])
                cp[0].dst_x = wire_u32_to_i32(fb_rd_u32(rp[16:]))
                cp[0].dst_y = wire_u32_to_i32(fb_rd_u32(rp[20:]))
                cp[0].dst_w = fb_rd_u32(rp[24:])
                cp[0].dst_h = fb_rd_u32(rp[28:])
                cp[0].clip_x = wire_u32_to_i32(fb_rd_u32(rp[32:]))
                cp[0].clip_y = wire_u32_to_i32(fb_rd_u32(rp[36:]))
                cp[0].clip_w = fb_rd_u32(rp[40:])
                cp[0].clip_h = fb_rd_u32(rp[44:])
                op[0].kind = u8(DRAW_OP_SURFACE)
                op[0].index = ci
                last_was_slug = 0
                continue
            }
            if v.op != FE_CMD_VECTOR_SLAB {
                continue
            }

            {
                slab_id: u32 = v.u[0]
                action: u32 = v.u[1]
                slab_bytes: u32 = v.u[2]
                flags: u32 = v.u[4]
                clear_flag: u32 = (flags & 1)
                paper_ov: u32 = ((flags >> 1) & 7)
                is_draw: i32 = i32(((action == FE_VEC_ACT_DRAW_FRAME) || (action == FE_VEC_ACT_UPLOAD_AND_DRAW)))
                insts_src: [^]u8 = nil
                clips_src: [^]u8 = nil
                inst_cnt: u32 = 0
                clip_cnt: u32 = 0
                self_shape_base: u32 = 0
                eff_paper: u32 = 0
                w_mm: u32 = 0
                h_mm: u32 = 0
                med: u32 = 0
                clip_base: u32
                inst_base: u32
                if is_draw == 0 {
                    continue
                }
                if slab_id == 0 {
                    raw: [^]u8 = lease.tx_buf[v.off[0]:]
                    vv: fb_vec_view_t
                    fb_vec_validate_ex(raw, slab_bytes, 1, cast([^]fb_vec_view_t)(&vv))
                    self_shape_base = lease.total_shapes
                    if vv.shape_count > 0 {
                        pk: fb_vec_gpu_pack_t
                        band_pay: u32
                        fb_mem_zero(&pk, size_of(fb_vec_gpu_pack_t))
                        pk.curves_f32 = rawptr_offset(raw_data(lease.pool_curves[:]), int((lease.total_curves * 6)))
                        pk.curves_cap_floats = ((u32(len(lease.pool_curves))/6 - lease.total_curves) * 6)
                        pk.band_words = raw_data(lease.pack_bands[:])
                        pk.band_words_cap = u32(len(lease.pack_bands))
                        fb_vec_pack_gpu(raw, slab_bytes, cast([^]fb_vec_gpu_pack_t)(&pk))
                        band_pay = (pk.band_words_written - vv.shape_count)
                        // Private buffers start at zero. Their band directory
                        // immediately precedes their payload on the device.
                        curves:=lease.total_curves-lease.static_curves
                        skip:=lease.static_band_end-(lease.band_base-lease.static_shapes)
                        copy_and_rebase_shapes(lease, lease.total_shapes, curves, vv.shapes_ptr, vv.shape_count)
                        rebase_bands_into_pool(lease, lease.total_shapes, curves, lease.total_band_words, vv.shape_count, raw_data(lease.pack_bands[:]),skip)
                        lease.total_curves += vv.curve_count
                        lease.total_shapes += vv.shape_count
                        lease.total_band_words += band_pay
                    }
                    insts_src = vv.instances_ptr
                    inst_cnt = vv.instance_count
                    clips_src = vv.clips_ptr
                    clip_cnt = vv.clip_count
                    eff_paper = ((paper_ov - 1) if ((paper_ov >= 1) && (paper_ov <= 6)) else vv.paper_id)
                    w_mm = vv.w_mm_x10
                    h_mm = vv.h_mm_x10
                    med = vv.medium_id
                } else {
                    s: [^]static_slab_t = cast([^]static_slab_t)(&lease.slabs[slab_id])
                    self_shape_base = s[0].shape_off
                    insts_src = (rawptr_offset(raw_data(lease.static_insts[:]), int((s[0].inst_off * FB_VEC_INSTANCE_STRIDE))) if (s[0].inst_count > 0) else nil)
                    inst_cnt = s[0].inst_count
                    clips_src = (rawptr_offset(raw_data(lease.static_clips[:]), int((s[0].clip_off * FB_VEC_CLIP_STRIDE))) if (s[0].clip_count > 0) else nil)
                    clip_cnt = s[0].clip_count
                    eff_paper = ((paper_ov - 1) if ((paper_ov >= 1) && (paper_ov <= 6)) else s[0].paper_id)
                    w_mm = s[0].w_mm_x10
                    h_mm = s[0].h_mm_x10
                    med = s[0].medium_id
                }
                clip_base = lease.total_clips
                if clip_cnt > 0 {
                    fb_mem_copy(rawptr(rawptr_offset(raw_data(lease.pool_clips[:]), int((clip_base * FB_VEC_CLIP_STRIDE)))), rawptr(clips_src), (clip_cnt * FB_VEC_CLIP_STRIDE))
                    lease.total_clips += clip_cnt
                }
                inst_base = lease.total_instances
                for i = 0; i < inst_cnt; i += 1 {
                    src_in: [^]u8 = rawptr_offset(insts_src, int((i * FB_VEC_INSTANCE_STRIDE)))
                    dst_in: [^]u8 = rawptr_offset(raw_data(lease.pool_instances[:]), int(((inst_base + i) * FB_VEC_INSTANCE_STRIDE)))
                    src_slab: u32 = fb_rd_u32(src_in)
                    local_sid: u32 = fb_rd_u32(src_in[4:])
                    target_base: u32 = (self_shape_base if (src_slab == 0) else lease.slabs[src_slab].shape_off)
                    caf: u32 = fb_rd_u32(src_in[36:])
                    cid: u32 = (caf & 65535)
                    fb_mem_copy(rawptr(dst_in), rawptr(src_in), FB_VEC_INSTANCE_STRIDE)
                    fb_wr_u32(dst_in, 0)
                    fb_wr_u32(dst_in[4:], (target_base + local_sid))
                    if cid != 0 {
                        fb_wr_u32(dst_in[36:], ((caf & 4294901760) | (clip_base + cid)))
                    }
                }
                lease.total_instances += inst_cnt
                if ((((((last_was_slug != 0 && (lease.batch_count > 0)) && (clear_flag == 0)) && (lease.batches[(lease.batch_count - 1)].paper_id == eff_paper)) && (lease.batches[(lease.batch_count - 1)].w_mm_x10 == w_mm)) && (lease.batches[(lease.batch_count - 1)].h_mm_x10 == h_mm)) && (lease.batches[(lease.batch_count - 1)].medium_id == med)) {
                    lease.batches[(lease.batch_count - 1)].instance_count += inst_cnt
                } else {
                    bi: u32 = post_inc(&lease.batch_count)
                    bt: [^]vec_draw_batch_t = cast([^]vec_draw_batch_t)(&lease.batches[bi])
                    op: [^]draw_op_t = cast([^]draw_op_t)(&lease.draw_ops[post_inc(&lease.draw_op_count)])
                    bt[0].first_instance = inst_base
                    bt[0].instance_count = inst_cnt
                    bt[0].clear_to_paper = clear_flag
                    bt[0].paper_id = eff_paper
                    bt[0].w_mm_x10 = w_mm
                    bt[0].h_mm_x10 = h_mm
                    bt[0].medium_id = med
                    op[0].kind = u8(DRAW_OP_SLUG)
                    op[0].index = bi
                }
                last_was_slug = 1
            }
        }
    }
    lease.live_asset_bytes = lease.prepared_assets
    if lease.prepared_any_static != 0 {
        if lease.prepared_any_ordered_draw == 0 {
            lease.total_curves = lease.static_curves
            lease.total_shapes = lease.static_shapes
            lease.total_band_words = lease.static_band_end
        }
        lease.pool_geom_dirty = 2
        lease.prev_ephem_shapes = (lease.total_shapes - lease.static_shapes)
    } else if lease.prepared_any_vec_draw != 0 {
        ephem_shapes: u32 = (lease.total_shapes - lease.static_shapes)
        if ((ephem_shapes > 0) || (lease.prev_ephem_shapes > 0)) {
            lease.pool_geom_dirty = 1
        }
        lease.prev_ephem_shapes = ephem_shapes
    } else if lease.prepared_any_ordered_draw != 0 {
        lease.prev_ephem_shapes = 0
    }
    if lease.band_moved {
        lease.pool_geom_dirty = 2
        lease.band_moved = false
    }
    lease.pool_draw_dirty = lease.prepared_any_vec_draw
    lease.draw_op_dirty = lease.prepared_any_ordered_draw
    tx_scene(lease, tx_len, (indexed * 96))
    if lease.prepared_tag != 0 {
        lease.pending_tag = lease.prepared_tag
        lease.pending_bytes = lease.prepared_bytes
    }
    lease.prepared_valid = 0
    lease.prepared_len = 0
    lease.prepared_cmds = 0
    return cmd_count
}

tx_process :: proc "contextless"(lease: ^Inventory, tx_len: u32) -> i32 {
    rc: i32 = tx_prepare(lease, tx_len)
    if rc <= 0 {
        return rc
    }
    return tx_commit(lease)
}

prep_create_count :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prep_create_count
}

prep_create_handle :: proc "contextless"(lease: ^Inventory, i: u32) -> u32 {
    return (lease.slots[i].create.handle if (i < lease.prep_create_count) else 0)
}

prep_create_w :: proc "contextless"(lease: ^Inventory, i: u32) -> u32 {
    return (lease.slots[i].create.w if (i < lease.prep_create_count) else 0)
}

prep_create_h :: proc "contextless"(lease: ^Inventory, i: u32) -> u32 {
    return (lease.slots[i].create.h if (i < lease.prep_create_count) else 0)
}

surf_slot_gen :: proc "contextless"(lease: ^Inventory, slot: u32) -> u32 {
    if ((slot < 1) || (slot > FE_MAX_SURFACES)) {
        return 0
    }
    if slot >= lease.slot_count { return 1 }
    return u32(lease.slots[slot].live.generation)
}

vec_paper_rgba8 :: proc "contextless"(paper_id: u32) -> u32 {
    return fb_vec_paper_rgba8(u8(paper_id))
}

vec_pen_rgba8 :: proc "contextless"(paper_id: u32, pen_id: u32) -> u32 {
    return fb_vec_pen_rgba8(u8(paper_id), u8(pen_id))
}

ptr_in_staging :: proc "contextless"(lease: ^Inventory, ptr: u32, len: u32) -> i32 {
    base: u32 = u32(int(uintptr(lease.tx_buf) - address_base(lease)))
    if ((len == 0) || (ptr < base)) {
        return 0
    }
    if ((ptr - base) > lease.staging_bytes) {
        return 0
    }
    return i32((len <= (lease.staging_bytes - (ptr - base))))
}

vec_to_svg :: proc "contextless"(lease: ^Inventory, slab_ptr: u32, slab_len: u32, paper_override: u32) -> u32 {
    out: fb_buf_t
    if !(ptr_in_staging(lease, slab_ptr, slab_len) != 0) {
        return 0
    }
    fb_buf_init(cast([^]fb_buf_t)(&out), raw_data(lease.out_buf[:]), (4 << 20))
    if !(fb_vec_to_svg_ex(rawptr_offset(cast([^]u8)address_base(lease), int(slab_ptr)), slab_len, u8(paper_override), raw_data(string("Footbag Print\x00")), cast([^]fb_buf_t)(&out)) != 0) {
        return 0
    }
    return out.len
}

vec_to_rgba :: proc "contextless"(lease: ^Inventory, slab_ptr: u32, slab_len: u32, paper_override: u32, out_w: u32, out_h: u32) -> u32 {
    if ((!(ptr_in_staging(lease, slab_ptr, slab_len) != 0) || (out_w == 0)) || (out_h == 0)) {
        return 0
    }
    if (((out_w > 4096) || (out_h > 4096)) || ((out_w * out_h) > ((4 << 20) / 4))) {
        return 0
    }
    if !(fb_vec_to_rgba_ex(rawptr_offset(cast([^]u8)address_base(lease), int(slab_ptr)), slab_len, u8(paper_override), raw_data(lease.out_buf[:]), out_w, out_h) != 0) {
        return 0
    }
    return ((out_w * out_h) * 4)
}
