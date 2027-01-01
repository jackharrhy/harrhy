#include "cj.h"

/* Driver supplies a tick to one instance at a time. Native instances have
   separate storage, Wasm instances also have separate linear memories. */
enum { Owner = 1, Ada, Jo, Viewer };
#define CHECK(predicate) do { if (!(predicate)) return -__LINE__; } while (0)
#define RW (CJ_Rights_Read | CJ_Rights_Write | CJ_Rights_Observe)
#define DOC "/project/notes"
#define STAT_IN(h, s) cj_stat(h, (uint8_t *)&(s), sizeof(s))
#define DATA(s) (const uint8_t *)(s), sizeof(s)-1

typedef struct {
    CJ_Handle handle;
    CJ_Stat seen;
    float delay;
} State;
static State instances[5];

#include SCENARIO

#ifdef __wasm__
__attribute__((export_name("probe_select")))
#endif
int probe_select(fb_u32 i) {
    return i < sizeof actors / sizeof actors[0] ? actors[i] : -1;
}
fb_i32 fe_cart_init(fe_host_h h) { (void)h; fb_mem_zero((uint8_t *)instances, sizeof instances); return FE_OK; }
void fe_cart_destroy(void) {}

fb_i32 fe_cart_tick(fe_host_h h, const fb_u8 *rx, fb_u32 n, fb_u8 *out, fb_u32 cap) {
    fe_tick_in_t tick;
    if (n < FE_TICK_BYTES || fe_tick_decode(rx, FE_TICK_BYTES, &tick)) return FE_ERR_INVALID;
    int actor = probe_select(tick.tick);
    if (actor < Owner || actor > Viewer) return FE_ERR_INVALID;
    fe_cmd_ring_t ring;
    fe_cmd_ring_init(&ring, out, cap);
    fe_host_h previous = cj_enter(h);
    int result = step(&instances[actor], tick.tick, &ring);
    cj_enter(previous);
    return result ? result : (int)ring.write_pos;
}
