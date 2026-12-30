/*
 * host_bios.c - Canonical WebGPU Host #5 Stage 0 BIOS (Zero-Import Freestanding Wasm32)
 *
 * Uses the real Computer Stage 0 BIOS state machine (sdk/fb_bios_core.h in OPS mode)
 * with browser-honest labels, verifies cart IEEE CRC-32 + SHA-256 against independent
 * boot.json metadata, and produces the canonical 640-byte FBB1 boot-info block.
 *
 * Strict ISO C89: compiles with -std=c89 -pedantic -Wall -Wextra -Werror.
 */
#define FB_BIOS_IMPLEMENTATION
#define FB_BIOS_TRANSPORT_OPS
#define FB_BIOS_FULL_FB
#define FB_BIOS_DMA_BURSTS 8

#include "fb_bios_core.h"
#include "fb_boot_info.h"
#include "efi/image_sha.h"

#define EX(name) __attribute__((export_name(#name))) fb_u32 name
/* The socket stages one chunk. tail_feed authenticates all remaining bytes. */
#define HOST_ROM_WINDOW      65536U
#define HOST_TAIL_CAP        65536U
#include "host_limits.h"

typedef struct {
    fb_u16 port;
    fb_u32 n;
    fb_u8 data[5U + FB_ROM_MAX_BURST];
} host_pkt_t;

static host_pkt_t g_pending[FB_BIOS_DMA_BURSTS];
static fb_bios_t g_bios;
static fb_u8 g_media[HOST_ROM_WINDOW];
static fb_u8 g_ram[HOST_ROM_WINDOW];
static fb_u8 g_tail_buf[HOST_TAIL_CAP];
static fb_u8 g_expected_sha[32];
static fb_u8 g_wire[FB_BOOT_BYTES];
static fb_u32 g_length;
static fb_u32 g_total_length;
static fb_u32 g_total_crc;
static fb_u32 g_tail_recv;
static fb_u32 g_full_crc;
static fb_u32 g_full_started;
static fb_sha256_ctx_t g_full_sha;
static fb_u32 g_count;
static fb_u32 g_reads;
static fb_u32 g_bad;
static fb_u32 g_use_p3;
static fb_u32 g_colors[256];
static fb_u32 g_post_rgba[FB_CRT_W * FB_CRT_H];

static fb_bios_labels_t g_host_labels = {
    "WASM32",
    "FE-POSIX",
    "CHECK HOST TRANSPORT AND RELOAD PAGE",
    "HOST PROFILE DOES NOT SUPPORT THIS CART",
    "CHECK BOOT MANIFEST AND RELOAD PAGE"
};

/* Browser is the default. Only the embedding host selects the executor. */
static fb_u32 desktop_isa;
#define MEDIA (desktop_isa ? "NATIVE" : "WEBGPU")
EX(desktop_executor)(fb_u32 isa) {
    if (isa < FB_CPU_WASM32 || isa > FB_CPU_X86_64) return 0;
    desktop_isa = isa;
    g_host_labels.host_name = isa == FB_CPU_AARCH64 ? "ARM64" :
                              isa == FB_CPU_X86_64 ? "X86-64" : "WASM32";
    return 1;
}

static fb_u8 *bios_reply(fb_u16 port, fb_u32 n) {
    host_pkt_t *q;
    if (g_count >= (fb_u32)FB_BIOS_DMA_BURSTS || n > (fb_u32)sizeof(g_pending[0].data)) {
        g_bad = 1U;
        return (fb_u8 *)0;
    }
    q = &g_pending[g_count++];
    q->port = port;
    q->n = n;
    return q->data;
}

static void ops_drain(void *ctx, fb_bios_rx_fn rx, void *ud) {
    fb_u32 i;
    (void)ctx;
    for (i = 0U; i < g_count; ++i) {
        host_pkt_t *q = &g_pending[i];
        rx(q->port, q->data, q->n, ud);
    }
    g_count = 0U;
}

static void ops_probe(void *ctx, fb_u16 p) {
    fb_u8 *r;
    (void)ctx;
    if (p != 0U && p != 1U) {
        return;
    }
    r = bios_reply(p, 24U);
    if (!r) {
        return;
    }
    fb_mem_zero(r, 24U);
    r[0] = (fb_u8)FB_OP_IDENT;
    r[1] = (fb_u8)(p ? FB_DEV_CLASS_CRT : FB_DEV_CLASS_ROM);
    r[2] = 1U;
    fb_wr_u32(r + 4U, p ? FB_CRT_W : g_length);
    fb_wr_u32(r + 8U, p ? FB_CRT_H : 0U);
    fb_mem_copy(r + 12U, p ? "FE-GPU" : "FE-ROM", 7U);
}

static void ops_rom_info(void *ctx, fb_u16 p) {
    fb_u8 *r;
    (void)ctx;
    r = bios_reply(p, 9U);
    if (!r) {
        return;
    }
    r[0] = (fb_u8)FB_ROM_OP_INFO;
    fb_wr_u32(r + 1U, g_length);
    fb_wr_u32(r + 5U, 1U);
}

static void ops_rom_chunk(void *ctx, fb_u16 p, fb_u32 off, fb_u16 n) {
    fb_u8 *r;
    (void)ctx;
    if (p != 0U || off > g_length || (fb_u32)n > g_length - off) {
        g_bad = 1U;
        return;
    }
    r = bios_reply(p, 5U + (fb_u32)n);
    if (!r) {
        return;
    }
    r[0] = (fb_u8)FB_ROM_OP_READ;
    fb_wr_u32(r + 1U, off);
    fb_mem_copy(r + 5U, g_media + off, (fb_u32)n);
    g_reads += 1U;
}

static void ops_crt_clear(void *ctx, fb_u16 p, fb_u8 r, fb_u8 g, fb_u8 b) {
    fb_u32 i;
    fb_u32 px;
    (void)ctx;
    (void)p;
    px = 0xFF000000U | ((fb_u32)b << 16) | ((fb_u32)g << 8) | (fb_u32)r;
    for (i = 0U; i < FB_CRT_W * FB_CRT_H; ++i) {
        g_post_rgba[i] = px;
    }
}

static void ops_crt_palette(void *ctx, fb_u16 p, const fb_u8 *rgb, fb_u32 n) {
    fb_u32 i;
    fb_u32 lim = n / 3U;
    (void)ctx;
    (void)p;
    if (lim > 256U) {
        lim = 256U;
    }
    for (i = 0U; i < lim; ++i) {
        g_colors[i] = 0xFF000000U
            | ((fb_u32)rgb[3U * i + 2U] << 16)
            | ((fb_u32)rgb[3U * i + 1U] << 8)
            | (fb_u32)rgb[3U * i];
    }
}

static int ops_crt_blit(
    void *ctx,
    fb_u16 p,
    fb_u16 x,
    fb_u16 y,
    fb_u16 w,
    fb_u16 h,
    const fb_u8 *src,
    fb_u32 n
) {
    fb_u32 j;
    fb_u32 k;
    (void)ctx;
    (void)p;
    if ((fb_u32)x + (fb_u32)w > FB_CRT_W || (fb_u32)y + (fb_u32)h > FB_CRT_H ||
        n != (fb_u32)w * (fb_u32)h) {
        g_bad = 1U;
        return 0;
    }
    for (j = 0U; j < (fb_u32)h; ++j) {
        fb_u32 row_off = ((fb_u32)y + j) * FB_CRT_W + (fb_u32)x;
        const fb_u8 *srow = src + j * (fb_u32)w;
        for (k = 0U; k < (fb_u32)w; ++k) {
            g_post_rgba[row_off + k] = g_colors[srow[k]];
        }
    }
    return 1;
}

static void ops_dac_silent(void *ctx, fb_u16 p, fb_u16 hz, fb_u16 ms) {
    (void)ctx;
    (void)p;
    (void)hz;
    (void)ms;
}

static const fb_bios_ops_t g_ops = {
    ops_drain,
    ops_probe,
    ops_rom_info,
    ops_rom_chunk,
    ops_crt_clear,
    ops_crt_palette,
    ops_crt_blit,
    ops_dac_silent
};

static void host_fill_caps(fe_host_caps_t *c) {
    fb_mem_zero(c, (fb_u32)sizeof(*c));
    c->schema = FE_HOST_CAPS_SCHEMA;
    c->bytes = FE_HOST_CAPS_BYTES;
    c->fe_abi = FE_POSIX_ABI_VERSION;
    c->feature_bits = FE_FEATURE_BASE_V1 | FE_FEATURE_VECTOR_SLAB | FE_FEATURE_SURFACES | FE_FEATURE_RX_RING;
    c->device_bits = FE_DEVICE_DISPLAY | FE_DEVICE_GPU | FE_DEVICE_AUDIO | FE_DEVICE_INPUT;
    c->instance_layout_mask = FE_LAYOUT_ALL;
    c->world_query_mask = 0U;
    c->material_profile = 0U;
    c->display_width = 1280U;
    c->display_height = 800U;
    c->refresh_millihz = 60000U;
    c->pcm_rate = 48000U;
    c->max_tx_bytes = FE_LAB_MAX_TX;
    c->max_commands = HOST_COMMANDS;
    c->max_decoded_bytes = FE_LAB_MAX_DECODED;
    c->max_instances_per_batch = FE_MAX_INSTANCES_PER_BATCH;
    c->max_frame_instances = FE_LAB_MAX_FRAME_INSTANCES;
    c->max_live_instance_bytes = host_asset_bytes;
    c->max_instance_buffers = FE_MAX_INSTANCE_BUFFERS;
    c->max_texture_edge = FE_MAX_SURFACE_EDGE;
    c->max_texture_bytes = FE_MAX_TEX_UPLOAD_BYTES;
    c->max_mesh_bytes = FE_MAX_MESH_BYTES;
    c->max_dynamic_tris_bytes = FE_MAX_DYNAMIC_TRIS_BYTES;
    c->max_live_asset_bytes = host_asset_bytes;
    c->max_request = FE_MAX_REQUEST;
    c->max_response = FE_MAX_RESPONSE;
    c->max_syscalls = host_calls;
    c->max_syscall_io = host_file_bytes;
    c->max_init_io = host_init_bytes;
    c->max_file_bytes = host_file_bytes;
    c->max_pcm_frames = FE_MAX_PCM_FRAMES;
    c->granted_authority = FE_CAP_FILES | FE_CAP_HOST_INTENT;
}

static int bios_begin_split(
    fb_u32 staged_bytes,
    fb_u32 staged_crc,
    fb_u32 total_len,
    fb_u32 total_crc,
    fb_u32 hold
) {
    if (staged_bytes == 0U || staged_bytes > HOST_ROM_WINDOW || total_len < staged_bytes ||
        hold > 120U) {
        return 0;
    }
    g_length = staged_bytes;
    g_total_length = total_len;
    g_total_crc = total_crc;
    g_tail_recv = 0U;
    g_full_crc = 0xFFFFFFFFU;
    g_full_started = 0U;
    g_count = 0U;
    g_reads = 0U;
    g_bad = 0U;
    if (!fb_bios_init_ops(&g_bios, &g_ops, (void *)0, staged_crc, MEDIA, g_ram, HOST_ROM_WINDOW, 1U)) {
        return 0;
    }
    g_bios.labels = &g_host_labels;
    g_bios.hold_ticks = (fb_u8)hold;
    g_bios.use_p3_palette = (fb_u8)(g_use_p3 != 0U ? 1U : 0U);
    return 1;
}

static void bios_ensure_full_hash(void) {
    if (!g_full_started) {
        fb_sha256_init(&g_full_sha);
        fb_sha256_update(&g_full_sha, g_ram, g_length);
        g_full_crc = fb_crc32_update(0xFFFFFFFFU, g_ram, g_length);
        g_full_started = 1U;
    }
}

static int bios_handoff(void) {
    fb_boot_info_t b;
    fb_u32 tail_expect;
    if (g_bios.phase != FB_BIOS_PHASE_HANDOFF || g_bad != 0U ||
        g_bios.rom_recv != g_length || g_bios.bus.device_count != 2U || g_reads == 0U) {
        return 0;
    }
    tail_expect = g_total_length - g_length;
    bios_ensure_full_hash();
    if (g_tail_recv != tail_expect ||
        (g_full_crc ^ 0xFFFFFFFFU) != g_total_crc ||
        !fb_sha256_matches(&g_full_sha, g_expected_sha)) {
        fb_bios_fail(&g_bios, FB_BIOS_ERR_BAD_MEDIA, "ROM SHA256 OR CRC MISMATCH");
        fb_bios_render_screen(&g_bios);
        return 0;
    }
    if (fb_bios_tick(&g_bios, 0U) != FB_BIOS_EVT_RUNNING || g_count != 0U) {
        return 0;
    }
    fb_mem_zero(&b, (fb_u32)sizeof(b));
    b.boot_epoch = 1U;
    b.entry_id = 1U;
    b.fe_abi = FE_POSIX_ABI_VERSION;
    b.cpu_isa = desktop_isa ? desktop_isa : FB_CPU_WASM32;
    b.executable_abi = b.cpu_isa == FB_CPU_WASM32 ? FB_EXEC_FE_WASM32 : FB_EXEC_FE_NATIVE;
    b.board_environment = desktop_isa ? FB_ENV_NATIVE_HOST : FB_ENV_WEBGPU_BROWSER;
    b.transport = desktop_isa ? FB_TRANSPORT_IN_PROCESS : FB_TRANSPORT_WEBGPU;
    b.dt_units_300 = FE_TIME_STEP_60HZ;
    b.usable_ram_bytes = host_ram_pages * 65536U;
    b.image_bytes = g_total_length;
    b.image_crc32 = g_total_crc;
    b.media_revision = g_bios.rom_rev;
    b.ident_presence_mask = fb_bios_ident_snapshot(&g_bios.bus, b.ident);
    fb_mem_copy(b.program_root_sha256, g_expected_sha, 32U);
    fb_mem_copy(b.selected_entry_sha256, g_expected_sha, 32U);
    host_fill_caps(&b.caps);
    return fb_boot_info_encode(&b, g_wire, (fb_u32)sizeof(g_wire)) == (fb_i32)FB_BOOT_BYTES &&
           fb_boot_info_validate(g_wire, (fb_u32)sizeof(g_wire)) == FE_OK;
}

EX(rom)(void) { return (fb_u32)(unsigned long)g_media; }
EX(rom_cap)(void) { return HOST_ROM_WINDOW; }
EX(tail_buf)(void) { return (fb_u32)(unsigned long)g_tail_buf; }
EX(tail_cap)(void) { return HOST_TAIL_CAP; }
EX(expected)(void) { return (fb_u32)(unsigned long)g_expected_sha; }
EX(set_p3_palette)(fb_u32 enable) {
    g_use_p3 = enable ? 1U : 0U;
    return g_use_p3;
}
EX(boot)(fb_u32 n, fb_u32 crc, fb_u32 hold) { return (fb_u32)bios_begin_split(n, crc, n, crc, hold); }
EX(boot_split)(fb_u32 staged_bytes, fb_u32 staged_crc, fb_u32 total_len, fb_u32 total_crc, fb_u32 hold) {
    return (fb_u32)bios_begin_split(staged_bytes, staged_crc, total_len, total_crc, hold);
}
EX(tail_feed)(fb_u32 len) {
    fb_u32 rem;
    if (g_bios.phase != FB_BIOS_PHASE_HANDOFF || g_bad != 0U || len > HOST_TAIL_CAP) {
        return 0U;
    }
    rem = (g_total_length - g_length) - g_tail_recv;
    if (len > rem) {
        g_bad = 1U;
        return 0U;
    }
    bios_ensure_full_hash();
    if (len > 0U) {
        fb_sha256_update(&g_full_sha, g_tail_buf, len);
        g_full_crc = fb_crc32_update(g_full_crc, g_tail_buf, len);
        g_tail_recv += len;
    }
    return 1U;
}

EX(step)(void) {
    fb_u8 evt = fb_bios_tick(&g_bios, 0U);
    if (evt == FB_BIOS_EVT_READY && g_total_length == g_length) {
        bios_ensure_full_hash();
        if (!fb_sha256_matches(&g_full_sha, g_expected_sha)) {
            fb_bios_fail(&g_bios, FB_BIOS_ERR_BAD_MEDIA, "ROM SHA256 MISMATCH");
            fb_bios_render_screen(&g_bios);
            return FB_BIOS_EVT_FAULT;
        }
    }
    return (fb_u32)evt;
}

EX(trigger_fault)(fb_u32 code) {
    const char *msg = "UNSUPPORTED CARTRIDGE";
    fb_u8 c = (fb_u8)code;
    if (c == FB_BIOS_ERR_NO_ROM) msg = "HOST TRANSPORT ERROR";
    else if (c == FB_BIOS_ERR_ROM_EMPTY) msg = "CART IMAGE EMPTY";
    else if (c == FB_BIOS_ERR_ROM_TOO_BIG) msg = "CART EXCEEDS LIMIT";
    else if (c == FB_BIOS_ERR_DMA_TIMEOUT) msg = "DMA TRANSFER TIMEOUT";
    else if (c == FB_BIOS_ERR_BAD_MEDIA) msg = "BAD MANIFEST OR HASH";
    else if (c == FB_BIOS_ERR_UNSUPPORTED_HW) msg = "UNSUPPORTED FBM1 BOM";
    else {
        c = FB_BIOS_ERR_UNSUPPORTED_HW;
    }
    if (!g_bios.ops) {
        fb_bios_init_ops(&g_bios, &g_ops, (void *)0, 0U, MEDIA, g_ram, HOST_ROM_WINDOW, 0U);
        g_bios.bus.crt_port = 1U;
    } else if (g_bios.bus.crt_port == FB_PORT_NONE) {
        g_bios.bus.crt_port = 1U;
    }
    g_bios.labels = &g_host_labels;
    g_bios.use_p3_palette = (fb_u8)(g_use_p3 != 0U ? 1U : 0U);
    fb_bios_fail(&g_bios, c, msg);
    fb_bios_render_screen(&g_bios);
    return (fb_u32)(unsigned long)g_post_rgba;
}

EX(screen)(void) { return (fb_u32)(unsigned long)g_post_rgba; }
EX(fault)(void) { return (fb_u32)g_bios.err_code; }
EX(dma_reads)(void) { return g_reads; }
EX(loaded)(void) {
    return g_bios.phase == FB_BIOS_PHASE_HANDOFF ? (fb_u32)(unsigned long)g_ram : 0U;
}
EX(ready)(void) { return bios_handoff() ? (fb_u32)(unsigned long)g_wire : 0U; }
