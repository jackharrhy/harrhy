/*
 * fboard_hal.h - Strict ISO C89 Zero-Dependency FBA1 HAL for FB-W32 Silicon
 *
 * Usage in one C89 translation unit per chip:
 *   #define FB_HAL_IMPLEMENTATION
 *   #include "fboard_hal.h"
 *
 * Optional compile-time overrides (define before including):
 *   FB_TX_RING_CAP   - TX mailbox/ring byte capacity (default: FB_RING_CAP)
 *   FB_RX_RING_CAP   - RX mailbox/ring byte capacity (default: FB_RING_CAP)
 *   FB_ABI_MODE_SPSC - 1 for Mode 1 wrap-skip power-of-2 SPSC ring (default: 0)
 *   FB_ABI_EXTRA_FLAGS - Extra FB_ABI_FLAG_* capability bits (default: 0U)
 *   FB_HAS_MEMMAP    - If defined, chip provides `static const fb_mem_region_t *fb_user_memmap(void);`
 */
#ifndef FBOARD_HAL_H
#define FBOARD_HAL_H

#include "fb_abi.h"
#include "../fb_bytes.h"

#if defined(__GNUC__) || defined(__clang__)
#define FB_LOCAL static __attribute__((unused))
#else
#define FB_LOCAL static
#endif

#if defined(FB_TARGET_MCU) || defined(FB_PROFILE_MCU)
#ifndef FB_ABI_MODE_SPSC
#define FB_ABI_MODE_SPSC 1
#endif
#ifndef FB_TX_RING_CAP
#define FB_TX_RING_CAP (FB_SPSC_HDR_BYTES + 2048U)
#endif
#ifndef FB_RX_RING_CAP
#define FB_RX_RING_CAP (FB_SPSC_HDR_BYTES + 2048U)
#endif
#ifndef FB_ABI_EXTRA_FLAGS
#define FB_ABI_EXTRA_FLAGS (FB_ABI_FLAG_WFI_CAPABLE | FB_ABI_FLAG_MCU_COMPACT)
#endif
#endif

#ifndef FB_ABI_MODE_SPSC
#define FB_ABI_MODE_SPSC 0
#endif

#ifndef FB_TX_RING_CAP
#if FB_ABI_MODE_SPSC
#define FB_TX_RING_CAP (FB_SPSC_HDR_BYTES + 4096U)
#else
#define FB_TX_RING_CAP FB_RING_CAP
#endif
#endif

#ifndef FB_RX_RING_CAP
#if FB_ABI_MODE_SPSC
#define FB_RX_RING_CAP (FB_SPSC_HDR_BYTES + 4096U)
#else
#define FB_RX_RING_CAP FB_RING_CAP
#endif
#endif

#ifndef FB_ABI_EXTRA_FLAGS
#define FB_ABI_EXTRA_FLAGS 0U
#endif

typedef void (*fb_rx_handler_fn)(fb_u16 port, const fb_u8 *data, fb_u32 len, void *userdata);

#ifdef FB_HAL_IMPLEMENTATION

#ifdef FB_HAS_MEMMAP
static const fb_mem_region_t *fb_user_memmap(void);
#endif

/* 4-byte aligned mailbox/ring buffers in pure C89 via unsigned int storage */
static fb_u32 fb_tx_ring_words[(FB_TX_RING_CAP + 3U) / 4U];
static fb_u32 fb_rx_ring_words[(FB_RX_RING_CAP + 3U) / 4U];
static fb_u32 fb_pin_in_word = 0U;
static fb_u32 fb_pin_out_word = 0U;
static fb_abi_desc_t fb_abi_desc;

/* FBA1 addresses are little-endian wasm32 linear offsets. Read the low
 * word without a narrowing pointer cast on native LLP64 compile checks. */
#if defined(_WIN64)
FB_LOCAL fb_u32 fb_fba1_offset(const void *ptr) {
    return fb_rd_u32((const fb_u8 *)&ptr);
}
#else
#define fb_fba1_offset(ptr) ((fb_u32)(unsigned long)(ptr))
#endif

FB_EXPORT const fb_abi_desc_t *fb_abi_desc_ptr(void) {
    fb_u32 flags = (fb_u32)FB_ABI_FLAG_HAS_INIT | (fb_u32)FB_ABI_EXTRA_FLAGS;
#if FB_ABI_MODE_SPSC
    flags |= (fb_u32)FB_ABI_FLAG_RING_SPSC;
#endif
    fb_abi_desc.magic       = FB_ABI_DESC_MAGIC;
    fb_abi_desc.abi_version = (fb_u16)FB_ABI_VERSION;
    fb_abi_desc.desc_bytes  = (fb_u16)FB_ABI_DESC_BYTES;
    fb_abi_desc.flags       = flags;
    fb_abi_desc.tx_ptr      = fb_fba1_offset(fb_tx_ring_words);
    fb_abi_desc.tx_cap      = (fb_u32)FB_TX_RING_CAP;
    fb_abi_desc.rx_ptr      = fb_fba1_offset(fb_rx_ring_words);
    fb_abi_desc.rx_cap      = (fb_u32)FB_RX_RING_CAP;
    fb_abi_desc.pin_in_ptr  = fb_fba1_offset(&fb_pin_in_word);
    fb_abi_desc.pin_out_ptr = fb_fba1_offset(&fb_pin_out_word);
#ifdef FB_HAS_MEMMAP
    fb_abi_desc.memmap_ptr  = fb_fba1_offset(fb_user_memmap());
#else
    fb_abi_desc.memmap_ptr  = 0U;
#endif
    fb_abi_desc.tick_hz     = (fb_u32)FB_TICK_HZ;
    fb_abi_desc.reserved[0] = 0U;
    fb_abi_desc.reserved[1] = 0U;
    fb_abi_desc.reserved[2] = 0U;
    fb_abi_desc.reserved[3] = 0U;
    fb_abi_desc.reserved[4] = 0U;
    return &fb_abi_desc;
}

/* --- Explicit Little-Endian Packed Wire Helpers (UB-Free C89) --- */

FB_LOCAL void fb_wr_i16(fb_u8 *p, fb_i16 v) {
    fb_wr_u16(p, (fb_u16)v);
}

FB_LOCAL void fb_copy_bytes(fb_u8 *dst, const fb_u8 *src, fb_u32 len) {
#if defined(__wasm__) && defined(__wasm_bulk_memory__)
    if (len > 0U) {
        __builtin_memcpy(dst, src, len);
    }
#else
    fb_u32 i = 0U;
    fb_u32 end16 = len & ~15U;
    fb_u32 end4 = len & ~3U;
    while (i < end16) {
        fb_wr_u32(dst + i,       fb_rd_u32(src + i));
        fb_wr_u32(dst + i + 4U,  fb_rd_u32(src + i + 4U));
        fb_wr_u32(dst + i + 8U,  fb_rd_u32(src + i + 8U));
        fb_wr_u32(dst + i + 12U, fb_rd_u32(src + i + 12U));
        i += 16U;
    }
    while (i < end4) {
        fb_wr_u32(dst + i, fb_rd_u32(src + i));
        i += 4U;
    }
    while (i < len) {
        dst[i] = src[i];
        i += 1U;
    }
#endif
}

FB_LOCAL void fb_fill_bytes(fb_u8 *dst, fb_u8 val, fb_u32 len) {
#if defined(__wasm__) && defined(__wasm_bulk_memory__)
    if (len > 0U) {
        __builtin_memset(dst, (int)val, len);
    }
#else
    fb_u32 col4 = (fb_u32)val * 0x01010101U;
    fb_u32 i = 0U;
    fb_u32 end16 = len & ~15U;
    fb_u32 end4 = len & ~3U;
    while (i < end16) {
        fb_wr_u32(dst + i,       col4);
        fb_wr_u32(dst + i + 4U,  col4);
        fb_wr_u32(dst + i + 8U,  col4);
        fb_wr_u32(dst + i + 12U, col4);
        i += 16U;
    }
    while (i < end4) {
        fb_wr_u32(dst + i, col4);
        i += 4U;
    }
    while (i < len) {
        dst[i] = val;
        i += 1U;
    }
#endif
}

/* --- GPIO & Mailbox / Ring Primitives --- */

FB_LOCAL fb_u32 fb_pins_read(void) {
    volatile fb_u32 *vp = &fb_pin_in_word;
    return *vp;
}

FB_LOCAL void fb_pins_write(fb_u32 val) {
    volatile fb_u32 *vp = &fb_pin_out_word;
    *vp = val;
}

FB_LOCAL void fb_tx_reset(void) {
    fb_u8 *tx = (fb_u8 *)fb_tx_ring_words;
#if FB_ABI_MODE_SPSC
    fb_wr_u32(tx, 0U);
    fb_wr_u32(tx + 4U, 0U);
    fb_wr_u32(tx + 8U, 0U);
    fb_wr_u32(tx + 12U, (fb_u32)(FB_TX_RING_CAP - FB_SPSC_HDR_BYTES));
#else
    fb_wr_u32(tx, 0U);
    fb_wr_u32(tx + 4U, FB_RING_HDR_BYTES);
#endif
}

FB_LOCAL void fb_rx_reset(void) {
    fb_u8 *rx = (fb_u8 *)fb_rx_ring_words;
#if FB_ABI_MODE_SPSC
    fb_wr_u32(rx, 0U);
    fb_wr_u32(rx + 4U, 0U);
    fb_wr_u32(rx + 8U, 0U);
    fb_wr_u32(rx + 12U, (fb_u32)(FB_RX_RING_CAP - FB_SPSC_HDR_BYTES));
#else
    fb_wr_u32(rx, 0U);
    fb_wr_u32(rx + 4U, FB_RING_HDR_BYTES);
#endif
}

FB_LOCAL int fb_link_send_prefixed(
    fb_u16 port,
    const fb_u8 *prefix,
    fb_u32 prefix_len,
    const fb_u8 *body,
    fb_u32 body_len
) {
    fb_u8 *tx = (fb_u8 *)fb_tx_ring_words;
    fb_u32 total;
    fb_u32 padded;
    fb_u32 pad_bytes;

    if (prefix_len > (fb_u32)FB_TX_RING_CAP || body_len > (fb_u32)FB_TX_RING_CAP - prefix_len) {
        return 0;
    }
    total = prefix_len + body_len;
    if (total > (fb_u32)FB_TX_RING_CAP - (fb_u32)FB_PKT_HDR_BYTES) {
        return 0;
    }
    padded = (total + 3U) & ~3U;
    pad_bytes = padded - total;

#if FB_ABI_MODE_SPSC
    {
        fb_u32 data_cap = (fb_u32)(FB_TX_RING_CAP - FB_SPSC_HDR_BYTES);
        fb_u32 mask = data_cap - 1U;
        fb_u32 head = fb_rd_u32(tx);
        fb_u32 tail = fb_rd_u32(tx + 4U);
        fb_u32 used = head - tail;
        fb_u32 free_bytes;
        fb_u32 rec = (fb_u32)FB_PKT_HDR_BYTES + padded;
        fb_u32 wpos = head & mask;
        fb_u32 tail_space = data_cap - wpos;
        fb_u8 *data = tx + FB_SPSC_HDR_BYTES;
        fb_u8 *dst;

        if ((head & 3U) != 0U || (tail & 3U) != 0U || used > data_cap || rec > data_cap) {
            fb_wr_u32(tx + 8U, fb_rd_u32(tx + 8U) + 1U);
            return 0;
        }
        free_bytes = data_cap - used;
        if (rec <= tail_space) {
            if (rec > free_bytes) {
                fb_wr_u32(tx + 8U, fb_rd_u32(tx + 8U) + 1U);
                return 0;
            }
            dst = data + wpos;
            head += rec;
        } else {
            if (tail_space < 4U || tail_space > free_bytes || rec > free_bytes - tail_space) {
                fb_wr_u32(tx + 8U, fb_rd_u32(tx + 8U) + 1U);
                return 0;
            }
            fb_wr_u16(data + wpos, (fb_u16)FB_PORT_PAD);
            fb_wr_u16(data + wpos + 2U, 0U);
            if (tail_space >= (fb_u32)FB_PKT_HDR_BYTES) {
                fb_wr_u32(data + wpos + 4U, tail_space - (fb_u32)FB_PKT_HDR_BYTES);
            }
            dst = data;
            head += tail_space + rec;
        }
        fb_wr_u16(dst, port);
        fb_wr_u16(dst + 2U, 0U);
        fb_wr_u32(dst + 4U, total);
        if (prefix_len > 0U) {
            fb_copy_bytes(dst + FB_PKT_HDR_BYTES, prefix, prefix_len);
        }
        if (body_len > 0U) {
            fb_copy_bytes(dst + FB_PKT_HDR_BYTES + prefix_len, body, body_len);
        }
        if (pad_bytes > 0U) {
            fb_fill_bytes(dst + FB_PKT_HDR_BYTES + total, 0U, pad_bytes);
        }
        fb_wr_u32(tx, head);
        return 1;
    }
#else
    {
        fb_u32 count = fb_rd_u32(tx);
        fb_u32 off = fb_rd_u32(tx + 4U);
        fb_u32 rec = (fb_u32)FB_PKT_HDR_BYTES + padded;

        if (off < (fb_u32)FB_RING_HDR_BYTES || (off & 3U) != 0U || off > (fb_u32)FB_TX_RING_CAP) {
            return 0;
        }
        if (rec > (fb_u32)FB_TX_RING_CAP - off) {
            return 0;
        }
        fb_wr_u16(tx + off, port);
        fb_wr_u16(tx + off + 2U, 0U);
        fb_wr_u32(tx + off + 4U, total);
        if (prefix_len > 0U) {
            fb_copy_bytes(tx + off + FB_PKT_HDR_BYTES, prefix, prefix_len);
        }
        if (body_len > 0U) {
            fb_copy_bytes(tx + off + FB_PKT_HDR_BYTES + prefix_len, body, body_len);
        }
        if (pad_bytes > 0U) {
            fb_fill_bytes(tx + off + FB_PKT_HDR_BYTES + total, 0U, pad_bytes);
        }
        fb_wr_u32(tx, count + 1U);
        fb_wr_u32(tx + 4U, off + rec);
        return 1;
    }
#endif
}

FB_LOCAL int fb_link_send(fb_u16 port, const fb_u8 *payload, fb_u32 len) {
    return fb_link_send_prefixed(port, payload, len, (const fb_u8 *)0, 0U);
}

FB_LOCAL void fb_rx_foreach(fb_rx_handler_fn handler, void *userdata) {
    fb_u8 *rx = (fb_u8 *)fb_rx_ring_words;
#if FB_ABI_MODE_SPSC
    fb_u32 data_cap = (fb_u32)(FB_RX_RING_CAP - FB_SPSC_HDR_BYTES);
    fb_u32 mask = data_cap - 1U;
    fb_u32 head = fb_rd_u32(rx);
    fb_u32 tail = fb_rd_u32(rx + 4U);
    const fb_u8 *data = rx + FB_SPSC_HDR_BYTES;

    if ((head & 3U) != 0U || (tail & 3U) != 0U) {
        fb_wr_u32(rx + 4U, head);
        return;
    }

    while (head != tail) {
        fb_u32 used = head - tail;
        fb_u32 rpos = tail & mask;
        fb_u32 tail_space = data_cap - rpos;
        fb_u16 port;
        fb_u32 len;
        fb_u32 padded;
        fb_u32 rec;
        if (used > data_cap || tail_space < 4U) {
            tail = head;
            break;
        }
        port = fb_rd_u16(data + rpos);
        if (port == (fb_u16)FB_PORT_PAD) {
            if (tail_space > used) {
                tail = head;
                break;
            }
            tail += tail_space;
            continue;
        }
        if (tail_space < (fb_u32)FB_PKT_HDR_BYTES || used < (fb_u32)FB_PKT_HDR_BYTES) {
            tail = head;
            break;
        }
        len = fb_rd_u32(data + rpos + 4U);
        if (len > tail_space - (fb_u32)FB_PKT_HDR_BYTES) {
            tail = head;
            break;
        }
        padded = (len + 3U) & ~3U;
        rec = (fb_u32)FB_PKT_HDR_BYTES + padded;
        if (rec > tail_space || rec > used) {
            tail = head;
            break;
        }
        handler(port, data + rpos + FB_PKT_HDR_BYTES, len, userdata);
        tail += rec;
    }
    fb_wr_u32(rx + 4U, tail);
#else
    fb_u32 count = fb_rd_u32(rx);
    fb_u32 off = FB_RING_HDR_BYTES;
    fb_u32 max_pkts = (fb_u32)(FB_RX_RING_CAP - FB_RING_HDR_BYTES) / (fb_u32)FB_PKT_HDR_BYTES;
    fb_u32 i;
    if (count > max_pkts) {
        count = max_pkts;
    }
    for (i = 0U; i < count; ++i) {
        fb_u16 port;
        fb_u32 len;
        fb_u32 start;
        fb_u32 padded;
        if (off > (fb_u32)FB_RX_RING_CAP - (fb_u32)FB_PKT_HDR_BYTES) {
            break;
        }
        port = fb_rd_u16(rx + off);
        len = fb_rd_u32(rx + off + 4U);
        start = off + (fb_u32)FB_PKT_HDR_BYTES;
        if (len > (fb_u32)FB_RX_RING_CAP - start) {
            break;
        }
        handler(port, rx + start, len, userdata);
        padded = (len + 3U) & ~3U;
        if (padded > (fb_u32)FB_RX_RING_CAP - start) {
            break;
        }
        off = start + padded;
    }
    fb_rx_reset();
#endif
}

/* --- Dumb FB-CRT Scanout DMA Helpers --- */

FB_LOCAL void fb_crt_clear(fb_u16 port, fb_u8 r, fb_u8 g, fb_u8 b) {
    fb_u8 p[4];
    p[0] = (fb_u8)FB_CRT_OP_CLEAR;
    p[1] = r;
    p[2] = g;
    p[3] = b;
    (void)fb_link_send(port, p, 4U);
}

FB_LOCAL void fb_crt_rect(
    fb_u16 port,
    fb_i16 x,
    fb_i16 y,
    fb_u16 w,
    fb_u16 h,
    fb_u8 r,
    fb_u8 g,
    fb_u8 b
) {
    fb_u8 p[12];
    p[0] = (fb_u8)FB_CRT_OP_RECT;
    fb_wr_i16(p + 1U, x);
    fb_wr_i16(p + 3U, y);
    fb_wr_u16(p + 5U, w);
    fb_wr_u16(p + 7U, h);
    p[9] = r;
    p[10] = g;
    p[11] = b;
    (void)fb_link_send(port, p, 12U);
}

FB_LOCAL void fb_crt_blit_rgb332(
    fb_u16 port,
    fb_u32 offset_px,
    const fb_u8 *pixels,
    fb_u32 len
) {
    fb_u8 hdr[5];
    hdr[0] = (fb_u8)FB_CRT_OP_BLIT_RGB332;
    fb_wr_u32(hdr + 1U, offset_px);
    (void)fb_link_send_prefixed(port, hdr, 5U, pixels, len);
}

FB_LOCAL void fb_crt_load_palette(fb_u16 port, const fb_u8 *rgb_triplets, fb_u32 len) {
    fb_u8 op = (fb_u8)FB_CRT_OP_LOAD_PALETTE;
    (void)fb_link_send_prefixed(port, &op, 1U, rgb_triplets, len);
}

FB_LOCAL int fb_crt_blit_indexed_rect(
    fb_u16 port,
    fb_u16 dst_x,
    fb_u16 dst_y,
    fb_u16 src_w,
    fb_u16 src_h,
    const fb_u8 *indices,
    fb_u32 len
) {
    fb_u8 hdr[9];
    hdr[0] = (fb_u8)FB_CRT_OP_BLIT_INDEXED;
    fb_wr_u16(hdr + 1U, dst_x);
    fb_wr_u16(hdr + 3U, dst_y);
    fb_wr_u16(hdr + 5U, src_w);
    fb_wr_u16(hdr + 7U, src_h);
    return fb_link_send_prefixed(port, hdr, 9U, indices, len);
}

/* --- Dumb FB-DAC Audio DMA Helpers (Endian-Safe Explicit LE Packing) --- */

FB_LOCAL void fb_dac_pcm_i16(fb_u16 port, const fb_i16 *samples, fb_u32 count) {
    fb_u8 chunk[1025];
    fb_u32 pos = 0U;
    if (count == 0U || samples == (const fb_i16 *)0) {
        return;
    }
    chunk[0] = (fb_u8)FB_DAC_OP_PCM_I16;
    while (pos < count) {
        fb_u32 n = count - pos;
        fb_u32 i;
        if (n > 512U) {
            n = 512U;
        }
        for (i = 0U; i < n; ++i) {
            fb_wr_i16(chunk + 1U + i * 2U, samples[pos + i]);
        }
        (void)fb_link_send(port, chunk, 1U + n * 2U);
        pos += n;
    }
}

FB_LOCAL void fb_dac_mute(fb_u16 port) {
    fb_u8 op = (fb_u8)FB_DAC_OP_MUTE;
    (void)fb_link_send(port, &op, 1U);
}

FB_LOCAL void fb_dac_buzzer(fb_u16 port, fb_u16 freq_hz, fb_u16 ms) {
    fb_u8 p[5];
    p[0] = (fb_u8)FB_DAC_OP_BUZZER;
    fb_wr_u16(p + 1U, freq_hz);
    fb_wr_u16(p + 3U, ms);
    (void)fb_link_send(port, p, 5U);
}

/* --- Dynamic Bus Discovery Probe (0xFE IDENT) --- */

FB_LOCAL void fb_ident_probe(fb_u16 port) {
    fb_u8 op = (fb_u8)FB_OP_IDENT;
    (void)fb_link_send(port, &op, 1U);
}

/* --- Dumb FB-ROM Query & Read Helpers --- */

FB_LOCAL void fb_rom_query_info(fb_u16 port) {
    fb_u8 op = (fb_u8)FB_ROM_OP_INFO;
    (void)fb_link_send(port, &op, 1U);
}

FB_LOCAL void fb_rom_read_chunk(fb_u16 port, fb_u32 offset, fb_u16 len) {
    fb_u8 p[7];
    p[0] = (fb_u8)FB_ROM_OP_READ;
    fb_wr_u32(p + 1U, offset);
    fb_wr_u16(p + 5U, len);
    (void)fb_link_send(port, p, 7U);
}

/* --- Dumb FB-FLASH / CUSE Helpers (FB-STD-006, 0x10..0x15) --- */

FB_LOCAL void fb_flash_query_info(fb_u16 port) {
    fb_u8 op = (fb_u8)FB_FLASH_OP_INFO;
    (void)fb_link_send(port, &op, 1U);
}

FB_LOCAL void fb_flash_read(fb_u16 port, fb_u8 flags, fb_u16 tag, fb_u32 offset, fb_u16 len) {
    fb_u8 p[10];
    p[0] = (fb_u8)FB_FLASH_OP_READ;
    p[1] = flags;
    fb_wr_u16(p + 2U, tag);
    fb_wr_u32(p + 4U, offset);
    fb_wr_u16(p + 8U, len);
    (void)fb_link_send(port, p, 10U);
}

FB_LOCAL void fb_flash_write(
    fb_u16 port,
    fb_u8 flags,
    fb_u16 tag,
    fb_u32 offset,
    const fb_u8 *bytes,
    fb_u32 len
) {
    fb_u8 hdr[8];
    hdr[0] = (fb_u8)FB_FLASH_OP_WRITE;
    hdr[1] = flags;
    fb_wr_u16(hdr + 2U, tag);
    fb_wr_u32(hdr + 4U, offset);
    (void)fb_link_send_prefixed(port, hdr, 8U, bytes, len);
}

FB_LOCAL void fb_flash_ioctl(
    fb_u16 port,
    fb_u16 tag,
    fb_u32 cmd,
    const fb_u8 *arg,
    fb_u32 arg_len
) {
    fb_u8 hdr[8];
    hdr[0] = (fb_u8)FB_FLASH_OP_IOCTL;
    hdr[1] = 0U;
    fb_wr_u16(hdr + 2U, tag);
    fb_wr_u32(hdr + 4U, cmd);
    (void)fb_link_send_prefixed(port, hdr, 8U, arg, arg_len);
}

FB_LOCAL void fb_flash_status(fb_u16 port) {
    fb_u8 op = (fb_u8)FB_FLASH_OP_STATUS;
    (void)fb_link_send(port, &op, 1U);
}

FB_LOCAL void fb_flash_sync(fb_u16 port, fb_u8 flags, fb_u16 tag) {
    fb_u8 p[4];
    p[0] = (fb_u8)FB_FLASH_OP_SYNC;
    p[1] = flags;
    fb_wr_u16(p + 2U, tag);
    (void)fb_link_send(port, p, 4U);
}

/* --- Physical FB-JTAG Wire Helpers (Target Port 7) --- */

FB_LOCAL void fb_jtag_idcode(fb_u16 port) {
    fb_u8 op = (fb_u8)FB_JTAG_OP_IDCODE;
    (void)fb_link_send(port, &op, 1U);
}

FB_LOCAL void fb_jtag_flash_begin(fb_u16 port, fb_u32 total_len, fb_u32 expected_crc32) {
    fb_u8 p[9];
    p[0] = (fb_u8)FB_JTAG_OP_FLASH_BEGIN;
    fb_wr_u32(p + 1U, total_len);
    fb_wr_u32(p + 5U, expected_crc32);
    (void)fb_link_send(port, p, 9U);
}

FB_LOCAL void fb_jtag_flash_chunk(fb_u16 port, fb_u32 offset, const fb_u8 *bytes, fb_u32 len) {
    fb_u8 hdr[5];
    hdr[0] = (fb_u8)FB_JTAG_OP_FLASH_CHUNK;
    fb_wr_u32(hdr + 1U, offset);
    (void)fb_link_send_prefixed(port, hdr, 5U, bytes, len);
}

FB_LOCAL void fb_jtag_flash_commit(fb_u16 port) {
    fb_u8 op = (fb_u8)FB_JTAG_OP_FLASH_COMMIT;
    (void)fb_link_send(port, &op, 1U);
}

FB_LOCAL void fb_jtag_peek_mem(fb_u16 port, fb_u32 addr, fb_u16 len) {
    fb_u8 p[7];
    p[0] = (fb_u8)FB_JTAG_OP_PEEK_MEM;
    fb_wr_u32(p + 1U, addr);
    fb_wr_u16(p + 5U, len);
    (void)fb_link_send(port, p, 7U);
}

FB_LOCAL void fb_jtag_poke_mem(fb_u16 port, fb_u32 addr, const fb_u8 *bytes, fb_u32 len) {
    fb_u8 hdr[5];
    hdr[0] = (fb_u8)FB_JTAG_OP_POKE_MEM;
    fb_wr_u32(hdr + 1U, addr);
    (void)fb_link_send_prefixed(port, hdr, 5U, bytes, len);
}

FB_LOCAL void fb_jtag_ctrl(fb_u16 port, fb_u8 cmd) {
    fb_u8 p[2];
    p[0] = (fb_u8)FB_JTAG_OP_CTRL;
    p[1] = cmd;
    (void)fb_link_send(port, p, 2U);
}

/* --- Utility: CRC-8 (Polynomial 0x07, Init 0x5A) --- */

FB_LOCAL fb_u8 fb_crc8(const fb_u8 *bytes, fb_u32 len) {
    fb_u8 crc = 0x5AU;
    fb_u32 i;
    int bit;
    for (i = 0U; i < len; ++i) {
        crc ^= bytes[i];
        for (bit = 0; bit < 8; ++bit) {
            if ((crc & 0x80U) != 0U) {
                crc = (fb_u8)(((crc << 1) ^ 0x07U) & 0xFFU);
            } else {
                crc = (fb_u8)((crc << 1) & 0xFFU);
            }
        }
    }
    return crc;
}

#include "../fb_crc32.h"

#endif /* FB_HAL_IMPLEMENTATION */
#endif /* FBOARD_HAL_H */
