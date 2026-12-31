/* Describe the guest's actual FE contract, including the mixer cadence.
 * All host-specific decisions stay in admission and scheduling. */
#include "fb_bom.h"
#include <stdio.h>

int main(void) {
    fb_bom_t b = {0};
    fb_u8 wire[FB_BOM_BYTES];
    b.magic = FB_BOM_MAGIC;
    b.schema = FB_BOM_SCHEMA;
    /* The module initial pages cover the stack, ring and static data. */
    b.min_ram_kib = 64;
    b.pref_ram_kib = FE_PREFER_HOST_KIB;
    b.min_tx_kib = b.pref_tx_kib = 4096;
    b.min_init_mfuel = b.pref_init_mfuel = 512;
    b.min_tick_mfuel = 512;
    b.pref_tick_mfuel = 2048;
    b.min_syscalls = 1024;
    b.pref_syscalls = 2048;
    b.min_commands = 512;
    b.pref_commands = FE_MAX_COMMANDS;
    /* A 2048-square base image is 16 MiB. Ask for addressable storage.
     * The display decides which images to keep physically resident. */
    b.min_live_asset_kib = (2048U * 2048U * 4U) / 1024U;
    b.pref_live_asset_kib = FE_PREFER_HOST_KIB;
    b.min_file_kib = 8192;
    b.pref_file_kib = 16384;
    b.min_init_io_kib = 8192;
    b.pref_init_io_kib = 32768;
    b.req_feature_bits = b.pref_feature_bits =
        FE_FEATURE_RX_RING | (1U << (FE_CMD_DRAW_DYNAMIC_TRIS - 1)) |
        (1U << (FE_CMD_SET_UI_PROP - 1)) | (1U << (FE_CMD_TEX_UPLOAD_RGBA8 - 1)) |
        (1U << (FE_CMD_AUDIO_PCM_PUSH - 1));
    b.req_coproc_bits = FE_COPROC_CLIP_TRIS;
    b.req_device_bits = FE_DEVICE_GPU | FE_DEVICE_DISPLAY | FE_DEVICE_AUDIO | FE_DEVICE_INPUT;
    b.min_dt_units_300 = b.max_dt_units_300 = FE_TIME_STEP_60HZ;
    if (fb_bom_encode(&b, wire, sizeof(wire)) != FB_BOM_BYTES)
        return 1;
    return fwrite(wire, 1, sizeof(wire), stdout) != sizeof(wire);
}
