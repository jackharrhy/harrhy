#ifndef FB_CUSE_H
#define FB_CUSE_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include "fb_flash_cache.h"

/* Live uncached CUSE client for FB-STD-006 character streams (CAP_SEEK == 0). */
typedef struct {
    uint16_t      port;
    uint16_t      caps;
    uint16_t      next_tag;
    uint32_t      rx_avail;
    uint32_t      tx_free;
    fb_cuse_tx_fn tx_fn;
} fb_cuse_t;

void fb_cuse_init(fb_cuse_t *d, uint16_t port, fb_cuse_tx_fn tx_fn);
int  fb_cuse_send_info(fb_cuse_t *d);
int  fb_cuse_send_read(fb_cuse_t *d, uint16_t max_bytes, uint8_t nonblock);
int  fb_cuse_send_write(fb_cuse_t *d, const uint8_t *data, uint16_t len);
int  fb_cuse_send_ioctl(fb_cuse_t *d, uint32_t cmd, const uint8_t *arg, uint16_t arg_len);
int  fb_cuse_send_status(fb_cuse_t *d);

/* Zero-copy /rom archive lookup (handles raw single blob "/rom" and CRN9 flat archives). */
int fb_rom_find(
    const uint8_t *rom_base,
    size_t rom_len,
    const char *path,
    const uint8_t **out_ptr,
    size_t *out_len
);

/* Opt-in stdio fopen() bridge for "/rom" / "/rom/<entry>" and "/flash". */
void fb_cuse_install_stdio(
    const uint8_t *rom_base,
    size_t rom_len,
    fb_flash_cache_t *flash_cache
);

#endif /* FB_CUSE_H */
