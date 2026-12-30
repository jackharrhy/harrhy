/*
 * fb_catalog.h - Strict ISO C89 Binary Namespace Indexes (RFD 0022)
 *
 * Compact fixed-record binary readers/writers for:
 *   - /mnt/docs/sys/carts.fgs1   ("FBC1": dynamically discovered fb_data carts)
 *   - /mnt/docs/sys/devices.fgs1 ("FBD1": local + connected Plan 9 CPU nodes)
 *
 * Mounted under sys/ so RFD 0021 (L5c) keeps carts/ and info/ strictly pinned
 * to a cartridge's own embedded fb_data provenance container.
 *
 * Strict ISO C89 (-std=c89 -pedantic -Wall -Wextra -Werror), zero heap, zero libc.
 */
#ifndef FB_CATALOG_H
#define FB_CATALOG_H

#include "fb_bytes.h"

#define FB_CART_INDEX_MAGIC    0x31434246U /* "FBC1" */
#define FB_CART_INDEX_VERSION  1U
#define FB_CART_INDEX_MAX      64U
#define FB_CART_HDR_BYTES      16U
#define FB_CART_REC_BYTES      128U

#define FB_DEV_INDEX_MAGIC     0x31444246U /* "FBD1" */
#define FB_DEV_INDEX_VERSION   1U
#define FB_DEV_INDEX_MAX       16U
#define FB_DEV_HDR_BYTES       16U
#define FB_DEV_REC_BYTES       64U

#define FB_DEV_CAP_LOCAL       1U
#define FB_DEV_CAP_WASM_EXEC   2U
#define FB_DEV_CAP_NATIVE_APPS 4U
#define FB_DEV_CAP_VIDEO       8U

typedef struct {
    fb_u32 app_idx;
    fb_u32 category;
    fb_u32 default_w;
    fb_u32 default_h;
    fb_u32 flags;
    fb_u32 cart_bytes;
    char   id[24];
    char   title[32];
    char   summary[48];
} fb_cart_rec_t;

typedef struct {
    fb_u32 exec_id;
    fb_u32 caps;
    fb_u32 eligible_lo;
    fb_u32 eligible_hi;
    char   id[16];
    char   label[32];
} fb_dev_rec_t;

FB_C_LOCAL void fb_cat_copy_str(char *dst, fb_u32 cap, const fb_u8 *src) {
    fb_u32 i;
    int nul = 0;
    for (i = 0U; i < cap; ++i) {
        unsigned char c = src[i];
        if (c == 0U) nul = 1;
        dst[i] = (!nul && c >= 0x20U && c <= 0x7EU) ? (char)c : '\0';
    }
    dst[cap - 1U] = '\0';
}

FB_C_LOCAL fb_u32 fb_cart_index_decode(
    const fb_u8 *buf,
    fb_u32 len,
    fb_cart_rec_t *out,
    fb_u32 out_cap
) {
    fb_u32 count, i;
    if (!buf || !out || len < FB_CART_HDR_BYTES) return 0U;
    if (fb_rd_u32(buf + 0U) != FB_CART_INDEX_MAGIC) return 0U;
    if (fb_rd_u32(buf + 4U) != FB_CART_INDEX_VERSION) return 0U;
    if (fb_rd_u32(buf + 12U) != 0U) return 0U;
    count = fb_rd_u32(buf + 8U);
    if (count > FB_CART_INDEX_MAX) return 0U;
    if (FB_CART_HDR_BYTES + count * FB_CART_REC_BYTES != len) return 0U;
    if (count > out_cap) count = out_cap;
    for (i = 0U; i < count; ++i) {
        const fb_u8 *p = buf + FB_CART_HDR_BYTES + i * FB_CART_REC_BYTES;
        out[i].app_idx    = fb_rd_u32(p + 0U);
        out[i].category   = fb_rd_u32(p + 4U);
        out[i].default_w  = fb_rd_u32(p + 8U);
        out[i].default_h  = fb_rd_u32(p + 12U);
        out[i].flags      = fb_rd_u32(p + 16U);
        out[i].cart_bytes = fb_rd_u32(p + 20U);
        fb_cat_copy_str(out[i].id, 24U, p + 24U);
        fb_cat_copy_str(out[i].title, 32U, p + 48U);
        fb_cat_copy_str(out[i].summary, 48U, p + 80U);
    }
    return count;
}

FB_C_LOCAL fb_u32 fb_dev_index_decode(
    const fb_u8 *buf,
    fb_u32 len,
    fb_dev_rec_t *out,
    fb_u32 out_cap
) {
    fb_u32 count, i;
    if (!buf || !out || len < FB_DEV_HDR_BYTES) return 0U;
    if (fb_rd_u32(buf + 0U) != FB_DEV_INDEX_MAGIC) return 0U;
    if (fb_rd_u32(buf + 4U) != FB_DEV_INDEX_VERSION) return 0U;
    if (fb_rd_u32(buf + 12U) != 0U) return 0U;
    count = fb_rd_u32(buf + 8U);
    if (count > FB_DEV_INDEX_MAX) return 0U;
    if (FB_DEV_HDR_BYTES + count * FB_DEV_REC_BYTES != len) return 0U;
    if (count > out_cap) count = out_cap;
    for (i = 0U; i < count; ++i) {
        const fb_u8 *p = buf + FB_DEV_HDR_BYTES + i * FB_DEV_REC_BYTES;
        out[i].exec_id     = fb_rd_u32(p + 0U);
        out[i].caps        = fb_rd_u32(p + 4U);
        out[i].eligible_lo = fb_rd_u32(p + 8U);
        out[i].eligible_hi = fb_rd_u32(p + 12U);
        fb_cat_copy_str(out[i].id, 16U, p + 16U);
        fb_cat_copy_str(out[i].label, 32U, p + 32U);
    }
    return count;
}

FB_C_LOCAL int fb_dev_can_run(const fb_dev_rec_t *dev, fb_u32 app_idx) {
    if (!dev || app_idx >= 64U) return 0;
    if (app_idx < 32U) return ((dev->eligible_lo >> app_idx) & 1U) != 0U;
    return ((dev->eligible_hi >> (app_idx - 32U)) & 1U) != 0U;
}

#endif /* FB_CATALOG_H */
