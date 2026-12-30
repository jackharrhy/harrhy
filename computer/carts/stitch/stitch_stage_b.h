/*
 * stitch_stage_b.h - Private Stage B Multi-Cartridge Desktop Wire (RFD 0019 S5.6)
 *
 * Shared strictly between main.c and core/validator/rules/receive.odin.
 * Public sdk/fe_posix.h remains clean Stage A and continues rejecting these
 * tags and actions on all Stage A hosts and child cartridges.
 *
 * Strict ISO C89 (-std=c89 -pedantic -Wall -Wextra -Werror).
 */
#ifndef STITCH_STAGE_B_H
#define STITCH_STAGE_B_H

#include "fe_posix.h"

#define STITCH_CAP_SURFACE_ROUTE     32U
#define STITCH_MAX_PORTS             (65536U - STITCH_IMPORT_SLOT_BASE)
#define STITCH_IMPORT_SLOT_BASE      1U
#define STITCH_MAX_CATALOG_APPS      64U

/* Stage B parent RX tags (Host -> Stitch only when stage_b_parent == 1) */
#define STITCH_MAX_EXECUTORS         16U /* zero always means the local host */
#define STITCH_RX_EXECUTOR            9U /* id, mask_lo, label bytes, mask_hi, label[20] */
#define STITCH_RX_SURFACE_STATE       7U /* 32B payload */
#define STITCH_RX_APP_CATALOG         8U /* 80B payload */
#define STITCH_RX_LAUNCH_REQ         10U /* 16B payload: app_idx, exec_idx, flags, reserved */

/* Port lifecycle states delivered in STITCH_RX_SURFACE_STATE */
#define STITCH_PORT_EMPTY             0U
#define STITCH_PORT_BOOTING           1U
#define STITCH_PORT_LIVE              2U
#define STITCH_PORT_PAUSED            3U
#define STITCH_PORT_FAULTED           4U
#define STITCH_PORT_REVOKED           5U
#define STITCH_PORT_DORMANT           6U /* Unloaded pane (0 CPU/RAM) showing saved poster */

/* Dormant metadata in unused high flags bits 16..19 (zero collision with bits 0..15) */
#define STITCH_DORMANT_HAS_CHECKPOINT 0x00010000U /* 1=Frozen (FGS1), 0=Parked (cold) */
#define STITCH_DORMANT_REMOTE         0x00020000U /* 1=Detached remote node pane */
#define STITCH_PROBE_SHIFT            18U
#define STITCH_PROBE_STATUS(flags)    (((flags) >> STITCH_PROBE_SHIFT) & 3U)
#define STITCH_PROBE_CHECKING         0U
#define STITCH_PROBE_LIVE_REMOTE      1U /* Remote still running: Reattach */
#define STITCH_PROBE_STOPPED_REMOTE   2U /* Remote closed: Relaunch */
#define STITCH_PROBE_OFFLINE          3U /* Peer unreachable: Offline */

/* Optional action in STITCH_CTL_RESUME arg1 for dormant/detached panes */
#define STITCH_RESUME_DEFAULT         0U
#define STITCH_RESUME_REATTACH        1U
#define STITCH_RESUME_RELAUNCH        2U
#define STITCH_RESUME_MOVE_LOCAL      3U

/* Port flags in STITCH_RX_SURFACE_STATE */
#define STITCH_PORT_FLAG_HAS_AUDIO    1U
#define STITCH_PORT_FLAG_IS_SLUG      2U
#define STITCH_PORT_FLAG_ASPECT_LOCK  4U

/* App catalog categories in STITCH_RX_APP_CATALOG */
#define STITCH_CAT_SYSTEM             0U
#define STITCH_CAT_RAYLIB             1U
#define STITCH_CAT_SFML               2U
#define STITCH_CAT_WORKBENCH          3U

/* App catalog flags in STITCH_RX_APP_CATALOG */
#define STITCH_APP_FLAG_HAS_AUDIO     1U
#define STITCH_APP_FLAG_ALLOW_NESTED  2U
#define STITCH_APP_FLAG_DEFAULT_BOOT  4U
#define STITCH_APP_FLAG_WANTS_KEYS    8U

#define STITCH_APP_FLAG_MOVABLE      16U
#define STITCH_APP_FLAG_FOREIGN      32U
#define STITCH_APP_FLAG_CONTAIN      64U
#define STITCH_APP_FLAG_THEME       128U
/* Surface state high bits. The host alone can attest the current owner (4-bit via bits 20/21). */
#define STITCH_OWNER(flags) ((((flags) >> 8U) & 7U) | ((((flags) >> 20U) & 1U) << 3U))
#define STITCH_MOVE_PENDING  0x0800U
#define STITCH_MOVE_DECLINED 0x1000U
#define STITCH_MOVE_TARGET(flags) ((((flags) >> 13U) & 7U) | ((((flags) >> 21U) & 1U) << 3U))

/* Stage B parent TX actions on FE_CMD_SURFACE (op 15) */
#define STITCH_SURF_ACT_ROUTE         4U /* Matches stage_b.rs FE_SURF_ACT_ROUTE */
#define STITCH_SURF_ACT_VIEWPORT      5U /* Matches stage_b.rs FE_SURF_ACT_VIEWPORT */
#define STITCH_SURF_ACT_SLOT_CTL      6U /* Window lifecycle control */

/* Routed event kinds in STITCH_SURF_ACT_ROUTE (48B fixed header + optional UTF-8 tail) */
#define STITCH_ROUTE_EV_KEY           1U /* u0=hid_code, u1=state(0/1/2), u2=mods */
#define STITCH_ROUTE_EV_TEXT          2U /* data_len bytes UTF-8 (<= 64) */
#define STITCH_ROUTE_EV_PTR           3U /* u0=x_f32, u1=y_f32, u2=wx_f32, u3=wy_f32, u4=buttons, u5=ptr_kind */
#define STITCH_ROUTE_EV_CANCEL        4U /* u0=cancel_mask (1=ptr_leave, 2=key_cancel, 3=both) */
#define STITCH_ROUTE_EV_ROUTE_OPEN    5U /* data_len bytes UTF-8 path (<= 256) */

#define STITCH_ROUTE_HDR_BYTES       48U
#define STITCH_ROUTE_MAX_DATA       256U

/* Window lifecycle ops in STITCH_SURF_ACT_SLOT_CTL (24B payload) */
#define STITCH_CTL_SPAWN              1U /* arg0=app_idx, arg1=init_w, arg2=init_h */
#define STITCH_CTL_CLOSE              2U /* arg0=epoch, arg1=0, arg2=0 */
#define STITCH_CTL_PAUSE              3U /* arg0=epoch, arg1=0, arg2=0 */
#define STITCH_CTL_RESUME             4U /* arg0=epoch, arg1=0, arg2=0 */
#define STITCH_CTL_RESTART            5U /* arg0=epoch, arg1=init_w, arg2=init_h */
#define STITCH_CTL_AUDIO_FOCUS        6U /* arg0=port or mute, arg1=patch mute or device ID, arg2=0 or local period (UINT32_MAX queries sys/audio, -2 selects output, -3 selects MIDI) */

#define STITCH_CTL_MOVE               7U /* arg0=epoch, arg1=executor id, arg2=reserved */
#define STITCH_CTL_SET_THEME          8U /* arg0=preset (0=Graphite, 1=Bond), arg1=0, arg2=0 */
#define STITCH_CTL_WIRE_ADD           9U /* handle=src_port, arg0=src_pin, arg1=dst_port, arg2=dst_pin */
#define STITCH_CTL_WIRE_DEL          10U /* handle=src_port, arg0=src_pin, arg1=dst_port, arg2=dst_pin */

/* The wire inventory is sized by the declared destination sockets. */
#define STITCH_PIN_TAP                1U /* Output: passive telemetry tap from any pane */
#define STITCH_PIN_PROBE              2U /* Input: mounts /mnt/pin/probe (FBP1) in dst pane */
#define STITCH_PIN_AUDIO_OUT          3U /* Reserved: audio stream out */
#define STITCH_PIN_AUDIO_IN           4U /* Reserved: audio stream in */

#define STITCH_AUDIO_MUTE_ALL 0xFFFFFFFFU

/* Helpers for Stitch parent cartridge TX encoding (pure C89) */
FB_C_LOCAL fb_u32 stitch_f32_to_bits(float v) {
    union { float f; fb_u32 u; } cv;
    cv.f = v;
    return cv.u;
}

FB_C_LOCAL float stitch_bits_to_f32(fb_u32 bits) {
    union { float f; fb_u32 u; } cv;
    cv.u = bits;
    return cv.f;
}

FB_C_LOCAL int stitch_cmd_surface_viewport(
    fe_cmd_ring_t *r,
    fb_u32 handle,
    fb_u32 epoch,
    fb_u32 w,
    fb_u32 h,
    fb_u32 dpr_x100
) {
    fb_u8 p[24];
    fb_wr_u32(p + 0U, STITCH_SURF_ACT_VIEWPORT);
    fb_wr_u32(p + 4U, handle);
    fb_wr_u32(p + 8U, epoch);
    fb_wr_u32(p + 12U, w);
    fb_wr_u32(p + 16U, h);
    fb_wr_u32(p + 20U, dpr_x100);
    return fe_cmd_ring_push(r, FE_CMD_SURFACE, 0U, p, 24U);
}

FB_C_LOCAL int stitch_cmd_slot_ctl(
    fe_cmd_ring_t *r,
    fb_u32 handle,
    fb_u32 ctl_op,
    fb_u32 arg0,
    fb_u32 arg1,
    fb_u32 arg2
) {
    fb_u8 p[24];
    fb_wr_u32(p + 0U, STITCH_SURF_ACT_SLOT_CTL);
    fb_wr_u32(p + 4U, handle);
    fb_wr_u32(p + 8U, ctl_op);
    fb_wr_u32(p + 12U, arg0);
    fb_wr_u32(p + 16U, arg1);
    fb_wr_u32(p + 20U, arg2);
    return fe_cmd_ring_push(r, FE_CMD_SURFACE, 0U, p, 24U);
}

FB_C_LOCAL int stitch_cmd_route(
    fe_cmd_ring_t *r,
    fb_u32 handle,
    fb_u32 epoch,
    fb_u32 ev_kind,
    fb_u32 u0,
    fb_u32 u1,
    fb_u32 u2,
    fb_u32 u3,
    fb_u32 u4,
    fb_u32 u5,
    const fb_u8 *data,
    fb_u32 data_len
) {
    fb_u8 p[STITCH_ROUTE_HDR_BYTES + STITCH_ROUTE_MAX_DATA];
    fb_u32 total;
    if (data_len > STITCH_ROUTE_MAX_DATA) return 0;
    fb_wr_u32(p + 0U, STITCH_SURF_ACT_ROUTE);
    fb_wr_u32(p + 4U, handle);
    fb_wr_u32(p + 8U, epoch);
    fb_wr_u32(p + 12U, ev_kind);
    fb_wr_u32(p + 16U, u0);
    fb_wr_u32(p + 20U, u1);
    fb_wr_u32(p + 24U, u2);
    fb_wr_u32(p + 28U, u3);
    fb_wr_u32(p + 32U, u4);
    fb_wr_u32(p + 36U, u5);
    fb_wr_u32(p + 40U, data_len);
    fb_wr_u32(p + 44U, 0U);
    if (data_len > 0U && data) {
        fb_mem_copy(p + STITCH_ROUTE_HDR_BYTES, data, data_len);
    }
    total = STITCH_ROUTE_HDR_BYTES + data_len;
    return fe_cmd_ring_push(r, FE_CMD_SURFACE, 0U, p, total);
}

/* Stage B parent RX walker: decodes standard Stage A tags 1..6 via fe_rx_next
 * and Stage B parent tags 7..10 directly from the 16-byte record header. */
FB_C_LOCAL fb_i32 stitch_rx_next(
    const fb_u8 *in,
    fb_u32 in_len,
    fb_u32 *cursor,
    fe_rx_event_t *ev
) {
    fb_u32 at, tag, plen, pad;
    if (!in || !cursor || !ev || *cursor > in_len) return FE_ERR_INVALID;
    at = *cursor;
    if (in_len - at < FE_RX_REC_HEADER_BYTES) return FE_ERR_INVALID;
    tag = (fb_u32)fb_rd_u16(in + at);
    if (tag <= FE_RX_HOST_INTENT) {
        return fe_rx_next(in, in_len, cursor, ev);
    }
    plen = fb_rd_u32(in + at + 4U);
    pad = (0U - plen) & 15U;
    if (plen > in_len - at - FE_RX_REC_HEADER_BYTES ||
        pad > in_len - at - FE_RX_REC_HEADER_BYTES - plen) return FE_ERR_INVALID;
    fb_mem_zero(ev, (fb_u32)sizeof(*ev));
    ev->tag = (fb_u16)tag;
    ev->subtick_us = fb_rd_u32(in + at + 8U);
    ev->seq = fb_rd_u32(in + at + 12U);
    ev->off = at + FE_RX_REC_HEADER_BYTES;
    ev->len = plen;
    if (tag == STITCH_RX_SURFACE_STATE) {
        if (plen != 32U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(in + ev->off + 0U);  /* port */
        ev->u[1] = fb_rd_u32(in + ev->off + 4U);  /* state */
        ev->u[2] = fb_rd_u32(in + ev->off + 8U);  /* handle */
        ev->u[3] = fb_rd_u32(in + ev->off + 12U); /* epoch */
        ev->u[4] = fb_rd_u32(in + ev->off + 16U); /* width */
        ev->u[5] = fb_rd_u32(in + ev->off + 20U); /* height */
    } else if (tag == STITCH_RX_EXECUTOR) {
        if (plen != 36U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(in + ev->off);
        ev->u[1] = fb_rd_u32(in + ev->off + 4U);
        ev->u[2] = fb_rd_u32(in + ev->off + 8U);
        ev->u[3] = fb_rd_u32(in + ev->off + 12U);
        if (!ev->u[0] || ev->u[0] >= STITCH_MAX_EXECUTORS || !ev->u[2] ||
            ev->u[2] > 20U) return FE_ERR_INVALID;
    } else if (tag == STITCH_RX_APP_CATALOG) {
        if (plen != 80U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(in + ev->off + 0U);  /* app_idx */
        ev->u[1] = fb_rd_u32(in + ev->off + 4U);  /* total_apps */
        ev->u[2] = fb_rd_u32(in + ev->off + 8U);  /* category */
        ev->u[3] = fb_rd_u32(in + ev->off + 12U); /* default_w */
        ev->u[4] = fb_rd_u32(in + ev->off + 16U); /* default_h */
        ev->u[5] = fb_rd_u32(in + ev->off + 20U); /* flags */
    } else if (tag == STITCH_RX_LAUNCH_REQ) {
        if (plen != 16U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(in + ev->off + 0U);  /* app_idx */
        ev->u[1] = fb_rd_u32(in + ev->off + 4U);  /* exec_idx */
        ev->u[2] = fb_rd_u32(in + ev->off + 8U);  /* flags */
        if (fb_rd_u32(in + ev->off + 12U) != 0U) return FE_ERR_INVALID;
    } else {
        return FE_ERR_INVALID;
    }
    *cursor = at + FE_RX_REC_HEADER_BYTES + plen + pad;
    return FE_OK;
}

#endif /* STITCH_STAGE_B_H */
