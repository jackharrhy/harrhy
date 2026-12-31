package rules

gpu_profile :: proc "contextless"(lease: ^Inventory, index, value: u32) -> u32 {
    if lease.provisioned != 0 || index >= len(lease.device_profile) || value == 0 { return 0 }
    lease.device_profile[index] = value
    return 1
}

gpu_limits :: proc "contextless"(lease: ^Inventory, edge, storage: u32) -> u32 {
    if edge == 0 || storage < 4 || storage%4 != 0 { return 0 }
    lease.storage_bytes = storage
    lease.gpu_caps.max_edge = min(edge, FE_MAX_SURFACE_EDGE)
    return 1
}

memory_limits :: proc "contextless"(lease: ^Inventory, pages: u32, asset_kib: u32) -> u32 {
    if (((pages == 0) || (pages > (4294967295 / 65536))) || (asset_kib > 4194303)) {
        return 0
    }
    lease.ram_pages = pages
    lease.assets = (asset_kib * 1024)
    lease.init_bytes = (pages * 65536)
    lease.files = lease.init_bytes
    return 1
}

desktop_calls :: proc "contextless"() -> u32 {
    return host_calls
}

desktop_limits :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.ram_pages
}

mesh_position :: proc "contextless"(lease: ^Inventory, id: u32) -> u32 {
    lo: u32 = 0
    hi: u32 = lease.prepared_mesh_count
    for (lo < hi) {
        mid: u32 = (lo + ((hi - lo) / 2))
        if (lease.prepared_mesh[mid].id < id) {
            lo = (mid + 1)
        } else {
            hi = mid
        }
    }
    return lo
}

min_u32 :: proc "contextless"(a: u32, b: u32) -> u32 {
    return (a if (a < b) else b)
}

max_u32 :: proc "contextless"(a: u32, b: u32) -> u32 {
    return (a if (a > b) else b)
}

wire_u32_to_i32 :: proc "contextless"(raw: u32) -> i32 {
    if raw <= 2147483647 {
        return i32(raw)
    }
    return -(i32((0 - raw)))
}

ceil_div_64 :: proc "contextless"(kib: u32) -> u32 {
    return ((kib + 63) / 64)
}

reset_pool_state :: proc "contextless"(lease: ^Inventory) {
    fb_mem_zero(rawptr(raw_data(lease.slabs[:])), u32(uintptr(size_of([64]static_slab_t))))
    fb_mem_zero(rawptr(raw_data(lease.slab_order[:])), u32(uintptr(size_of([64]u8))))
    lease.tex_count = 0
    lease.prepared_mesh_count = 0
    lease.mesh_count = lease.prepared_mesh_count
    lease.pending_bytes = 0
    lease.pending_tag = lease.pending_bytes
    lease.slot_count = 0
    fb_mem_zero(rawptr(raw_data(lease.batches[:])), u32(uintptr(size_of([32]vec_draw_batch_t))))
    lease.prepared_tex_count = 0
    fb_mem_zero(rawptr(raw_data(lease.sb_routes[:])), u32(uintptr(size_of([64]sb_route_t))))
    lease.sb_route_count = 0
    lease.sb_vp_count = 0
    lease.sb_ctl_count = 0
    lease.prep_sb_route_count = 0
    lease.prep_sb_vp_count = 0
    lease.prep_sb_ctl_count = 0
    lease.prepared_valid = 0
    lease.slab_order_len = 0
    lease.live_asset_bytes = 0
    lease.static_curves = 0
    lease.static_shapes = 0
    lease.static_band_end = lease.band_base
    lease.static_inst_used = 0
    lease.static_clip_used = 0
    lease.dirty_curve_from = 0
    lease.dirty_shape_from = 0
    lease.dirty_band_from = lease.band_base
    lease.total_curves = 0
    lease.total_shapes = 0
    lease.total_band_words = lease.band_base
    lease.total_clips = 0
    lease.total_instances = 0
    lease.prev_ephem_shapes = 0
    lease.pool_geom_dirty = 0
    lease.pool_draw_dirty = 0
    lease.draw_op_dirty = 0
    lease.batch_count = 0
    lease.draw_op_count = 0
    lease.composite_count = 0
    lease.prepared_len = 0
    lease.prepared_cmds = 0
    lease.prepared_assets = 0
    lease.prepared_any_static = 0
    lease.prepared_any_vec_draw = 0
    lease.prepared_any_ordered_draw = 0
    lease.prep_create_count = 0
}

rebase_bands_into_pool :: proc "contextless"(lease: ^Inventory, shape_base: u32, curve_base: u32, payload_dst: u32, local_s: u32, src_bands: [^]u32) {
    ls: u32
    for ls = 0; ls < local_s; ls += 1 {
        local_base: u32 = src_bands[ls]
        dim: u32 = src_bands[local_base]
        cells: u32 = (dim * dim)
        global_base: u32 = (payload_dst + (local_base - local_s))
        k: u32
        lease.pool_bands[(shape_base + ls)] = global_base
        lease.pool_bands[global_base] = dim
        for k = 0; k < cells; k += 1 {
            local_off: u32 = src_bands[((local_base + 1) + (2 * k))]
            b_cnt: u32 = src_bands[((local_base + 2) + (2 * k))]
            if b_cnt > 0 {
                global_off: u32 = (payload_dst + (local_off - local_s))
                j: u32
                lease.pool_bands[((global_base + 1) + (2 * k))] = global_off
                lease.pool_bands[((global_base + 2) + (2 * k))] = b_cnt
                for j = 0; j < b_cnt; j += 1 {
                    lease.pool_bands[(global_off + j)] = (curve_base + src_bands[(local_off + j)])
                }
            } else {
                lease.pool_bands[((global_base + 1) + (2 * k))] = 0
                lease.pool_bands[((global_base + 2) + (2 * k))] = 0
            }
        }
    }
}

copy_and_rebase_shapes :: proc "contextless"(lease: ^Inventory, shape_base: u32, curve_base: u32, src_shapes: [^]u8, shape_count: u32) {
    i: u32
    for i = 0; i < shape_count; i += 1 {
        s: [^]u8 = rawptr_offset(src_shapes, int((i * FB_VEC_SHAPE_STRIDE)))
        d: [^]u8 = rawptr_offset(raw_data(lease.pool_shapes[:]), int(((shape_base + i) * FB_VEC_SHAPE_STRIDE)))
        fb_mem_copy(rawptr(d), rawptr(s), FB_VEC_SHAPE_STRIDE)
        fb_wr_u32(d, (fb_rd_u32(s) + curve_base))
    }
}

compact_static_slabs :: proc "contextless"(lease: ^Inventory) {
    cur_c: u32 = 0
    cur_s: u32 = 0
    cur_b: u32 = lease.band_base
    cur_i: u32 = 0
    cur_cl: u32 = 0
    idx: u32
    for idx = 0; idx < lease.slab_order_len; idx += 1 {
        sid: u32 = u32(lease.slab_order[idx])
        s: [^]static_slab_t = cast([^]static_slab_t)(&lease.slabs[sid])
        old_c: u32 = s[0].curve_off
        old_s: u32 = s[0].shape_off
        old_b: u32 = s[0].band_off
        old_i: u32 = s[0].inst_off
        old_cl: u32 = s[0].clip_off
        dc: u32 = (old_c - cur_c)
        db: u32 = (old_b - cur_b)
        k: u32
        if ((s[0].curve_count > 0) && (cur_c != old_c)) {
            nfloats: u32 = (s[0].curve_count * 6)
            for k = 0; k < nfloats; k += 1 {
                lease.pool_curves[((cur_c * 6) + k)] = lease.pool_curves[((old_c * 6) + k)]
            }
        }
        if ((s[0].shape_count > 0) && ((cur_s != old_s) || (dc != 0))) {
            for k = 0; (k < s[0].shape_count); k += 1 {
                d: [^]u8 = rawptr_offset(raw_data(lease.pool_shapes[:]), int(((cur_s + k) * FB_VEC_SHAPE_STRIDE)))
                src: [^]u8 = rawptr_offset(raw_data(lease.pool_shapes[:]), int(((old_s + k) * FB_VEC_SHAPE_STRIDE)))
                if d != src {
                    fb_mem_copy(rawptr(d), rawptr(src), FB_VEC_SHAPE_STRIDE)
                }
                if dc != 0 {
                    fb_wr_u32(d, (fb_rd_u32(d) - dc))
                }
            }
        }
        if ((s[0].shape_count > 0) && (((cur_s != old_s) || (db != 0)) || (dc != 0))) {
            ls: u32
            for ls = 0; (ls < s[0].shape_count); ls += 1 {
                old_base: u32 = lease.pool_bands[(old_s + ls)]
                dim: u32 = lease.pool_bands[old_base]
                cells: u32 = (dim * dim)
                new_base: u32 = (old_base - db)
                lease.pool_bands[(cur_s + ls)] = new_base
                lease.pool_bands[new_base] = dim
                for k = 0; k < cells; k += 1 {
                    old_off: u32 = lease.pool_bands[((old_base + 1) + (2 * k))]
                    b_cnt: u32 = lease.pool_bands[((old_base + 2) + (2 * k))]
                    lease.pool_bands[((new_base + 1) + (2 * k))] = ((old_off - db) if (b_cnt > 0) else 0)
                    lease.pool_bands[((new_base + 2) + (2 * k))] = b_cnt
                }
                for k = 0; k < cells; k += 1 {
                    new_off: u32 = lease.pool_bands[((new_base + 1) + (2 * k))]
                    b_cnt: u32 = lease.pool_bands[((new_base + 2) + (2 * k))]
                    if b_cnt > 0 {
                        old_off: u32 = (new_off + db)
                        j: u32
                        for j = 0; j < b_cnt; j += 1 {
                            lease.pool_bands[(new_off + j)] = (lease.pool_bands[(old_off + j)] - dc)
                        }
                    }
                }
            }
        }
        if ((s[0].inst_count > 0) && (cur_i != old_i)) {
            nbytes: u32 = (s[0].inst_count * FB_VEC_INSTANCE_STRIDE)
            for k = 0; k < nbytes; k += 1 {
                lease.static_insts[((cur_i * FB_VEC_INSTANCE_STRIDE) + k)] = lease.static_insts[((old_i * FB_VEC_INSTANCE_STRIDE) + k)]
            }
        }
        if ((s[0].clip_count > 0) && (cur_cl != old_cl)) {
            nbytes: u32 = (s[0].clip_count * FB_VEC_CLIP_STRIDE)
            for k = 0; k < nbytes; k += 1 {
                lease.static_clips[((cur_cl * FB_VEC_CLIP_STRIDE) + k)] = lease.static_clips[((old_cl * FB_VEC_CLIP_STRIDE) + k)]
            }
        }
        s[0].curve_off = cur_c
        s[0].shape_off = cur_s
        s[0].band_off = cur_b
        s[0].inst_off = cur_i
        s[0].clip_off = cur_cl
        cur_c += s[0].curve_count
        cur_s += s[0].shape_count
        cur_b += s[0].band_payload_words
        cur_i += s[0].inst_count
        cur_cl += s[0].clip_count
    }
    lease.static_curves = cur_c
    lease.static_shapes = cur_s
    lease.static_band_end = cur_b
    lease.static_inst_used = cur_i
    lease.static_clip_used = cur_cl
}

remove_static_slab :: proc "contextless"(lease: ^Inventory, slab_id: u32) {
    i: u32
    found: u32 = lease.slab_order_len
    old_c: u32
    old_s: u32
    old_b: u32
    if !(lease.slabs[slab_id].present != 0) {
        return
    }
    old_c = lease.slabs[slab_id].curve_off
    old_s = lease.slabs[slab_id].shape_off
    old_b = lease.slabs[slab_id].band_off
    if old_c < lease.dirty_curve_from {
        lease.dirty_curve_from = old_c
    }
    if old_s < lease.dirty_shape_from {
        lease.dirty_shape_from = old_s
    }
    if old_b < lease.dirty_band_from {
        lease.dirty_band_from = old_b
    }
    lease.live_asset_bytes -= lease.slabs[slab_id].charge_bytes
    fb_mem_zero(rawptr(cast([^]static_slab_t)(&lease.slabs[slab_id])), size_of(static_slab_t))
    for i = 0; i < lease.slab_order_len; i += 1 {
        if (u32(lease.slab_order[i]) == slab_id) {
            found = i
            break
        }
    }
    if found < lease.slab_order_len {
        for i = found; ((i + 1) < lease.slab_order_len); i += 1 {
            lease.slab_order[i] = lease.slab_order[(i + 1)]
        }
        lease.slab_order_len -= 1
    }
    compact_static_slabs(lease)
}

validate_instances_cross_slab :: proc "contextless"(insts_ptr: [^]u8, inst_count: u32, self_shapes_ptr: [^]u8, self_shape_count: u32, sim_present: [^]u8, sim_shape_cnt: [^]u32, sim_shapes_ptr: [^][^]u8, sim_drawn_out: [^]u8) -> i32 {
    i: u32
    for i = 0; i < inst_count; i += 1 {
        in_: [^]u8 = rawptr_offset(insts_ptr, int((i * FB_VEC_INSTANCE_STRIDE)))
        src_slab: u32 = fb_rd_u32(in_)
        sid: u32 = fb_rd_u32(in_[4:])
        col: u32 = fb_rd_u32(in_[32:])
        tshapes: [^]u8
        tcnt: u32
        if src_slab == 0 {
            tshapes = self_shapes_ptr
            tcnt = self_shape_count
        } else {
            if ((src_slab >= FE_MAX_VEC_STATIC_SLABS) || !(sim_present[src_slab] != 0)) {
                return 0
            }
            tshapes = sim_shapes_ptr[src_slab]
            tcnt = sim_shape_cnt[src_slab]
            if sim_drawn_out != nil {
                sim_drawn_out[src_slab] = 1
            }
        }
        if ((tshapes == nil) || (sid >= tcnt)) {
            return 0
        }
        if ((col == 0) && (fb_rd_u32(rawptr_offset(rawptr_offset(tshapes, int((sid * FB_VEC_SHAPE_STRIDE))), int(24))) == FB_VEC_PEN_NONE)) {
            return 0
        }
    }
    return 1
}

copy_block :: proc "contextless"(tbl: [^]tracked_tex_t, src: i32, dst: i32) -> fe_gpu_block_t {
    a: i32 = i32(((src >= 0) && (u32(tbl[src].target) != RESOURCE_BUFFER)))
    b: i32 = i32(((dst >= 0) && (u32(tbl[dst].target) != RESOURCE_BUFFER)))
    if ((a != 0 && b != 0) && (tbl[src].format != tbl[dst].format)) {
        return fe_gpu_block(FE_FORMAT_COUNT)
    }
    return fe_gpu_block((tbl[(src if a != 0 else dst)].format if (a != 0 || b != 0) else FE_FORMAT_RGBA8))
}

copy_region :: proc "contextless"(r: [^]tracked_tex_t, b: [^]copy_box_t, start: u32, z: u32, level: u32, write: i32) -> i32 {
    if (level > r[0].last_level) {
        return 0
    }
    if (u32(r[0].target) == RESOURCE_BUFFER) {
        row: u32 = (b[0].w * b[0].block.bytes)
        left: u32
        if (((z != 0 || (start % b[0].block.bytes) != 0) || (start > r[0].charge_bytes)) || (row > (r[0].charge_bytes - start))) {
            return 0
        }
        left = (((r[0].charge_bytes - start) - row) / b[0].pitch)
        return i32((((b[0].h - 1) <= left) && ((b[0].d - 1) <= ((left - (b[0].h - 1)) / b[0].rows))))
    } else {
        x: u32 = (start & 65535)
        y: u32 = (start >> 16)
        width: u32 = max_u32(1, (r[0].w >> level))
        height: u32 = max_u32(1, (r[0].h >> level))
        // Compressed copies cover whole physical blocks even at 2x2 and 1x1.
        width = (width+b[0].block.w-1)/b[0].block.w*b[0].block.w
        height = (height+b[0].block.h-1)/b[0].block.h*b[0].block.h
        planes: u32 = ((r[0].shape & 16383) if r[0].shape != 0 else 1)
        if ((r[0].shape >> 14) == FE_IMAGE_VOLUME) {
            planes = max_u32(1, (planes >> level))
        }
        if (((i32(r[0].has_palette) != 0 || (u32(r[0].target) == 2)) || (u32(r[0].msaa) == 2)) || (write != 0 && ((u32(r[0].target) != 1) || i32(r[0].msaa) != 0))) {
            return 0
        }
        return i32((((((((((x % b[0].block.w) == 0) && ((y % b[0].block.h) == 0)) && (x <= width)) && (b[0].w <= ((width - x) / b[0].block.w))) && (y <= height)) && (b[0].h <= ((height - y) / b[0].block.h))) && (z <= planes)) && (b[0].d <= (planes - z))))
    }
}

find_tracked_tex :: proc "contextless"(lease: ^Inventory, tbl: [^]tracked_tex_t, id: u32) -> i32 {
    i: u32
    for i = 0; (i < (lease.tex_count if (tbl == lease.tex) else lease.prepared_tex_count)); i += 1 {
        if (i32(tbl[i].used) != 0 && (tbl[i].id == id)) {
            return i32(i)
        }
    }
    return -(1)
}

find_free_tex :: proc "contextless"(lease: ^Inventory, tbl: [^]tracked_tex_t) -> i32 {
    i: u32
    for i = 0; i < lease.prepared_tex_count; i += 1 {
        if !(tbl[i].used != 0) {
            return i32(i)
        }
    }
    if lease.prepared_tex_count >= lease.tex_capacity {
        return -(1)
    }
    fb_mem_zero(rawptr(cast([^]tracked_tex_t)(&tbl[lease.prepared_tex_count])), size_of(tracked_tex_t))
    return i32(post_inc(&lease.prepared_tex_count))
}
