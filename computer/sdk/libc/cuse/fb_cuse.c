/*
 * fb_cuse.c - Opt-in live CUSE byte-stream helpers, /rom archive lookup, and FILE* adapter
 */
#include "fb_cuse.h"
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include "../../board/gen/fb_l2_flash.h"

static void wr_u16(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xFFU);
    p[1] = (uint8_t)((v >> 8U) & 0xFFU);
}

static void wr_u32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xFFU);
    p[1] = (uint8_t)((v >> 8U) & 0xFFU);
    p[2] = (uint8_t)((v >> 16U) & 0xFFU);
    p[3] = (uint8_t)((v >> 24U) & 0xFFU);
}

static uint32_t rd_u32(const uint8_t *p) {
    return (uint32_t)p[0]
        | ((uint32_t)p[1] << 8U)
        | ((uint32_t)p[2] << 16U)
        | ((uint32_t)p[3] << 24U);
}

void fb_cuse_init(fb_cuse_t *d, uint16_t port, fb_cuse_tx_fn tx_fn) {
    memset(d, 0, sizeof(*d));
    d->port = port;
    d->tx_fn = tx_fn;
    d->next_tag = 1U;
}

int fb_cuse_send_info(fb_cuse_t *d) {
    uint8_t req[1];
    if (d->tx_fn == (fb_cuse_tx_fn)0) return 0;
    req[0] = (uint8_t)FB_FLASH_OP_INFO;
    return d->tx_fn(d->port, req, 1U);
}

int fb_cuse_send_read(fb_cuse_t *d, uint16_t max_bytes, uint8_t nonblock) {
    uint8_t req[FB_FLASH_READ_REQ_BYTES];
    if (d->tx_fn == (fb_cuse_tx_fn)0) return 0;
    req[0] = (uint8_t)FB_FLASH_OP_READ;
    req[1] = nonblock ? (uint8_t)FB_FLASH_FLAG_NONBLOCK : 0U;
    wr_u16(req + 2U, d->next_tag++);
    wr_u32(req + 4U, 0U);
    wr_u16(req + 8U, max_bytes);
    return d->tx_fn(d->port, req, FB_FLASH_READ_REQ_BYTES);
}

int fb_cuse_send_write(fb_cuse_t *d, const uint8_t *data, uint16_t len) {
    uint8_t pkt[8U + 1024U];
    if (d->tx_fn == (fb_cuse_tx_fn)0) return 0;
    if (len > 1024U) len = 1024U;
    pkt[0] = (uint8_t)FB_FLASH_OP_WRITE;
    pkt[1] = 0U;
    wr_u16(pkt + 2U, d->next_tag++);
    wr_u32(pkt + 4U, 0U);
    if (len > 0U && data != (const uint8_t *)0) {
        memcpy(pkt + 8U, data, len);
    }
    return d->tx_fn(d->port, pkt, 8U + (uint32_t)len);
}

int fb_cuse_send_ioctl(fb_cuse_t *d, uint32_t cmd, const uint8_t *arg, uint16_t arg_len) {
    uint8_t pkt[8U + 256U];
    if (d->tx_fn == (fb_cuse_tx_fn)0) return 0;
    if (arg_len > 256U) arg_len = 256U;
    pkt[0] = (uint8_t)FB_FLASH_OP_IOCTL;
    pkt[1] = 0U;
    wr_u16(pkt + 2U, d->next_tag++);
    wr_u32(pkt + 4U, cmd);
    if (arg_len > 0U && arg != (const uint8_t *)0) {
        memcpy(pkt + 8U, arg, arg_len);
    }
    return d->tx_fn(d->port, pkt, 8U + (uint32_t)arg_len);
}

int fb_cuse_send_status(fb_cuse_t *d) {
    uint8_t req[1];
    if (d->tx_fn == (fb_cuse_tx_fn)0) return 0;
    req[0] = (uint8_t)FB_FLASH_OP_STATUS;
    return d->tx_fn(d->port, req, 1U);
}

/* Zero-copy /rom archive lookup.
 * Supports:
 *   - Raw entire ROM via "/rom"
 *   - CRN9 flat archive: "CRN9"[count:u32_le] followed by count * [name_len:u16, data_off:u32, data_len:u32, name...]
 */
int fb_rom_find(
    const uint8_t *rom_base,
    size_t rom_len,
    const char *path,
    const uint8_t **out_ptr,
    size_t *out_len
) {
    if (rom_base == (const uint8_t *)0 || rom_len == 0U || path == (const char *)0) return -1;
    if (strcmp(path, "/rom") == 0 || strcmp(path, "rom") == 0) {
        *out_ptr = rom_base;
        *out_len = rom_len;
        return 0;
    }
    if (strncmp(path, "/rom/", 5U) == 0) {
        path += 5U;
    }
    if (rom_len >= 8U && memcmp(rom_base, "CRN9", 4U) == 0) {
        uint32_t count = rd_u32(rom_base + 4U);
        size_t pos = 8U;
        uint32_t i;
        size_t target_len = strlen(path);
        for (i = 0U; i < count && pos + 10U <= rom_len; ++i) {
            uint16_t nlen = (uint16_t)(rom_base[pos] | ((uint16_t)rom_base[pos + 1U] << 8U));
            uint32_t doff = rd_u32(rom_base + pos + 2U);
            uint32_t dlen = rd_u32(rom_base + pos + 6U);
            pos += 10U;
            if (pos + nlen > rom_len) break;
            if ((size_t)nlen == target_len && memcmp(rom_base + pos, path, target_len) == 0) {
                if ((size_t)doff <= rom_len && (size_t)dlen <= rom_len - (size_t)doff) {
                    *out_ptr = rom_base + doff;
                    *out_len = (size_t)dlen;
                    return 0;
                }
                return -1;
            }
            pos += nlen;
        }
    }
    return -1;
}

/* --- Opt-in FILE* stdio hook for /rom and /flash --- */

static const uint8_t    *g_stdio_rom_base = (const uint8_t *)0;
static size_t            g_stdio_rom_len  = 0U;
static fb_flash_cache_t *g_stdio_flash    = (fb_flash_cache_t *)0;

typedef struct {
    fb_flash_cache_t *cache;
    uint32_t          pos;
    int               writable;
} flash_file_ctx_t;

static size_t flash_f_read(void *vctx, void *dst, size_t n) {
    flash_file_ctx_t *ctx = (flash_file_ctx_t *)vctx;
    uint32_t avail = ctx->cache->flash_cap > ctx->pos ? (ctx->cache->flash_cap - ctx->pos) : 0U;
    uint32_t take = n < (size_t)avail ? (uint32_t)n : avail;
    if (take > 0U && fb_flash_cache_read(ctx->cache, ctx->pos, dst, take) == 0) {
        ctx->pos += take;
        return (size_t)take;
    }
    return 0U;
}

static size_t flash_f_write(void *vctx, const void *src, size_t n) {
    flash_file_ctx_t *ctx = (flash_file_ctx_t *)vctx;
    uint32_t avail;
    uint32_t take;
    if (!ctx->writable) return 0U;
    avail = ctx->cache->flash_cap > ctx->pos ? (ctx->cache->flash_cap - ctx->pos) : 0U;
    take = n < (size_t)avail ? (uint32_t)n : avail;
    if (take > 0U && fb_flash_cache_write(ctx->cache, ctx->pos, src, take) == 0) {
        ctx->pos += take;
        return (size_t)take;
    }
    return 0U;
}

static int flash_f_seek(void *vctx, long off, int whence) {
    flash_file_ctx_t *ctx = (flash_file_ctx_t *)vctx;
    long base = (whence == SEEK_SET) ? 0L : (whence == SEEK_CUR ? (long)ctx->pos : (long)ctx->cache->flash_cap);
    long target = base + off;
    if (target < 0L || (uint32_t)target > ctx->cache->flash_cap) {
        errno = EINVAL;
        return -1;
    }
    ctx->pos = (uint32_t)target;
    return 0;
}

static long flash_f_tell(void *vctx) {
    flash_file_ctx_t *ctx = (flash_file_ctx_t *)vctx;
    return (long)ctx->pos;
}

static int flash_f_flush(void *vctx) {
    flash_file_ctx_t *ctx = (flash_file_ctx_t *)vctx;
    if (ctx->writable && ctx->cache->dirty_count > 0U && fb_flash_cache_is_ready(ctx->cache)) {
        fb_flash_cache_sync_begin(ctx->cache, 1);
    }
    return 0;
}

static int flash_f_close(void *vctx) {
    flash_f_flush(vctx);
    free(vctx);
    return 0;
}

static const fb_file_ops_t g_flash_file_ops = {
    flash_f_read,
    flash_f_write,
    flash_f_seek,
    flash_f_tell,
    flash_f_flush,
    flash_f_close
};

static FILE *cuse_fopen_hook(const char *path, const char *mode) {
    if (path == (const char *)0) { errno = EINVAL; return (FILE *)0; }

    if (strncmp(path, "/rom", 4U) == 0) {
        const uint8_t *ptr = (const uint8_t *)0;
        size_t len = 0U;
        if (fb_rom_find(g_stdio_rom_base, g_stdio_rom_len, path, &ptr, &len) == 0) {
            return fmemopen((void *)ptr, len, "rb");
        }
        errno = ENOENT;
        return (FILE *)0;
    }

    if (strcmp(path, "/flash") == 0 && g_stdio_flash != (fb_flash_cache_t *)0) {
        flash_file_ctx_t *ctx = (flash_file_ctx_t *)calloc(1U, sizeof(flash_file_ctx_t));
        if (ctx == (flash_file_ctx_t *)0) { errno = ENOMEM; return (FILE *)0; }
        ctx->cache = g_stdio_flash;
        ctx->pos = 0U;
        ctx->writable = (mode != (const char *)0 && (strchr(mode, 'w') || strchr(mode, 'a') || strchr(mode, '+')));
        return fb_file_open_custom(&g_flash_file_ops, ctx);
    }

    errno = ENOENT;
    return (FILE *)0;
}

void fb_cuse_install_stdio(
    const uint8_t *rom_base,
    size_t rom_len,
    fb_flash_cache_t *flash_cache
) {
    g_stdio_rom_base = rom_base;
    g_stdio_rom_len = rom_len;
    g_stdio_flash = flash_cache;
    fb_libc_set_fopen_hook(cuse_fopen_hook);
}
