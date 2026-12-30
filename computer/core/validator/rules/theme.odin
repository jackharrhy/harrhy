package rules

// Theme validation and preset encoding delegate to sdk/fb_theme.c via sdk.odin.

stitch_rx_next :: proc "contextless"(in_: [^]u8, in_len: u32, cursor: [^]u32, ev: [^]fe_rx_event_t) -> i32 {
    at: u32
    tag: u32
    plen: u32
    pad: u32
    if ((((in_ == nil) || (cursor == nil)) || (ev == nil)) || (cursor[0] > in_len)) {
        return -(1)
    }
    at = cursor[0]
    if ((in_len - at) < 16) {
        return -(1)
    }
    tag = u32(fb_rd_u16(in_[at:]))
    if tag <= 6 {
        return fe_rx_next(in_, in_len, cursor, ev)
    }
    plen = fb_rd_u32(rawptr_offset(in_[at:], int(4)))
    pad = ((0 - plen) & 15)
    if ((plen > ((in_len - at) - 16)) || (pad > (((in_len - at) - 16) - plen))) {
        return -(1)
    }
    fb_mem_zero(rawptr(ev), size_of(fe_rx_event_t))
    ev[0].tag = u32(u16(tag))
    ev[0].subtick_us = fb_rd_u32(rawptr_offset(in_[at:], int(8)))
    ev[0].seq = fb_rd_u32(rawptr_offset(in_[at:], int(12)))
    ev[0].off = (at + 16)
    ev[0].len = plen
    if tag == 7 {
        if plen != 32 {
            return -(1)
        }
        ev[0].u[0] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(0)))
        ev[0].u[1] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(4)))
        ev[0].u[2] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(8)))
        ev[0].u[3] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(12)))
        ev[0].u[4] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(16)))
        ev[0].u[5] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(20)))
    } else if tag == 9 {
        if plen != 36 {
            return -(1)
        }
        ev[0].u[0] = fb_rd_u32(rawptr_offset(in_, int(ev[0].off)))
        ev[0].u[1] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(4)))
        ev[0].u[2] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(8)))
        ev[0].u[3] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(12)))
        if (((!(ev[0].u[0] != 0) || (ev[0].u[0] >= 16)) || !(ev[0].u[2] != 0)) || (ev[0].u[2] > 20)) {
            return -(1)
        }
    } else if tag == 8 {
        if plen != 80 {
            return -(1)
        }
        ev[0].u[0] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(0)))
        ev[0].u[1] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(4)))
        ev[0].u[2] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(8)))
        ev[0].u[3] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(12)))
        ev[0].u[4] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(16)))
        ev[0].u[5] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(20)))
    } else if tag == 10 {
        if plen != 16 {
            return -(1)
        }
        ev[0].u[0] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(0)))
        ev[0].u[1] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(4)))
        ev[0].u[2] = fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(8)))
        if (fb_rd_u32(rawptr_offset(rawptr_offset(in_, int(ev[0].off)), int(12))) != 0) {
            return -(1)
        }
    } else {
        return -(1)
    }
    cursor[0] = (((at + 16) + plen) + pad)
    return 0
}
