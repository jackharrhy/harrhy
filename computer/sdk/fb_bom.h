/* FBM1 declares requirements only. All wire words are little endian. */
#ifndef FB_BOM_H
#define FB_BOM_H
#include "fe_posix.h"

#define FB_BOM_MAGIC 0x314D4246U
#define FB_BOM_SCHEMA 1U
#define FB_BOM_BYTES 144U
#define FB_BOM_ALIGN 16U

typedef struct {
    fb_u32 magic, schema;
    fb_u32 min_ram_kib, pref_ram_kib;
    fb_u32 min_tx_kib, pref_tx_kib;
    fb_u32 min_init_mfuel, pref_init_mfuel;
    fb_u32 min_tick_mfuel, pref_tick_mfuel;
    fb_u32 min_syscalls, pref_syscalls;
    fb_u32 min_instances, pref_instances;
    fb_u32 min_commands, pref_commands;
    fb_u32 min_live_instance_kib, pref_live_instance_kib;
    fb_u32 min_live_asset_kib, pref_live_asset_kib;
    fb_u32 min_file_kib, pref_file_kib;
    fb_u32 min_init_io_kib, pref_init_io_kib;
    fb_u32 req_feature_bits, pref_feature_bits;
    fb_u32 req_device_bits, req_world_query_mask;
    fb_u32 req_layout_mask, req_coproc_bits;
    fb_u32 min_dt_units_300, max_dt_units_300;
    fb_u32 reserved[4];
} fb_bom_t __attribute__((aligned(16)));
typedef char fb_assert_bom[(sizeof(fb_bom_t) == FB_BOM_BYTES) ? 1 : -1];

fb_i32 fb_bom_validate(const fb_bom_t *);
fb_i32 fb_bom_encode(const fb_bom_t *, fb_u8 *, fb_u32);
fb_i32 fb_bom_decode(const fb_u8 *, fb_u32, fb_bom_t *);
#endif
