/* Link-only host for the freestanding ARM64 codecs. */
#include "fb_boot_info.h"

fb_i32 fe_sys(fe_host_h h, fb_u32 op, const fb_u8 *in, fb_u32 n, fb_u8 *out, fb_u32 cap) {
    (void)h; (void)op; (void)in; (void)n; (void)out; (void)cap;
    return FE_ERR_UNSUPPORTED;
}

__UINT64_TYPE__ efi_main(void *image, void *table) {
    fb_boot_info_t boot = {0};
    fe_tick_in_t tick = {0};
    fb_u8 data[FB_BOOT_BYTES];
    (void)image; (void)table;
    return fb_boot_info_encode(&boot, data, sizeof data) != 0 ||
           fe_tick_encode(data, sizeof data, &tick) != 0;
}
