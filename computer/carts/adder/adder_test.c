/* Exercise the real FE entry points on a host without a display grant. */
#include <stdio.h>
#include <string.h>
#include "fe_posix.h"
#include "fb_ripple.h"

fb_i32 fe_cart_init(fe_host_h);
fb_i32 fe_cart_tick(fe_host_h, const fb_u8 *, fb_u32, fb_u8 *, fb_u32);
void fe_cart_destroy(void);

fb_i32 fe_sys(fe_host_h h, fb_u32 op, const fb_u8 *req, fb_u32 n, fb_u8 *rsp, fb_u32 cap) {
    (void)h; (void)op; (void)req; (void)n; (void)rsp; (void)cap;
    return FE_ERR_UNSUPPORTED;
}

static int passed, failed;
static void check(int ok, const char *name) {
    if (ok) ++passed;
    else { ++failed; fprintf(stderr, "FAIL: %s\n", name); }
}

static stitch_adder_t oracle;
static fb_u8 tx[32U + sizeof(oracle.pixels)];
static fb_u8 rx[FE_RX_HEADER_BYTES + 32U];

static int frame_matches(void) {
    fb_u32 cur = 0U;
    fe_view_t v;
    return fe_tx_next(tx, sizeof(tx), 0U, &cur, &v) == FE_OK && cur == sizeof(tx)
        && v.op == FE_CMD_TEX_UPLOAD_RGBA8 && v.u[0] == 1U
        && v.u[1] == oracle.w && v.u[2] == oracle.h && v.len[0] == sizeof(oracle.pixels)
        && !memcmp(tx + v.off[0], oracle.pixels, sizeof(oracle.pixels));
}

int main(void) {
    fe_tick_in_t t;
    memset(&t, 0, sizeof(t));
    t.tick = 1U;
    t.dt_units_300 = 5U;
    check(fe_tick_encode(rx, FE_TICK_BYTES, &t) == FE_OK, "encode tick");
    check(fe_cart_tick(NULL, rx, FE_TICK_BYTES, tx, sizeof(tx)) == FE_ERR_INVALID, "before init");
    check(fe_cart_init(NULL) == FE_OK, "default viewport");
    stitch_adder_init(&oracle, 1);
    check(fe_cart_tick(NULL, rx, FE_TICK_BYTES - 1U, tx, sizeof(tx)) == FE_ERR_INVALID, "short tick");
    check(fe_cart_tick(NULL, rx, FE_TICK_BYTES, tx, sizeof(tx)) == sizeof(tx) && frame_matches(), "first scanout");
    check(fe_cart_tick(NULL, rx, FE_TICK_BYTES, tx, sizeof(tx)) == 0, "idle");
    fb_wr_u32(rx + FE_TICK_BYTES, 32U);
    fb_wr_u16(rx + FE_RX_HEADER_BYTES, FE_RX_HID_KEY);
    fb_wr_u32(rx + FE_RX_HEADER_BYTES + 4U, 8U);
    fb_wr_u32(rx + FE_RX_HEADER_BYTES + 12U, 1U);
    fb_wr_u16(rx + FE_RX_HEADER_BYTES + 16U, 44U);
    rx[FE_RX_HEADER_BYTES + 18U] = 1U;
    check(fe_cart_tick(NULL, rx, sizeof(rx), tx, sizeof(tx) - 1U) == FE_ERR_OVERFLOW, "TX short by one");
    oracle.cut_c2 = 1U;
    stitch_adder_render(&oracle);
    check(fe_cart_tick(NULL, rx, FE_TICK_BYTES, tx, sizeof(tx)) == sizeof(tx) && frame_matches(), "retry retains input");
    fe_cart_destroy();
    check(fe_cart_tick(NULL, rx, FE_TICK_BYTES, tx, sizeof(tx)) == FE_ERR_INVALID, "after destroy");
    printf("carts/adder/adder_test: %d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
