/* A freestanding FE-POSIX v1 host running entirely inside an FBA1 guest. */
#define FB_HAS_MEMMAP
#define FB_HAL_IMPLEMENTATION
#define FB_BIOS_IMPLEMENTATION
#include "board/fb_bios.h"
#include "fe_bridge_fba1.h"

#define PIN_SW_NO_SFX (1U << 4)
#define PIN_BTN_MENU  (1U << 5)
#define PIN_BTN_USE   (1U << 6)
#define LED_RUN       (1U << 0)
#define LED_DMA       (1U << 1)
#define LED_SFX       (1U << 2)
#define LED_DMG       (1U << 3)

#define CRT_REFILL 44000U
#define CRT_BUCKET 88000U
#define PCM_FRAMES (FB_DAC_SAMPLE_RATE / FB_TICK_HZ)
#define DAC_SAMPLES (FB_DAC_IN_SAMPLE_RATE / FB_TICK_HZ)
#define TX_BYTES (96U * 1024U)
#define MAX_COMMANDS 64U
#define MAX_SYSCALLS 64U
#define FEATURE(op) (1U << ((op) - 1U))

static fb_bios_t g_bios;
static fb_arena_t g_arena;
static const char *g_path;
static fb_mem_region_t g_map[6];
static fb_u8 g_tx[TX_BYTES] __attribute__((aligned(16)));
static fb_i16 g_pcm[DAC_SAMPLES];
static fb_u8 g_palette[FE_PALETTE_BYTES], g_pending_palette[FE_PALETTE_BYTES];
static fb_u8 g_screen[FB_CRT_W * FB_CRT_H], g_deferred[sizeof(g_screen)];
static fb_u32 g_credit, g_width, g_height;
static fb_u32 g_texture, g_tex_w, g_tex_h;
static fb_u32 g_syscalls_left, g_io_left;
static int g_waiting;
static int g_muted;
static int g_alert;

/* The cart and vendor own process-global state, including mutable initialized
 * tables and function-local statics. Save the pristine data/BSS once, excluding
 * the large SRAM banks themselves. The linker keeps the stack outside this
 * range. A physical media/bus change can then start a fresh cart in situ. */
extern fb_u8 __global_base[], __data_end[];
static struct {
    fb_u8 g_rom_buf[FB_ROM_MAX_CAPACITY];
    fb_u8 heap[12U << 20];
    fb_u8 cold[2U << 20];
} sram __attribute__((aligned(16)));

#define MAX_INIT_IO    ((fb_u32)sizeof(sram.g_rom_buf) + FE_MAX_REQUEST)
#define MAX_SYSCALL_IO ((fb_u32)sizeof(sram.g_rom_buf) + FE_MAX_REQUEST)

static const char *default_mount(const fb_u8 *rom, fb_u32 len) {
    (void)rom;
    return len ? "/mnt/rom" : (const char *)0;
}

static void default_actions(const fe_tick_in_t *in, const fb_u8 *keys, fb_u32 count) {
    (void)in;
    (void)keys;
    (void)count;
}

static int default_alert(void) {
    return 0;
}

#if defined(__GNUC__) || defined(__clang__)
__attribute__((weak))
#endif
const fe_fba1_cart_t fe_fba1_cart = {
    "FB-FE1", "FE_PALETTE", "FE_SCREEN0", "FE_PCM_MIX", "FE_ROM_IMG", "FE_HEAP",
    default_mount, default_actions, default_alert
};

static void reset_syscall_budget(int is_init) {
    g_syscalls_left = MAX_SYSCALLS;
    g_io_left = is_init ? MAX_INIT_IO : MAX_SYSCALL_IO;
}

static void clear_syscall_budget(void) {
    g_syscalls_left = 0U;
    g_io_left = 0U;
}

static int charge_syscall(fb_u32 req_len, fb_u32 rsp_cap) {
    if (g_syscalls_left == 0U || req_len > g_io_left || rsp_cap > g_io_left - req_len) {
        return 0;
    }
    g_syscalls_left -= 1U;
    g_io_left -= req_len + rsp_cap;
    return 1;
}

static void fail_bios(fb_u8 code, const char *msg) {
    fb_bios_fail(&g_bios, code, msg);
    fb_pins_write(LED_DMG | (fb_bios_can_sleep(&g_bios) ? (1U << FB_PIN_OUT_SLEEP) : 0U));
}

static int cold_image(int restore) {
    fb_u32 head = fb_fba1_offset(&sram) - fb_fba1_offset(__global_base);
    fb_u8 *after = __global_base + head + sizeof(sram);
    fb_u32 tail = fb_fba1_offset(__data_end) - fb_fba1_offset(after);
    if (head > sizeof(sram.cold) || tail > sizeof(sram.cold) - head) return 0;
    if (restore) {
        fb_copy_bytes(__global_base, sram.cold, head);
        fb_copy_bytes(after, sram.cold + head, tail);
        fb_fill_bytes(sram.heap, 0, sizeof(sram.heap));
    } else {
        fb_copy_bytes(sram.cold, __global_base, head);
        fb_copy_bytes(sram.cold + head, after, tail);
    }
    return 1;
}

fb_u8 *fe_fba1_rom(void) { return sram.g_rom_buf; }

void *fe_fba1_alloc(fb_u32 bytes) {
    return fb_arena_alloc_aligned(&g_arena, bytes, 16U);
}

void fe_fba1_free(void *ptr) {
    /* The cart owns a zone allocator. Reclaim the whole bank on cold boot. */
    (void)ptr;
}

static const fb_mem_region_t *fb_user_memmap(void) { return g_map; }

static void region(fb_u32 i, const char *name, const void *ptr, fb_u32 len, fb_u32 flags) {
    fb_bios_str_copy(g_map[i].name, sizeof(g_map[i].name), name);
    g_map[i].addr = fb_fba1_offset(ptr);
    g_map[i].size = len;
    g_map[i].flags = flags | FB_MEM_FLAG_READ;
}

static void map_sram(void) {
    region(0, fe_fba1_cart.palette ? fe_fba1_cart.palette : "FE_PALETTE",
           g_palette, sizeof(g_palette), FB_MEM_FLAG_VIDEO);
    region(1, fe_fba1_cart.screen ? fe_fba1_cart.screen : "FE_SCREEN0",
           g_screen, sizeof(g_screen), FB_MEM_FLAG_VIDEO);
    region(2, fe_fba1_cart.mix ? fe_fba1_cart.mix : "FE_PCM_MIX",
           g_pcm, sizeof(g_pcm), FB_MEM_FLAG_AUDIO);
    region(3, fe_fba1_cart.rom ? fe_fba1_cart.rom : "FE_ROM_IMG",
           sram.g_rom_buf, sizeof(sram.g_rom_buf), 0);
    region(4, fe_fba1_cart.heap ? fe_fba1_cart.heap : "FE_HEAP",
           sram.heap, sizeof(sram.heap), FB_MEM_FLAG_WRITE);
}

static fb_i32 host_caps(fb_u8 *out, fb_u32 cap) {
    fe_host_caps_t c;
    const fb_bus_t *bus = &g_bios.bus;
    fb_mem_zero(&c, sizeof(c));
    c.schema = FE_HOST_CAPS_SCHEMA;
    c.bytes = FE_HOST_CAPS_BYTES;
    c.fe_abi = FE_POSIX_ABI_VERSION;
    /* Opcode support is independent of whether a sink is currently plugged
     * in. No GPU features until a real FB-GPU command transport exists. */
    c.feature_bits = FE_FEATURE_INDEXED | FEATURE(FE_CMD_AUDIO_PCM_PUSH) |
                     FEATURE(FE_CMD_SET_UI_PROP);
    c.device_bits = FE_DEVICE_INPUT; /* The front panel is wired to GPIO. */
    if (bus->crt_port != FB_PORT_NONE) {
        c.device_bits |= FE_DEVICE_DISPLAY;
        c.display_width = bus->ports[bus->crt_port].cap0;
        c.display_height = bus->ports[bus->crt_port].cap1;
        c.refresh_millihz = FB_TICK_HZ * 1000U;
    }
    if (bus->dac_port != FB_PORT_NONE) c.device_bits |= FE_DEVICE_AUDIO;
    c.pcm_rate = FB_DAC_SAMPLE_RATE;
    c.max_pcm_frames = PCM_FRAMES;
    c.max_tx_bytes = sizeof(g_tx);
    c.max_commands = MAX_COMMANDS;
    c.max_decoded_bytes = sizeof(g_tx) + 256U * MAX_COMMANDS;
    c.max_texture_edge = FB_CRT_W;
    c.max_texture_bytes = sizeof(g_screen);
    c.max_live_asset_bytes = sizeof(g_screen) + sizeof(g_palette);
    c.max_request = FE_MAX_REQUEST;
    c.max_response = FE_MAX_RESPONSE;
    c.max_syscalls = MAX_SYSCALLS;
    c.max_syscall_io = MAX_SYSCALL_IO;
    c.max_init_io = MAX_INIT_IO;
    c.max_file_bytes = g_bios.rom_len;
    c.granted_authority = FE_CAP_FILES;
    return fe_host_caps_encode(&c, out, cap);
}

fb_i32 fe_sys(fe_host_h h, fb_u32 op, const fb_u8 *req, fb_u32 n, fb_u8 *out, fb_u32 cap) {
    fe_view_t v;
    fb_u32 off, count;
    fb_i32 rc;
    (void)h;
    if (!req || !out || n == 0U || n > FE_MAX_REQUEST || cap == 0U || cap > FE_MAX_RESPONSE)
        return FE_ERR_INVALID;
    if (!charge_syscall(n, cap)) return FE_ERR_OVERFLOW;
    rc = fe_request_decode(op, req, n, &v);
    if (rc) return rc;
    if (op == FE_SYS_HOST_CAPS) return host_caps(out, cap);
    if (op == FE_SYS_CVAR_GET_F32) return fe_reply_encode(&v, 0, 0, out, cap);
    if (op != FE_SYS_VFS_STAT && op != FE_SYS_VFS_READ) return FE_ERR_UNSUPPORTED;
    if (!g_path || !fb_str_eq_cstr(fb_str_make((const char *)req + v.off[0], v.len[0]), g_path))
        return FE_ERR_NOT_FOUND;
    if (op == FE_SYS_VFS_STAT) {
        v.u[0] = g_bios.rom_len;
        return fe_reply_encode(&v, 0, 0, out, cap);
    }
    off = v.u[0];
    count = v.u[1];
    if (off > g_bios.rom_len) return FE_ERR_INVALID;
    if (count > cap) return FE_ERR_OVERFLOW;
    if (count > g_bios.rom_len - off) count = g_bios.rom_len - off;
    if (out != sram.g_rom_buf + off) fb_copy_bytes(out, sram.g_rom_buf + off, count);
    return (fb_i32)count;
}

/* Unaligned little-endian loads compile to i32.load without aliasing casts. */
static int differs(const fb_u8 *a, const fb_u8 *b, fb_u32 len) {
    while (len >= 4) {
        if (fb_rd_u32(a) != fb_rd_u32(b)) return 1;
        a += 4;
        b += 4;
        len -= 4;
    }
    while (len--) if (*a++ != *b++) return 1;
    return 0;
}

static void scanout(const fe_view_t *v) {
    const fb_u8 *pixels = g_deferred;
    fb_u32 w, h, first = 0, end, offset, bytes, cost;
    fb_u16 port = g_bios.bus.crt_port;
    int palette_dirty;
    if (port == FB_PORT_NONE || (!v && !g_waiting)) return;
    /* The FE texture advances on upload. The probe and diff baseline only
     * advance on a successful blit. Newer uploads supersede deferred ones. */
    if (v) {
        g_texture = v->u[0];
        g_tex_w = v->u[1];
        g_tex_h = v->u[2];
        pixels = g_tx + v->off[0];
        if (v->len[1]) fb_copy_bytes(g_pending_palette, g_tx + v->off[1], FE_PALETTE_BYTES);
    }
    w = g_tex_w;
    end = h = g_tex_h;
    g_waiting = 0;
    palette_dirty = !g_width || differs(g_palette, g_pending_palette, FE_PALETTE_BYTES);
    if (!palette_dirty && w == g_width && h == g_height) {
        while (first < h && !differs(pixels + first*w, g_screen + first*w, w)) ++first;
        if (first == h) return;
        while (end > first && !differs(pixels + (end-1)*w, g_screen + (end-1)*w, w)) --end;
    }
    /* The CRT resolves indices on write. Commit a palette change together
     * with a full repaint, never ahead of the pixels it belongs to. */
    offset = first * w;
    bytes = (end - first) * w;
    cost = bytes + 9U + (palette_dirty ? 1U + FE_PALETTE_BYTES : 0U);
    /* A 320x200 frame is smaller than the original 320x240 scanout.
     * Reserve two ticks for a full repaint to retain the 30 Hz cadence. */
    if (bytes == w*h && cost > CRT_REFILL) cost = CRT_BUCKET;
    if (cost > g_credit) {
        if (v) fb_copy_bytes(g_deferred, pixels, w*h);
        g_waiting = 1;
        return;
    }
    if (palette_dirty) fb_crt_load_palette(port, g_pending_palette, FE_PALETTE_BYTES);
    if (!fb_crt_blit_indexed_rect(port, 0, (fb_u16)first, (fb_u16)w, (fb_u16)(end-first),
                                  pixels + offset, bytes)) return;
    if (palette_dirty) fb_copy_bytes(g_palette, g_pending_palette, FE_PALETTE_BYTES);
    fb_copy_bytes(g_screen + offset, pixels + offset, bytes);
    g_map[1].size = w*h;
    g_width = w;
    g_height = h;
    g_credit -= cost;
}

static int audio(const fe_view_t *v, int mute) {
    fb_u16 port = g_bios.bus.dac_port;
    fb_u32 i, channels = v->u[1];
    const fb_u8 *p = g_tx + v->off[0];
    int audible = 0;
    if (port == FB_PORT_NONE) return 0;
    if (mute && !g_muted) fb_dac_mute(port);
    g_muted = mute;
    for (i = 0; i < v->u[2]/2; ++i) {
        /* Average both channels and both time samples before decimation. */
        float s = fb_rd_f32(p)*0.5f + fb_rd_f32(p+4)*0.5f;
        if (channels == 2) s = s*0.5f + fb_rd_f32(p+8)*0.25f + fb_rd_f32(p+12)*0.25f;
        p += 8*channels;
        if (s > 1.0f) s = 1.0f;
        if (s < -1.0f) s = -1.0f;
        g_pcm[i] = mute ? 0 : (fb_i16)(s * (s < 0 ? 32768.0f : 32767.0f));
        if (g_pcm[i] > 800 || g_pcm[i] < -800) audible = 1;
    }
    if (!mute) fb_dac_pcm_i16(port, g_pcm, i);
    return audible;
}

/* Validate the entire immutable frame before committing any sink or LED. */
static fb_i32 consume(fb_u32 len, fb_u32 pins, fb_u32 *leds_out) {
    fe_view_t v, video, pcm;
    fb_u32 at = 0, count = 0, leds = 0;
    int has_video = 0, has_pcm = 0, has_alert = 0, staged_alert = 0;
    if (len > sizeof(g_tx) || (len & 15U)) return FE_ERR_INVALID;
    while (at < len) {
        if (++count > MAX_COMMANDS || fe_tx_next(g_tx, len, FE_CAP_FILES, &at, &v))
            return FE_ERR_INVALID;
        switch (v.op) {
        case FE_CMD_TEX_UPLOAD_INDEXED:
            if (has_video || v.u[1] > FB_CRT_W || v.u[2] > FB_CRT_H) return FE_ERR_INVALID;
            if (!v.len[1] && g_bios.bus.crt_port != FB_PORT_NONE &&
                (v.u[0] != g_texture || v.u[1] != g_tex_w || v.u[2] != g_tex_h))
                return FE_ERR_INVALID;
            video = v;
            has_video = 1;
            break;
        case FE_CMD_AUDIO_PCM_PUSH:
            if (has_pcm || v.u[2] > PCM_FRAMES || (v.u[2] & 1U)) return FE_ERR_INVALID;
            pcm = v;
            has_pcm = 1;
            break;
        case FE_CMD_SET_UI_PROP:
            if (v.u[0] == FE_UI_PROP_ALERT && v.u[1] == 1U) {
                has_alert = 1;
                staged_alert = (v.f[0] != 0.0f);
            }
            break;
        default:
            return FE_ERR_UNSUPPORTED;
        }
    }
    scanout(has_video ? &video : 0);
    if (has_pcm && audio(&pcm, (pins & PIN_SW_NO_SFX) != 0)) leds |= LED_SFX;
    if (has_alert) g_alert = staged_alert;
    if (g_alert) leds |= LED_DMG;
    *leds_out = leds;
    return FE_OK;
}

static fe_tick_in_t g_input;
static fb_u16 g_pad;
static fb_i8 g_lx, g_ly, g_rx;
static fb_u8 g_keys[128]; /* FB-KBD ASCII report capacity. */
static fb_u32 g_nkeys;

static void receive(fb_u16 port, const fb_u8 *data, fb_u32 len, void *ctx) {
    (void)ctx;
    if (port == g_bios.bus.pad_port && len == FB_PAD_REPORT_BYTES && data[0] == FB_PAD_OP_REPORT) {
        g_pad = data[7] ? fb_rd_u16(data + 1) : 0;
        g_lx = data[7] ? (fb_i8)data[3] : 0;
        g_ly = data[7] ? (fb_i8)data[4] : 0;
        g_rx = data[7] ? (fb_i8)data[5] : 0;
    } else if (port == g_bios.bus.kbd_port) {
        if (len > sizeof(g_keys) - g_nkeys) len = sizeof(g_keys) - g_nkeys;
        fb_copy_bytes(g_keys + g_nkeys, data, len);
        g_nkeys += len;
    }
}

static float axis(fb_i8 x) {
    return (x < -16 || x > 16) ? (float)x / 127.0f : 0.0f;
}

static void input_frame(fb_u32 pins) {
    fb_u32 buttons = 0;
    float side;
    g_nkeys = 0;
    fb_rx_foreach(receive, 0);
    if (g_pad & FB_BTN_A) buttons |= FE_BTN_PRIMARY;
    if (g_pad & FB_BTN_B) buttons |= FE_BTN_INTERACT;
    if (g_pad & FB_BTN_X) buttons |= FE_BTN_SPRINT;
    if ((g_pad & FB_BTN_START) || (pins & PIN_BTN_USE)) buttons |= FE_BTN_JUMP;
    if ((g_pad & FB_BTN_SELECT) || (pins & PIN_BTN_MENU)) buttons |= FE_BTN_ALT_1;
    ++g_input.tick;
    g_input.dt_units_300 = FE_TIME_STEP_60HZ;
    g_input.time_units_300 += g_input.dt_units_300;
    g_input.dt_sec = 1.0f / FB_TICK_HZ;
    g_input.buttons_pressed = buttons & ~g_input.buttons;
    g_input.buttons_released = g_input.buttons & ~buttons;
    g_input.buttons = buttons;
    g_input.move_forward = (g_pad & FB_BTN_UP) ? 1.0f :
                           (g_pad & FB_BTN_DOWN) ? -1.0f : -axis(g_ly);
    side = (g_pad & FB_BTN_LEFT) ? -1.0f : (g_pad & FB_BTN_RIGHT) ? 1.0f : 0.0f;
    g_input.move_right = (g_pad & FB_BTN_Y) ? side : axis(g_lx);
    g_input.look_yaw -= 0.125f * ((g_pad & FB_BTN_Y) ? axis(g_rx) : side + axis(g_rx));
    if (fe_fba1_cart.actions) fe_fba1_cart.actions(&g_input, g_keys, g_nkeys);
}

static void boot(int restart) {
    int ok = cold_image(restart);
    const char *board_code = fe_fba1_cart.board_code ? fe_fba1_cart.board_code : "FB-FE1";
    fb_tx_reset();
    fb_rx_reset();
    fb_arena_init(&g_arena, sram.heap, sizeof(sram.heap));
    fb_bios_init(&g_bios, board_code, sram.g_rom_buf, sizeof(sram.g_rom_buf), 0U);
    g_bios.hold_ticks = 8;
    g_credit = CRT_BUCKET;
    g_alert = 0;
    clear_syscall_budget();
    map_sram();
    fb_pins_write(LED_DMA);
    if (!ok) fail_bios(FB_BIOS_ERR_BAD_MEDIA, "SRAM IMAGE TOO BIG");
}

FB_EXPORT void init(void) {
    boot(0);
}

FB_EXPORT void tick(fb_u32 frame) {
    fb_u32 pins = fb_pins_read();
    fb_u32 leds = 0U;
    fb_u8 event, wire[FE_TICK_BYTES];
    fb_i32 rc, len;
    (void)frame;
    fb_tx_reset();
    if ((pins & (1U << FB_PIN_BUS_CHG)) || ((pins & FB_ROM_PIN_CHG) && !g_bios.prev_rom_chg)) {
        if (g_bios.phase == FB_BIOS_PHASE_HANDOFF) fe_cart_destroy();
        boot(1);
        g_bios.prev_rom_chg = (fb_u8)((pins & FB_ROM_PIN_CHG) != 0U);
        pins &= ~(1U << FB_PIN_BUS_CHG);
    }
    event = fb_bios_tick(&g_bios, pins);
    if (event == FB_BIOS_EVT_BOOTING) {
        fb_pins_write(LED_DMA);
        return;
    }
    if (event == FB_BIOS_EVT_FAULT) {
        fb_pins_write(LED_DMG | (fb_bios_can_sleep(&g_bios) ? (1U << FB_PIN_OUT_SLEEP) : 0U));
        return;
    }
    if (event == FB_BIOS_EVT_READY) {
        g_map[3].size = g_bios.rom_len;
        if (g_bios.bus.rom_port != FB_PORT_NONE) {
            g_path = fe_fba1_cart.mount
                ? fe_fba1_cart.mount(sram.g_rom_buf, g_bios.rom_len)
                : default_mount(sram.g_rom_buf, g_bios.rom_len);
            if (!g_path) {
                fail_bios(FB_BIOS_ERR_BAD_MEDIA, "INVALID CART");
                return;
            }
        } else {
            g_path = (const char *)0;
        }
        reset_syscall_budget(1);
        rc = fe_cart_init(0);
        clear_syscall_budget();
        if (rc != FE_OK || g_arena.overflow) {
            if (rc == FE_ERR_UNSUPPORTED) {
                fail_bios(FB_BIOS_ERR_UNSUPPORTED_HW, "NEEDS 3D GPU OR WORLD HOST");
            } else if (rc == FE_ERR_NOT_FOUND && g_bios.bus.rom_port == FB_PORT_NONE) {
                fail_bios(FB_BIOS_ERR_NO_ROM, "FB-ROM NO REPLY");
            } else {
                fail_bios(FB_BIOS_ERR_BAD_MEDIA, "INVALID CART");
            }
            return;
        }
    }
    g_credit += CRT_REFILL;
    if (g_credit > CRT_BUCKET) g_credit = CRT_BUCKET;
    input_frame(pins);
    if (fe_tick_encode(wire, sizeof(wire), &g_input)) {
        rc = FE_ERR_INVALID;
    } else {
        reset_syscall_budget(0);
        len = fe_cart_tick(0, wire, sizeof(wire), g_tx, sizeof(g_tx));
        clear_syscall_budget();
        if (len < 0) {
            rc = len;
        } else {
            rc = consume((fb_u32)len, pins, &leds);
        }
    }
    if (rc < 0 || g_arena.overflow) {
        fe_cart_destroy();
        if (rc == FE_ERR_UNSUPPORTED) {
            fail_bios(FB_BIOS_ERR_UNSUPPORTED_HW, "NEEDS 3D GPU OR WORLD HOST");
        } else {
            fail_bios(FB_BIOS_ERR_BAD_MEDIA, "CART ERROR");
        }
        return;
    }
    if (fe_fba1_cart.alert && fe_fba1_cart.alert()) leds |= LED_DMG;
    fb_pins_write(LED_RUN | leds);
}
