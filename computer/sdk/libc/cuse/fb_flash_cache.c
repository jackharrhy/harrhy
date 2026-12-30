/*
 * fb_flash_cache.c - Boot-DMA SRAM Write-Back 4 KiB Page Cache over FB-STD-006
 */
#include "fb_flash_cache.h"
#include <string.h>
#include "../../board/gen/fb_l2_flash.h"

static uint16_t rd_u16(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8U));
}

static uint32_t rd_u32(const uint8_t *p) {
    return (uint32_t)p[0]
        | ((uint32_t)p[1] << 8U)
        | ((uint32_t)p[2] << 16U)
        | ((uint32_t)p[3] << 24U);
}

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

uint32_t fb_flash_crc32(const uint8_t *data, size_t len) {
    uint32_t crc = 0xFFFFFFFFU;
    size_t i;
    for (i = 0U; i < len; ++i) {
        int b;
        crc ^= (uint32_t)data[i];
        for (b = 0; b < 8; ++b) {
            if ((crc & 1U) != 0U) crc = (crc >> 1U) ^ 0xEDB88320U;
            else crc >>= 1U;
        }
    }
    return ~crc;
}

static void mark_dirty_page(fb_flash_cache_t *c, uint32_t page) {
    uint32_t wi = page >> 5U;
    uint32_t mask = 1U << (page & 31U);
    if (wi < FB_FCACHE_WORDS && (c->dirty_bits[wi] & mask) == 0U) {
        c->dirty_bits[wi] |= mask;
        c->dirty_count++;
    }
}

static void clear_dirty_page(fb_flash_cache_t *c, uint32_t page) {
    uint32_t wi = page >> 5U;
    uint32_t mask = 1U << (page & 31U);
    if (wi < FB_FCACHE_WORDS && (c->dirty_bits[wi] & mask) != 0U) {
        c->dirty_bits[wi] &= ~mask;
        if (c->dirty_count > 0U) c->dirty_count--;
    }
}

static int is_dirty_page(const fb_flash_cache_t *c, uint32_t page) {
    uint32_t wi = page >> 5U;
    uint32_t mask = 1U << (page & 31U);
    return (wi < FB_FCACHE_WORDS) && ((c->dirty_bits[wi] & mask) != 0U);
}

void fb_flash_cache_init(
    fb_flash_cache_t *c,
    uint16_t port,
    uint8_t *sram_buf,
    uint32_t sram_cap,
    fb_cuse_tx_fn tx_fn
) {
    memset(c, 0, sizeof(*c));
    c->port = port;
    c->buf = sram_buf;
    c->buf_cap = sram_cap;
    c->tx_fn = tx_fn;
    c->next_tag = 1U;
    c->state = (sram_buf != (uint8_t *)0 && tx_fn != (fb_cuse_tx_fn)0)
        ? FB_FCACHE_ST_INFO
        : FB_FCACHE_ST_FAULT;
}

static void send_info_req(fb_flash_cache_t *c) {
    uint8_t req[1];
    req[0] = (uint8_t)FB_FLASH_OP_INFO;
    c->tx_fn(c->port, req, 1U);
    c->in_flight = 1U;
    c->wait_ticks = 0U;
}

static void send_read_burst(fb_flash_cache_t *c) {
    uint32_t rem = c->flash_cap - c->boot_off;
    uint32_t chunk = rem > FB_FCACHE_PAGE_BYTES ? FB_FCACHE_PAGE_BYTES : rem;
    uint8_t req[FB_FLASH_READ_REQ_BYTES];
    req[0] = (uint8_t)FB_FLASH_OP_READ;
    req[1] = 0U;
    wr_u16(req + 2U, c->next_tag++);
    wr_u32(req + 4U, c->boot_off);
    wr_u16(req + 8U, (uint16_t)chunk);
    if (c->tx_fn(c->port, req, FB_FLASH_READ_REQ_BYTES)) {
        c->in_flight = 1U;
        c->wait_ticks = 0U;
    }
}

static uint8_t g_wr_pkt[8U + FB_FCACHE_PAGE_BYTES];

static int send_next_dirty_page(fb_flash_cache_t *c) {
    uint32_t total_pages = (c->flash_cap + FB_FCACHE_PAGE_BYTES - 1U) / FB_FCACHE_PAGE_BYTES;
    if (total_pages > FB_FCACHE_MAX_PAGES) total_pages = FB_FCACHE_MAX_PAGES;

    while (c->flush_cursor < total_pages) {
        uint32_t p = c->flush_cursor;
        if (is_dirty_page(c, p)) {
            uint32_t off = p * FB_FCACHE_PAGE_BYTES;
            uint32_t len = c->flash_cap - off;
            if (len > FB_FCACHE_PAGE_BYTES) len = FB_FCACHE_PAGE_BYTES;
            g_wr_pkt[0] = (uint8_t)FB_FLASH_OP_WRITE;
            g_wr_pkt[1] = 0U;
            wr_u16(g_wr_pkt + 2U, c->next_tag++);
            wr_u32(g_wr_pkt + 4U, off);
            memcpy(g_wr_pkt + 8U, c->buf + off, len);
            if (c->tx_fn(c->port, g_wr_pkt, 8U + len)) {
                c->in_flight = 1U;
                c->wait_ticks = 0U;
                return 1;
            }
            return 0;
        }
        c->flush_cursor++;
    }
    return 0;
}

static void send_sync_req(fb_flash_cache_t *c) {
    uint8_t req[FB_FLASH_SYNC_REQ_BYTES];
    c->sync_tag = c->next_tag++;
    req[0] = (uint8_t)FB_FLASH_OP_SYNC;
    req[1] = c->verify_crc ? (uint8_t)FB_FLASH_FLAG_SYNC_CRC : 0U;
    wr_u16(req + 2U, c->sync_tag);
    if (c->tx_fn(c->port, req, FB_FLASH_SYNC_REQ_BYTES)) {
        c->state = FB_FCACHE_ST_FLUSH_SYNC;
        c->in_flight = 1U;
        c->wait_ticks = 0U;
    }
}

int fb_flash_cache_on_rx(fb_flash_cache_t *c, uint16_t port, const uint8_t *data, uint32_t len) {
    uint8_t op;
    if (port != c->port || len < 2U) return 0;
    op = data[0];

    if (op == (uint8_t)FB_FLASH_OP_INFO && len >= FB_FLASH_INFO_BYTES) {
        if (c->state != FB_FCACHE_ST_INFO) return 1;
        c->in_flight = 0U;
        if (data[1] != (uint8_t)FB_FLASH_OK) {
            c->last_err = data[1];
            c->state = FB_FCACHE_ST_FAULT;
            return 1;
        }
        c->flash_cap = rd_u32(data + 4U);
        c->block_bytes = rd_u32(data + 8U);
        c->sync_seq = rd_u32(data + 16U);
        if (c->flash_cap > c->buf_cap) c->flash_cap = c->buf_cap;
        if (c->flash_cap > FB_FCACHE_MAX_PAGES * FB_FCACHE_PAGE_BYTES) {
            c->flash_cap = FB_FCACHE_MAX_PAGES * FB_FCACHE_PAGE_BYTES;
        }
        c->boot_off = 0U;
        c->state = (c->flash_cap > 0U) ? FB_FCACHE_ST_BOOT_READ : FB_FCACHE_ST_READY;
        return 1;
    }

    if (op == (uint8_t)FB_FLASH_OP_READ && len >= 8U) {
        if (c->state != FB_FCACHE_ST_BOOT_READ) return 1;
        c->in_flight = 0U;
        if (data[1] != (uint8_t)FB_FLASH_OK) {
            c->last_err = data[1];
            c->state = FB_FCACHE_ST_FAULT;
            return 1;
        }
        {
            uint32_t off = rd_u32(data + 4U);
            uint32_t n = len - 8U;
            if (off + n <= c->flash_cap && n > 0U) {
                memcpy(c->buf + off, data + 8U, n);
                if (off == c->boot_off) {
                    c->boot_off += n;
                }
            } else {
                c->boot_off = c->flash_cap;
            }
            if (c->boot_off >= c->flash_cap) {
                c->state = FB_FCACHE_ST_READY;
            }
        }
        return 1;
    }

    if (op == (uint8_t)FB_FLASH_OP_WRITE && len >= FB_FLASH_WRITE_REP_BYTES) {
        if (c->state != FB_FCACHE_ST_FLUSH_WR) return 1;
        c->in_flight = 0U;
        if (data[1] != (uint8_t)FB_FLASH_OK) {
            c->last_err = data[1];
            c->state = FB_FCACHE_ST_READY;
            return 1;
        }
        {
            uint32_t off = rd_u32(data + 4U);
            uint32_t page = off / FB_FCACHE_PAGE_BYTES;
            clear_dirty_page(c, page);
            if (page == c->flush_cursor) c->flush_cursor++;
        }
        if (c->dirty_count == 0U) {
            send_sync_req(c);
        }
        return 1;
    }

    if (op == (uint8_t)FB_FLASH_OP_SYNC && len >= FB_FLASH_SYNC_REP_BYTES) {
        if (c->state != FB_FCACHE_ST_FLUSH_SYNC) return 1;
        (void)rd_u16(data + 2U);
        c->in_flight = 0U;
        c->last_err = data[1];
        c->sync_seq = rd_u32(data + 4U);
        c->last_hw_crc = rd_u32(data + 8U);
        c->crc_mismatch = 0U;
        if (c->last_err == (uint8_t)FB_FLASH_OK && c->verify_crc) {
            c->last_local_crc = fb_flash_crc32(c->buf, c->flash_cap);
            if (c->last_hw_crc != c->last_local_crc) {
                c->crc_mismatch = 1U;
                c->last_err = (uint8_t)FB_FLASH_ERR_IO;
            }
        }
        c->state = FB_FCACHE_ST_READY;
        return 1;
    }

    return 0;
}

int fb_flash_cache_tick(fb_flash_cache_t *c) {
    if (c->tx_fn == (fb_cuse_tx_fn)0) return 0;

    if (c->in_flight) {
        c->wait_ticks++;
        if (c->wait_ticks >= 30U) {
            /* Copper link cut or hung: report honest I/O error instead of wedging forever */
            c->in_flight = 0U;
            c->last_err = (uint8_t)FB_FLASH_ERR_IO;
            if (c->state == FB_FCACHE_ST_FLUSH_WR || c->state == FB_FCACHE_ST_FLUSH_SYNC) {
                c->state = FB_FCACHE_ST_READY;
            }
        }
        return 1;
    }

    if (c->state == FB_FCACHE_ST_INFO) {
        send_info_req(c);
        return 1;
    }
    if (c->state == FB_FCACHE_ST_BOOT_READ) {
        if (c->boot_off < c->flash_cap) {
            send_read_burst(c);
            return 1;
        }
        c->state = FB_FCACHE_ST_READY;
        return 0;
    }
    if (c->state == FB_FCACHE_ST_FLUSH_WR) {
        if (c->dirty_count > 0U && send_next_dirty_page(c)) {
            return 1;
        }
        send_sync_req(c);
        return 1;
    }
    return c->state == FB_FCACHE_ST_FLUSH_SYNC;
}

int fb_flash_cache_read(const fb_flash_cache_t *c, uint32_t off, void *dst, uint32_t len) {
    if (c->buf == (uint8_t *)0 || off > c->flash_cap || len > c->flash_cap - off) {
        return -1;
    }
    if (len > 0U) memcpy(dst, c->buf + off, len);
    return 0;
}

int fb_flash_cache_write(fb_flash_cache_t *c, uint32_t off, const void *src, uint32_t len) {
    uint32_t p0, p1, p;
    if (c->buf == (uint8_t *)0 || off > c->flash_cap || len > c->flash_cap - off) {
        return -1;
    }
    if (len == 0U) return 0;
    memcpy(c->buf + off, src, len);
    p0 = off / FB_FCACHE_PAGE_BYTES;
    p1 = (off + len - 1U) / FB_FCACHE_PAGE_BYTES;
    for (p = p0; p <= p1; ++p) {
        mark_dirty_page(c, p);
    }
    return 0;
}

int fb_flash_cache_truncate(fb_flash_cache_t *c, uint32_t new_len) {
    uint32_t p0, p_end, p;
    if (c->buf == (uint8_t *)0 || new_len > c->flash_cap) return -1;
    p0 = new_len / FB_FCACHE_PAGE_BYTES;
    p_end = (c->flash_cap + FB_FCACHE_PAGE_BYTES - 1U) / FB_FCACHE_PAGE_BYTES;
    for (p = p0; p < p_end; ++p) {
        uint32_t start = p * FB_FCACHE_PAGE_BYTES;
        uint32_t end = start + FB_FCACHE_PAGE_BYTES;
        uint32_t i;
        int any = 0;
        if (start < new_len) start = new_len;
        if (end > c->flash_cap) end = c->flash_cap;
        for (i = start; i < end; ++i) {
            if (c->buf[i] != 0U) { any = 1; break; }
        }
        if (any) {
            memset(c->buf + start, 0, end - start);
            mark_dirty_page(c, p);
        }
    }
    return 0;
}

int fb_flash_cache_sync_begin(fb_flash_cache_t *c, int verify_crc) {
    if (c->state != FB_FCACHE_ST_READY) return -1;
    c->verify_crc = verify_crc ? 1U : 0U;
    c->last_err = (uint8_t)FB_FLASH_OK;
    c->crc_mismatch = 0U;
    c->flush_cursor = 0U;
    c->state = (c->dirty_count > 0U) ? FB_FCACHE_ST_FLUSH_WR : FB_FCACHE_ST_FLUSH_SYNC;
    if (c->state == FB_FCACHE_ST_FLUSH_SYNC) {
        send_sync_req(c);
    } else {
        send_next_dirty_page(c);
    }
    return 0;
}
