/* Streaming and single-shot SHA-256 (strict ISO C89, zero libc, zero long long). */
#ifndef FB_IMAGE_SHA_H
#define FB_IMAGE_SHA_H
#include "fb_bytes.h"

#define FB_SHA256_ROR(x, n) (((x) >> (n)) | ((x) << (32U - (n))))
#define FB_IMAGE_SHA_MAX (36U << 20)

typedef struct {
    fb_u32 state[8];
    fb_u32 total_lo;
    fb_u32 total_hi;
    fb_u32 buf_len;
    fb_u8  buf[64];
} fb_sha256_ctx_t;

FB_C_LOCAL void fb_sha256_block(fb_sha256_ctx_t *ctx, const fb_u8 *blk) {
    static const fb_u32 k[64] = {
        0x428a2f98U, 0x71374491U, 0xb5c0fbcfU, 0xe9b5dba5U, 0x3956c25bU, 0x59f111f1U, 0x923f82a4U,
        0xab1c5ed5U, 0xd807aa98U, 0x12835b01U, 0x243185beU, 0x550c7dc3U, 0x72be5d74U, 0x80deb1feU,
        0x9bdc06a7U, 0xc19bf174U, 0xe49b69c1U, 0xefbe4786U, 0x0fc19dc6U, 0x240ca1ccU, 0x2de92c6fU,
        0x4a7484aaU, 0x5cb0a9dcU, 0x76f988daU, 0x983e5152U, 0xa831c66dU, 0xb00327c8U, 0xbf597fc7U,
        0xc6e00bf3U, 0xd5a79147U, 0x06ca6351U, 0x14292967U, 0x27b70a85U, 0x2e1b2138U, 0x4d2c6dfcU,
        0x53380d13U, 0x650a7354U, 0x766a0abbU, 0x81c2c92eU, 0x92722c85U, 0xa2bfe8a1U, 0xa81a664bU,
        0xc24b8b70U, 0xc76c51a3U, 0xd192e819U, 0xd6990624U, 0xf40e3585U, 0x106aa070U, 0x19a4c116U,
        0x1e376c08U, 0x2748774cU, 0x34b0bcb5U, 0x391c0cb3U, 0x4ed8aa4aU, 0x5b9cca4fU, 0x682e6ff3U,
        0x748f82eeU, 0x78a5636fU, 0x84c87814U, 0x8cc70208U, 0x90befffaU, 0xa4506cebU, 0xbef9a3f7U,
        0xc67178f2U
    };
    fb_u32 w[64], a, b, c, d, e, f, g, h, i, x, y, t, u;
    for (i = 0U; i < 16U; ++i) {
        w[i] = ((fb_u32)blk[4U * i] << 24)
             | ((fb_u32)blk[4U * i + 1U] << 16)
             | ((fb_u32)blk[4U * i + 2U] << 8)
             | (fb_u32)blk[4U * i + 3U];
    }
    for (i = 16U; i < 64U; ++i) {
        x = w[i - 15U];
        y = w[i - 2U];
        w[i] = w[i - 16U]
             + (FB_SHA256_ROR(x, 7U) ^ FB_SHA256_ROR(x, 18U) ^ (x >> 3U))
             + w[i - 7U]
             + (FB_SHA256_ROR(y, 17U) ^ FB_SHA256_ROR(y, 19U) ^ (y >> 10U));
    }
    a = ctx->state[0];
    b = ctx->state[1];
    c = ctx->state[2];
    d = ctx->state[3];
    e = ctx->state[4];
    f = ctx->state[5];
    g = ctx->state[6];
    h = ctx->state[7];
    for (i = 0U; i < 64U; ++i) {
        t = h + (FB_SHA256_ROR(e, 6U) ^ FB_SHA256_ROR(e, 11U) ^ FB_SHA256_ROR(e, 25U))
            + ((e & f) ^ (~e & g)) + k[i] + w[i];
        u = (FB_SHA256_ROR(a, 2U) ^ FB_SHA256_ROR(a, 13U) ^ FB_SHA256_ROR(a, 22U))
            + ((a & b) ^ (a & c) ^ (b & c));
        h = g;
        g = f;
        f = e;
        e = d + t;
        d = c;
        c = b;
        b = a;
        a = t + u;
    }
    ctx->state[0] += a;
    ctx->state[1] += b;
    ctx->state[2] += c;
    ctx->state[3] += d;
    ctx->state[4] += e;
    ctx->state[5] += f;
    ctx->state[6] += g;
    ctx->state[7] += h;
}

FB_C_LOCAL void fb_sha256_init(fb_sha256_ctx_t *ctx) {
    ctx->state[0] = 0x6a09e667U;
    ctx->state[1] = 0xbb67ae85U;
    ctx->state[2] = 0x3c6ef372U;
    ctx->state[3] = 0xa54ff53aU;
    ctx->state[4] = 0x510e527fU;
    ctx->state[5] = 0x9b05688cU;
    ctx->state[6] = 0x1f83d9abU;
    ctx->state[7] = 0x5be0cd19U;
    ctx->total_lo = 0U;
    ctx->total_hi = 0U;
    ctx->buf_len = 0U;
}

FB_C_LOCAL void fb_sha256_update(fb_sha256_ctx_t *ctx, const fb_u8 *data, fb_u32 len) {
    fb_u32 off = 0U;
    fb_u32 next_lo = ctx->total_lo + len;
    if (next_lo < ctx->total_lo) {
        ctx->total_hi += 1U;
    }
    ctx->total_lo = next_lo;
    if (ctx->buf_len > 0U) {
        fb_u32 need = 64U - ctx->buf_len;
        fb_u32 take = len < need ? len : need;
        fb_mem_copy(ctx->buf + ctx->buf_len, data, take);
        ctx->buf_len += take;
        off += take;
        if (ctx->buf_len == 64U) {
            fb_sha256_block(ctx, ctx->buf);
            ctx->buf_len = 0U;
        }
    }
    while (len - off >= 64U) {
        fb_sha256_block(ctx, data + off);
        off += 64U;
    }
    if (off < len) {
        fb_u32 rem = len - off;
        fb_mem_copy(ctx->buf, data + off, rem);
        ctx->buf_len = rem;
    }
}

FB_C_LOCAL void fb_sha256_final(const fb_sha256_ctx_t *src, fb_u8 out[32]) {
    fb_sha256_ctx_t ctx = *src;
    fb_u32 bits_lo = ctx.total_lo << 3U;
    fb_u32 bits_hi = (ctx.total_hi << 3U) | (ctx.total_lo >> 29U);
    fb_u32 i;
    ctx.buf[ctx.buf_len++] = 0x80U;
    if (ctx.buf_len > 56U) {
        fb_mem_zero(ctx.buf + ctx.buf_len, 64U - ctx.buf_len);
        fb_sha256_block(&ctx, ctx.buf);
        ctx.buf_len = 0U;
    }
    fb_mem_zero(ctx.buf + ctx.buf_len, 56U - ctx.buf_len);
    ctx.buf[56] = (fb_u8)(bits_hi >> 24U);
    ctx.buf[57] = (fb_u8)(bits_hi >> 16U);
    ctx.buf[58] = (fb_u8)(bits_hi >> 8U);
    ctx.buf[59] = (fb_u8)bits_hi;
    ctx.buf[60] = (fb_u8)(bits_lo >> 24U);
    ctx.buf[61] = (fb_u8)(bits_lo >> 16U);
    ctx.buf[62] = (fb_u8)(bits_lo >> 8U);
    ctx.buf[63] = (fb_u8)bits_lo;
    fb_sha256_block(&ctx, ctx.buf);
    for (i = 0U; i < 32U; ++i) {
        out[i] = (fb_u8)(ctx.state[i / 4U] >> (24U - 8U * (i % 4U)));
    }
}

FB_C_LOCAL int fb_sha256_matches(const fb_sha256_ctx_t *ctx, const fb_u8 *digest) {
    fb_u8 got[32];
    fb_u32 i;
    fb_u8 diff = 0U;
    fb_sha256_final(ctx, got);
    for (i = 0U; i < 32U; ++i) {
        diff |= (fb_u8)(got[i] ^ digest[i]);
    }
    return diff == 0U;
}

FB_C_LOCAL int image_matches(const fb_u8 *data, fb_u32 len, const fb_u8 *digest) {
    fb_sha256_ctx_t ctx;
    if (len > FB_IMAGE_SHA_MAX) {
        return 0;
    }
    fb_sha256_init(&ctx);
    fb_sha256_update(&ctx, data, len);
    return fb_sha256_matches(&ctx, digest);
}

#undef FB_SHA256_ROR
#endif
