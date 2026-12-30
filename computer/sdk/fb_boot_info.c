#include "fb_boot_info.h"
#include "board/fb_abi.h"

static int boot_fields(const fb_boot_info_t *b) {
    fb_u32 i, j;
    if (!b->boot_epoch || b->cpu_isa < FB_CPU_WASM32 || b->cpu_isa > FB_CPU_X86_64 ||
        b->executable_abi < FB_EXEC_FBA1 || b->executable_abi > FB_EXEC_FE_NATIVE ||
        (b->executable_abi == FB_EXEC_FE_NATIVE &&
         (b->cpu_isa == FB_CPU_WASM32 || b->board_environment != FB_ENV_NATIVE_HOST ||
          b->transport != FB_TRANSPORT_IN_PROCESS)) ||
        b->board_environment < FB_ENV_BOARDSIM || b->board_environment > FB_ENV_WEBGPU_BROWSER ||
        b->transport < FB_TRANSPORT_FBA1 || b->transport > FB_TRANSPORT_WEBGPU ||
        b->fe_abi != b->caps.fe_abi || !b->dt_units_300 || b->dt_units_300 > 30U ||
        !b->usable_ram_bytes || !b->image_bytes ||
        (b->ident_presence_mask & (0xFFFF0000U | (1U << FB_JTAG_PORT)))) return 0;
    for (i = 0; i < FB_MAX_PORTS; ++i) {
        if (b->ident_presence_mask & (1U << i)) {
            if (b->ident[i][0] != FB_OP_IDENT || !b->ident[i][1]) return 0;
        } else {
            for (j = 0; j < FB_IDENT_REPLY_BYTES; ++j) if (b->ident[i][j]) return 0;
        }
    }
    return 1;
}

fb_i32 fb_boot_info_encode(const fb_boot_info_t *b, fb_u8 *p, fb_u32 cap) {
    if (!p || !b || !boot_fields(b)) return FE_ERR_INVALID;
    if (cap < FB_BOOT_BYTES) return FE_ERR_OVERFLOW;
    if (fe_host_caps_encode(&b->caps, p+128, 128) != 128) return FE_ERR_INVALID;
    fb_wr_u32(p, FB_BOOT_MAGIC);
    fb_wr_u32(p+4, FB_BOOT_VERSION);
    fb_wr_u32(p+8, FB_BOOT_BYTES);
    fb_wr_u32(p+12, b->boot_epoch);
    fb_wr_u32(p+16, b->cpu_isa);
    fb_wr_u32(p+20, b->executable_abi);
    fb_wr_u32(p+24, b->board_environment);
    fb_wr_u32(p+28, b->transport);
    fb_wr_u32(p+32, b->fe_abi);
    fb_wr_u32(p+36, b->dt_units_300);
    fb_wr_u32(p+40, b->usable_ram_bytes);
    fb_wr_u32(p+44, b->entry_id);
    fb_wr_u32(p+48, b->image_bytes);
    fb_wr_u32(p+52, b->image_crc32);
    fb_wr_u32(p+56, b->media_revision);
    fb_wr_u32(p+60, b->ident_presence_mask);
    fb_mem_copy(p+64, b->program_root_sha256, 32);
    fb_mem_copy(p+96, b->selected_entry_sha256, 32);
    fb_mem_copy(p+256, b->ident, sizeof(b->ident));
    return FB_BOOT_BYTES;
}

fb_i32 fb_boot_info_decode(const fb_u8 *p, fb_u32 n, fb_boot_info_t *out) {
    fb_boot_info_t b;
    if (!p || !out || n != FB_BOOT_BYTES || fb_rd_u32(p) != FB_BOOT_MAGIC ||
        fb_rd_u32(p+4) != FB_BOOT_VERSION || fb_rd_u32(p+8) != FB_BOOT_BYTES ||
        fe_host_caps_decode(p+128, 128, &b.caps)) return FE_ERR_INVALID;
    b.boot_epoch = fb_rd_u32(p+12);
    b.cpu_isa = fb_rd_u32(p+16);
    b.executable_abi = fb_rd_u32(p+20);
    b.board_environment = fb_rd_u32(p+24);
    b.transport = fb_rd_u32(p+28);
    b.fe_abi = fb_rd_u32(p+32);
    b.dt_units_300 = fb_rd_u32(p+36);
    b.usable_ram_bytes = fb_rd_u32(p+40);
    b.entry_id = fb_rd_u32(p+44);
    b.image_bytes = fb_rd_u32(p+48);
    b.image_crc32 = fb_rd_u32(p+52);
    b.media_revision = fb_rd_u32(p+56);
    b.ident_presence_mask = fb_rd_u32(p+60);
    fb_mem_copy(b.program_root_sha256, p+64, 32);
    fb_mem_copy(b.selected_entry_sha256, p+96, 32);
    fb_mem_copy(b.ident, p+256, sizeof(b.ident));
    if (!boot_fields(&b)) return FE_ERR_INVALID;
    *out = b;
    return FE_OK;
}

fb_i32 fb_boot_info_validate(const fb_u8 *p, fb_u32 n) {
    fb_boot_info_t b;
    return fb_boot_info_decode(p, n, &b);
}
