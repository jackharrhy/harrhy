/* FTBG SEMI Stage 0. Define FB_BIOS_IMPLEMENTATION in one translation
 * unit and select exactly one transport. Only the adapter interprets pins.
 * OPS uses the same generated bus constants and TX-02 font ROM as FBA1. */
#ifndef FB_BIOS_CORE_H
#define FB_BIOS_CORE_H
#include "fb_bytes.h"
#include "fb_crc32.h"
#include "board/fb_abi.h"
#ifndef FB_BIOS_HEADLESS
#include "board/fb_bios_font.h"
#endif

#if defined(FB_BIOS_TRANSPORT_FBA1) == defined(FB_BIOS_TRANSPORT_OPS)
#error Select exactly one BIOS transport
#endif

#ifdef FB_BIOS_TRANSPORT_OPS
/* Sends enqueue replies. rx_foreach drains a snapshot of the previous
 * tick's queue. No send may re-enter the BIOS or call a handler directly. */
typedef void (*fb_bios_rx_fn)(fb_u16, const fb_u8 *, fb_u32, void *);
typedef struct {
    void (*rx_foreach)(void *, fb_bios_rx_fn, void *);
    void (*ident_probe)(void *, fb_u16);
    void (*rom_query_info)(void *, fb_u16);
    void (*rom_read_chunk)(void *, fb_u16, fb_u32, fb_u16);
    void (*crt_clear)(void *, fb_u16, fb_u8, fb_u8, fb_u8);
    void (*crt_load_palette)(void *, fb_u16, const fb_u8 *, fb_u32);
    int (*crt_blit_indexed_rect)(void *, fb_u16, fb_u16, fb_u16, fb_u16, fb_u16,
                                  const fb_u8 *, fb_u32);
    void (*dac_buzzer)(void *, fb_u16, fb_u16, fb_u16);
} fb_bios_ops_t;
#define FB_BIOS_IO(b, name) (b)->ops->name
#define FB_BIOS_CTX(b) (b)->ctx,
#define FB_BIOS_ROM_CHANGE(signals) ((fb_u8)((signals) != 0U))
#define FB_BIOS_BUS_CHANGE(signals) 0U
#else
#define FB_BIOS_IO(b, name) fb_ ## name
#define FB_BIOS_CTX(b)
#endif

#define FB_BIOS_PHASE_ENUM_TX    0U
#define FB_BIOS_PHASE_ENUM_WAIT  1U
#define FB_BIOS_PHASE_ROM_INFO   2U
#define FB_BIOS_PHASE_ROM_DMA    3U
#define FB_BIOS_PHASE_HOLD       4U
#define FB_BIOS_PHASE_HANDOFF    5U
#define FB_BIOS_PHASE_FAULT      6U

/* Return events from fb_bios_tick() */
#define FB_BIOS_EVT_BOOTING      0U /* BIOS owns CRT/ROM/DAC this tick */
#define FB_BIOS_EVT_READY        1U /* One-shot edge: handoff complete, payload should init */
#define FB_BIOS_EVT_RUNNING      2U /* Steady state: BIOS is 100% cold */
#define FB_BIOS_EVT_FAULT        3U /* Canonical hardware fault screen latched */

#define FB_BIOS_ERR_NONE           0U
#define FB_BIOS_ERR_NO_ROM         1U
#define FB_BIOS_ERR_ROM_EMPTY      2U
#define FB_BIOS_ERR_ROM_TOO_BIG    3U
#define FB_BIOS_ERR_DMA_TIMEOUT    4U
#define FB_BIOS_ERR_BAD_MEDIA      5U
#define FB_BIOS_ERR_UNSUPPORTED_HW 6U

typedef struct {
    fb_u8  present;
    fb_u8  dev_class;
    fb_u8  abi_rev;
    fb_u8  flags;
    fb_u32 cap0;
    fb_u32 cap1;
    char   part_id[13];
} fb_port_info_t;

typedef struct {
    fb_port_info_t ports[FB_MAX_PORTS];
    fb_u16 crt_port;
    fb_u16 dac_port;
    fb_u16 rom_port;
    fb_u16 pad_port;
    fb_u16 kbd_port;
    fb_u16 nic_port;
    fb_u16 w32_port;
    fb_u16 soc_port;
    fb_u16 gpu_port;
    fb_u16 flash_port;
    fb_u8  device_count;
} fb_bus_t;

typedef struct {
    const char *host_name;       /* <= 7 chars, default "FB-W32" */
    const char *bus_name;        /* <= 10 chars, default "FLINK 16P" */
    const char *sub_rom_link;    /* <= 58 chars for ERR 01 / ERR 04 */
    const char *sub_unsupported; /* <= 58 chars for ERR 06 */
    const char *sub_bad_media;   /* <= 58 chars for ERR 02 / ERR 03 / ERR 05 */
} fb_bios_labels_t;

typedef struct {
#ifdef FB_BIOS_TRANSPORT_OPS
    const fb_bios_ops_t *ops;
    void *ctx;
    fb_u32 expected_crc32;
#endif
    const fb_bios_labels_t *labels;
    fb_bus_t bus;
    fb_u8   *rom_buf;
    fb_u32   rom_cap;
    fb_u32   rom_len;
    fb_u32   rom_recv;
    fb_u32   rom_rev;
    fb_u32   rom_crc;
    fb_u8    phase;
    fb_u8    need_rom;
    fb_u8    err_code;
    fb_u8    prev_rom_chg;
    fb_u8    pal_sent;
    fb_u8    use_p3_palette;
    fb_u8    dirty_screen;
    fb_u8    chime_step;
    fb_u8    hold_ticks;
    fb_u16   wait_ticks;
    fb_u16   render_band_y;
    fb_u32   boot_tick;
    char     board_code[12];
    char     media_tag[12];
    char     err_msg[40];
} fb_bios_t;

#ifdef FB_BIOS_IMPLEMENTATION

#ifdef FB_BIOS_TRANSPORT_OPS
FB_C_LOCAL void fb_bios_fill(fb_u8 *dst, fb_u8 value, fb_u32 n) {
    fb_u32 i;
    for (i = 0U; i < n; ++i) dst[i] = value;
}
#define FB_BIOS_COPY fb_mem_copy
#define FB_BIOS_FILL fb_bios_fill
#else
#define FB_BIOS_COPY fb_copy_bytes
#define FB_BIOS_FILL fb_fill_bytes
#endif

#if defined(FB_BIOS_FULL_FB) && !defined(FB_BIOS_HEADLESS)
static fb_u8 fb_bios_fb[FB_CRT_W * FB_CRT_H];
static int fb_bios_clip_y0 = 0;
static int fb_bios_clip_y1 = (int)FB_CRT_H;
static fb_u8 *fb_bios_target = fb_bios_fb;
#elif !defined(FB_BIOS_HEADLESS)
#ifndef FB_BIOS_BAND_H
#if defined(FB_BIOS_TRANSPORT_FBA1) && FB_TX_RING_CAP < 4096U
#define FB_BIOS_BAND_H 4U
#else
#define FB_BIOS_BAND_H 8U
#endif
#endif
static fb_u8 fb_bios_band[FB_CRT_W * FB_BIOS_BAND_H];
static int fb_bios_clip_y0 = 0;
static int fb_bios_clip_y1 = (int)FB_BIOS_BAND_H;
static fb_u8 *fb_bios_target = fb_bios_band;
#endif

FB_C_LOCAL void fb_bios_str_copy(char *dst, fb_u32 cap, const char *src) {
    fb_u32 i = 0U;
    if (cap == 0U) {
        return;
    }
    if (src != (const char *)0) {
        while (src[i] != '\0' && i + 1U < cap) {
            dst[i] = src[i];
            i++;
        }
    }
    dst[i] = '\0';
}

#ifndef FB_BIOS_HEADLESS

FB_C_LOCAL void fb_bios_px(int x, int y, fb_u8 col) {
    if (x >= 0 && x < (int)FB_CRT_W && y >= fb_bios_clip_y0 && y < fb_bios_clip_y1) {
        fb_bios_target[(fb_u32)(y - fb_bios_clip_y0) * FB_CRT_W + (fb_u32)x] = col;
    }
}

FB_C_LOCAL void fb_bios_rect(int x, int y, int w, int h, fb_u8 col) {
    int yy;
    int x0 = x < 0 ? 0 : x;
    int y0 = y < fb_bios_clip_y0 ? fb_bios_clip_y0 : y;
    int x1 = (x + w) > (int)FB_CRT_W ? (int)FB_CRT_W : (x + w);
    int y1 = (y + h) > fb_bios_clip_y1 ? fb_bios_clip_y1 : (y + h);
    fb_u32 n;
    if (x0 >= x1 || y0 >= y1) {
        return;
    }
    n = (fb_u32)(x1 - x0);
    if (n == FB_CRT_W) {
        FB_BIOS_FILL(fb_bios_target + (fb_u32)(y0 - fb_bios_clip_y0) * FB_CRT_W, col, (fb_u32)(y1 - y0) * FB_CRT_W);
        return;
    }
    for (yy = y0; yy < y1; yy++) {
        FB_BIOS_FILL(fb_bios_target + (fb_u32)(yy - fb_bios_clip_y0) * FB_CRT_W + (fb_u32)x0, col, n);
    }
}

FB_C_LOCAL void fb_bios_frame(int x, int y, int w, int h, fb_u8 col) {
    fb_bios_rect(x, y, w, 1, col);
    fb_bios_rect(x, y + h - 1, w, 1, col);
    fb_bios_rect(x, y, 1, h, col);
    fb_bios_rect(x + w - 1, y, 1, h, col);
}

FB_C_LOCAL void fb_bios_draw_icon(fb_u8 dev_class, int x, int y, fb_u8 col) {
    int r;
    fb_u32 base;
    fb_u8 ic = dev_class < FB_BIOS_ICON_COUNT ? dev_class : 0U;
    base = (fb_u32)ic * FB_BIOS_ICON_SIZE;
    if (x < 0 || x + (int)FB_BIOS_ICON_SIZE > (int)FB_CRT_W ||
        y + (int)FB_BIOS_ICON_SIZE <= fb_bios_clip_y0 || y >= fb_bios_clip_y1) {
        return;
    }
    for (r = 0; r < (int)FB_BIOS_ICON_SIZE; r++) {
        int py = y + r;
        fb_u16 bits;
        if (py < fb_bios_clip_y0 || py >= fb_bios_clip_y1) {
            continue;
        }
        bits = fb_bios_icons_11x11[base + (fb_u32)r];
        if (bits != 0U) {
            fb_u8 *row = fb_bios_target + (fb_u32)(py - fb_bios_clip_y0) * FB_CRT_W + (fb_u32)x;
            fb_u16 mask = 0x0400U;
            int c;
            for (c = 0; c < (int)FB_BIOS_ICON_SIZE; c++) {
                if ((bits & mask) != 0U) {
                    row[c] = col;
                }
                mask >>= 1;
            }
        }
    }
}

FB_C_LOCAL fb_u32 fb_bios_strlen(const char *s) {
    fb_u32 n = 0U;
    if (s == (const char *)0) {
        return 0U;
    }
    while (s[n] != '\0') {
        n++;
    }
    return n;
}

FB_C_LOCAL void fb_bios_text5(const char *s, int x, int y, fb_u8 col, int align_right) {
    fb_u32 len = fb_bios_strlen(s);
    int cx = align_right ? (x - (int)(len * 5U)) : x;
    fb_u32 i;
    int r;
    if (y + 8 <= fb_bios_clip_y0 || y >= fb_bios_clip_y1) {
        return;
    }
    for (i = 0U; i < len; i++) {
        unsigned char ch = (unsigned char)s[i];
        if (ch > 32U && ch <= 126U && cx >= 0 && cx + 5 <= (int)FB_CRT_W) {
            const fb_u8 *glyph = fb_spleen_5x8 + (fb_u32)(ch - 32U) * 8U;
            for (r = 0; r < 8; r++) {
                int py = y + r;
                if (py >= fb_bios_clip_y0 && py < fb_bios_clip_y1) {
                    fb_u8 bits = glyph[r];
                    if (bits != 0U) {
                        fb_u8 *row = fb_bios_target + (fb_u32)(py - fb_bios_clip_y0) * FB_CRT_W + (fb_u32)cx;
                        if ((bits & 16U) != 0U) row[0] = col;
                        if ((bits & 8U)  != 0U) row[1] = col;
                        if ((bits & 4U)  != 0U) row[2] = col;
                        if ((bits & 2U)  != 0U) row[3] = col;
                        if ((bits & 1U)  != 0U) row[4] = col;
                    }
                }
            }
        }
        cx += 5;
    }
}

FB_C_LOCAL void fb_bios_text6(const char *s, int x, int y, fb_u8 col, int align_right) {
    fb_u32 len = fb_bios_strlen(s);
    int cx = align_right ? (x - (int)(len * 6U)) : x;
    fb_u32 i;
    int r;
    if (y + 12 <= fb_bios_clip_y0 || y >= fb_bios_clip_y1) {
        return;
    }
    for (i = 0U; i < len; i++) {
        unsigned char ch = (unsigned char)s[i];
        if (ch > 32U && ch <= 126U && cx >= 0 && cx + 6 <= (int)FB_CRT_W) {
            const fb_u8 *glyph = fb_spleen_6x12 + (fb_u32)(ch - 32U) * 12U;
            for (r = 0; r < 12; r++) {
                int py = y + r;
                if (py >= fb_bios_clip_y0 && py < fb_bios_clip_y1) {
                    fb_u8 bits = glyph[r];
                    if (bits != 0U) {
                        fb_u8 *row = fb_bios_target + (fb_u32)(py - fb_bios_clip_y0) * FB_CRT_W + (fb_u32)cx;
                        if ((bits & 32U) != 0U) row[0] = col;
                        if ((bits & 16U) != 0U) row[1] = col;
                        if ((bits & 8U)  != 0U) row[2] = col;
                        if ((bits & 4U)  != 0U) row[3] = col;
                        if ((bits & 2U)  != 0U) row[4] = col;
                        if ((bits & 1U)  != 0U) row[5] = col;
                    }
                }
            }
        }
        cx += 6;
    }
}

FB_C_LOCAL void fb_bios_text8(const char *s, int x, int y, fb_u8 col, int align_right) {
    fb_u32 len = fb_bios_strlen(s);
    int cx = align_right ? (x - (int)(len * 8U)) : x;
    fb_u32 i;
    int r;
    if (y + 16 <= fb_bios_clip_y0 || y >= fb_bios_clip_y1) {
        return;
    }
    for (i = 0U; i < len; i++) {
        unsigned char ch = (unsigned char)s[i];
        if (ch > 32U && ch <= 126U && cx >= 0 && cx + 8 <= (int)FB_CRT_W) {
            const fb_u8 *glyph = fb_spleen_8x16 + (fb_u32)(ch - 32U) * 16U;
            for (r = 0; r < 16; r++) {
                int py = y + r;
                if (py >= fb_bios_clip_y0 && py < fb_bios_clip_y1) {
                    fb_u8 bits = glyph[r];
                    if (bits != 0U) {
                        fb_u8 *row = fb_bios_target + (fb_u32)(py - fb_bios_clip_y0) * FB_CRT_W + (fb_u32)cx;
                        if ((bits & 128U) != 0U) row[0] = col;
                        if ((bits & 64U)  != 0U) row[1] = col;
                        if ((bits & 32U)  != 0U) row[2] = col;
                        if ((bits & 16U)  != 0U) row[3] = col;
                        if ((bits & 8U)   != 0U) row[4] = col;
                        if ((bits & 4U)   != 0U) row[5] = col;
                        if ((bits & 2U)   != 0U) row[6] = col;
                        if ((bits & 1U)   != 0U) row[7] = col;
                    }
                }
            }
        }
        cx += 8;
    }
}

FB_C_LOCAL void fb_bios_text12(const char *s, int x, int y, fb_u8 col, int align_right) {
    fb_u32 len = fb_bios_strlen(s);
    int cx = align_right ? (x - (int)(len * 12U)) : x;
    fb_u32 i;
    int r;
    if (y + 24 <= fb_bios_clip_y0 || y >= fb_bios_clip_y1) {
        return;
    }
    for (i = 0U; i < len; i++) {
        unsigned char ch = (unsigned char)s[i];
        if (ch >= (unsigned char)'a' && ch <= (unsigned char)'z') {
            ch = (unsigned char)(ch - 32U);
        }
        if (ch > 32U && ch <= 95U && cx >= 0 && cx + 12 <= (int)FB_CRT_W) {
            const fb_u16 *glyph = fb_spleen_12x24 + (fb_u32)(ch - 32U) * 24U;
            for (r = 0; r < 24; r++) {
                int py = y + r;
                if (py >= fb_bios_clip_y0 && py < fb_bios_clip_y1) {
                    fb_u16 bits = glyph[r];
                    if (bits != 0U) {
                        fb_u8 *row = fb_bios_target + (fb_u32)(py - fb_bios_clip_y0) * FB_CRT_W + (fb_u32)cx;
                        fb_u16 mask = 0x0800U;
                        int c;
                        for (c = 0; c < 12; c++) {
                            if ((bits & mask) != 0U) {
                                row[c] = col;
                            }
                            mask >>= 1;
                        }
                    }
                }
            }
        }
        cx += 12;
    }
}

#endif /* !FB_BIOS_HEADLESS */

FB_C_LOCAL fb_u32 fb_bios_fmt_u32(fb_u32 v, char *out) {
    char tmp[12];
    fb_u32 n = 0U;
    fb_u32 i;
    if (v == 0U) {
        out[0] = '0';
        out[1] = '\0';
        return 1U;
    }
    while (v > 0U && n < 10U) {
        tmp[n++] = (char)('0' + (v % 10U));
        v /= 10U;
    }
    for (i = 0U; i < n; i++) {
        out[i] = tmp[n - 1U - i];
    }
    out[n] = '\0';
    return n;
}

FB_C_LOCAL void fb_bios_fmt_hex8(fb_u32 v, char *out) {
    static const char hex[16] = {
        '0','1','2','3','4','5','6','7','8','9','A','B','C','D','E','F'
    };
    int i;
    for (i = 0; i < 8; i++) {
        out[i] = hex[(v >> (28 - i * 4)) & 0x0FU];
    }
    out[8] = '\0';
}

FB_C_LOCAL const char *fb_bios_class_tag(fb_u8 cls) {
    switch (cls) {
        case FB_DEV_CLASS_CRT: return "CRT";
        case FB_DEV_CLASS_DAC: return "DAC";
        case FB_DEV_CLASS_ROM: return "ROM";
        case FB_DEV_CLASS_PAD: return "PAD";
        case FB_DEV_CLASS_KBD: return "KBD";
        case FB_DEV_CLASS_NIC: return "NIC";
        case FB_DEV_CLASS_W32: return "W32";
        case FB_DEV_CLASS_SOC:   return "SOC";
        case FB_DEV_CLASS_GPU:   return "GPU";
        case FB_DEV_CLASS_FLASH: return "FLS";
        default:                 return "---";
    }
}

FB_C_LOCAL void fb_bios_detect_media_tag(fb_bios_t *b) {
    if (b->rom_buf == (fb_u8 *)0 || b->rom_recv < 4U) {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "ROM");
        return;
    }
    if ((b->rom_buf[0] == 'I' || b->rom_buf[0] == 'P') &&
        b->rom_buf[1] == 'W' && b->rom_buf[2] == 'A' && b->rom_buf[3] == 'D') {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "DOOM.WAD");
    } else if (b->rom_buf[0] == 'F' && b->rom_buf[1] == 'B' &&
               b->rom_buf[2] == 'S' && b->rom_buf[3] == '1') {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "TRACK.FSNG");
    } else if (b->rom_buf[0] == 'q' && b->rom_buf[1] == 'o' &&
               b->rom_buf[2] == 'a' && b->rom_buf[3] == 'f') {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "TAPE.QOA");
    } else if (b->rom_buf[0] == 'E' && b->rom_buf[1] == 'x' &&
               b->rom_buf[2] == 't' && b->rom_buf[3] == 'e') {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "TRACK.XM");
    } else if (b->rom_buf[0] == 'N' && b->rom_buf[1] == 'E' &&
               b->rom_buf[2] == 'S' && b->rom_buf[3] == 0x1AU) {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "CART.NES");
    } else if (b->rom_buf[0] == 'G' && b->rom_buf[1] == 'I' &&
               b->rom_buf[2] == 'F' && b->rom_buf[3] == '8') {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "SIGN.GIF");
    } else if (b->rom_buf[0] == 0x00U && b->rom_buf[1] == 'a' &&
               b->rom_buf[2] == 's' && b->rom_buf[3] == 'm') {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "FW.WASM");
    } else if (b->rom_recv >= 0x150U &&
               b->rom_buf[0x104] == 0xCEU && b->rom_buf[0x105] == 0xEDU &&
               b->rom_buf[0x106] == 0x66U && b->rom_buf[0x107] == 0x66U) {
        if ((b->rom_buf[0x143] & 0x80U) != 0U) {
            fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "CART.GBC");
        } else {
            fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "CART.GB");
        }
    } else {
        fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "ROM.BIN");
    }
}

/* Freeze physical slot order for FBB1, including zeroes for empty slots. */
FB_C_LOCAL fb_u32 fb_bios_ident_snapshot(const fb_bus_t *bus,
        fb_u8 records[FB_MAX_PORTS][FB_IDENT_REPLY_BYTES]) {
    fb_u32 i, mask = 0U;
    for (i = 0; i < FB_MAX_PORTS; ++i) {
        const fb_port_info_t *p = &bus->ports[i];
        fb_u8 *dst = records[i];
        if (!p->present || i == FB_JTAG_PORT) {
            fb_mem_zero(dst, FB_IDENT_REPLY_BYTES);
            continue;
        }
        mask |= 1U << i;
        dst[0] = FB_OP_IDENT;
        dst[1] = p->dev_class;
        dst[2] = p->abi_rev;
        dst[3] = p->flags;
        fb_wr_u32(dst+4, p->cap0);
        fb_wr_u32(dst+8, p->cap1);
        fb_mem_copy(dst+12, p->part_id, 12);
    }
    return mask;
}

FB_C_LOCAL void fb_bios_bus_clear(fb_bus_t *bus) {
    fb_u32 i;
    for (i = 0U; i < FB_MAX_PORTS; i++) {
        bus->ports[i].present = 0U;
        bus->ports[i].dev_class = 0U;
        bus->ports[i].abi_rev = 0U;
        bus->ports[i].flags = 0U;
        bus->ports[i].cap0 = 0U;
        bus->ports[i].cap1 = 0U;
        bus->ports[i].part_id[0] = '\0';
    }
    bus->crt_port = FB_PORT_NONE;
    bus->dac_port = FB_PORT_NONE;
    bus->rom_port = FB_PORT_NONE;
    bus->pad_port = FB_PORT_NONE;
    bus->kbd_port = FB_PORT_NONE;
    bus->nic_port = FB_PORT_NONE;
    bus->w32_port = FB_PORT_NONE;
    bus->soc_port = FB_PORT_NONE;
    bus->gpu_port = FB_PORT_NONE;
    bus->flash_port = FB_PORT_NONE;
    bus->device_count = 0U;
}

#ifdef FB_BIOS_TRANSPORT_OPS
FB_C_LOCAL int fb_bios_init_ops(
    fb_bios_t *b, const fb_bios_ops_t *ops, void *ctx, fb_u32 expected_crc32,
#else
FB_C_LOCAL void fb_bios_init(
    fb_bios_t *b,
#endif
    const char *board_code,
    fb_u8 *rom_buf,
    fb_u32 rom_cap,
    fb_u8 need_rom
) {
#ifdef FB_BIOS_TRANSPORT_OPS
    if (!b || !ops || !ops->rx_foreach || !ops->ident_probe || !ops->rom_query_info ||
        !ops->rom_read_chunk || !ops->crt_clear || !ops->crt_load_palette ||
        !ops->crt_blit_indexed_rect || !ops->dac_buzzer) return 0;
    b->ops = ops;
    b->ctx = ctx;
    b->expected_crc32 = expected_crc32;
#endif
    b->labels = (const fb_bios_labels_t *)0;
    fb_bios_bus_clear(&b->bus);
    b->rom_buf = rom_buf;
    b->rom_cap = rom_cap;
    b->rom_len = 0U;
    b->rom_recv = 0U;
    b->rom_rev = 0U;
    b->rom_crc = 0xFFFFFFFFU;
    b->phase = FB_BIOS_PHASE_ENUM_TX;
    b->need_rom = need_rom;
    b->err_code = FB_BIOS_ERR_NONE;
    b->prev_rom_chg = 0U;
    b->pal_sent = 0U;
    b->use_p3_palette = 0U;
    b->dirty_screen = 1U;
    b->chime_step = 0U;
#ifdef FB_BIOS_HEADLESS
    b->hold_ticks = 0U;
#else
    b->hold_ticks = 14U;
#endif
    b->wait_ticks = 0U;
    b->render_band_y = 0U;
    b->boot_tick = 0U;
    fb_bios_str_copy(b->board_code, sizeof(b->board_code), board_code);
    fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "ROM");
    b->err_msg[0] = '\0';
#ifdef FB_BIOS_TRANSPORT_OPS
    return 1;
#endif
}

/* Adapter-only entry point for a genuine BUS_CHG. Call between ticks,
 * after quiescing the payload and discarding replies from the old bus.
 * A changed image requires a fresh init with its admitted CRC. */
FB_C_LOCAL void fb_bios_bus_changed(fb_bios_t *b) {
    b->labels = (const fb_bios_labels_t *)0;
    fb_bios_bus_clear(&b->bus);
    b->rom_len = b->rom_recv = b->rom_rev = b->boot_tick = 0U;
    b->rom_crc = 0xFFFFFFFFU;
    b->phase = FB_BIOS_PHASE_ENUM_TX;
    b->err_code = FB_BIOS_ERR_NONE;
    b->err_msg[0] = '\0';
    b->wait_ticks = b->render_band_y = 0U;
    b->pal_sent = b->chime_step = 0U;
    b->dirty_screen = 1U;
    fb_bios_str_copy(b->media_tag, sizeof(b->media_tag), "ROM");
}

FB_C_LOCAL int fb_bios_is_rom_link_fault(fb_u8 code) {
    return code == FB_BIOS_ERR_NO_ROM || code == FB_BIOS_ERR_DMA_TIMEOUT;
}

FB_C_LOCAL const char *fb_bios_fault_subline_for(const fb_bios_t *b, fb_u8 code) {
    const fb_bios_labels_t *lbl = b ? b->labels : (const fb_bios_labels_t *)0;
    switch (code) {
        case FB_BIOS_ERR_NO_ROM:
        case FB_BIOS_ERR_DMA_TIMEOUT:
            return (lbl && lbl->sub_rom_link) ? lbl->sub_rom_link
                                              : "REPAIR COPPER TRACE AND PULSE RST OR ROM_CHG";
        case FB_BIOS_ERR_UNSUPPORTED_HW:
            return (lbl && lbl->sub_unsupported) ? lbl->sub_unsupported
                                                 : "HARDWARE CAPABILITY NOT PRESENT ON THIS PCB";
        case FB_BIOS_ERR_ROM_EMPTY:
        case FB_BIOS_ERR_ROM_TOO_BIG:
        case FB_BIOS_ERR_BAD_MEDIA:
        default:
            return (lbl && lbl->sub_bad_media) ? lbl->sub_bad_media
                                               : "FLASH VALID CART IMAGE AND PULSE ROM_CHG";
    }
}

FB_C_LOCAL const char *fb_bios_fault_subline(fb_u8 code) {
    return fb_bios_fault_subline_for((const fb_bios_t *)0, code);
}

FB_C_LOCAL int fb_bios_can_sleep(const fb_bios_t *b) {
    int has_crt;
    int has_dac;
    if (b == (const fb_bios_t *)0 || b->phase != FB_BIOS_PHASE_FAULT) {
        return 0;
    }
    has_crt = (b->bus.crt_port != FB_PORT_NONE);
    has_dac = (b->bus.dac_port != FB_PORT_NONE);
    return (!has_crt || !b->dirty_screen) && (!has_dac || b->chime_step == 0U);
}

FB_C_LOCAL void fb_bios_fail(fb_bios_t *b, fb_u8 code, const char *msg) {
    b->phase = FB_BIOS_PHASE_FAULT;
    b->err_code = code;
    fb_bios_str_copy(b->err_msg, sizeof(b->err_msg), msg);
    b->pal_sent = 0U;
    b->dirty_screen = (b->bus.crt_port != FB_PORT_NONE) ? 1U : 0U;
    b->render_band_y = 0U;
    b->chime_step = (b->bus.dac_port != FB_PORT_NONE) ? 1U : 0U;
}

#ifdef FB_BIOS_HEADLESS
FB_C_LOCAL void fb_bios_render_screen(fb_bios_t *b) {
    b->dirty_screen = 0U;
    b->render_band_y = 0U;
}
#else

FB_C_LOCAL void fb_bios_draw_pass(fb_bios_t *b, fb_u32 crt_h) {
    char buf[48];
    char num1[12];
    char num2[12];
    char hex8[10];
    fb_u32 p;
    fb_u32 i;
    int compact = (crt_h <= 200U);
    int hdr_h = compact ? 58 : 82;
    int die_y = compact ? 70 : 100;
    int die_h = compact ? 84 : 88;
    int slot_y0 = compact ? 68 : 98;
    int slot_step = compact ? 22 : 24;
    int slot_h = compact ? 19 : 20;
    int foot_y = compact ? 164 : 204;
    int is_fault = (b->phase == FB_BIOS_PHASE_FAULT);

    /* Top TX-02 warm paper header */
    fb_bios_rect(0, 0, (int)FB_CRT_W, hdr_h, FB_COL_PAPER);
    fb_bios_text12("COMPUTER", 14, compact ? 18 : 32, FB_COL_INK, 1);

    /* Right-aligned DX-<BOARD>-01 */
    buf[0] = 'D'; buf[1] = 'X'; buf[2] = '-';
    i = 3U;
    {
        fb_u32 j = 0U;
        while (b->board_code[j] != '\0' && i < 20U) {
            buf[i++] = b->board_code[j++];
        }
    }
    buf[i++] = '-'; buf[i++] = '0'; buf[i++] = '1'; buf[i] = '\0';
    fb_bios_text6(buf, 306, compact ? 6 : 10, FB_COL_INK, 1);
    fb_bios_text5("SILICON BIOS 1.0 // 0xFE", 306, compact ? 21 : 34, FB_COL_MUTED, 1);
    fb_bios_text12("FTBG SEMI", 306, compact ? 31 : 48, FB_COL_INK, 1);

    /* Razor horizon */
    fb_bios_rect(0, hdr_h, (int)FB_CRT_W, 1, FB_COL_INK);

    /* Deep teal PCB schematic field */
    fb_bios_rect(0, hdr_h + 1, (int)FB_CRT_W, (int)crt_h - hdr_h - 1, FB_COL_TEAL);

    /* Left orthographic FB-W32 die block */
    fb_bios_rect(14, die_y, 64, die_h, FB_COL_TEAL_DEEP);
    fb_bios_frame(14, die_y, 64, die_h, FB_COL_PAPER);
    fb_bios_rect(18, die_y + 4, 4, 4, FB_COL_YELLOW);
    fb_bios_text8((b->labels && b->labels->host_name) ? b->labels->host_name : "FB-W32",
                  22, die_y + 18, FB_COL_PAPER, 0);
    fb_bios_text5(b->board_code, 22, die_y + 38, FB_COL_CYAN, 0);
    if (is_fault) {
        buf[0] = 'E'; buf[1] = 'R'; buf[2] = 'R'; buf[3] = ' ';
        buf[4] = '0'; buf[5] = (char)('0' + (b->err_code % 10U)); buf[6] = '\0';
        fb_bios_text5(buf, 22, die_y + 52, FB_COL_YELLOW, 0);
    } else if (b->phase >= FB_BIOS_PHASE_HOLD) {
        fb_bios_text5("READY", 22, die_y + 52, FB_COL_YELLOW, 0);
    } else {
        fb_bios_text5("PROBING", 22, die_y + 52, FB_COL_PAPER, 0);
    }
    fb_bios_text5((b->labels && b->labels->bus_name) ? b->labels->bus_name : "FLINK 16P",
                  22, die_y + 66, FB_COL_CYAN, 0);

    /* Shared orthogonal PCB bus trunks for Col 0 (x=92) and Col 1 (x=204) */
    fb_bios_rect(92, slot_y0 - 5, 113, 1, FB_COL_TEAL_LINE);
    fb_bios_rect(92, slot_y0 - 5, 1, slot_step * 3 + 16, FB_COL_TEAL_LINE);
    fb_bios_rect(204, slot_y0 - 5, 1, slot_step * 3 + 16, FB_COL_TEAL_LINE);
    fb_bios_rect(91, slot_y0 - 6, 3, 3, FB_COL_TEAL_LINE);

    /* Up to 8 visible graphical port slots (prioritizing discovered ports across P0..PF) */
    {
        static const char hex_p[16] = {
            '0','1','2','3','4','5','6','7','8','9','A','B','C','D','E','F'
        };
        int is_rom_link_fault = is_fault && fb_bios_is_rom_link_fault(b->err_code);
        fb_u32 vis[8];
        fb_u32 vis_n = 0U;
        fb_u32 slot;
        for (p = 0U; p < FB_MAX_PORTS && vis_n < 8U; p++) {
            if (b->bus.ports[p].present || (is_rom_link_fault && b->bus.rom_port == (fb_u16)p)) {
                vis[vis_n++] = p;
            }
        }
        for (p = 0U; p < 8U && vis_n < 8U; p++) {
            fb_u32 k;
            int already = 0;
            for (k = 0U; k < vis_n; k++) {
                if (vis[k] == p) {
                    already = 1;
                    break;
                }
            }
            if (!already) {
                vis[vis_n++] = p;
            }
        }
        for (slot = 0U; slot < 8U; slot++) {
            int col = (slot < 4U) ? 0 : 1;
            int row = (int)(slot % 4U);
            int bx = col == 0 ? 104 : 214;
            int by = slot_y0 + row * slot_step;
            int trunk_x = col == 0 ? 92 : 204;
            fb_u32 port_idx = vis[slot];
            const fb_port_info_t *pi = &b->bus.ports[port_idx];
            int fault_slot = is_rom_link_fault && b->bus.rom_port == (fb_u16)port_idx;
            fb_u8 trace_col = fault_slot ? FB_COL_RED : (pi->present ? FB_COL_PAPER : FB_COL_TEAL_LINE);

            if (col == 0) {
                fb_bios_rect(78, by + 9, trunk_x - 77, 1, trace_col);
            }
            if (fault_slot) {
                fb_bios_rect(trunk_x, by + 9, 3, 1, FB_COL_RED);
                fb_bios_rect(trunk_x + 3, by + 6, 1, 7, FB_COL_RED);
                fb_bios_rect(trunk_x + 6, by + 6, 1, 7, FB_COL_RED);
                fb_bios_rect(trunk_x + 6, by + 9, bx - (trunk_x + 6), 1, FB_COL_RED);
            } else {
                fb_bios_rect(trunk_x, by + 9, bx - trunk_x, 1, trace_col);
                fb_bios_rect(trunk_x - 1, by + 8, 3, 3, trace_col);
            }

            fb_bios_rect(bx, by, 92, slot_h, fault_slot ? FB_COL_RED_DARK : (pi->present ? FB_COL_TEAL_DEEP : FB_COL_TEAL_DIM));
            fb_bios_frame(bx, by, 92, slot_h, fault_slot ? FB_COL_RED : (pi->present ? FB_COL_PAPER : FB_COL_TEAL_LINE));

            buf[0] = 'P'; buf[1] = hex_p[port_idx & 0x0FU]; buf[2] = '\0';
            if (pi->present && !fault_slot) {
                fb_u8 ic_col = (pi->dev_class == FB_DEV_CLASS_ROM || pi->dev_class == FB_DEV_CLASS_FLASH) ? FB_COL_YELLOW : FB_COL_PAPER;
                fb_bios_draw_icon(pi->dev_class, bx + 4, by + 4, ic_col);
                fb_bios_text5(buf, bx + 18, by + 2, FB_COL_YELLOW, 0);
                /* Compact 8-char part label */
                {
                    char short_part[10];
                    fb_u32 k = 0U;
                    while (k < 8U && pi->part_id[k] != '\0' && pi->part_id[k] != ' ') {
                        short_part[k] = pi->part_id[k];
                        k++;
                    }
                    short_part[k] = '\0';
                    fb_bios_text5(short_part, bx + 32, by + 2, FB_COL_PAPER, 0);
                }
                fb_bios_text5(fb_bios_class_tag(pi->dev_class), bx + 18, by + 10, FB_COL_CYAN, 0);
            } else if (fault_slot) {
                fb_bios_draw_icon(0U, bx + 4, by + 4, FB_COL_RED_LIGHT);
                fb_bios_text5(buf, bx + 18, by + 2, FB_COL_RED_LIGHT, 0);
                fb_bios_text5("FAULT", bx + 32, by + 2, FB_COL_WHITE, 0);
                fb_bios_text5("OPEN", bx + 18, by + 10, FB_COL_RED_LIGHT, 0);
            } else {
                fb_bios_draw_icon(0U, bx + 4, by + 4, FB_COL_TEAL_LINE);
                fb_bios_text5(buf, bx + 18, by + 2, FB_COL_TEAL_LINE, 0);
                fb_bios_text5("--", bx + 32, by + 2, FB_COL_TEAL_LINE, 0);
                fb_bios_text5("OPEN", bx + 18, by + 10, FB_COL_TEAL_LINE, 0);
            }
        }
    }

    /* Bottom DMA / Fault Footer */
    if (is_fault) {
        fb_bios_rect(0, foot_y + 2, (int)FB_CRT_W, (int)crt_h - (foot_y + 2), FB_COL_RED);
        buf[0] = 'E'; buf[1] = 'R'; buf[2] = 'R'; buf[3] = ' ';
        buf[4] = '0'; buf[5] = (char)('0' + (b->err_code % 10U));
        buf[6] = ' '; buf[7] = '/'; buf[8] = '/'; buf[9] = ' ';
        i = 10U;
        {
            fb_u32 j = 0U;
            while (b->err_msg[j] != '\0' && i < 36U) {
                buf[i++] = b->err_msg[j++];
            }
        }
        buf[i] = '\0';
        fb_bios_text8(buf, 14, foot_y + 6, FB_COL_WHITE, 0);
        fb_bios_text5(fb_bios_fault_subline_for(b, b->err_code), 14, foot_y + 24, FB_COL_RED_LIGHT, 0);
    } else {
        fb_u32 kb_now = b->rom_recv / 1024U;
        fb_u32 kb_tot = b->rom_len / 1024U;
        fb_u32 fill_w = 0U;
        fb_bios_rect(14, foot_y, 292, 1, FB_COL_TEAL_LINE);

        /* Left label: DMA <MEDIA> <NOW>/<TOT>K */
        buf[0] = 'D'; buf[1] = 'M'; buf[2] = 'A'; buf[3] = ' ';
        i = 4U;
        {
            fb_u32 j = 0U;
            while (b->media_tag[j] != '\0' && i < 16U) {
                buf[i++] = b->media_tag[j++];
            }
            buf[i++] = ' ';
            fb_bios_fmt_u32(kb_now, num1);
            j = 0U;
            while (num1[j] != '\0' && i < 28U) {
                buf[i++] = num1[j++];
            }
            buf[i++] = '/';
            fb_bios_fmt_u32(kb_tot, num2);
            j = 0U;
            while (num2[j] != '\0' && i < 38U) {
                buf[i++] = num2[j++];
            }
            buf[i++] = 'K';
            buf[i] = '\0';
        }
        fb_bios_text6(buf, 14, foot_y + 5, FB_COL_PAPER, 0);

        /* Right label: CRC <HEX8> once done, or 0xFE BUS OK */
        if (b->phase >= FB_BIOS_PHASE_HOLD) {
            buf[0] = 'C'; buf[1] = 'R'; buf[2] = 'C'; buf[3] = ' ';
            fb_bios_fmt_hex8(b->rom_crc ^ 0xFFFFFFFFU, hex8);
            for (i = 0U; i < 8U; i++) {
                buf[4U + i] = hex8[i];
            }
            buf[12] = '\0';
            fb_bios_text6(buf, 306, foot_y + 5, FB_COL_YELLOW, 1);
        } else {
            fb_bios_text6("0xFE BUS OK", 306, foot_y + 5, FB_COL_CYAN, 1);
        }

        if (b->rom_len > 0U) {
            fill_w = (b->rom_recv >= b->rom_len)
                ? 292U
                : (fb_u32)((b->rom_recv / 256U) * 292U / ((b->rom_len / 256U) + 1U));
            if (fill_w > 292U) {
                fill_w = 292U;
            }
        } else if (b->phase >= FB_BIOS_PHASE_HOLD) {
            fill_w = 292U;
        }
        fb_bios_rect(14, foot_y + 21, 292, 5, FB_COL_TEAL_DEEP);
        if (fill_w > 0U) {
            fb_bios_rect(14, foot_y + 21, (int)fill_w, 5, (b->phase >= FB_BIOS_PHASE_HOLD) ? FB_COL_YELLOW : FB_COL_PAPER);
        }
    }
}

FB_C_LOCAL void fb_bios_render_screen(fb_bios_t *b) {
    fb_u32 crt_h = FB_CRT_H;
    fb_u16 y_off = 0U;

    if (b->bus.crt_port == FB_PORT_NONE) {
        b->dirty_screen = 0U;
        b->render_band_y = 0U;
        return;
    }
    if (b->bus.crt_port < FB_MAX_PORTS && b->bus.ports[b->bus.crt_port].cap1 >= 160U &&
        b->bus.ports[b->bus.crt_port].cap1 <= FB_CRT_H) {
        crt_h = b->bus.ports[b->bus.crt_port].cap1;
    }
    if (b->bus.crt_port < FB_MAX_PORTS && b->bus.ports[b->bus.crt_port].cap1 > FB_CRT_H) {
        y_off = (fb_u16)((b->bus.ports[b->bus.crt_port].cap1 - FB_CRT_H) / 2U);
    }

    if (!b->pal_sent) {
        const fb_u8 *pal = b->use_p3_palette ? fb_bios_palette_p3_rgb : fb_bios_palette_rgb;
        if (b->bus.crt_port < FB_MAX_PORTS && b->bus.ports[b->bus.crt_port].cap1 > FB_CRT_H) {
            FB_BIOS_IO(b, crt_clear)(FB_BIOS_CTX(b) b->bus.crt_port,
                pal[FB_COL_WELL * 3U], pal[FB_COL_WELL * 3U + 1U], pal[FB_COL_WELL * 3U + 2U]);
        }
        FB_BIOS_IO(b, crt_load_palette)(FB_BIOS_CTX(b) b->bus.crt_port, pal, FB_BIOS_PAL_COUNT * 3U);
        b->pal_sent = 1U;
    }

#ifdef FB_BIOS_FULL_FB
    fb_bios_target = fb_bios_fb;
    fb_bios_clip_y0 = 0;
    fb_bios_clip_y1 = (int)crt_h;
    fb_bios_draw_pass(b, crt_h);
    {
        fb_u16 half_h = (fb_u16)(crt_h / 2U);
        fb_u32 half_bytes = FB_CRT_W * (fb_u32)half_h;
        FB_BIOS_IO(b, crt_blit_indexed_rect)(FB_BIOS_CTX(b) b->bus.crt_port, 0U, y_off, (fb_u16)FB_CRT_W, half_h, fb_bios_fb, half_bytes);
        FB_BIOS_IO(b, crt_blit_indexed_rect)(FB_BIOS_CTX(b) b->bus.crt_port, 0U, (fb_u16)(y_off + half_h), (fb_u16)FB_CRT_W, (fb_u16)(crt_h - (fb_u32)half_h), fb_bios_fb + half_bytes, FB_CRT_W * (crt_h - (fb_u32)half_h));
    }
    fb_bios_clip_y0 = 0;
    fb_bios_clip_y1 = (int)FB_CRT_H;
    b->render_band_y = 0U;
    b->dirty_screen = 0U;
#else
    /* Banded strip rendering (2.5 KiB default / 1.28 KiB MCU SRAM instead of 76.8 KiB) */
    {
        fb_u32 band_y = (fb_u32)b->render_band_y;
        fb_bios_target = fb_bios_band;
        while (band_y < crt_h) {
            fb_u32 bh = crt_h - band_y;
            if (bh > (fb_u32)FB_BIOS_BAND_H) {
                bh = (fb_u32)FB_BIOS_BAND_H;
            }
            fb_bios_clip_y0 = (int)band_y;
            fb_bios_clip_y1 = (int)(band_y + bh);
            fb_bios_draw_pass(b, crt_h);
            if (!FB_BIOS_IO(b, crt_blit_indexed_rect)(FB_BIOS_CTX(b)
                    b->bus.crt_port,
                    0U,
                    (fb_u16)(y_off + band_y),
                    (fb_u16)FB_CRT_W,
                    (fb_u16)bh,
                    fb_bios_band,
                    FB_CRT_W * bh)) {
                b->render_band_y = (fb_u16)band_y;
                b->dirty_screen = 1U;
                return;
            }
            band_y += bh;
        }
        b->render_band_y = 0U;
        b->dirty_screen = 0U;
    }
#endif
}
#endif /* FB_BIOS_HEADLESS */

FB_C_LOCAL void fb_bios_on_rx(fb_u16 port, const fb_u8 *data, fb_u32 len, void *ud) {
    fb_bios_t *b = (fb_bios_t *)ud;
    fb_u8 op;
    if (len == 0U) {
        return;
    }
    op = data[0];
#ifdef FB_BIOS_TRANSPORT_OPS
    if (port >= FB_MAX_PORTS || port == FB_JTAG_PORT) return;
    if (op == FB_OP_IDENT && (b->phase != FB_BIOS_PHASE_ENUM_WAIT ||
        len != FB_IDENT_REPLY_BYTES || b->bus.ports[port].present)) return;
#endif

    /* 0xFE IDENT 24-byte reply from any wired physical peripheral */
    if (op == FB_OP_IDENT && len >= FB_IDENT_REPLY_BYTES && port < FB_MAX_PORTS) {
        fb_port_info_t *pi = &b->bus.ports[port];
        fb_u32 i;
        if (!pi->present) {
            b->bus.device_count++;
        }
        pi->present = 1U;
        pi->dev_class = data[1];
        pi->abi_rev = data[2];
        pi->flags = data[3];
        pi->cap0 = fb_rd_u32(data + 4U);
        pi->cap1 = fb_rd_u32(data + 8U);
        for (i = 0U; i < 12U; i++) {
            pi->part_id[i] = (char)data[12U + i];
        }
        pi->part_id[12] = '\0';

        switch (pi->dev_class) {
            case FB_DEV_CLASS_CRT: if (b->bus.crt_port == FB_PORT_NONE) b->bus.crt_port = port; break;
            case FB_DEV_CLASS_DAC: if (b->bus.dac_port == FB_PORT_NONE) b->bus.dac_port = port; break;
            case FB_DEV_CLASS_ROM: if (b->bus.rom_port == FB_PORT_NONE) b->bus.rom_port = port; break;
            case FB_DEV_CLASS_PAD: if (b->bus.pad_port == FB_PORT_NONE) b->bus.pad_port = port; break;
            case FB_DEV_CLASS_KBD: if (b->bus.kbd_port == FB_PORT_NONE) b->bus.kbd_port = port; break;
            case FB_DEV_CLASS_NIC: if (b->bus.nic_port == FB_PORT_NONE) b->bus.nic_port = port; break;
            case FB_DEV_CLASS_W32:   if (b->bus.w32_port == FB_PORT_NONE) b->bus.w32_port = port; break;
            case FB_DEV_CLASS_SOC:   if (b->bus.soc_port == FB_PORT_NONE) b->bus.soc_port = port; break;
            case FB_DEV_CLASS_GPU:   if (b->bus.gpu_port == FB_PORT_NONE) b->bus.gpu_port = port; break;
            case FB_DEV_CLASS_FLASH: if (b->bus.flash_port == FB_PORT_NONE) b->bus.flash_port = port; break;
            default: break;
        }
        b->dirty_screen = 1U;
        return;
    }

    if (port != b->bus.rom_port) {
        return;
    }

    if (op == FB_ROM_OP_INFO && len >= 9U && b->phase == FB_BIOS_PHASE_ROM_INFO) {
        fb_u32 rlen = fb_rd_u32(data + 1U);
        fb_u32 rrev = fb_rd_u32(data + 5U);
        b->rom_len = rlen;
        b->rom_rev = rrev;
        b->rom_recv = 0U;
        b->rom_crc = 0xFFFFFFFFU;
        b->wait_ticks = 0U;
        if (rlen == 0U) {
            fb_bios_fail(b, FB_BIOS_ERR_ROM_EMPTY, "FB-ROM EMPTY");
        } else if (rlen > b->rom_cap || b->rom_buf == (fb_u8 *)0) {
            fb_bios_fail(b, FB_BIOS_ERR_ROM_TOO_BIG, "ROM EXCEEDS SRAM");
        } else {
            b->phase = FB_BIOS_PHASE_ROM_DMA;
            b->dirty_screen = 1U;
        }
        return;
    }

    if (op == FB_ROM_OP_READ && len >= 5U && b->phase == FB_BIOS_PHASE_ROM_DMA) {
        fb_u32 off = fb_rd_u32(data + 1U);
        fb_u32 chunk_len = len - 5U;
#ifdef FB_BIOS_TRANSPORT_OPS
        if (off > b->rom_len || chunk_len > b->rom_len - off ||
            chunk_len > FB_ROM_MAX_BURST) return;
#endif
        if (off == b->rom_recv && chunk_len > 0U && off + chunk_len <= b->rom_len) {
            FB_BIOS_COPY(b->rom_buf + off, data + 5U, chunk_len);
            b->rom_crc = fb_crc32_update(b->rom_crc, data + 5U, chunk_len);
            b->rom_recv += chunk_len;
            b->wait_ticks = 0U;
            if (off == 0U) {
                fb_bios_detect_media_tag(b);
                b->dirty_screen = 1U;
            }
            if ((b->rom_recv & 0x3FFFFU) < chunk_len || b->rom_recv >= b->rom_len) {
                b->dirty_screen = 1U;
            }
            if (b->rom_recv >= b->rom_len) {
#ifdef FB_BIOS_TRANSPORT_OPS
                if ((b->rom_crc ^ 0xFFFFFFFFU) != b->expected_crc32) {
                    fb_bios_fail(b, FB_BIOS_ERR_BAD_MEDIA, "ROM CRC MISMATCH");
                    return;
                }
#endif
                b->phase = FB_BIOS_PHASE_HOLD;
                b->wait_ticks = 0U;
                b->chime_step = (b->bus.dac_port != FB_PORT_NONE) ? 1U : 0U;
                b->dirty_screen = (b->bus.crt_port != FB_PORT_NONE) ? 1U : 0U;
            }
        }
    }
}

/* Step BIOS state machine. Cold after handoff (single branch unless ROM_CHG rises). */
FB_C_LOCAL fb_u8 fb_bios_tick(fb_bios_t *b, fb_u32 signals) {
    fb_u8 rom_chg = FB_BIOS_ROM_CHANGE(signals);
    fb_u8 rom_chg_rise = (fb_u8)(rom_chg != 0U && b->prev_rom_chg == 0U);
    fb_u8 bus_chg = FB_BIOS_BUS_CHANGE(signals);
    fb_u32 prev_recv;
    b->prev_rom_chg = rom_chg;

    /* Fast cold steady-state path: 0 packets, 0 host calls */
    if (b->phase == FB_BIOS_PHASE_HANDOFF) {
        if (!rom_chg_rise) {
            return FB_BIOS_EVT_RUNNING;
        }
        /* Hot-swapped EPROM cartridge: re-enter cold boot cleanly */
        fb_bios_bus_changed(b);
    }

    b->boot_tick++;
    prev_recv = b->rom_recv;
    FB_BIOS_IO(b, rx_foreach)(FB_BIOS_CTX(b) fb_bios_on_rx, (void *)b);

    if (b->phase == FB_BIOS_PHASE_FAULT && (rom_chg_rise || bus_chg)) {
        fb_bios_bus_changed(b);
    }

    /* Optional 2-tone piezo POST chime / fault buzz on discovered FB-DAC */
    if (b->chime_step > 0U) {
        if (b->bus.dac_port == FB_PORT_NONE) {
            b->chime_step = 0U;
        } else if (b->phase == FB_BIOS_PHASE_FAULT) {
            if (b->chime_step == 1U) {
                FB_BIOS_IO(b, dac_buzzer)(FB_BIOS_CTX(b) b->bus.dac_port, 220U, 95U);
                b->chime_step = 2U;
            } else if (b->chime_step == 7U) {
                FB_BIOS_IO(b, dac_buzzer)(FB_BIOS_CTX(b) b->bus.dac_port, 185U, 140U);
                b->chime_step = 0U;
            } else {
                b->chime_step++;
            }
        } else if (b->phase == FB_BIOS_PHASE_HOLD) {
            if (b->chime_step == 1U) {
                FB_BIOS_IO(b, dac_buzzer)(FB_BIOS_CTX(b) b->bus.dac_port, 880U, 45U);
                b->chime_step = 2U;
            } else if (b->chime_step == 4U) {
                FB_BIOS_IO(b, dac_buzzer)(FB_BIOS_CTX(b) b->bus.dac_port, 1318U, 70U);
                b->chime_step = 0U;
            } else {
                b->chime_step++;
            }
        }
    }

    if (b->phase == FB_BIOS_PHASE_ENUM_TX) {
        fb_u16 p;
        for (p = 0U; p < (fb_u16)FB_MAX_PORTS; p++) {
            if (p != (fb_u16)FB_JTAG_PORT) {
                FB_BIOS_IO(b, ident_probe)(FB_BIOS_CTX(b) p);
            }
        }
        b->phase = FB_BIOS_PHASE_ENUM_WAIT;
        b->wait_ticks = 0U;
        return FB_BIOS_EVT_BOOTING;
    }

    if (b->phase == FB_BIOS_PHASE_ENUM_WAIT) {
        b->wait_ticks++;
        if (b->dirty_screen && b->bus.crt_port != FB_PORT_NONE) {
            fb_bios_render_screen(b);
        }
        if (b->wait_ticks >= 2U) {
            if (b->bus.rom_port != FB_PORT_NONE &&
                (b->need_rom || (b->rom_buf != (fb_u8 *)0 && b->rom_cap > 0U))) {
                FB_BIOS_IO(b, rom_query_info)(FB_BIOS_CTX(b) b->bus.rom_port);
                b->phase = FB_BIOS_PHASE_ROM_INFO;
                b->wait_ticks = 0U;
            } else if (b->need_rom) {
                fb_bios_fail(b, FB_BIOS_ERR_NO_ROM, "FB-ROM NO REPLY");
            } else {
                b->phase = FB_BIOS_PHASE_HOLD;
                b->wait_ticks = 0U;
                b->chime_step = (b->bus.dac_port != FB_PORT_NONE) ? 1U : 0U;
                b->dirty_screen = (b->bus.crt_port != FB_PORT_NONE) ? 1U : 0U;
            }
        }
        return FB_BIOS_EVT_BOOTING;
    }

    if (b->phase == FB_BIOS_PHASE_ROM_INFO) {
        b->wait_ticks++;
        if (b->dirty_screen && b->rom_recv == prev_recv) {
            fb_bios_render_screen(b);
        }
        if (b->wait_ticks > 20U) {
            fb_bios_fail(b, FB_BIOS_ERR_NO_ROM, "ROM INFO TIMEOUT");
        }
        return FB_BIOS_EVT_BOOTING;
    }

    if (b->phase == FB_BIOS_PHASE_ROM_DMA) {
        fb_u32 off = b->rom_recv;
        int burst;
        b->wait_ticks++;
        if (b->wait_ticks > 25U) {
            fb_bios_fail(b, FB_BIOS_ERR_DMA_TIMEOUT, "ROM DMA TIMEOUT");
            fb_bios_render_screen(b);
            return FB_BIOS_EVT_FAULT;
        }
        if (b->dirty_screen && b->rom_recv == prev_recv) {
            fb_bios_render_screen(b);
        }
        /* Pipeline ROM bursts per tick (override FB_BIOS_DMA_BURSTS / FB_BIOS_DMA_CHUNK for lower crystals) */
#ifndef FB_BIOS_DMA_BURSTS
#define FB_BIOS_DMA_BURSTS 2
#endif
#ifndef FB_BIOS_DMA_CHUNK
#define FB_BIOS_DMA_CHUNK FB_ROM_MAX_BURST
#endif
        for (burst = 0; burst < FB_BIOS_DMA_BURSTS && off < b->rom_len; burst++) {
            fb_u32 rem = b->rom_len - off;
            fb_u16 req = (fb_u16)(rem > (fb_u32)FB_BIOS_DMA_CHUNK ? (fb_u32)FB_BIOS_DMA_CHUNK : rem);
            FB_BIOS_IO(b, rom_read_chunk)(FB_BIOS_CTX(b) b->bus.rom_port, off, req);
            off += (fb_u32)req;
        }
        return FB_BIOS_EVT_BOOTING;
    }

    if (b->phase == FB_BIOS_PHASE_HOLD) {
        if (b->dirty_screen && b->rom_recv == prev_recv) {
            fb_bios_render_screen(b);
        }
        if (!b->dirty_screen) {
            b->wait_ticks++;
        }
        if (b->wait_ticks >= (fb_u16)b->hold_ticks) {
            b->phase = FB_BIOS_PHASE_HANDOFF;
            return FB_BIOS_EVT_READY;
        }
        return FB_BIOS_EVT_BOOTING;
    }

    /* FB_BIOS_PHASE_FAULT */
    if (b->dirty_screen) {
        fb_bios_render_screen(b);
    }
    return FB_BIOS_EVT_FAULT;
}

#endif /* FB_BIOS_IMPLEMENTATION */
#undef FB_BIOS_COPY
#undef FB_BIOS_FILL
#undef FB_BIOS_IO
#undef FB_BIOS_CTX
#undef FB_BIOS_ROM_CHANGE
#undef FB_BIOS_BUS_CHANGE
#endif /* FB_BIOS_CORE_H */
