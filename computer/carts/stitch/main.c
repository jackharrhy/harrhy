/* The parent accepts Stage B records in addition to ordinary FE input.
 * Keep the checked record walker shared with the browser validator. */
#include "stitch_stage_b.h"

fb_i32 stitch_frame(fe_host_h, const fb_u8 *, fb_u32, fb_u32, fb_u32, fe_cmd_ring_t *);

fb_i32 fe_cart_tick(fe_host_h h, const fb_u8 *rx, fb_u32 n, fb_u8 *tx, fb_u32 cap) {
    fe_tick_in_t tick;
    fe_cmd_ring_t ring;
    fb_i32 status;
    if (!rx || !tx || (n != FE_TICK_BYTES && n < FE_RX_HEADER_BYTES)) return FE_ERR_INVALID;
    if (fe_tick_decode(rx, FE_TICK_BYTES, &tick) != FE_OK) return FE_ERR_INVALID;
    fe_cmd_ring_init(&ring, tx, cap);
    status = stitch_frame(h, rx, n, tick.key_mods, tick.dt_units_300, &ring);
    return status ? status : (fb_i32)ring.write_pos;
}

fb_i32 stitch_next(const fb_u8 *in, fb_u32 n, fb_u32 *cursor, fe_rx_event_t *ev) {
    return stitch_rx_next(in, n, cursor, ev);
}

fb_i32 stitch_ctl(fe_cmd_ring_t *r, fb_u32 handle, fb_u32 op, const fb_u32 *args) {
    return stitch_cmd_slot_ctl(r, handle, op, args[0], args[1], args[2]);
}

fb_i32 stitch_viewport(fe_cmd_ring_t *r, fb_u32 handle, fb_u32 epoch,
                      fb_u32 w, fb_u32 h, fb_u32 dpr) {
    return stitch_cmd_surface_viewport(r, handle, epoch, w, h, dpr);
}

fb_i32 stitch_route(fe_cmd_ring_t *r, fb_u32 handle, fb_u32 epoch, fb_u32 kind,
                   const fb_u32 *u, const fb_u8 *data, fb_u32 n) {
    return stitch_cmd_route(r, handle, epoch, kind, u[0], u[1], u[2], u[3], u[4], u[5], data, n);
}
