/* Headless compositor cartridge. The harness selects a step and supplies
   the graph revision. Only the SDK command ring crosses into the session. */
#include "fe_posix.h"

enum { Parent, Ada, Jo };
static const struct {
    int desktop;
    const char *command, *expected;
} steps[] = {
#include SCENARIO
};

static fb_u32 step, low, high;
static fb_u8 tx[512];

int probe_select(fb_u32 index) {
    if (index >= sizeof steps / sizeof steps[0]) return -1;
    step = index;
    return steps[index].desktop;
}
const char *probe_expected(void) { return steps[step].expected; }
const fb_u8 *probe_tx(void) { return tx; }

fb_i32 fe_cart_init(fe_host_h h) { (void)h; step = 0; return FE_OK; }
void fe_cart_destroy(void) {}

fb_i32 fe_cart_tick(fe_host_h h, const fb_u8 *rx, fb_u32 n, fb_u8 *out, fb_u32 cap) {
    fe_cmd_ring_t ring;
    fe_tick_in_t tick;
    const char *cmd = steps[step].command;
    fb_u8 packet[sizeof tx - FE_CMD_HEADER_BYTES];
    fb_u32 size = 0;
    (void)h;
    if (fe_tick_decode(rx, n, &tick)) return FE_ERR_INVALID;
    while (cmd[size]) {
        if (size >= sizeof packet - 20) return FE_ERR_OVERFLOW;
        packet[20 + size] = (fb_u8)cmd[size];
        size++;
    }
    fb_wr_u32(packet, 0x31525343U); /* CSR1 */
    fb_wr_u32(packet + 4, 0);
    fb_wr_u32(packet + 8, 8 + size);
    fb_wr_u32(packet + 12, low);
    fb_wr_u32(packet + 16, high);
    fe_cmd_ring_init(&ring, out, cap);
    if (fe_cmd_ring_push(&ring, FE_CMD_WORLD_EVENT, 0, packet, 20 + size))
        return FE_ERR_OVERFLOW;
    return (fb_i32)ring.write_pos;
}

int probe_tick(fb_u32 lo, fb_u32 hi) {
    fe_tick_in_t tick = {0};
    fb_u8 rx[FE_TICK_BYTES];
    tick.tick = step;
    tick.dt_units_300 = 5;
    low = lo;
    high = hi;
    if (fe_tick_encode(rx, sizeof rx, &tick)) return FE_ERR_INVALID;
    return fe_cart_tick(0, rx, sizeof rx, tx, sizeof tx);
}
