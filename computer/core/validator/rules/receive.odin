package rules

rx_begin :: proc "contextless"(lease: ^Inventory, tick: u32, time_units_300: u32, dt_units_300: u32, buttons: u32, pressed: u32, released: u32, key_mods: u32, move_fwd: f32, move_right: f32, look_yaw: f32, look_pitch: f32, dropped: u32) -> i32 {
    t: fe_tick_in_t
    rc: i32
    fb_mem_zero(&t, size_of(fe_tick_in_t))
    t.tick = tick
    t.time_units_300 = time_units_300
    t.dt_units_300 = dt_units_300
    t.dt_sec = (f32(dt_units_300) / 300.0)
    t.move_forward = move_fwd
    t.move_right = move_right
    t.look_yaw = look_yaw
    t.look_pitch = look_pitch
    t.buttons = buttons
    t.buttons_pressed = pressed
    t.buttons_released = released
    t.key_mods = key_mods
    rc = fe_tick_encode(raw_data(lease.rx_buf[:]), FE_TICK_BYTES, cast([^]fe_tick_in_t)(&t))
    if rc != FE_OK {
        lease.rx_write = 0
        return rc
    }
    fb_wr_u32(rawptr_offset(raw_data(lease.rx_buf[:]), int(72)), 0)
    fb_wr_u32(rawptr_offset(raw_data(lease.rx_buf[:]), int(76)), dropped)
    lease.rx_write = FE_RX_HEADER_BYTES
    return FE_OK
}

rx_alloc_rec :: proc "contextless"(lease: ^Inventory, tag: u16, plen: u32, subtick_us: u32, seq: u32, max_in_cap: u32) -> [^]u8 {
    pad: u32 = ((0 - plen) & 15)
    cap: u32 = min_u32(max_in_cap, (80 + 15360))
    need: u32 = ((FE_RX_REC_HEADER_BYTES + plen) + pad)
    dst: [^]u8
    if ((((seq == 0) || (lease.rx_write < FE_RX_HEADER_BYTES)) || (need > cap)) || (lease.rx_write > (cap - need))) {
        return nil
    }
    dst = rawptr_offset(raw_data(lease.rx_buf[:]), int(lease.rx_write))
    fb_wr_u16(dst, tag)
    fb_wr_u16(dst[2:], 0)
    fb_wr_u32(dst[4:], plen)
    fb_wr_u32(dst[8:], subtick_us)
    fb_wr_u32(dst[12:], seq)
    if pad > 0 {
        fb_mem_zero(rawptr(rawptr_offset(dst[FE_RX_REC_HEADER_BYTES:], int(plen))), pad)
    }
    lease.rx_write += need
    return dst[FE_RX_REC_HEADER_BYTES:]
}

rx_push_key :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, key_code: u32, state: u32, mods: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if ((((key_code == 0) || (key_code > 65535)) || (state > 2)) || ((mods & ~u32(15)) != 0)) {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(FE_RX_HID_KEY), 8, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_u16(pay, u16(key_code))
    pay[2] = u8(state)
    pay[3] = 0
    fb_wr_u32(pay[4:], mods)
    return FE_OK
}

rx_push_text :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, staging_off: u32, len: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if ((((len == 0) || (len > 64)) || (staging_off > lease.staging_bytes)) || (len > (lease.staging_bytes - staging_off))) {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(FE_RX_HID_TEXT), len, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_mem_copy(rawptr(pay), rawptr(lease.tx_buf[staging_off:]), len)
    return FE_OK
}

rx_push_ptr :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, x: f32, y: f32, dx: f32, dy: f32, wx: f32, wy: f32, buttons: u32, kind: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if kind > FE_PTR_KIND_LEAVE {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(FE_RX_HID_PTR), 32, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_f32(pay, x)
    fb_wr_f32(pay[4:], y)
    fb_wr_f32(pay[8:], dx)
    fb_wr_f32(pay[12:], dy)
    fb_wr_f32(pay[16:], wx)
    fb_wr_f32(pay[20:], wy)
    fb_wr_u32(pay[24:], buttons)
    fb_wr_u32(pay[28:], kind)
    return FE_OK
}

rx_push_viewport :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, w: u32, h: u32, dpr_x100: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if ((((((w == 0) || (w > 16384)) || (h == 0)) || (h > 16384)) || (dpr_x100 < 25)) || (dpr_x100 > 800)) {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(FE_RX_VIEWPORT), 16, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_u32(pay, w)
    fb_wr_u32(pay[4:], h)
    fb_wr_u32(pay[8:], dpr_x100)
    fb_wr_u32(pay[12:], 0)
    return FE_OK
}

rx_push_intent :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, intent_kind: u32, staging_off: u32, len: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if (((intent_kind > FE_RX_INTENT_THEME_CHANGE) || (staging_off > lease.staging_bytes)) || (len > (lease.staging_bytes - staging_off))) {
        return FE_ERR_INVALID
    }
    if intent_kind == FE_RX_INTENT_THEME_CHANGE {
        if ((len != FB_THEME_BYTES) || (fb_theme_validate_bytes(lease.tx_buf[staging_off:], len) == 0)) {
            return FE_ERR_INVALID
        }
    }
    pay = rx_alloc_rec(lease, u16(FE_RX_HOST_INTENT), (4 + len), subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_u32(pay, intent_kind)
    if len > 0 {
        fb_mem_copy(rawptr(pay[4:]), rawptr(lease.tx_buf[staging_off:]), len)
    }
    return FE_OK
}

theme_preset_encode :: proc "contextless"(lease: ^Inventory, preset_id: u32) -> u32 {
    if preset_id > 1 { return 0 }
    // C API: 0 = bond, 1 = graphite; validator ABI: 0 = graphite, 1 = bond.
    return (FB_THEME_BYTES if fb_theme_preset_bytes(1 - preset_id, lease.tx_buf, FB_THEME_BYTES) != 0 else 0)
}

theme_validate_staging :: proc "contextless"(lease: ^Inventory, len: u32) -> u32 {
    if ((len != FB_THEME_BYTES) || (len > lease.staging_bytes)) {
        return 0
    }
    return (1 if fb_theme_validate_bytes(lease.tx_buf, len) != 0 else 0)
}

rx_push_midi :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, port_id: u32, word_count: u32, w0: u32, w1: u32, w2: u32, w3: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if ((word_count < 1) || (word_count > 4)) {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(FE_RX_MIDI_UMP), 24, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_u32(pay, port_id)
    fb_wr_u32(pay[4:], word_count)
    fb_wr_u32(pay[8:], w0)
    fb_wr_u32(pay[12:], w1)
    fb_wr_u32(pay[16:], w2)
    fb_wr_u32(pay[20:], w3)
    return FE_OK
}

set_stage_b_parent :: proc "contextless"(lease: ^Inventory, enable: u32) -> u32 {
    lease.stage_b_parent = (1 if enable != 0 else 0)
    if lease.stage_b_parent == 0 {
        for &slot in lease.import_ports { slot={} }
        lease.catalog_count = 0
    }
    return lease.stage_b_parent
}

set_catalog_count :: proc "contextless"(lease: ^Inventory, n: u32) -> u32 {
    lease.catalog_count = n
    return lease.catalog_count
}

set_import_surface :: proc "contextless"(lease: ^Inventory, port: u32, handle: u32, epoch: u32, w: u32, h: u32, present: u32) -> u32 {
    ip: [^]import_port_t
    if ((lease.stage_b_parent == 0) || (port >= STITCH_MAX_PORTS)) {
        return 0
    }
    if !reserve_records(lease,8,size_of(import_port_t),port+1) { return 0 }
    ip = cast([^]import_port_t)(&lease.import_ports[port])
    if (i32(ip[0].present) != 0 && (((ip[0].handle != handle) || (ip[0].epoch != epoch)) || (present == 0))) {
        ip[0].prev_handle = ip[0].handle
        ip[0].prev_epoch = ip[0].epoch
    }
    ip[0].present = u8((1 if present != 0 else 0))
    ip[0].handle = handle
    ip[0].epoch = epoch
    ip[0].w = w
    ip[0].h = h
    return 1
}

clear_import_prev :: proc "contextless"(lease: ^Inventory, port: u32) -> u32 {
    if ((lease.stage_b_parent == 0) || (port >= STITCH_MAX_PORTS)) {
        return 0
    }
    if port>=u32(len(lease.import_ports)) { return 0 }
    lease.import_ports[port].prev_handle = 0
    lease.import_ports[port].prev_epoch = 0
    return 1
}

rx_push_surface_state :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, port: u32, state: u32, handle: u32, epoch: u32, w: u32, h: u32, app_idx: u32, flags: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if (((lease.stage_b_parent == 0) || (port >= STITCH_MAX_PORTS)) || (state > STITCH_PORT_DORMANT)) {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(STITCH_RX_SURFACE_STATE), 32, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_u32(pay, port)
    fb_wr_u32(pay[4:], state)
    fb_wr_u32(pay[8:], handle)
    fb_wr_u32(pay[12:], epoch)
    fb_wr_u32(pay[16:], w)
    fb_wr_u32(pay[20:], h)
    fb_wr_u32(pay[24:], app_idx)
    fb_wr_u32(pay[28:], flags)
    return FE_OK
}

rx_push_executor :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, id: u32, mask: u32, len: u32, max_in_cap: u32) -> i32 {
    p: [^]u8
    i: u32
    if (((((((lease.stage_b_parent == 0) || (id == 0)) || (id >= STITCH_MAX_EXECUTORS)) || (mask == 0)) || ((lease.catalog_count < 32) && ((mask >> lease.catalog_count) != 0))) || (len == 0)) || (len > 20)) {
        return FE_ERR_INVALID
    }
    for i = 0; i < len; i += 1 {
        if ((i32(lease.tx_buf[i]) < 32) || (i32(lease.tx_buf[i]) > 126)) {
            return FE_ERR_INVALID
        }
    }
    p = rx_alloc_rec(lease, u16(STITCH_RX_EXECUTOR), 36, subtick_us, seq, max_in_cap)
    if p == nil {
        return FE_ERR_OVERFLOW
    }
    fb_mem_zero(rawptr(p), 36)
    fb_wr_u32(p, id)
    fb_wr_u32(p[4:], mask)
    fb_wr_u32(p[8:], len)
    fb_mem_copy(rawptr(p[16:]), rawptr(lease.tx_buf), len)
    return FE_OK
}

rx_push_executor64 :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, id: u32, mask_lo: u32, mask_hi: u32, len: u32, max_in_cap: u32) -> i32 {
    p: [^]u8
    i: u32
    if (((((lease.stage_b_parent == 0) || (id == 0)) || (id >= STITCH_MAX_EXECUTORS)) || (len == 0)) || (len > 20)) {
        return FE_ERR_INVALID
    }
    if ((lease.catalog_count < 32) && (((mask_lo >> lease.catalog_count) != 0) || (mask_hi != 0))) {
        return FE_ERR_INVALID
    }
    if (((lease.catalog_count >= 32) && (lease.catalog_count < 64)) && ((mask_hi >> (lease.catalog_count - 32)) != 0)) {
        return FE_ERR_INVALID
    }
    for i = 0; i < len; i += 1 {
        if ((i32(lease.tx_buf[i]) < 32) || (i32(lease.tx_buf[i]) > 126)) {
            return FE_ERR_INVALID
        }
    }
    p = rx_alloc_rec(lease, u16(STITCH_RX_EXECUTOR), 36, subtick_us, seq, max_in_cap)
    if p == nil {
        return FE_ERR_OVERFLOW
    }
    fb_mem_zero(rawptr(p), 36)
    fb_wr_u32(p, id)
    fb_wr_u32(p[4:], mask_lo)
    fb_wr_u32(p[8:], len)
    fb_wr_u32(p[12:], mask_hi)
    fb_mem_copy(rawptr(p[16:]), rawptr(lease.tx_buf), len)
    return FE_OK
}

rx_push_app_catalog :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, app_idx: u32, total_apps: u32, category: u32, def_w: u32, def_h: u32, flags: u32, title_len: u32, id_len: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if lease.stage_b_parent == 0 || total_apps != lease.catalog_count ||
       app_idx >= total_apps || title_len > 32 || id_len > 16 {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(STITCH_RX_APP_CATALOG), 80, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_mem_zero(rawptr(pay), 80)
    fb_wr_u32(pay, app_idx)
    fb_wr_u32(pay[4:], total_apps)
    fb_wr_u32(pay[8:], category)
    fb_wr_u32(pay[12:], def_w)
    fb_wr_u32(pay[16:], def_h)
    fb_wr_u32(pay[20:], flags)
    fb_wr_u32(pay[24:], title_len)
    fb_wr_u32(pay[28:], id_len)
    if title_len > 0 {
        fb_mem_copy(rawptr(pay[32:]), rawptr(lease.tx_buf), title_len)
    }
    if id_len > 0 {
        fb_mem_copy(rawptr(pay[64:]), rawptr(lease.tx_buf[64:]), id_len)
    }
    return FE_OK
}

rx_push_launch_req :: proc "contextless"(lease: ^Inventory, subtick_us: u32, seq: u32, app_idx: u32, exec_idx: u32, flags: u32, max_in_cap: u32) -> i32 {
    pay: [^]u8
    if (((lease.stage_b_parent == 0) || (app_idx >= lease.catalog_count)) || (exec_idx >= STITCH_MAX_EXECUTORS)) {
        return FE_ERR_INVALID
    }
    pay = rx_alloc_rec(lease, u16(STITCH_RX_LAUNCH_REQ), 16, subtick_us, seq, max_in_cap)
    if pay == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_u32(pay, app_idx)
    fb_wr_u32(pay[4:], exec_idx)
    fb_wr_u32(pay[8:], flags)
    fb_wr_u32(pay[12:], 0)
    return FE_OK
}

rx_push_gpu :: proc "contextless"(lease: ^Inventory, seq: u32, tag: u32, bytes: u32, status: u32, cap: u32) -> i32 {
    p: [^]u8
    if ((((tag == 0) || (tag != lease.pending_tag)) || (bytes != lease.pending_bytes)) || (status > 1)) {
        return FE_ERR_INVALID
    }
    p = rx_alloc_rec(lease, u16(FE_RX_GPU_READY), 16, 0, seq, cap)
    if p == nil {
        return FE_ERR_OVERFLOW
    }
    fb_wr_u32(p, tag)
    fb_wr_u32(p[4:], bytes)
    fb_wr_u32(p[8:], status)
    fb_wr_u32(p[12:], 0)
    lease.pending_bytes = 0
    lease.pending_tag = lease.pending_bytes
    return FE_OK
}

rx_finish :: proc "contextless"(lease: ^Inventory, use_rx_ring: u32) -> i32 {
    t: fe_tick_in_t
    dropped: u32 = 0
    if lease.rx_write < FE_RX_HEADER_BYTES {
        return FE_ERR_INVALID
    }
    if use_rx_ring == 0 {
        return i32(FE_TICK_BYTES)
    }
    fb_wr_u32(rawptr_offset(raw_data(lease.rx_buf[:]), int(FE_TICK_BYTES)), (lease.rx_write - FE_RX_HEADER_BYTES))
    if lease.stage_b_parent == 0 {
        if (fe_rx_validate(raw_data(lease.rx_buf[:]), lease.rx_write, cast([^]fe_tick_in_t)(&t), cast([^]u32)(&dropped)) < 0) {
            return FE_ERR_INVALID
        }
        return i32(lease.rx_write)
    }

    {
        cur: u32 = FE_RX_HEADER_BYTES
        prev_seq: u32 = 0
        have_prev: i32 = 0
        ev: fe_rx_event_t
        if (fe_tick_decode(raw_data(lease.rx_buf[:]), FE_TICK_BYTES, cast([^]fe_tick_in_t)(&t)) != FE_OK) {
            return FE_ERR_INVALID
        }
        for (cur < lease.rx_write) {
            if (stitch_rx_next(raw_data(lease.rx_buf[:]), lease.rx_write, cast([^]u32)(&cur), cast([^]fe_rx_event_t)(&ev)) != FE_OK) {
                return FE_ERR_INVALID
            }
            if ev.seq == 0 {
                return FE_ERR_INVALID
            }
            if have_prev != 0 {
                diff: u32 = (ev.seq - prev_seq)
                if ((diff == 0) || (diff > 2147483647)) {
                    return FE_ERR_INVALID
                }
            }
            prev_seq = ev.seq
            have_prev = 1
        }
    }
    return i32(lease.rx_write)
}

sb_pad_zero :: proc "contextless"(p: [^]u8, n: u32) -> i32 {
    i: u32
    for i = 0; i < n; i += 1 {
        if (u32(p[i]) != 0) {
            return 0
        }
    }
    return 1
}

sb_handle_matches_port :: proc "contextless"(lease: ^Inventory, handle: u32, epoch: u32, out_port: [^]u32, out_soft_drop: [^]i32) -> i32 {
    slot: u32 = (handle & 65535)
    gen: u32 = ((handle >> 16) & 65535)
    port: u32
    ip: [^]import_port_t
    if ((((slot < STITCH_IMPORT_SLOT_BASE) || (slot >= (STITCH_IMPORT_SLOT_BASE + STITCH_MAX_PORTS))) || (gen == 0)) || (epoch == 0)) {
        return 0
    }
    port = (slot - STITCH_IMPORT_SLOT_BASE)
    if port>=u32(len(lease.import_ports)) { return 0 }
    ip = cast([^]import_port_t)(&lease.import_ports[port])
    if ((i32(ip[0].present) != 0 && (ip[0].handle == handle)) && (ip[0].epoch == epoch)) {
        out_port[0] = port
        out_soft_drop[0] = 0
        return 1
    }
    if ((ip[0].prev_handle == handle) && (ip[0].prev_epoch == epoch)) {
        out_port[0] = port
        out_soft_drop[0] = 1
        return 1
    }
    return 0
}

split_stage_b_tx :: proc "contextless"(lease: ^Inventory, io_len: [^]u32) -> i32 {
    len: u32 = io_len[0]
    rpos: u32 = 0
    wpos: u32 = 0
    extracted: i32 = 0
    lease.prep_sb_route_count = 0
    lease.prep_sb_vp_count = 0
    lease.prep_sb_ctl_count = 0
    if ((len & 15) != 0) {
        return FE_ERR_INVALID
    }
    for (rpos < len) {
        op: u32
        flags: u32
        plen: u32
        pad: u32
        rec_len: u32
        pay: [^]u8
        if ((rpos + 8) > len) {
            return FE_ERR_INVALID
        }
        op = u32(fb_rd_u16(rawptr_offset(lease.tx_buf[rpos:], int(0))))
        flags = u32(fb_rd_u16(rawptr_offset(lease.tx_buf[rpos:], int(2))))
        plen = fb_rd_u32(rawptr_offset(lease.tx_buf[rpos:], int(4)))
        if (((op == 0) || (flags != 0)) || (plen > ((len - rpos) - 8))) {
            return FE_ERR_INVALID
        }
        pad = ((~u32(7) - plen) & 15)
        if (pad > (((len - rpos) - 8) - plen)) {
            return FE_ERR_INVALID
        }
        rec_len = ((8 + plen) + pad)
        pay = rawptr_offset(lease.tx_buf[rpos:], int(8))
        if !(sb_pad_zero(pay[plen:], pad) != 0) {
            return FE_ERR_INVALID
        }
        if ((op == FE_CMD_SURFACE) && (plen >= 8)) {
            act: u32 = fb_rd_u32(pay)
            handle: u32 = fb_rd_u32(pay[4:])
            if act == STITCH_SURF_ACT_ROUTE {
                epoch: u32
                ev_kind: u32
                data_len: u32
                port: u32 = 0
                soft_drop: i32 = 0
                if plen < STITCH_ROUTE_HDR_BYTES {
                    return FE_ERR_INVALID
                }
                epoch = fb_rd_u32(pay[8:])
                ev_kind = fb_rd_u32(pay[12:])
                data_len = fb_rd_u32(pay[40:])
                if (((fb_rd_u32(pay[44:]) != 0) || (data_len > STITCH_ROUTE_MAX_DATA)) || (plen != (STITCH_ROUTE_HDR_BYTES + data_len))) {
                    return FE_ERR_INVALID
                }
                if ((ev_kind < STITCH_ROUTE_EV_KEY) || (ev_kind > STITCH_ROUTE_EV_PICK)) {
                    return FE_ERR_INVALID
                }
                if !(sb_handle_matches_port(lease, handle, epoch, cast([^]u32)(&port), cast([^]i32)(&soft_drop)) != 0) {
                    return FE_ERR_INVALID
                }
                if soft_drop == 0 {
                    rt: [^]sb_route_t
                    if !reserve_records(lease,13,size_of(sb_route_t),lease.prep_sb_route_count+1) {
                        return FE_ERR_NOMEM
                    }
                    rt = cast([^]sb_route_t)(&lease.prep_sb_routes[post_inc(&lease.prep_sb_route_count)])
                    rt[0].handle = handle
                    rt[0].epoch = epoch
                    rt[0].ev_kind = ev_kind
                    rt[0].u[0] = fb_rd_u32(pay[16:])
                    rt[0].u[1] = fb_rd_u32(pay[20:])
                    rt[0].u[2] = fb_rd_u32(pay[24:])
                    rt[0].u[3] = fb_rd_u32(pay[28:])
                    rt[0].u[4] = fb_rd_u32(pay[32:])
                    rt[0].u[5] = fb_rd_u32(pay[36:])
                    rt[0].data_len = data_len
                    if data_len > 0 {
                        fb_mem_copy(rawptr(raw_data(rt[0].data[:])), rawptr(pay[STITCH_ROUTE_HDR_BYTES:]), data_len)
                    }
                }
                extracted += 1
                rpos += rec_len
                continue
            }
            if act == STITCH_SURF_ACT_VIEWPORT {
                epoch: u32
                vw: u32
                vh: u32
                dpr: u32
                port: u32 = 0
                soft_drop: i32 = 0
                if plen != 24 {
                    return FE_ERR_INVALID
                }
                epoch = fb_rd_u32(pay[8:])
                vw = fb_rd_u32(pay[12:])
                vh = fb_rd_u32(pay[16:])
                dpr = fb_rd_u32(pay[20:])
                if ((((((vw < 16) || (vw > 4096)) || (vh < 16)) || (vh > 4096)) || (dpr < 25)) || (dpr > 800)) {
                    return FE_ERR_INVALID
                }
                if !(sb_handle_matches_port(lease, handle, epoch, cast([^]u32)(&port), cast([^]i32)(&soft_drop)) != 0) {
                    return FE_ERR_INVALID
                }
                if soft_drop == 0 {
                    vp: [^]sb_vp_t
                    if !reserve_records(lease,9,size_of(sb_vp_t),lease.prep_sb_vp_count+1) {
                        return FE_ERR_NOMEM
                    }
                    vp = cast([^]sb_vp_t)(&lease.prep_sb_vps[post_inc(&lease.prep_sb_vp_count)])
                    vp[0].handle = handle
                    vp[0].epoch = epoch
                    vp[0].w = vw
                    vp[0].h = vh
                    vp[0].dpr_x100 = dpr
                }
                extracted += 1
                rpos += rec_len
                continue
            }
            if act == STITCH_SURF_ACT_SLOT_CTL {
                slot: u32 = (handle & 65535)
                gen: u32 = ((handle >> 16) & 65535)
                ctl_op: u32
                a0: u32
                a1: u32
                a2: u32
                port: u32
                ct: [^]sb_ctl_t
                if ((((plen != 24) || (gen == 0)) || (slot < STITCH_IMPORT_SLOT_BASE)) || (slot >= (STITCH_IMPORT_SLOT_BASE + STITCH_MAX_PORTS))) {
                    return FE_ERR_INVALID
                }
                port = (slot - STITCH_IMPORT_SLOT_BASE)
                ctl_op = fb_rd_u32(pay[8:])
                a0 = fb_rd_u32(pay[12:])
                a1 = fb_rd_u32(pay[16:])
                a2 = fb_rd_u32(pay[20:])
                if ((ctl_op < STITCH_CTL_SPAWN) || (ctl_op > STITCH_CTL_SOCKET)) {
                    return FE_ERR_INVALID
                }
                if ctl_op == STITCH_CTL_SPAWN {
                    if (((((a0 >= lease.catalog_count) || (a1 < 64)) || (a1 > 4096)) || (a2 < 64)) || (a2 > 4096)) {
                        return FE_ERR_INVALID
                    }
                } else if ctl_op == STITCH_CTL_SOCKET || (((((ctl_op == STITCH_CTL_CLOSE) || (ctl_op == STITCH_CTL_PAUSE)) || (ctl_op == STITCH_CTL_RESUME)) || (ctl_op == STITCH_CTL_RESTART)) || (ctl_op == STITCH_CTL_MOVE)) {
                    pchk: u32 = 0
                    sdrop: i32 = 0
                    if ctl_op == STITCH_CTL_SOCKET && a2 != 0 { return FE_ERR_INVALID }
                    if ((ctl_op == STITCH_CTL_MOVE) && ((a1 >= STITCH_MAX_EXECUTORS) || a2 != 0)) {
                        return FE_ERR_INVALID
                    }
                    if ((ctl_op == STITCH_CTL_RESUME) && ((a1 > STITCH_RESUME_MOVE_LOCAL) || a2 != 0)) {
                        return FE_ERR_INVALID
                    }
                    if !(sb_handle_matches_port(lease, handle, a0, cast([^]u32)(&pchk), cast([^]i32)(&sdrop)) != 0) {
                        return FE_ERR_INVALID
                    }
                    if sdrop != 0 {
                        extracted += 1
                        rpos += rec_len
                        continue
                    }
                } else if ctl_op == STITCH_CTL_AUDIO_FOCUS {
                    if ((a0 != STITCH_AUDIO_MUTE_ALL) && (a0 >= STITCH_MAX_PORTS)) {
                        return FE_ERR_INVALID
                    }
                } else if ctl_op == STITCH_CTL_SET_THEME {
                    if (((a0 > 1) || (a1 != 0)) || (a2 != 0)) {
                        return FE_ERR_INVALID
                    }
                } else if ((ctl_op == STITCH_CTL_WIRE_ADD) || (ctl_op == STITCH_CTL_WIRE_DEL)) {
                    if a0 == 0 || a1 >= STITCH_MAX_PORTS || a1 == port || a2 == 0 {
                        return FE_ERR_INVALID
                    }
                }
                if !reserve_records(lease,11,size_of(sb_ctl_t),lease.prep_sb_ctl_count+1) {
                    return FE_ERR_NOMEM
                }
                ct = cast([^]sb_ctl_t)(&lease.prep_sb_ctls[post_inc(&lease.prep_sb_ctl_count)])
                ct[0].port = port
                ct[0].ctl_op = ctl_op
                ct[0].handle = handle
                ct[0].arg[0] = a0
                ct[0].arg[1] = a1
                ct[0].arg[2] = a2
                extracted += 1
                rpos += rec_len
                continue
            }
        }
        if wpos != rpos {
            k: u32
            for k = 0; k < rec_len; k += 1 {
                lease.tx_buf[(wpos + k)] = lease.tx_buf[(rpos + k)]
            }
        }
        wpos += rec_len
        rpos += rec_len
    }
    io_len[0] = wpos
    return extracted
}
