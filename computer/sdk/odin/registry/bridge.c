/* The inline helpers and parser arena stay on the codec side of the ABI. */
#include "fb_registry.h"

int fb_odin_read_registry(const fb_u8 *src, fb_u32 n, fb_reg_flat_t *out) {
    return fb_reg_decode_fbr1(src, n, out);
}

int fb_odin_read_source(const char *src, fb_u32 n, fb_u8 *work, fb_u32 cap, fb_reg_doc_t *out) {
    fb_arena_t arena;
    fb_kv_err_t err;
    fb_arena_init(&arena, work, cap);
    return fb_reg_parse_kv3(src, n, &arena, out, &err);
}

int fb_odin_valid_host(const char *host, fb_u32 n) {
    return fb_reg_valid_dns_host(host, n);
}
