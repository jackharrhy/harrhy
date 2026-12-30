#ifndef FB_FLASH_CACHE_H
#define FB_FLASH_CACHE_H

#include <stddef.h>
#include <stdint.h>

#define FB_FCACHE_PAGE_BYTES 4096U
#define FB_FCACHE_MAX_PAGES  1024U /* up to 4 MiB SRAM write-back window */
#define FB_FCACHE_WORDS      (FB_FCACHE_MAX_PAGES / 32U)

typedef int (*fb_cuse_tx_fn)(uint16_t port, const uint8_t *pkt, uint32_t len);

enum {
    FB_FCACHE_ST_IDLE = 0,
    FB_FCACHE_ST_INFO = 1,
    FB_FCACHE_ST_BOOT_READ = 2,
    FB_FCACHE_ST_READY = 3,
    FB_FCACHE_ST_FLUSH_WR = 4,
    FB_FCACHE_ST_FLUSH_SYNC = 5,
    FB_FCACHE_ST_FAULT = 6
};

typedef struct {
    uint16_t      port;
    uint8_t       state;
    uint8_t       verify_crc;
    uint8_t      *buf;
    uint32_t      buf_cap;
    uint32_t      flash_cap;
    uint32_t      block_bytes;
    uint32_t      sync_seq;
    uint32_t      boot_off;
    uint32_t      in_flight;
    uint32_t      wait_ticks;
    uint32_t      dirty_bits[FB_FCACHE_WORDS];
    uint32_t      dirty_count;
    uint32_t      flush_cursor;
    uint16_t      next_tag;
    uint16_t      sync_tag;
    uint8_t       last_err;
    uint8_t       crc_mismatch;
    uint32_t      last_hw_crc;
    uint32_t      last_local_crc;
    fb_cuse_tx_fn tx_fn;
} fb_flash_cache_t;

uint32_t fb_flash_crc32(const uint8_t *data, size_t len);

void fb_flash_cache_init(
    fb_flash_cache_t *c,
    uint16_t port,
    uint8_t *sram_buf,
    uint32_t sram_cap,
    fb_cuse_tx_fn tx_fn
);

/* Feed incoming FLINK packets from the chip's RX loop. Returns 1 if consumed. */
int fb_flash_cache_on_rx(fb_flash_cache_t *c, uint16_t port, const uint8_t *data, uint32_t len);

/* Advance boot-DMA or dirty-page copper flush state machine. Returns 1 if busy. */
int fb_flash_cache_tick(fb_flash_cache_t *c);

/* Synchronous SRAM cache reads/writes (available once state >= READY). */
int fb_flash_cache_read(const fb_flash_cache_t *c, uint32_t off, void *dst, uint32_t len);
int fb_flash_cache_write(fb_flash_cache_t *c, uint32_t off, const void *src, uint32_t len);
int fb_flash_cache_truncate(fb_flash_cache_t *c, uint32_t new_len);

/* Begin asynchronous copper flush of all dirty 4 KiB pages + 0x15 SYNC (with optional CRC-32). */
int fb_flash_cache_sync_begin(fb_flash_cache_t *c, int verify_crc);

#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L
#define FB_FCACHE_LOCAL static inline
#elif defined(__GNUC__) || defined(__clang__)
#define FB_FCACHE_LOCAL static __attribute__((unused))
#else
#define FB_FCACHE_LOCAL static
#endif

FB_FCACHE_LOCAL int fb_flash_cache_is_ready(const fb_flash_cache_t *c) {
    return c->state == FB_FCACHE_ST_READY;
}

FB_FCACHE_LOCAL int fb_flash_cache_is_busy(const fb_flash_cache_t *c) {
    return c->state == FB_FCACHE_ST_INFO
        || c->state == FB_FCACHE_ST_BOOT_READ
        || c->state == FB_FCACHE_ST_FLUSH_WR
        || c->state == FB_FCACHE_ST_FLUSH_SYNC;
}

#endif /* FB_FLASH_CACHE_H */
