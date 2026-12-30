#ifndef FB_ODIN_PROBE_WIRE_H
#define FB_ODIN_PROBE_WIRE_H
#include "fb_probe_wire.h"

typedef char assert_Packet_size[(sizeof(fb_probe_packet_t) == 20628) ? 1 : -1];
typedef char assert_Logic_size[(sizeof(fb_scope_l1_t) == 5808) ? 1 : -1];
typedef char assert_Scope_size[(sizeof(fb_scope_l3_t) == 5316) ? 1 : -1];

int fb_odin_packet(const fb_u8 *p, fb_u32 n, fb_probe_packet_t *out) {
    return fb_probe_decode(p, n, out);
}

int fb_odin_logic(const fb_u8 *p, fb_u32 n, fb_scope_l1_t *out) {
    return fb_scope_l1_decode(p, n, out);
}

int fb_odin_scope(const fb_u8 *p, fb_u32 n, fb_scope_l3_t *out) {
    return fb_scope_l3_decode(p, n, out);
}

#endif
