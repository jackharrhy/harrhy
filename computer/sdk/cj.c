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

enum { OPEN = 1, STAT, READ, WRITE, CHANGED, CLOSE, LIST, NEGOTIATE, READ_VERSION, WRITE_PART };
enum { HEADER = 20, BODY = FE_MAX_REQUEST - HEADER, FRAGMENT = BODY - 8 };

static int32_t submit(uint32_t op, CJ_Handle h, uint64_t arg, uint8_t *q,
                      uint32_t len, uint8_t *dst, uint32_t cap) {
    uint8_t dummy;
#if !defined(__wasm__)
    if (!current) return -3;
#endif
    if (!dst && cap) return -1;
    if (cap > FE_MAX_RESPONSE) return -7;
    fb_wr_u32(q, op);
    fb_wr_u32(q+4, h.slot);
    fb_wr_u32(q+8, h.gen);
    fb_wr_u32(q+12, (uint32_t)arg);
    fb_wr_u32(q+16, (uint32_t)(arg >> 32));
    int32_t n = fe_sys(current, FE_SYS_CJ, q, HEADER+len, cap ? dst : &dummy, cap ? cap : 1);
    if (n < -32) return n + 32;
    if (n == FE_ERR_OVERFLOW) return -7;
    if (n == FE_ERR_UNSUPPORTED) return -6;
    return n < 0 ? -1 : n;
}

static int32_t call(uint32_t op, CJ_Handle h, uint64_t arg, const uint8_t *src,
                    uint32_t len, uint8_t *dst, uint32_t cap) {
    uint8_t q[FE_MAX_REQUEST];
    if (len > BODY) return -7;
    if (len && !src) return -1;
    if (len) fb_mem_copy(q+HEADER, src, len);
    return submit(op, h, arg, q, len, dst, cap);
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
int32_t cj_read_version(CJ_Handle h, uint64_t off, uint8_t *dst, uint32_t cap) {
    if (cap < sizeof(CJ_Page)) return -7;
    return call(READ_VERSION, h, off, 0, 0, dst, cap);
}
int32_t cj_write(CJ_Handle h, uint64_t expected, const uint8_t *src, uint32_t len) {
    if (len <= BODY) return call(WRITE, h, expected, src, len, 0, 0);
    if (len > FE_MAX_RESPONSE) return -7;
    if (!src) return -1;
    uint8_t q[FE_MAX_REQUEST];
    fb_wr_u32(q+HEADER+4, len);
    for (uint32_t at = 0; at < len; at += FRAGMENT) {
        uint32_t n = len-at < FRAGMENT ? len-at : FRAGMENT;
        fb_wr_u32(q+HEADER, at);
        fb_mem_copy(q+HEADER+8, src+at, n);
        int32_t rc = submit(WRITE_PART, h, expected, q, 8+n, 0, 0);
        if (rc) return rc;
    }
    return 0;
}
int32_t cj_changed(CJ_Handle h) { return call(CHANGED, h, 0, 0, 0, 0, 0); }
void cj_close(CJ_Handle h) { (void)call(CLOSE, h, 0, 0, 0, 0, 0); }

/* Cache the lease, never the source bytes. A withdrawn input stays absent
   until a subsequent callback can acquire a fresh grant. */
int32_t cj_input(fe_host_h host, const char *path, CJ_Handle *reader, uint8_t *dst, uint32_t cap) {
    fe_host_h previous = cj_enter(host);
    if (!reader->gen) *reader = cj_open(path, CJ_Rights_Read);
    int32_t n = reader->gen ? cj_read_version(*reader, 0, dst, cap) : -2;
    if (n == -4) {
        cj_close(*reader);
        *reader = (CJ_Handle){0};
    }
    cj_enter(previous);
    return n;
}

/* A single producer may replace its output. An editor modifying anyone
   else's document needs the observed revision instead. */
int32_t cj_publish(fe_host_h host, const char *path, const uint8_t *src, uint32_t len) {
    fe_host_h previous = cj_enter(host);
    CJ_Handle writer = cj_open(path, CJ_Rights_Write);
    int32_t status = writer.gen ? cj_write(writer, 0, src, len) : -3;
    if (writer.gen) cj_close(writer);
    cj_enter(previous);
    return status;
}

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

int32_t cj_negotiate(CJ_Endpoint offer, CJ_Endpoint request, uint8_t *dst, uint32_t cap) {
    if (cap < sizeof(CJ_Stream_Profile)) return -1;
    CJ_Endpoint pair[] = {offer, request};
    return call(NEGOTIATE, (CJ_Handle){0}, 0, (const uint8_t *)pair,
                sizeof pair, dst, sizeof(CJ_Stream_Profile));
}
