#include "cj.h"

#if defined(__wasm__)
#define current ((fe_host_h)0)
fe_host_h cj_enter(fe_host_h host) { (void)host; return current; }
#else
static _Thread_local fe_host_h current;
fe_host_h cj_enter(fe_host_h host) {
    fe_host_h previous = current;
    current = host;
    return previous;
}
#endif

enum { OPEN = 1, STAT, READ, WRITE, CHANGED, CLOSE, LIST, NEGOTIATE };
enum { HEADER = 20, BODY = FE_MAX_REQUEST - HEADER };

static int32_t call(uint32_t op, CJ_Handle h, uint64_t arg, const uint8_t *src,
                    uint32_t len, uint8_t *dst, uint32_t cap) {
    uint8_t q[FE_MAX_REQUEST], dummy;
#if !defined(__wasm__)
    if (!current) return -3;
#endif
    if ((!src && len) || (!dst && cap)) return -1;
    if (len > BODY || cap > FE_MAX_RESPONSE) return -7;
    fb_wr_u32(q, op);
    fb_wr_u32(q+4, h.slot);
    fb_wr_u32(q+8, h.gen);
    fb_wr_u32(q+12, (uint32_t)arg);
    fb_wr_u32(q+16, (uint32_t)(arg >> 32));
    if (len) fb_mem_copy(q+HEADER, src, len);
    int32_t n = fe_sys(current, FE_SYS_CJ, q, HEADER+len, cap ? dst : &dummy, cap ? cap : 1);
    if (n < -32) return n + 32;
    if (n == FE_ERR_OVERFLOW) return -7;
    if (n == FE_ERR_UNSUPPORTED) return -6;
    return n < 0 ? -1 : n;
}

static int32_t named(uint32_t op, const char *path, CJ_Rights rights, uint8_t *dst, uint32_t cap) {
    if (!path) return -1;
    uint32_t n = 0;
    while (n <= BODY && path[n]) ++n;
    return call(op, (CJ_Handle){0}, rights, (const uint8_t *)path, n, dst, cap);
}

CJ_Handle cj_open(const char *path, CJ_Rights rights) {
    uint8_t h[8];
    if (named(OPEN, path, rights, h, 8) != 8) return (CJ_Handle){0};
    return (CJ_Handle){fb_rd_u32(h), fb_rd_u32(h+4)};
}
int32_t cj_list(const char *path, uint8_t *dst, uint32_t cap) {
    if (!cap) return -7;
    return named(LIST, path, 0, dst, cap);
}
int32_t cj_stat(CJ_Handle h, uint8_t *dst, uint32_t cap) {
    if (cap < 24) return -1;
    return call(STAT, h, 0, 0, 0, dst, 24);
}
int32_t cj_read(CJ_Handle h, uint64_t off, uint8_t *dst, uint32_t cap) {
    int32_t n = call(READ, h, off, 0, 0, dst, cap);
    return cap || n < 0 ? n : 0;
}
int32_t cj_write(CJ_Handle h, uint64_t expected, const uint8_t *src, uint32_t len) {
    return call(WRITE, h, expected, src, len, 0, 0);
}
int32_t cj_changed(CJ_Handle h) { return call(CHANGED, h, 0, 0, 0, 0, 0); }
void cj_close(CJ_Handle h) { (void)call(CLOSE, h, 0, 0, 0, 0, 0); }

/* Absent is a cold start. A denied, oversized or malformed checkpoint
   must never silently start a replacement with empty state. */
int32_t cj_load_checkpoint(fe_host_h host, uint8_t *dst, uint32_t size) {
    fe_host_h previous = cj_enter(host);
    uint8_t raw[8];
    int32_t n = named(OPEN, "/mnt/resume/state.fgs1", CJ_Rights_Read, raw, sizeof raw);
    if (n == 8) {
        CJ_Handle h = {fb_rd_u32(raw), fb_rd_u32(raw+4)};
        CJ_Stat s;
        n = -1;
        if (cj_stat(h, (uint8_t *)&s, sizeof s) == sizeof s && s.size == size &&
            size && size <= FE_MAX_RESPONSE && cj_read(h, 0, dst, size) == (int32_t)size)
            n = (int32_t)size;
        cj_close(h);
    } else n = n == -2 ? 0 : -1;
    cj_enter(previous);
    return n;
}

int32_t cj_negotiate(uint32_t kind, const uint8_t *offer, const uint8_t *accept, uint8_t *dst) {
    if (!offer || !accept) return -1;
    uint8_t request[32];
    fb_mem_copy(request, offer, 16);
    fb_mem_copy(request+16, accept, 16);
    return call(NEGOTIATE, (CJ_Handle){0}, kind, request, 32, dst, 16);
}
