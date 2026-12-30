#include "fb_bom.h"

/* Bound both endpoints in the common 32-bit unit domain before scaling. */
#define PAIR(field, scale) (b->min_##field <= b->pref_##field && \
                            b->pref_##field <= 0xffffffffU / (scale))

fb_i32 fb_bom_validate(const fb_bom_t *b) {
    if (!b || b->magic != FB_BOM_MAGIC || b->schema != FB_BOM_SCHEMA ||
        !b->min_ram_kib || !b->min_tx_kib || !b->min_init_mfuel ||
        !b->min_tick_mfuel || !b->min_syscalls || !b->min_commands ||
        !PAIR(ram_kib,1024U) || !PAIR(tx_kib,1024U) ||
        !PAIR(init_mfuel,1000000U) || !PAIR(tick_mfuel,1000000U) ||
        b->min_syscalls > b->pref_syscalls || b->min_instances > b->pref_instances ||
        b->min_commands > b->pref_commands || !PAIR(live_instance_kib,1024U) ||
        !PAIR(live_asset_kib,1024U) || !PAIR(file_kib,1024U) || !PAIR(init_io_kib,1024U) ||
        (b->req_feature_bits & ~b->pref_feature_bits) ||
        (b->pref_feature_bits & ~FE_FEATURE_KNOWN) || (b->req_device_bits & ~FE_DEVICE_ALL) ||
        (b->req_world_query_mask & ~FE_WORLD_ALL) || (b->req_layout_mask & ~FE_LAYOUT_ALL) ||
        (b->req_coproc_bits & ~FE_COPROC_ALL) ||
        !b->min_dt_units_300 || b->min_dt_units_300 > b->max_dt_units_300 ||
        b->max_dt_units_300 > 30U || b->reserved[0] || b->reserved[1] ||
        b->reserved[2] || b->reserved[3]) return FE_ERR_INVALID;
    return FE_OK;
}

fb_i32 fb_bom_encode(const fb_bom_t *b, fb_u8 *p, fb_u32 n) {
    fb_u32 i, word;
    if (!p || n != FB_BOM_BYTES || fb_bom_validate(b)) return FE_ERR_INVALID;
    for (i = 0; i < n; i += 4) {
        fb_mem_copy(&word, (const fb_u8 *)b+i, 4);
        fb_wr_u32(p+i, word);
    }
    return FB_BOM_BYTES;
}

fb_i32 fb_bom_decode(const fb_u8 *p, fb_u32 n, fb_bom_t *out) {
    fb_bom_t b;
    fb_u32 i, word;
    if (!p || !out || n != FB_BOM_BYTES) return FE_ERR_INVALID;
    for (i = 0; i < n; i += 4) {
        word = fb_rd_u32(p+i);
        fb_mem_copy((fb_u8 *)&b+i, &word, 4);
    }
    if (fb_bom_validate(&b)) return FE_ERR_INVALID;
    *out = b;
    return FE_OK;
}
