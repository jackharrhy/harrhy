/*
 * fb_probe_wire.h - Strict ISO C89 FBP1 v3 Probe & FBS1/FBS3 Scope Wire Codec
 *
 * Compact little-endian read-only telemetry contracts mounted by Stitch:
 *   - /mnt/pin/probe    (FBP1 v1/v2/v3, <= 32768 B) - L0 board/wasm/service state
 *   - /mnt/pin/scope_l1 (FBS1 v1,       <=  8192 B) - L1 live gate schematic
 *   - /mnt/pin/scope_l3 (FBS3 v1,       <= 16384 B) - L2 analog scope + thermal
 *
 * Shared identically by host encoders and freestanding probe.wasm / slab.wasm.
 * Decoder accepts FBP1 v1, v2, and v3 strictly (rejects trailing bytes, overflow,
 * NaN/Inf, and out-of-bounds indices).
 *
 * Strict ISO C89 (-std=c89 -pedantic -Wall -Wextra -Werror -ffp-contract=off),
 * zero libc, zero heap, zero globals.
 */
#ifndef FB_PROBE_WIRE_H
#define FB_PROBE_WIRE_H

#include "fb_bytes.h"

#define FB_PROBE_MAGIC              0x31504246U /* "FBP1" little-endian */
#define FB_PROBE_VERSION_V1         1U
#define FB_PROBE_VERSION_V2         2U
#define FB_PROBE_VERSION            3U
#define FB_PROBE_MAX_BYTES          32768U

#define FB_PROBE_VFS_PATH           "/mnt/pin/probe"
#define FB_PROBE_VFS_KEY            "mnt/pin/probe"
#define FB_SCOPE_L1_VFS_PATH        "/mnt/pin/scope_l1"
#define FB_SCOPE_L3_VFS_PATH        "/mnt/pin/scope_l3"

/* FE_CMD_WORLD_EVENT FourCC tags emitted by probe.wasm */
#define FB_PROBE_EVENT_CUT          0x31425250U /* "PRB1": toggle trace cut / jolt */
#define FB_PROBE_EVENT_SCOPE        0x32425250U /* "PRB2": select L0..L2 + chip target */

#define FB_PROBE_HDR_BYTES          128U
#define FB_PROBE_BOARD_HDR_V1_BYTES 32U
#define FB_PROBE_BOARD_HDR_V2_BYTES 48U
#define FB_PROBE_BOARD_HDR_BYTES    160U
#define FB_PROBE_CHIP_V1_BYTES      64U
#define FB_PROBE_CHIP_BYTES         80U
#define FB_PROBE_LINK_BYTES         32U
#define FB_PROBE_WIRE_BYTES         16U
#define FB_PROBE_PKT_BYTES          48U
#define FB_PROBE_SEG_BYTES          8U
#define FB_PROBE_PT_BYTES           4U
#define FB_PROBE_VIA_BYTES          4U
#define FB_PROBE_HOLE_BYTES         8U
#define FB_PROBE_SLOT_BYTES         8U
#define FB_PROBE_WASM_BYTES         128U
#define FB_PROBE_SVC_BYTES          128U

#define FB_PROBE_MAX_CHIPS          64U
#define FB_PROBE_MAX_LINKS          64U
#define FB_PROBE_MAX_WIRES          128U
#define FB_PROBE_MAX_PKTS           12U
#define FB_PROBE_MAX_SEGS           384U
#define FB_PROBE_MAX_PTS            1536U
#define FB_PROBE_MAX_VIAS           192U
#define FB_PROBE_MAX_OUTLINE        32U
#define FB_PROBE_MAX_HOLES          16U
#define FB_PROBE_MAX_SLOTS          8U

/* Target backend kinds */
#define FB_PROBE_KIND_NONE          0U
#define FB_PROBE_KIND_BOARD         1U
#define FB_PROBE_KIND_WASM          2U
#define FB_PROBE_KIND_FOREIGN       3U
#define FB_PROBE_KIND_REMOTE        4U

/* Common header flags */
#define FB_PROBE_FLAG_ALIVE         1U
#define FB_PROBE_FLAG_PAUSED        2U
#define FB_PROBE_FLAG_HAS_CRT       4U
#define FB_PROBE_FLAG_HAS_DAC       8U
#define FB_PROBE_FLAG_HAS_PAD       16U
#define FB_PROBE_FLAG_HAS_KBD       32U
#define FB_PROBE_FLAG_FAULT         64U

/* Board flags (v2+) */
#define FB_PROBE_BFLAG_DRC_CLEAN    1U
#define FB_PROBE_BFLAG_MODE_MASK    6U /* bits 1..2: 0=auto, 1=historical, 2=optimize */
#define FB_PROBE_BFLAG_MODE_SHIFT   1U

/* Board v3 attr_flags (offset 58 in v3 board subheader) */
#define FB_PROBE_AFLAG_THIRD_PARTY    1U  /* historical third-party study: no FTBG SEMI */
#define FB_PROBE_AFLAG_HAS_MOAT_SLOTS 2U  /* milled Edge.Cuts isolation slots present */
#define FB_PROBE_AFLAG_HAS_SCOPE_L1   4U  /* /mnt/pin/scope_l1 available */
#define FB_PROBE_AFLAG_HAS_SCOPE_L2   8U  /* /mnt/pin/scope_l2 available */
#define FB_PROBE_AFLAG_HAS_SCOPE_L3   16U /* /mnt/pin/scope_l3 available */

/* ChipKind values (0..=29) matching core/crates/footbag-board/src/schema.rs 1:1 */
#define FB_PROBE_CHIP_W32           0U
#define FB_PROBE_CHIP_LINUX         1U
#define FB_PROBE_CHIP_TEMPLE        2U
#define FB_PROBE_CHIP_CRT           3U
#define FB_PROBE_CHIP_DAC           4U
#define FB_PROBE_CHIP_ROM           5U
#define FB_PROBE_CHIP_FLASH         6U
#define FB_PROBE_CHIP_PAD           7U
#define FB_PROBE_CHIP_KBD           8U
#define FB_PROBE_CHIP_NIC           9U
#define FB_PROBE_CHIP_SWITCH        10U
#define FB_PROBE_CHIP_BUTTON        11U
#define FB_PROBE_CHIP_LED           12U
#define FB_PROBE_CHIP_CLOCK         13U
#define FB_PROBE_CHIP_NAND          14U
#define FB_PROBE_CHIP_AND           15U
#define FB_PROBE_CHIP_OR            16U
#define FB_PROBE_CHIP_XOR           17U
#define FB_PROBE_CHIP_NOT           18U
#define FB_PROBE_CHIP_SRAM          19U
#define FB_PROBE_CHIP_DECODER       20U
#define FB_PROBE_CHIP_LATCH         21U
#define FB_PROBE_CHIP_QUAD_XOR      22U
#define FB_PROBE_CHIP_QUAD_AND      23U
#define FB_PROBE_CHIP_QUAD_OR       24U
#define FB_PROBE_CHIP_CARD_EDGE     25U
#define FB_PROBE_CHIP_POWER_REG     26U
#define FB_PROBE_CHIP_RF_SHIELD     27U
#define FB_PROBE_CHIP_PASSIVE       28U
#define FB_PROBE_CHIP_CUSTOM_IC     29U
#define FB_PROBE_CHIP_KIND_COUNT    30U

/* Chip package codes (0..=28, canonical across footbag_board, footbag_native, probe.wasm) */
#define FB_PROBE_PKG_AUTO           0U
#define FB_PROBE_PKG_QFP            1U
#define FB_PROBE_PKG_BGA            2U
#define FB_PROBE_PKG_QFN            3U
#define FB_PROBE_PKG_DIP            4U
#define FB_PROBE_PKG_SOP            5U
#define FB_PROBE_PKG_CRT_MOD        6U
#define FB_PROBE_PKG_ROM_CART       7U
#define FB_PROBE_PKG_NIC_RJ         8U
#define FB_PROBE_PKG_TACT_SW        9U
#define FB_PROBE_PKG_TACT_BTN       10U
#define FB_PROBE_PKG_LED            11U
#define FB_PROBE_PKG_XTAL           12U
#define FB_PROBE_PKG_HDR_HID        13U
#define FB_PROBE_PKG_DIP40          14U
#define FB_PROBE_PKG_DIP24          15U
#define FB_PROBE_PKG_DIP20          16U
#define FB_PROBE_PKG_DIP16          17U
#define FB_PROBE_PKG_DIP14          18U
#define FB_PROBE_PKG_QFP128         19U
#define FB_PROBE_PKG_TSOP28         20U
#define FB_PROBE_PKG_PGA168         21U
#define FB_PROBE_PKG_CARD_EDGE      22U /* ONLY package drawing ENIG gold edge fingers */
#define FB_PROBE_PKG_RF_CAN         23U
#define FB_PROBE_PKG_TO220          24U
#define FB_PROBE_PKG_CAP_RAD        25U
#define FB_PROBE_PKG_PASSIVE_SMD    26U
#define FB_PROBE_PKG_FFC_RIBBON     27U
#define FB_PROBE_PKG_CARBON_PAD     28U
#define FB_PROBE_PKG_COUNT          29U

/* Chip runtime flags (u16) */
#define FB_PROBE_CFLAG_POWERED      1U
#define FB_PROBE_CFLAG_ACTIVE       2U
#define FB_PROBE_CFLAG_PLUGGED      4U
#define FB_PROBE_CFLAG_FAULTED      8U
#define FB_PROBE_CFLAG_WFI_SLEEP    16U
#define FB_PROBE_CFLAG_THIRD_PARTY  0x2000U /* bit 13: third-party IC silkscreen */
#define FB_PROBE_CFLAG_ROT_SHIFT    14U     /* bits 14..15: 0/1/2/3 -> 0/90/180/270 deg */
#define FB_PROBE_CFLAG_ROT_MASK     0xC000U

/* FLINK copper link flags */
#define FB_PROBE_LFLAG_RDY_CUT      1U
#define FB_PROBE_LFLAG_JOLTING      2U
#define FB_PROBE_LFLAG_LANE_FAULT   4U
#define FB_PROBE_LFLAG_BOT_LAYER    8U

/* Routed segment flags (FBP1 v2+) */
#define FB_PROBE_SFLAG_IS_WIRE      1U
#define FB_PROBE_SFLAG_BOT_LAYER    2U

/* Discrete 1-bit wire faults */
#define FB_PROBE_WFAULT_INTACT      0U
#define FB_PROBE_WFAULT_CUT         1U
#define FB_PROBE_WFAULT_SHORT_HIGH  2U
#define FB_PROBE_WFAULT_SHORT_LOW   3U

/* Packet ticker flags */
#define FB_PROBE_PFLAG_CORRUPTED    1U

/* Foreign / Remote transport kinds and link states */
#define FB_PROBE_XPORT_UNKNOWN      0U
#define FB_PROBE_XPORT_UNIX_SOCK    1U
#define FB_PROBE_XPORT_QUIC_TS      2U
#define FB_PROBE_XPORT_TCP_LOCAL    3U

#define FB_PROBE_LSTATE_DOWN         0U
#define FB_PROBE_LSTATE_CONNECTING   1U
#define FB_PROBE_LSTATE_CONNECTED    2U
#define FB_PROBE_LSTATE_BACKPRESSURE 3U

typedef struct {
    fb_u32 version;
    fb_u32 kind;
    fb_u32 flags;
    fb_u32 src_port;
    fb_u32 frame;
    fb_u32 tick_us;
    fb_u32 fps_x10;
    fb_u32 surface_w;
    fb_u32 surface_h;
    fb_u32 audio_level_x1000;
    fb_u32 packets_this_frame;
    char   target_id[24];
    char   target_title[32];
    char   node_label[24];
} fb_probe_hdr_t;

typedef struct {
    fb_u16 kind;
    fb_u16 flags;
    float  pos_x_mm;
    float  pos_y_mm;
    float  size_w_mm;
    float  size_h_mm;
    fb_u32 pin_in;
    fb_u32 pin_out;
    fb_u32 fuel_pct_x10;
    fb_u32 mem_kib;
    char   id[12];
    char   label[16];
    /* FBP1 v2+ KiCad / industrial silicon metadata */
    fb_i16 label_x_q4;
    fb_i16 label_y_q4;
    fb_u16 pkg_code;
    fb_u16 thermal_x10;
    char   refdes[8];
} fb_probe_chip_t;

typedef struct {
    fb_u16 from_chip_idx;
    fb_u16 to_chip_idx;
    fb_u16 from_port;
    fb_u16 to_port;
    fb_u16 flags;
    fb_u16 width_lanes;
    fb_u32 burst_packets;
    fb_u32 burst_bytes;
    fb_u32 total_packets_lo;
    char   label[8];
} fb_probe_link_t;

typedef struct {
    fb_u16 from_chip_idx;
    fb_u16 to_chip_idx;
    fb_u8  from_pin;
    fb_u8  to_pin;
    fb_u8  value;
    fb_u8  fault;
    char   label[8];
} fb_probe_wire_t;

typedef struct {
    fb_u16 owner_idx;
    fb_u16 first_pt;
    fb_u8  pt_count;
    fb_u8  flags;
    fb_u8  width_lanes;
    fb_u8  reserved;
} fb_probe_seg_t;

typedef struct {
    fb_i16 x_q4;
    fb_i16 y_q4;
} fb_probe_pt_t;

typedef struct {
    fb_i16 x_q4;
    fb_i16 y_q4;
    fb_u16 drill_q4;
    fb_u16 flags;
} fb_probe_hole_t;

typedef struct {
    fb_i16 x0_q4;
    fb_i16 y0_q4;
    fb_i16 x1_q4;
    fb_i16 y1_q4;
} fb_probe_slot_t;

typedef struct {
    fb_u32 frame;
    fb_u16 len;
    fb_u8  flags;
    fb_u8  preview_len;
    char   from_id[8];
    char   to_id[8];
    char   tag[12];
    fb_u8  preview[12];
} fb_probe_pkt_t;

typedef struct {
    float  board_w_mm;
    float  board_h_mm;
    fb_u32 total_fuel_lo;
    fb_u32 total_fuel_hi;
    fb_u32 chip_count;
    fb_u32 link_count;
    fb_u32 wire_count;
    fb_u32 seg_count;
    fb_u32 pt_count;
    fb_u32 via_count;
    fb_u32 board_flags;
    /* FBP1 v3 extensions */
    fb_u32 mask_rgba;
    fb_u16 outline_count;
    fb_u16 hole_count;
    fb_u16 slot_count;
    fb_u16 attr_flags;
    fb_u32 reserved1;
    char   attribution[96];
    fb_probe_chip_t chips[FB_PROBE_MAX_CHIPS];
    fb_probe_link_t links[FB_PROBE_MAX_LINKS];
    fb_probe_wire_t wires[FB_PROBE_MAX_WIRES];
    fb_probe_seg_t  segs[FB_PROBE_MAX_SEGS];
    fb_probe_pt_t   pts[FB_PROBE_MAX_PTS];
    fb_probe_pt_t   vias[FB_PROBE_MAX_VIAS];
    fb_probe_pt_t   outline[FB_PROBE_MAX_OUTLINE];
    fb_probe_hole_t holes[FB_PROBE_MAX_HOLES];
    fb_probe_slot_t slots[FB_PROBE_MAX_SLOTS];
} fb_probe_board_t;

typedef struct {
    fb_u32 wasm_pages_cur;
    fb_u32 wasm_pages_max;
    fb_u32 fuel_used_k;
    fb_u32 fuel_budget_k;
    fb_u32 tx_bytes;
    fb_u32 tx_cap_bytes;
    fb_u32 tx_commands;
    fb_u32 rx_events;
    fb_u32 rx_drops;
    fb_u32 vfs_entries;
    fb_u32 vfs_bytes;
    fb_u32 syscalls_last_tick;
    fb_u32 feature_bits;
    fb_u32 authority_bits;
    fb_u32 cart_bytes;
    /* Counts for FE_CMD op 1..15 at [op-1]; op >= 16 folded into [15]. */
    fb_u32 tx_opcode_hist[16];
} fb_probe_wasm_t;

typedef struct {
    fb_u32 transport_kind;
    fb_u32 link_state;
    fb_u32 rtt_us;
    fb_u32 credit_avail;
    fb_u32 frames_rx;
    fb_u32 frames_dropped;
    fb_u32 bytes_rx_lo;
    fb_u32 bytes_tx_lo;
    fb_u32 rx_kbps;
    fb_u32 tx_kbps;
    fb_u32 input_events_tx;
    fb_u32 remote_pid_or_port;
    fb_u32 epoch;
    char   protocol[32];
    char   endpoint[40];
} fb_probe_svc_t;

typedef struct {
    fb_probe_hdr_t   hdr;
    fb_probe_board_t board;
    fb_probe_wasm_t  wasm;
    fb_probe_svc_t   svc;
    fb_u32           pkt_count;
    fb_probe_pkt_t   pkts[FB_PROBE_MAX_PKTS];
} fb_probe_packet_t;

/* --- Tier-B Microscope Streams: FBS1 (L1 Gate), FBS2 (L2 Transistor), FBS3 (L3 Analog) --- */

#define FB_SCOPE_L1_MAGIC           0x31534246U /* "FBS1" */
#define FB_SCOPE_L1_VERSION         1U
#define FB_SCOPE_L1_MAX_BYTES       8192U
#define FB_SCOPE_L1_HDR_BYTES       48U
#define FB_SCOPE_L1_GATE_BYTES      24U
#define FB_SCOPE_L1_NET_BYTES       16U
#define FB_SCOPE_L1_WIRE_BYTES      12U
#define FB_SCOPE_L1_MAX_GATES       64U
#define FB_SCOPE_L1_MAX_NETS        128U
#define FB_SCOPE_L1_MAX_WIRES       128U

#define FB_SCOPE_GATE_NOT           0U
#define FB_SCOPE_GATE_AND           1U
#define FB_SCOPE_GATE_OR            2U
#define FB_SCOPE_GATE_XOR           3U
#define FB_SCOPE_GATE_NAND          4U
#define FB_SCOPE_GATE_NOR           5U
#define FB_SCOPE_GATE_DLATCH        6U
#define FB_SCOPE_GATE_TRIBUF_INV    7U
#define FB_SCOPE_GATE_DEC2TO4       8U

#define FB_SCOPE_LOGIC_LOW          0U
#define FB_SCOPE_LOGIC_HIGH         1U
#define FB_SCOPE_LOGIC_Z            2U
#define FB_SCOPE_LOGIC_X            3U

typedef struct {
    fb_u8  kind;
    fb_u8  out_state;
    fb_u8  in_packed;
    fb_u8  in_cnt;
    fb_u16 x_q4;
    fb_u16 y_q4;
    fb_u16 t_pd_ns_x10;
    fb_u16 out_net;
    fb_u16 in_nets[4];
    char   label[5];
} fb_scope_l1_gate_t;

typedef struct {
    fb_u8  state;
    fb_u8  fault;
    fb_u16 edges;
    fb_u32 last_edge_ns;
    char   name[9];
} fb_scope_l1_net_t;

typedef struct {
    fb_u16 net_idx;
    fb_u16 flags;
    fb_u16 x0_q4;
    fb_u16 y0_q4;
    fb_u16 x1_q4;
    fb_u16 y1_q4;
} fb_scope_l1_wire_t;

typedef struct {
    fb_u16 flags;
    fb_u32 frame;
    fb_u32 cycle;
    fb_u16 vdd_mv;
    fb_u16 gate_cnt;
    fb_u16 net_cnt;
    fb_u16 wire_cnt;
    char   target_ref[9];
    char   target_part[17];
    fb_scope_l1_gate_t gates[FB_SCOPE_L1_MAX_GATES];
    fb_scope_l1_net_t  nets[FB_SCOPE_L1_MAX_NETS];
    fb_scope_l1_wire_t wires[FB_SCOPE_L1_MAX_WIRES];
} fb_scope_l1_t;

#define FB_SCOPE_L3_MAGIC           0x33534246U /* "FBS3" */
#define FB_SCOPE_L3_VERSION         1U
#define FB_SCOPE_L3_MAX_BYTES       16384U
#define FB_SCOPE_L3_HDR_BYTES       64U
#define FB_SCOPE_L3_CH_BYTES        32U
#define FB_SCOPE_L3_MAX_CHS         4U
#define FB_SCOPE_L3_MAX_SAMPS       256U
#define FB_SCOPE_L3_MAX_THERM_W     48U
#define FB_SCOPE_L3_MAX_THERM_H     32U

typedef struct {
    fb_u8  kind;
    fb_u8  flags;
    fb_u16 mv_per_div;
    fb_u32 us_per_div_x100;
    fb_i16 min_mv;
    fb_i16 max_mv;
    fb_i16 avg_mv;
    fb_u16 freq_hz;
    char   label[17];
} fb_scope_l3_ch_t;

typedef struct {
    fb_u16 flags;
    fb_u32 frame;
    fb_u16 ch_cnt;
    fb_u16 samp_per_ch;
    fb_u16 therm_w;
    fb_u16 therm_h;
    fb_u32 sample_rate_hz;
    fb_u16 v_rail_mv;
    fb_u16 temp_max_c_x10;
    fb_u16 cap_esr_mohm;
    fb_u16 aging_yr_x10;
    fb_u32 power_mw;
    char   board_tag[17];
    fb_scope_l3_ch_t chs[FB_SCOPE_L3_MAX_CHS];
    fb_i16 samples[FB_SCOPE_L3_MAX_CHS * FB_SCOPE_L3_MAX_SAMPS];
    fb_u16 thermal[FB_SCOPE_L3_MAX_THERM_W * FB_SCOPE_L3_MAX_THERM_H];
} fb_scope_l3_t;

/* --- Scalar Helpers --- */

FB_C_LOCAL fb_i16 fb_probe_rd_i16(const fb_u8 *p) {
    fb_u16 u = fb_rd_u16(p);
    fb_i16 s;
    fb_mem_copy(&s, &u, 2U);
    return s;
}

FB_C_LOCAL void fb_probe_wr_i16(fb_u8 *p, fb_i16 v) {
    fb_u16 u;
    fb_mem_copy(&u, &v, 2U);
    fb_wr_u16(p, u);
}

FB_C_LOCAL fb_i16 fb_probe_mm_to_q4(float mm) {
    float q = mm * 4.0f;
    if (q > 32767.0f) return (fb_i16)32767;
    if (q < -32768.0f) return (fb_i16)-32768;
    return (fb_i16)((q >= 0.0f) ? (q + 0.5f) : (q - 0.5f));
}

FB_C_LOCAL float fb_probe_q4_to_mm(fb_i16 q4) {
    return (float)q4 * 0.25f;
}

FB_C_LOCAL float fb_probe_u16_q4_to_mm(fb_u16 q4) {
    return (float)q4 * 0.25f;
}

FB_C_LOCAL fb_u32 fb_probe_chip_rot_q(fb_u16 chip_flags) {
    return (fb_u32)((chip_flags & FB_PROBE_CFLAG_ROT_MASK) >> FB_PROBE_CFLAG_ROT_SHIFT);
}

FB_C_LOCAL int fb_probe_f32_ok(float v) {
    fb_u32 bits;
    fb_mem_copy(&bits, &v, 4U);
    return ((bits & 0x7F800000U) != 0x7F800000U);
}

FB_C_LOCAL void fb_probe_rd_str(char *dst, fb_u32 cap, const fb_u8 *src) {
    fb_u32 i;
    int nul = 0;
    if (!dst || cap == 0U) return;
    for (i = 0U; i < cap; ++i) {
        unsigned char c = src[i];
        if (c == 0U) nul = 1;
        dst[i] = (!nul && c >= 0x20U && c <= 0x7EU) ? (char)c : '\0';
    }
    dst[cap - 1U] = '\0';
}

FB_C_LOCAL void fb_probe_rd_str_n(char *dst, fb_u32 dst_cap, const fb_u8 *src, fb_u32 src_len) {
    fb_u32 i;
    int nul = 0;
    if (!dst || dst_cap == 0U) return;
    for (i = 0U; i < src_len && (i + 1U) < dst_cap; ++i) {
        unsigned char c = src[i];
        if (c == 0U) nul = 1;
        dst[i] = (!nul && c >= 0x20U && c <= 0x7EU) ? (char)c : '\0';
    }
    while (i < dst_cap) {
        dst[i++] = '\0';
    }
}

FB_C_LOCAL void fb_probe_wr_str(fb_u8 *dst, fb_u32 cap, const char *src) {
    fb_u32 i = 0U;
    if (!dst || cap == 0U) return;
    if (src) {
        while (i + 1U < cap && src[i] != '\0') {
            unsigned char c = (unsigned char)src[i];
            dst[i] = (c >= 0x20U && c <= 0x7EU) ? c : (fb_u8)'?';
            ++i;
        }
    }
    while (i < cap) {
        dst[i++] = 0U;
    }
}

FB_C_LOCAL fb_u16 fb_probe_default_pkg_for_kind(fb_u16 kind) {
    switch (kind) {
    case FB_PROBE_CHIP_LINUX:
    case FB_PROBE_CHIP_TEMPLE:    return (fb_u16)FB_PROBE_PKG_BGA;
    case FB_PROBE_CHIP_W32:       return (fb_u16)FB_PROBE_PKG_QFP;
    case FB_PROBE_CHIP_CRT:       return (fb_u16)FB_PROBE_PKG_CRT_MOD;
    case FB_PROBE_CHIP_DAC:       return (fb_u16)FB_PROBE_PKG_QFN;
    case FB_PROBE_CHIP_ROM:
    case FB_PROBE_CHIP_FLASH:     return (fb_u16)FB_PROBE_PKG_ROM_CART;
    case FB_PROBE_CHIP_PAD:
    case FB_PROBE_CHIP_KBD:       return (fb_u16)FB_PROBE_PKG_HDR_HID;
    case FB_PROBE_CHIP_NIC:       return (fb_u16)FB_PROBE_PKG_NIC_RJ;
    case FB_PROBE_CHIP_SWITCH:    return (fb_u16)FB_PROBE_PKG_TACT_SW;
    case FB_PROBE_CHIP_BUTTON:    return (fb_u16)FB_PROBE_PKG_TACT_BTN;
    case FB_PROBE_CHIP_LED:       return (fb_u16)FB_PROBE_PKG_LED;
    case FB_PROBE_CHIP_CLOCK:     return (fb_u16)FB_PROBE_PKG_XTAL;
    case FB_PROBE_CHIP_SRAM:      return (fb_u16)FB_PROBE_PKG_DIP24;
    case FB_PROBE_CHIP_DECODER:   return (fb_u16)FB_PROBE_PKG_DIP16;
    case FB_PROBE_CHIP_LATCH:     return (fb_u16)FB_PROBE_PKG_DIP20;
    case FB_PROBE_CHIP_QUAD_XOR:
    case FB_PROBE_CHIP_QUAD_AND:
    case FB_PROBE_CHIP_QUAD_OR:   return (fb_u16)FB_PROBE_PKG_DIP14;
    case FB_PROBE_CHIP_CARD_EDGE: return (fb_u16)FB_PROBE_PKG_CARD_EDGE;
    case FB_PROBE_CHIP_POWER_REG: return (fb_u16)FB_PROBE_PKG_TO220;
    case FB_PROBE_CHIP_RF_SHIELD: return (fb_u16)FB_PROBE_PKG_RF_CAN;
    case FB_PROBE_CHIP_PASSIVE:   return (fb_u16)FB_PROBE_PKG_PASSIVE_SMD;
    case FB_PROBE_CHIP_CUSTOM_IC: return (fb_u16)FB_PROBE_PKG_DIP40;
    default:                      return (fb_u16)FB_PROBE_PKG_DIP;
    }
}

FB_C_LOCAL const char *fb_probe_chip_kind_name(fb_u16 kind) {
    switch (kind) {
    case FB_PROBE_CHIP_W32:       return "FB-W32";
    case FB_PROBE_CHIP_LINUX:     return "FB-LINUX";
    case FB_PROBE_CHIP_TEMPLE:    return "FB-TEMPLE";
    case FB_PROBE_CHIP_CRT:       return "FB-CRT";
    case FB_PROBE_CHIP_DAC:       return "FB-DAC";
    case FB_PROBE_CHIP_ROM:       return "FB-ROM";
    case FB_PROBE_CHIP_FLASH:     return "FB-FLASH";
    case FB_PROBE_CHIP_PAD:       return "FB-PAD";
    case FB_PROBE_CHIP_KBD:       return "FB-KBD";
    case FB_PROBE_CHIP_NIC:       return "FB-NIC";
    case FB_PROBE_CHIP_SWITCH:    return "SW";
    case FB_PROBE_CHIP_BUTTON:    return "BTN";
    case FB_PROBE_CHIP_LED:       return "LED";
    case FB_PROBE_CHIP_CLOCK:     return "CLK";
    case FB_PROBE_CHIP_NAND:      return "NAND";
    case FB_PROBE_CHIP_AND:       return "AND";
    case FB_PROBE_CHIP_OR:        return "OR";
    case FB_PROBE_CHIP_XOR:       return "XOR";
    case FB_PROBE_CHIP_NOT:       return "NOT";
    case FB_PROBE_CHIP_SRAM:      return "SRAM";
    case FB_PROBE_CHIP_DECODER:   return "DEC";
    case FB_PROBE_CHIP_LATCH:     return "LATCH";
    case FB_PROBE_CHIP_QUAD_XOR:  return "74HC86";
    case FB_PROBE_CHIP_QUAD_AND:  return "74HC08";
    case FB_PROBE_CHIP_QUAD_OR:   return "74HC32";
    case FB_PROBE_CHIP_CARD_EDGE: return "EDGE";
    case FB_PROBE_CHIP_POWER_REG: return "VREG";
    case FB_PROBE_CHIP_RF_SHIELD: return "RF";
    case FB_PROBE_CHIP_PASSIVE:   return "PASS";
    case FB_PROBE_CHIP_CUSTOM_IC: return "ASIC";
    default:                      return "IC";
    }
}

FB_C_LOCAL void fb_probe_wr_pkts(fb_u8 *p, const fb_probe_pkt_t *pkts, fb_u32 count) {
    fb_u32 i;
    for (i = 0U; i < count; ++i) {
        fb_u8 *q = p + i * FB_PROBE_PKT_BYTES;
        fb_u8 plen = pkts[i].preview_len;
        if (plen > 12U) plen = 12U;
        fb_mem_zero(q, FB_PROBE_PKT_BYTES);
        fb_wr_u32(q + 0U, pkts[i].frame);
        fb_wr_u16(q + 4U, pkts[i].len);
        q[6] = pkts[i].flags;
        q[7] = plen;
        fb_probe_wr_str(q + 8U, 8U, pkts[i].from_id);
        fb_probe_wr_str(q + 16U, 8U, pkts[i].to_id);
        fb_probe_wr_str(q + 24U, 12U, pkts[i].tag);
        if (plen > 0U) {
            fb_mem_copy(q + 36U, pkts[i].preview, (fb_u32)plen);
        }
    }
}

FB_C_LOCAL void fb_probe_rd_pkts(const fb_u8 *p, fb_probe_pkt_t *pkts, fb_u32 count) {
    fb_u32 i;
    for (i = 0U; i < count; ++i) {
        const fb_u8 *q = p + i * FB_PROBE_PKT_BYTES;
        fb_u8 plen = q[7];
        if (plen > 12U) plen = 12U;
        fb_mem_zero(&pkts[i], (fb_u32)sizeof(pkts[i]));
        pkts[i].frame = fb_rd_u32(q + 0U);
        pkts[i].len = fb_rd_u16(q + 4U);
        pkts[i].flags = q[6];
        pkts[i].preview_len = plen;
        fb_probe_rd_str(pkts[i].from_id, 8U, q + 8U);
        fb_probe_rd_str(pkts[i].to_id, 8U, q + 16U);
        fb_probe_rd_str(pkts[i].tag, 12U, q + 24U);
        if (plen > 0U) {
            fb_mem_copy(pkts[i].preview, q + 36U, (fb_u32)plen);
        }
    }
}

/* Always encodes canonical FBP1 v3 wire frames (<= 32768 B). */
FB_C_LOCAL int fb_probe_encode(
    const fb_probe_packet_t *pkt,
    fb_u8 *out,
    fb_u32 out_cap,
    fb_u32 *out_len
) {
    fb_u32 need, i, off;
    if (!pkt || !out || !out_len) return 0;
    if (pkt->hdr.kind > FB_PROBE_KIND_REMOTE) return 0;
    if (pkt->pkt_count > FB_PROBE_MAX_PKTS) return 0;

    if (pkt->hdr.kind == FB_PROBE_KIND_NONE) {
        need = FB_PROBE_HDR_BYTES;
    } else if (pkt->hdr.kind == FB_PROBE_KIND_BOARD) {
        if (pkt->board.chip_count    > FB_PROBE_MAX_CHIPS)   return 0;
        if (pkt->board.link_count    > FB_PROBE_MAX_LINKS)   return 0;
        if (pkt->board.wire_count    > FB_PROBE_MAX_WIRES)   return 0;
        if (pkt->board.seg_count     > FB_PROBE_MAX_SEGS)    return 0;
        if (pkt->board.pt_count      > FB_PROBE_MAX_PTS)     return 0;
        if (pkt->board.via_count     > FB_PROBE_MAX_VIAS)    return 0;
        if (pkt->board.outline_count > FB_PROBE_MAX_OUTLINE) return 0;
        if (pkt->board.hole_count    > FB_PROBE_MAX_HOLES)   return 0;
        if (pkt->board.slot_count    > FB_PROBE_MAX_SLOTS)   return 0;
        for (i = 0U; i < pkt->board.seg_count; ++i) {
            const fb_probe_seg_t *sg = &pkt->board.segs[i];
            if (sg->pt_count < 2U || (fb_u32)sg->first_pt + (fb_u32)sg->pt_count > pkt->board.pt_count) {
                return 0;
            }
        }
        need = FB_PROBE_HDR_BYTES + FB_PROBE_BOARD_HDR_BYTES
             + pkt->board.chip_count           * FB_PROBE_CHIP_BYTES
             + pkt->board.link_count           * FB_PROBE_LINK_BYTES
             + pkt->board.wire_count           * FB_PROBE_WIRE_BYTES
             + pkt->pkt_count                  * FB_PROBE_PKT_BYTES
             + pkt->board.seg_count            * FB_PROBE_SEG_BYTES
             + pkt->board.pt_count             * FB_PROBE_PT_BYTES
             + pkt->board.via_count            * FB_PROBE_VIA_BYTES
             + (fb_u32)pkt->board.outline_count * FB_PROBE_PT_BYTES
             + (fb_u32)pkt->board.hole_count    * FB_PROBE_HOLE_BYTES
             + (fb_u32)pkt->board.slot_count    * FB_PROBE_SLOT_BYTES;
    } else if (pkt->hdr.kind == FB_PROBE_KIND_WASM) {
        need = FB_PROBE_HDR_BYTES + FB_PROBE_WASM_BYTES
             + pkt->pkt_count * FB_PROBE_PKT_BYTES;
    } else {
        need = FB_PROBE_HDR_BYTES + FB_PROBE_SVC_BYTES
             + pkt->pkt_count * FB_PROBE_PKT_BYTES;
    }

    if (need > FB_PROBE_MAX_BYTES || need > out_cap) return 0;
    fb_mem_zero(out, need);

    /* Common 128-byte header */
    fb_wr_u32(out + 0U, FB_PROBE_MAGIC);
    fb_wr_u32(out + 4U, FB_PROBE_VERSION);
    fb_wr_u32(out + 8U, pkt->hdr.kind);
    fb_wr_u32(out + 12U, pkt->hdr.flags);
    fb_wr_u32(out + 16U, pkt->hdr.src_port);
    fb_wr_u32(out + 20U, pkt->hdr.frame);
    fb_wr_u32(out + 24U, pkt->hdr.tick_us);
    fb_wr_u32(out + 28U, pkt->hdr.fps_x10);
    fb_wr_u32(out + 32U, pkt->hdr.surface_w);
    fb_wr_u32(out + 36U, pkt->hdr.surface_h);
    fb_wr_u32(out + 40U, pkt->hdr.audio_level_x1000);
    fb_wr_u32(out + 44U, pkt->hdr.packets_this_frame);
    fb_probe_wr_str(out + 48U, 24U, pkt->hdr.target_id);
    fb_probe_wr_str(out + 72U, 32U, pkt->hdr.target_title);
    fb_probe_wr_str(out + 104U, 24U, pkt->hdr.node_label);

    off = FB_PROBE_HDR_BYTES;
    if (pkt->hdr.kind == FB_PROBE_KIND_BOARD) {
        fb_wr_f32(out + off + 0U,  pkt->board.board_w_mm);
        fb_wr_f32(out + off + 4U,  pkt->board.board_h_mm);
        fb_wr_u32(out + off + 8U,  pkt->board.total_fuel_lo);
        fb_wr_u32(out + off + 12U, pkt->board.total_fuel_hi);
        fb_wr_u32(out + off + 16U, pkt->board.chip_count);
        fb_wr_u32(out + off + 20U, pkt->board.link_count);
        fb_wr_u32(out + off + 24U, pkt->board.wire_count);
        fb_wr_u32(out + off + 28U, pkt->pkt_count);
        fb_wr_u32(out + off + 32U, pkt->board.seg_count);
        fb_wr_u32(out + off + 36U, pkt->board.pt_count);
        fb_wr_u32(out + off + 40U, pkt->board.via_count);
        fb_wr_u32(out + off + 44U, pkt->board.board_flags);
        fb_wr_u32(out + off + 48U, pkt->board.mask_rgba);
        fb_wr_u16(out + off + 52U, pkt->board.outline_count);
        fb_wr_u16(out + off + 54U, pkt->board.hole_count);
        fb_wr_u16(out + off + 56U, pkt->board.slot_count);
        fb_wr_u16(out + off + 58U, pkt->board.attr_flags);
        fb_wr_u32(out + off + 60U, pkt->board.reserved1);
        fb_probe_wr_str(out + off + 64U, 96U, pkt->board.attribution);
        off += FB_PROBE_BOARD_HDR_BYTES;

        for (i = 0U; i < pkt->board.chip_count; ++i) {
            const fb_probe_chip_t *c = &pkt->board.chips[i];
            fb_u8 *q = out + off + i * FB_PROBE_CHIP_BYTES;
            fb_wr_u16(q + 0U,  c->kind);
            fb_wr_u16(q + 2U,  c->flags);
            fb_wr_f32(q + 4U,  c->pos_x_mm);
            fb_wr_f32(q + 8U,  c->pos_y_mm);
            fb_wr_f32(q + 12U, c->size_w_mm);
            fb_wr_f32(q + 16U, c->size_h_mm);
            fb_wr_u32(q + 20U, c->pin_in);
            fb_wr_u32(q + 24U, c->pin_out);
            fb_wr_u32(q + 28U, c->fuel_pct_x10);
            fb_wr_u32(q + 32U, c->mem_kib);
            fb_probe_wr_str(q + 36U, 12U, c->id);
            fb_probe_wr_str(q + 48U, 16U, c->label);
            fb_probe_wr_i16(q + 64U, c->label_x_q4);
            fb_probe_wr_i16(q + 66U, c->label_y_q4);
            fb_wr_u16(q + 68U, c->pkg_code);
            fb_wr_u16(q + 70U, c->thermal_x10);
            fb_probe_wr_str(q + 72U, 8U, c->refdes);
        }
        off += pkt->board.chip_count * FB_PROBE_CHIP_BYTES;

        for (i = 0U; i < pkt->board.link_count; ++i) {
            const fb_probe_link_t *l = &pkt->board.links[i];
            fb_u8 *q = out + off + i * FB_PROBE_LINK_BYTES;
            fb_wr_u16(q + 0U,  l->from_chip_idx);
            fb_wr_u16(q + 2U,  l->to_chip_idx);
            fb_wr_u16(q + 4U,  l->from_port);
            fb_wr_u16(q + 6U,  l->to_port);
            fb_wr_u16(q + 8U,  l->flags);
            fb_wr_u16(q + 10U, l->width_lanes);
            fb_wr_u32(q + 12U, l->burst_packets);
            fb_wr_u32(q + 16U, l->burst_bytes);
            fb_wr_u32(q + 20U, l->total_packets_lo);
            fb_probe_wr_str(q + 24U, 8U, l->label);
        }
        off += pkt->board.link_count * FB_PROBE_LINK_BYTES;

        for (i = 0U; i < pkt->board.wire_count; ++i) {
            const fb_probe_wire_t *w = &pkt->board.wires[i];
            fb_u8 *q = out + off + i * FB_PROBE_WIRE_BYTES;
            fb_wr_u16(q + 0U, w->from_chip_idx);
            fb_wr_u16(q + 2U, w->to_chip_idx);
            q[4] = w->from_pin;
            q[5] = w->to_pin;
            q[6] = w->value;
            q[7] = w->fault;
            fb_probe_wr_str(q + 8U, 8U, w->label);
        }
        off += pkt->board.wire_count * FB_PROBE_WIRE_BYTES;

        fb_probe_wr_pkts(out + off, pkt->pkts, pkt->pkt_count);
        off += pkt->pkt_count * FB_PROBE_PKT_BYTES;

        for (i = 0U; i < pkt->board.seg_count; ++i) {
            const fb_probe_seg_t *sg = &pkt->board.segs[i];
            fb_u8 *q = out + off + i * FB_PROBE_SEG_BYTES;
            fb_wr_u16(q + 0U, sg->owner_idx);
            fb_wr_u16(q + 2U, sg->first_pt);
            q[4] = sg->pt_count;
            q[5] = sg->flags;
            q[6] = sg->width_lanes;
            q[7] = 0U;
        }
        off += pkt->board.seg_count * FB_PROBE_SEG_BYTES;

        for (i = 0U; i < pkt->board.pt_count; ++i) {
            fb_u8 *q = out + off + i * FB_PROBE_PT_BYTES;
            fb_probe_wr_i16(q + 0U, pkt->board.pts[i].x_q4);
            fb_probe_wr_i16(q + 2U, pkt->board.pts[i].y_q4);
        }
        off += pkt->board.pt_count * FB_PROBE_PT_BYTES;

        for (i = 0U; i < pkt->board.via_count; ++i) {
            fb_u8 *q = out + off + i * FB_PROBE_VIA_BYTES;
            fb_probe_wr_i16(q + 0U, pkt->board.vias[i].x_q4);
            fb_probe_wr_i16(q + 2U, pkt->board.vias[i].y_q4);
        }
        off += pkt->board.via_count * FB_PROBE_VIA_BYTES;

        for (i = 0U; i < (fb_u32)pkt->board.outline_count; ++i) {
            fb_u8 *q = out + off + i * FB_PROBE_PT_BYTES;
            fb_probe_wr_i16(q + 0U, pkt->board.outline[i].x_q4);
            fb_probe_wr_i16(q + 2U, pkt->board.outline[i].y_q4);
        }
        off += (fb_u32)pkt->board.outline_count * FB_PROBE_PT_BYTES;

        for (i = 0U; i < (fb_u32)pkt->board.hole_count; ++i) {
            fb_u8 *q = out + off + i * FB_PROBE_HOLE_BYTES;
            fb_probe_wr_i16(q + 0U, pkt->board.holes[i].x_q4);
            fb_probe_wr_i16(q + 2U, pkt->board.holes[i].y_q4);
            fb_wr_u16(q + 4U, pkt->board.holes[i].drill_q4);
            fb_wr_u16(q + 6U, pkt->board.holes[i].flags);
        }
        off += (fb_u32)pkt->board.hole_count * FB_PROBE_HOLE_BYTES;

        for (i = 0U; i < (fb_u32)pkt->board.slot_count; ++i) {
            fb_u8 *q = out + off + i * FB_PROBE_SLOT_BYTES;
            fb_probe_wr_i16(q + 0U, pkt->board.slots[i].x0_q4);
            fb_probe_wr_i16(q + 2U, pkt->board.slots[i].y0_q4);
            fb_probe_wr_i16(q + 4U, pkt->board.slots[i].x1_q4);
            fb_probe_wr_i16(q + 6U, pkt->board.slots[i].y1_q4);
        }
    } else if (pkt->hdr.kind == FB_PROBE_KIND_WASM) {
        const fb_probe_wasm_t *w = &pkt->wasm;
        fb_wr_u32(out + off + 0U,  w->wasm_pages_cur);
        fb_wr_u32(out + off + 4U,  w->wasm_pages_max);
        fb_wr_u32(out + off + 8U,  w->fuel_used_k);
        fb_wr_u32(out + off + 12U, w->fuel_budget_k);
        fb_wr_u32(out + off + 16U, w->tx_bytes);
        fb_wr_u32(out + off + 20U, w->tx_cap_bytes);
        fb_wr_u32(out + off + 24U, w->tx_commands);
        fb_wr_u32(out + off + 28U, w->rx_events);
        fb_wr_u32(out + off + 32U, w->rx_drops);
        fb_wr_u32(out + off + 36U, w->vfs_entries);
        fb_wr_u32(out + off + 40U, w->vfs_bytes);
        fb_wr_u32(out + off + 44U, w->syscalls_last_tick);
        fb_wr_u32(out + off + 48U, w->feature_bits);
        fb_wr_u32(out + off + 52U, w->authority_bits);
        fb_wr_u32(out + off + 56U, w->cart_bytes);
        fb_wr_u32(out + off + 60U, pkt->pkt_count);
        for (i = 0U; i < 16U; ++i) {
            fb_wr_u32(out + off + 64U + i * 4U, w->tx_opcode_hist[i]);
        }
        off += FB_PROBE_WASM_BYTES;
        fb_probe_wr_pkts(out + off, pkt->pkts, pkt->pkt_count);
    } else if (pkt->hdr.kind == FB_PROBE_KIND_FOREIGN || pkt->hdr.kind == FB_PROBE_KIND_REMOTE) {
        const fb_probe_svc_t *s = &pkt->svc;
        fb_wr_u32(out + off + 0U,  s->transport_kind);
        fb_wr_u32(out + off + 4U,  s->link_state);
        fb_wr_u32(out + off + 8U,  s->rtt_us);
        fb_wr_u32(out + off + 12U, s->credit_avail);
        fb_wr_u32(out + off + 16U, s->frames_rx);
        fb_wr_u32(out + off + 20U, s->frames_dropped);
        fb_wr_u32(out + off + 24U, s->bytes_rx_lo);
        fb_wr_u32(out + off + 28U, s->bytes_tx_lo);
        fb_wr_u32(out + off + 32U, s->rx_kbps);
        fb_wr_u32(out + off + 36U, s->tx_kbps);
        fb_wr_u32(out + off + 40U, s->input_events_tx);
        fb_wr_u32(out + off + 44U, s->remote_pid_or_port);
        fb_wr_u32(out + off + 48U, s->epoch);
        fb_wr_u32(out + off + 52U, pkt->pkt_count);
        fb_probe_wr_str(out + off + 56U, 32U, s->protocol);
        fb_probe_wr_str(out + off + 88U, 40U, s->endpoint);
        off += FB_PROBE_SVC_BYTES;
        fb_probe_wr_pkts(out + off, pkt->pkts, pkt->pkt_count);
    }

    *out_len = need;
    return 1;
}

/* Decodes FBP1 v1, v2, and v3 strictly (rejects trailing bytes, overflow, NaN, OOB indices). */
FB_C_LOCAL int fb_probe_decode(const fb_u8 *buf, fb_u32 len, fb_probe_packet_t *out) {
    fb_u32 ver, kind, off, i;
    if (!buf || !out || len < FB_PROBE_HDR_BYTES || len > FB_PROBE_MAX_BYTES) return 0;
    if (fb_rd_u32(buf + 0U) != FB_PROBE_MAGIC) return 0;
    ver = fb_rd_u32(buf + 4U);
    if (ver != FB_PROBE_VERSION_V1 && ver != FB_PROBE_VERSION_V2 && ver != FB_PROBE_VERSION) {
        return 0;
    }
    kind = fb_rd_u32(buf + 8U);
    if (kind > FB_PROBE_KIND_REMOTE) return 0;

    fb_mem_zero(out, (fb_u32)sizeof(*out));
    out->hdr.version            = ver;
    out->hdr.kind               = kind;
    out->hdr.flags              = fb_rd_u32(buf + 12U);
    out->hdr.src_port           = fb_rd_u32(buf + 16U);
    out->hdr.frame              = fb_rd_u32(buf + 20U);
    out->hdr.tick_us            = fb_rd_u32(buf + 24U);
    out->hdr.fps_x10            = fb_rd_u32(buf + 28U);
    out->hdr.surface_w          = fb_rd_u32(buf + 32U);
    out->hdr.surface_h          = fb_rd_u32(buf + 36U);
    out->hdr.audio_level_x1000  = fb_rd_u32(buf + 40U);
    out->hdr.packets_this_frame = fb_rd_u32(buf + 44U);
    fb_probe_rd_str(out->hdr.target_id, 24U, buf + 48U);
    fb_probe_rd_str(out->hdr.target_title, 32U, buf + 72U);
    fb_probe_rd_str(out->hdr.node_label, 24U, buf + 104U);

    off = FB_PROBE_HDR_BYTES;
    if (kind == FB_PROBE_KIND_NONE) {
        return (len == FB_PROBE_HDR_BYTES) ? 1 : 0;
    }

    if (kind == FB_PROBE_KIND_BOARD) {
        fb_u32 hdr_sz = (ver == FB_PROBE_VERSION) ? FB_PROBE_BOARD_HDR_BYTES
            : ((ver == FB_PROBE_VERSION_V2) ? FB_PROBE_BOARD_HDR_V2_BYTES : FB_PROBE_BOARD_HDR_V1_BYTES);
        fb_u32 chip_sz = (ver >= FB_PROBE_VERSION_V2) ? FB_PROBE_CHIP_BYTES : FB_PROBE_CHIP_V1_BYTES;
        fb_u32 cc, lc, wc, pc, sc = 0U, ptc = 0U, vc = 0U, bflags = 0U;
        fb_u32 mask_rgba = 0U, res1 = 0U;
        fb_u16 oc = 0U, hc = 0U, slc = 0U, aflags = 0U;
        fb_u32 need;
        if (len < off + hdr_sz) return 0;
        out->board.board_w_mm    = fb_rd_f32(buf + off + 0U);
        out->board.board_h_mm    = fb_rd_f32(buf + off + 4U);
        out->board.total_fuel_lo = fb_rd_u32(buf + off + 8U);
        out->board.total_fuel_hi = fb_rd_u32(buf + off + 12U);
        cc = fb_rd_u32(buf + off + 16U);
        lc = fb_rd_u32(buf + off + 20U);
        wc = fb_rd_u32(buf + off + 24U);
        pc = fb_rd_u32(buf + off + 28U);
        if (ver >= FB_PROBE_VERSION_V2) {
            sc     = fb_rd_u32(buf + off + 32U);
            ptc    = fb_rd_u32(buf + off + 36U);
            vc     = fb_rd_u32(buf + off + 40U);
            bflags = fb_rd_u32(buf + off + 44U);
        }
        if (ver == FB_PROBE_VERSION) {
            mask_rgba = fb_rd_u32(buf + off + 48U);
            oc        = fb_rd_u16(buf + off + 52U);
            hc        = fb_rd_u16(buf + off + 54U);
            slc       = fb_rd_u16(buf + off + 56U);
            aflags    = fb_rd_u16(buf + off + 58U);
            res1      = fb_rd_u32(buf + off + 60U);
            fb_probe_rd_str(out->board.attribution, 96U, buf + off + 64U);
        }
        if (!fb_probe_f32_ok(out->board.board_w_mm) || !fb_probe_f32_ok(out->board.board_h_mm)) {
            return 0;
        }
        if (cc > FB_PROBE_MAX_CHIPS || lc > FB_PROBE_MAX_LINKS ||
            wc > FB_PROBE_MAX_WIRES || pc > FB_PROBE_MAX_PKTS ||
            sc > FB_PROBE_MAX_SEGS  || ptc > FB_PROBE_MAX_PTS ||
            vc > FB_PROBE_MAX_VIAS  || oc > FB_PROBE_MAX_OUTLINE ||
            hc > FB_PROBE_MAX_HOLES || slc > FB_PROBE_MAX_SLOTS) {
            return 0;
        }
        need = off + hdr_sz
             + cc * chip_sz
             + lc * FB_PROBE_LINK_BYTES
             + wc * FB_PROBE_WIRE_BYTES
             + pc * FB_PROBE_PKT_BYTES
             + sc * FB_PROBE_SEG_BYTES
             + ptc * FB_PROBE_PT_BYTES
             + vc * FB_PROBE_VIA_BYTES
             + (fb_u32)oc * FB_PROBE_PT_BYTES
             + (fb_u32)hc * FB_PROBE_HOLE_BYTES
             + (fb_u32)slc * FB_PROBE_SLOT_BYTES;
        if (need != len) return 0;
        out->board.chip_count    = cc;
        out->board.link_count    = lc;
        out->board.wire_count    = wc;
        out->board.seg_count     = sc;
        out->board.pt_count      = ptc;
        out->board.via_count     = vc;
        out->board.board_flags   = bflags;
        out->board.mask_rgba     = mask_rgba;
        out->board.outline_count = oc;
        out->board.hole_count    = hc;
        out->board.slot_count    = slc;
        out->board.attr_flags    = aflags;
        out->board.reserved1     = res1;
        out->pkt_count           = pc;
        off += hdr_sz;

        for (i = 0U; i < cc; ++i) {
            const fb_u8 *q = buf + off + i * chip_sz;
            fb_probe_chip_t *c = &out->board.chips[i];
            c->kind         = fb_rd_u16(q + 0U);
            c->flags        = fb_rd_u16(q + 2U);
            c->pos_x_mm     = fb_rd_f32(q + 4U);
            c->pos_y_mm     = fb_rd_f32(q + 8U);
            c->size_w_mm    = fb_rd_f32(q + 12U);
            c->size_h_mm    = fb_rd_f32(q + 16U);
            c->pin_in       = fb_rd_u32(q + 20U);
            c->pin_out      = fb_rd_u32(q + 24U);
            c->fuel_pct_x10 = fb_rd_u32(q + 28U);
            c->mem_kib      = fb_rd_u32(q + 32U);
            fb_probe_rd_str(c->id, 12U, q + 36U);
            fb_probe_rd_str(c->label, 16U, q + 48U);
            if (!fb_probe_f32_ok(c->pos_x_mm) || !fb_probe_f32_ok(c->pos_y_mm) ||
                !fb_probe_f32_ok(c->size_w_mm) || !fb_probe_f32_ok(c->size_h_mm)) {
                return 0;
            }
            if (ver >= FB_PROBE_VERSION_V2) {
                c->label_x_q4  = fb_probe_rd_i16(q + 64U);
                c->label_y_q4  = fb_probe_rd_i16(q + 66U);
                c->pkg_code    = fb_rd_u16(q + 68U);
                c->thermal_x10 = fb_rd_u16(q + 70U);
                fb_probe_rd_str(c->refdes, 8U, q + 72U);
            } else {
                c->label_x_q4  = fb_probe_mm_to_q4(c->pos_x_mm + c->size_w_mm * 0.5f);
                c->label_y_q4  = fb_probe_mm_to_q4(c->pos_y_mm - 2.0f);
                c->pkg_code    = fb_probe_default_pkg_for_kind(c->kind);
                c->thermal_x10 = (fb_u16)((c->fuel_pct_x10 > 1000U) ? 1000U : c->fuel_pct_x10);
                c->refdes[0]   = '\0';
            }
        }
        off += cc * chip_sz;

        for (i = 0U; i < lc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_LINK_BYTES;
            fb_probe_link_t *l = &out->board.links[i];
            l->from_chip_idx    = fb_rd_u16(q + 0U);
            l->to_chip_idx      = fb_rd_u16(q + 2U);
            if (l->from_chip_idx >= cc || l->to_chip_idx >= cc) return 0;
            l->from_port        = fb_rd_u16(q + 4U);
            l->to_port          = fb_rd_u16(q + 6U);
            l->flags            = fb_rd_u16(q + 8U);
            l->width_lanes      = fb_rd_u16(q + 10U);
            l->burst_packets    = fb_rd_u32(q + 12U);
            l->burst_bytes      = fb_rd_u32(q + 16U);
            l->total_packets_lo = fb_rd_u32(q + 20U);
            fb_probe_rd_str(l->label, 8U, q + 24U);
        }
        off += lc * FB_PROBE_LINK_BYTES;

        for (i = 0U; i < wc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_WIRE_BYTES;
            fb_probe_wire_t *w = &out->board.wires[i];
            w->from_chip_idx = fb_rd_u16(q + 0U);
            w->to_chip_idx   = fb_rd_u16(q + 2U);
            if (w->from_chip_idx >= cc || w->to_chip_idx >= cc) return 0;
            w->from_pin      = q[4];
            w->to_pin        = q[5];
            w->value         = q[6];
            w->fault         = q[7];
            fb_probe_rd_str(w->label, 8U, q + 8U);
        }
        off += wc * FB_PROBE_WIRE_BYTES;

        fb_probe_rd_pkts(buf + off, out->pkts, pc);
        off += pc * FB_PROBE_PKT_BYTES;

        for (i = 0U; i < sc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_SEG_BYTES;
            fb_probe_seg_t *sg = &out->board.segs[i];
            sg->owner_idx   = fb_rd_u16(q + 0U);
            sg->first_pt    = fb_rd_u16(q + 2U);
            sg->pt_count    = q[4];
            sg->flags       = q[5];
            sg->width_lanes = q[6];
            sg->reserved    = q[7];
            if (sg->owner_idx >= ((sg->flags & FB_PROBE_SFLAG_IS_WIRE) ? wc : lc)) return 0;
            if (sg->pt_count < 2U || (fb_u32)sg->first_pt + (fb_u32)sg->pt_count > ptc) {
                return 0;
            }
        }
        off += sc * FB_PROBE_SEG_BYTES;

        for (i = 0U; i < ptc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_PT_BYTES;
            out->board.pts[i].x_q4 = fb_probe_rd_i16(q + 0U);
            out->board.pts[i].y_q4 = fb_probe_rd_i16(q + 2U);
        }
        off += ptc * FB_PROBE_PT_BYTES;

        for (i = 0U; i < vc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_VIA_BYTES;
            out->board.vias[i].x_q4 = fb_probe_rd_i16(q + 0U);
            out->board.vias[i].y_q4 = fb_probe_rd_i16(q + 2U);
        }
        off += vc * FB_PROBE_VIA_BYTES;

        for (i = 0U; i < (fb_u32)oc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_PT_BYTES;
            out->board.outline[i].x_q4 = fb_probe_rd_i16(q + 0U);
            out->board.outline[i].y_q4 = fb_probe_rd_i16(q + 2U);
        }
        off += (fb_u32)oc * FB_PROBE_PT_BYTES;

        for (i = 0U; i < (fb_u32)hc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_HOLE_BYTES;
            out->board.holes[i].x_q4     = fb_probe_rd_i16(q + 0U);
            out->board.holes[i].y_q4     = fb_probe_rd_i16(q + 2U);
            out->board.holes[i].drill_q4 = fb_rd_u16(q + 4U);
            out->board.holes[i].flags    = fb_rd_u16(q + 6U);
        }
        off += (fb_u32)hc * FB_PROBE_HOLE_BYTES;

        for (i = 0U; i < (fb_u32)slc; ++i) {
            const fb_u8 *q = buf + off + i * FB_PROBE_SLOT_BYTES;
            out->board.slots[i].x0_q4 = fb_probe_rd_i16(q + 0U);
            out->board.slots[i].y0_q4 = fb_probe_rd_i16(q + 2U);
            out->board.slots[i].x1_q4 = fb_probe_rd_i16(q + 4U);
            out->board.slots[i].y1_q4 = fb_probe_rd_i16(q + 6U);
        }
        return 1;
    }

    if (kind == FB_PROBE_KIND_WASM) {
        fb_u32 pc;
        if (len < off + FB_PROBE_WASM_BYTES) return 0;
        out->wasm.wasm_pages_cur     = fb_rd_u32(buf + off + 0U);
        out->wasm.wasm_pages_max     = fb_rd_u32(buf + off + 4U);
        out->wasm.fuel_used_k        = fb_rd_u32(buf + off + 8U);
        out->wasm.fuel_budget_k      = fb_rd_u32(buf + off + 12U);
        out->wasm.tx_bytes           = fb_rd_u32(buf + off + 16U);
        out->wasm.tx_cap_bytes       = fb_rd_u32(buf + off + 20U);
        out->wasm.tx_commands        = fb_rd_u32(buf + off + 24U);
        out->wasm.rx_events          = fb_rd_u32(buf + off + 28U);
        out->wasm.rx_drops           = fb_rd_u32(buf + off + 32U);
        out->wasm.vfs_entries        = fb_rd_u32(buf + off + 36U);
        out->wasm.vfs_bytes          = fb_rd_u32(buf + off + 40U);
        out->wasm.syscalls_last_tick = fb_rd_u32(buf + off + 44U);
        out->wasm.feature_bits       = fb_rd_u32(buf + off + 48U);
        out->wasm.authority_bits     = fb_rd_u32(buf + off + 52U);
        out->wasm.cart_bytes         = fb_rd_u32(buf + off + 56U);
        pc                           = fb_rd_u32(buf + off + 60U);
        if (pc > FB_PROBE_MAX_PKTS) return 0;
        if (off + FB_PROBE_WASM_BYTES + pc * FB_PROBE_PKT_BYTES != len) return 0;
        for (i = 0U; i < 16U; ++i) {
            out->wasm.tx_opcode_hist[i] = fb_rd_u32(buf + off + 64U + i * 4U);
        }
        out->pkt_count = pc;
        fb_probe_rd_pkts(buf + off + FB_PROBE_WASM_BYTES, out->pkts, pc);
        return 1;
    }

    {
        fb_u32 pc;
        if (len < off + FB_PROBE_SVC_BYTES) return 0;
        out->svc.transport_kind     = fb_rd_u32(buf + off + 0U);
        out->svc.link_state         = fb_rd_u32(buf + off + 4U);
        out->svc.rtt_us             = fb_rd_u32(buf + off + 8U);
        out->svc.credit_avail       = fb_rd_u32(buf + off + 12U);
        out->svc.frames_rx          = fb_rd_u32(buf + off + 16U);
        out->svc.frames_dropped     = fb_rd_u32(buf + off + 20U);
        out->svc.bytes_rx_lo        = fb_rd_u32(buf + off + 24U);
        out->svc.bytes_tx_lo        = fb_rd_u32(buf + off + 28U);
        out->svc.rx_kbps            = fb_rd_u32(buf + off + 32U);
        out->svc.tx_kbps            = fb_rd_u32(buf + off + 36U);
        out->svc.input_events_tx    = fb_rd_u32(buf + off + 40U);
        out->svc.remote_pid_or_port = fb_rd_u32(buf + off + 44U);
        out->svc.epoch              = fb_rd_u32(buf + off + 48U);
        pc                          = fb_rd_u32(buf + off + 52U);
        if (pc > FB_PROBE_MAX_PKTS) return 0;
        if (off + FB_PROBE_SVC_BYTES + pc * FB_PROBE_PKT_BYTES != len) return 0;
        fb_probe_rd_str(out->svc.protocol, 32U, buf + off + 56U);
        fb_probe_rd_str(out->svc.endpoint, 40U, buf + off + 88U);
        out->pkt_count = pc;
        fb_probe_rd_pkts(buf + off + FB_PROBE_SVC_BYTES, out->pkts, pc);
        return 1;
    }
}

/* --- Strict Decoders for /mnt/pin/scope_l1 (FBS1), scope_l2 (FBS2), scope_l3 (FBS3) --- */

FB_C_LOCAL int fb_scope_l1_decode(const fb_u8 *buf, fb_u32 len, fb_scope_l1_t *out) {
    fb_u16 ver, gc, nc, wc;
    fb_u32 need, off, i;
    if (!buf || !out || len < FB_SCOPE_L1_HDR_BYTES || len > FB_SCOPE_L1_MAX_BYTES) return 0;
    if (fb_rd_u32(buf + 0U) != FB_SCOPE_L1_MAGIC) return 0;
    ver = fb_rd_u16(buf + 4U);
    if (ver != FB_SCOPE_L1_VERSION) return 0;
    gc = fb_rd_u16(buf + 18U);
    nc = fb_rd_u16(buf + 20U);
    wc = fb_rd_u16(buf + 22U);
    if (gc > FB_SCOPE_L1_MAX_GATES || nc > FB_SCOPE_L1_MAX_NETS || wc > FB_SCOPE_L1_MAX_WIRES) {
        return 0;
    }
    need = FB_SCOPE_L1_HDR_BYTES
         + (fb_u32)gc * FB_SCOPE_L1_GATE_BYTES
         + (fb_u32)nc * FB_SCOPE_L1_NET_BYTES
         + (fb_u32)wc * FB_SCOPE_L1_WIRE_BYTES;
    if (need != len) return 0;

    fb_mem_zero(out, (fb_u32)sizeof(*out));
    out->flags    = fb_rd_u16(buf + 6U);
    out->frame    = fb_rd_u32(buf + 8U);
    out->cycle    = fb_rd_u32(buf + 12U);
    out->vdd_mv   = fb_rd_u16(buf + 16U);
    out->gate_cnt = gc;
    out->net_cnt  = nc;
    out->wire_cnt = wc;
    fb_probe_rd_str_n(out->target_ref, 9U, buf + 24U, 8U);
    fb_probe_rd_str_n(out->target_part, 17U, buf + 32U, 16U);

    off = FB_SCOPE_L1_HDR_BYTES;
    for (i = 0U; i < (fb_u32)gc; ++i) {
        const fb_u8 *q = buf + off + i * FB_SCOPE_L1_GATE_BYTES;
        fb_scope_l1_gate_t *g = &out->gates[i];
        g->kind        = q[0];
        g->out_state   = q[1];
        g->in_packed   = q[2];
        g->in_cnt      = q[3];
        g->x_q4        = fb_rd_u16(q + 4U);
        g->y_q4        = fb_rd_u16(q + 6U);
        g->t_pd_ns_x10 = fb_rd_u16(q + 8U);
        g->out_net     = fb_rd_u16(q + 10U);
        g->in_nets[0]  = fb_rd_u16(q + 12U);
        g->in_nets[1]  = fb_rd_u16(q + 14U);
        g->in_nets[2]  = fb_rd_u16(q + 16U);
        g->in_nets[3]  = fb_rd_u16(q + 18U);
        fb_probe_rd_str_n(g->label, 5U, q + 20U, 4U);
    }
    off += (fb_u32)gc * FB_SCOPE_L1_GATE_BYTES;

    for (i = 0U; i < (fb_u32)nc; ++i) {
        const fb_u8 *q = buf + off + i * FB_SCOPE_L1_NET_BYTES;
        fb_scope_l1_net_t *n = &out->nets[i];
        n->state        = q[0];
        n->fault        = q[1];
        n->edges        = fb_rd_u16(q + 2U);
        n->last_edge_ns = fb_rd_u32(q + 4U);
        fb_probe_rd_str_n(n->name, 9U, q + 8U, 8U);
    }
    off += (fb_u32)nc * FB_SCOPE_L1_NET_BYTES;

    for (i = 0U; i < (fb_u32)wc; ++i) {
        const fb_u8 *q = buf + off + i * FB_SCOPE_L1_WIRE_BYTES;
        fb_scope_l1_wire_t *w = &out->wires[i];
        w->net_idx = fb_rd_u16(q + 0U);
        w->flags   = fb_rd_u16(q + 2U);
        w->x0_q4   = fb_rd_u16(q + 4U);
        w->y0_q4   = fb_rd_u16(q + 6U);
        w->x1_q4   = fb_rd_u16(q + 8U);
        w->y1_q4   = fb_rd_u16(q + 10U);
    }
    return 1;
}

FB_C_LOCAL int fb_scope_l3_decode(const fb_u8 *buf, fb_u32 len, fb_scope_l3_t *out) {
    fb_u16 ver, cc, spc, tw, th;
    fb_u32 samp_n, therm_n, need, off, i;
    if (!buf || !out || len < FB_SCOPE_L3_HDR_BYTES || len > FB_SCOPE_L3_MAX_BYTES) return 0;
    if (fb_rd_u32(buf + 0U) != FB_SCOPE_L3_MAGIC) return 0;
    ver = fb_rd_u16(buf + 4U);
    if (ver != FB_SCOPE_L3_VERSION) return 0;
    cc  = fb_rd_u16(buf + 12U);
    spc = fb_rd_u16(buf + 14U);
    tw  = fb_rd_u16(buf + 16U);
    th  = fb_rd_u16(buf + 18U);
    if (cc > FB_SCOPE_L3_MAX_CHS || spc > FB_SCOPE_L3_MAX_SAMPS ||
        tw > FB_SCOPE_L3_MAX_THERM_W || th > FB_SCOPE_L3_MAX_THERM_H) {
        return 0;
    }
    samp_n  = (fb_u32)cc * (fb_u32)spc;
    therm_n = (fb_u32)tw * (fb_u32)th;
    need = FB_SCOPE_L3_HDR_BYTES
         + (fb_u32)cc * FB_SCOPE_L3_CH_BYTES
         + samp_n * 2U
         + therm_n * 2U;
    if (need != len) return 0;

    fb_mem_zero(out, (fb_u32)sizeof(*out));
    out->flags          = fb_rd_u16(buf + 6U);
    out->frame          = fb_rd_u32(buf + 8U);
    out->ch_cnt         = cc;
    out->samp_per_ch    = spc;
    out->therm_w        = tw;
    out->therm_h        = th;
    out->sample_rate_hz = fb_rd_u32(buf + 20U);
    out->v_rail_mv      = fb_rd_u16(buf + 24U);
    out->temp_max_c_x10 = fb_rd_u16(buf + 26U);
    out->cap_esr_mohm   = fb_rd_u16(buf + 28U);
    out->aging_yr_x10   = fb_rd_u16(buf + 30U);
    out->power_mw       = fb_rd_u32(buf + 32U);
    fb_probe_rd_str_n(out->board_tag, 17U, buf + 36U, 16U);

    off = FB_SCOPE_L3_HDR_BYTES;
    for (i = 0U; i < (fb_u32)cc; ++i) {
        const fb_u8 *q = buf + off + i * FB_SCOPE_L3_CH_BYTES;
        fb_scope_l3_ch_t *ch = &out->chs[i];
        ch->kind            = q[0];
        ch->flags           = q[1];
        ch->mv_per_div      = fb_rd_u16(q + 2U);
        ch->us_per_div_x100 = fb_rd_u32(q + 4U);
        ch->min_mv          = fb_probe_rd_i16(q + 8U);
        ch->max_mv          = fb_probe_rd_i16(q + 10U);
        ch->avg_mv          = fb_probe_rd_i16(q + 12U);
        ch->freq_hz         = fb_rd_u16(q + 14U);
        fb_probe_rd_str_n(ch->label, 17U, q + 16U, 16U);
    }
    off += (fb_u32)cc * FB_SCOPE_L3_CH_BYTES;

    for (i = 0U; i < samp_n; ++i) {
        out->samples[i] = fb_probe_rd_i16(buf + off + i * 2U);
    }
    off += samp_n * 2U;

    for (i = 0U; i < therm_n; ++i) {
        out->thermal[i] = fb_rd_u16(buf + off + i * 2U);
    }
    return 1;
}

#endif /* FB_PROBE_WIRE_H */
