/* Include once in a C unit to lend Odin a validated input packet and ring.
 * The callback returns FE_OK or a negative status, never a byte count. */
#ifndef FE_ODIN_FRAME_H
#define FE_ODIN_FRAME_H
#include "fe_posix.h"

fb_i32 fe_cart_frame(fe_host_h, const fb_u8 *, fb_u32, fb_u32, fe_cmd_ring_t *);

fb_i32 fe_cart_tick(fe_host_h h, const fb_u8 *rx, fb_u32 n, fb_u8 *tx, fb_u32 cap) {
    fe_tick_in_t tick;
    fe_cmd_ring_t ring;
    fb_i32 status;
    fb_u32 dropped;
    if (!rx || !tx) return FE_ERR_INVALID;
    if (n == FE_TICK_BYTES) {
        if (fe_tick_decode(rx, n, &tick)) return FE_ERR_INVALID;
    } else if (fe_rx_validate(rx, n, &tick, &dropped) < 0) {
        return FE_ERR_INVALID;
    }
    fe_cmd_ring_init(&ring, tx, cap);
    status = fe_cart_frame(h, rx, n, tick.dt_units_300, &ring);
    if (ring.overflow >= FE_RING_INVALID && ring.overflow <= FE_RING_PULL_BLEND &&
        (!status || status == FE_ERR_INVALID || status == FE_ERR_OVERFLOW))
        return -(fb_i32)ring.overflow;
    return status ? status : (fb_i32)ring.write_pos;
}
#endif
