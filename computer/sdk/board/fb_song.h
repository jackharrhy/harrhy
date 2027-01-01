/*
 * fb_song.h - Canonical FBS1 (.fsng) Binary Song ROM Specification (Strict ISO C89)
 *
 * RFD 0008 (accepted): Eskil Steenberg HxA/Marshal-inspired flat binary tracker
 * cartridge for FB-W32 silicon.
 *
 * Rules (Dependable C89):
 *   - Compiles cleanly under `-std=c89 -pedantic -Wall -Wextra -Werror`.
 *   - Zero libc, zero heap allocation, zero `long long`, zero wire floats (NaN-free).
 *   - Every table is stride-indexed `(offset, count, stride)` for forward compat.
 *   - `codec_id` (0..255) and `op_id` (0..255) are open-ended extensible enums;
 *     silicon gracefully silences/bypasses unknown tags without crashing.
 */
#ifndef FB_SONG_H
#define FB_SONG_H

#include "fb_abi.h"

#if defined(__GNUC__) || defined(__clang__)
#define FB_SONG_LOCAL static __attribute__((unused))
#else
#define FB_SONG_LOCAL static
#endif

#define FB_SONG_MAGIC           0x31534246UL /* "FBS1" little-endian */
#define FB_SONG_VERSION         1U
#define FB_SONG_HDR_BYTES       96U

/* Inter-chip tracker <-> DSP studio stem bus opcodes (application layer, L6):
 *   0x24: [op:u8][bus_id:u8][i16_le pcm...]  (24 kHz mono stem PCM -> FB-W32 DSP)
 *   0x25: [op:u8][count:u8][dsp_entry_16B..] (one-time boot DSPN knob presets)
 */
#define FB_AUDIO_OP_STEM        0x24U
#define FB_AUDIO_OP_DSPN        0x25U

/* Header flags */
#define FB_SONG_FLAG_XM_TIMING  0x0001U /* 1 = FT2 XM tick rate (bpm*2/5), 0 = Renoise (bpm*lpb*tpl/60) */
#define FB_SONG_FLAG_MAXIMIZER  0x0002U /* 1 = Master Maximizer recommended on studio rack */

/* V1 canonical minimum section strides (bytes) */
#define FB_SONG_ORD_STRIDE      8U /* u16 pattern, u16 XM restart on first order, u32 mute bits */
#define FB_SONG_PAT_STRIDE      12U
#define FB_SONG_CEL_STRIDE      12U
#define FB_SONG_INS_STRIDE      64U
#define FB_SONG_SMP_STRIDE      40U
#define FB_SONG_ENV_STRIDE      4U
#define FB_SONG_DSP_STRIDE      16U

/* Note encoding in CEL.note */
#define FB_NOTE_EMPTY           0U
#define FB_NOTE_MIN             1U      /* C-0 = 1, C-4 = 49, B-9 = 120 */
#define FB_NOTE_MAX             120U
#define FB_NOTE_OFF             121U
#define FB_NOTE_CUT             122U

/* Volume column command in CEL.vol_cmd */
#define FB_VCMD_NONE            0U
#define FB_VCMD_SET_VOL         1U      /* vol_val: 0..128 (128 = 1.0) */
#define FB_VCMD_RETRIG          2U      /* vol_val: retrig every N ticks */
#define FB_VCMD_SLIDE_DOWN      3U      /* vol_val: volume slide down per tick */
#define FB_VCMD_SLIDE_UP        4U      /* vol_val: volume slide up per tick */
#define FB_VCMD_SET_PAN         5U      /* vol_val: 0..255 (128 = center) */

/* Unified tracker effect opcodes in CEL.fx_op */
#define FB_FX_NONE              0U
#define FB_FX_ARPEGGIO          1U
#define FB_FX_PORTA_UP          2U
#define FB_FX_PORTA_DOWN        3U
#define FB_FX_TONE_PORTA        4U
#define FB_FX_VIBRATO           5U
#define FB_FX_VOL_SLIDE         6U
#define FB_FX_SET_PAN           7U
#define FB_FX_SMP_OFFSET        8U
#define FB_FX_POS_JUMP          9U
#define FB_FX_SET_VOL           10U
#define FB_FX_PAT_BREAK         11U
#define FB_FX_SET_SPEED_BPM     12U
#define FB_FX_RETRIG_MULTI      13U
#define FB_FX_NOTE_CUT_DELAY    14U
#define FB_FX_NOTE_DELAY        15U
#define FB_FX_FINE_PORTA_UP     16U
#define FB_FX_FINE_PORTA_DOWN   17U
#define FB_FX_FINE_VOL_UP       18U
#define FB_FX_FINE_VOL_DOWN     19U
#define FB_FX_RENOISE_FADE_IN   20U     /* 0Ixx */
#define FB_FX_RENOISE_FADE_OUT  21U     /* 0Oxx */
#define FB_FX_RENOISE_TRK_LVL   22U     /* 0Lxx */
#define FB_FX_PATTERN_LOOP      23U     /* XM E6x */
#define FB_FX_PATTERN_DELAY     24U     /* XM EEx, extra row periods */
#define FB_FX_MULTI_RETRIG     25U     /* XM Rxy */

#define FB_FX_FLAG_HAS_VAL      0x01U

/* Instrument modulation flags in INS.mod_flags */
#define FB_MOD_VOL_AHDSR        0x01U
#define FB_MOD_VOL_FADER        0x02U
#define FB_MOD_PITCH_FADER      0x04U
#define FB_MOD_PITCH_LFO0       0x08U
#define FB_MOD_PITCH_LFO1       0x10U
#define FB_MOD_XM_VOL_ENV       0x20U
#define FB_MOD_XM_ENV_SUSTAIN   0x40U
#define FB_MOD_XM_ENV_LOOP      0x80U

/* Extensible wavebank sample codec tags (0..255; unknown tags cleanly silence) */
#define FB_CODEC_PCM_I16        0U      /* Uncompressed 16-bit LE PCM (zero-copy eligible) */
#define FB_CODEC_SNES_BRR_16    1U      /* 9-byte -> 16-sample SNES BRR (pure i32, A+ pin-bend) */
#define FB_CODEC_MULAW_U8       2U      /* G.711 mu-law (8-bit -> i16, 37.5 dB transient floor) */
#define FB_CODEC_QOA            3U      /* Standard QOA ("qoaf") for long vocal/ambient stems */

/* Sample loop modes */
#define FB_LOOP_OFF             0U
#define FB_LOOP_FORWARD         1U
#define FB_LOOP_PINGPONG        2U

/* Audio stem bus routing */
#define FB_BUS_DRY              0U
#define FB_BUS_TAPE             1U
#define FB_BUS_FUZZ             2U
#define FB_BUS_CRUSH            3U
#define FB_STEM_LINKS           4U /* physical traces multiplex logical lanes */
#define FB_LANE_COUNT           255U /* u8, 255 is master */
#define FB_AUDIO_OP_INSERT      0x28U /* four insert lane IDs. 255 = internal */
#define FB_AUDIO_OP_LANE        0x27U /* lane:u8 pan:i16 followed by mono f32le */
#define FB_BUS_MASTER           0xFFU
#define FB_BUS_INHERIT          0xFFU

/* Extensible DSPN effect opcodes (0..255; unknown ops cleanly bypassed) */
#define FB_DSP_OP_NONE          0U
#define FB_DSP_OP_WOW_FLUTTER   1U      /* p0:wow_hz*100 p1:wow_ms*100 p2:flut_hz*100 p3:flut_ms*100 p4:tone_u16 */
#define FB_DSP_OP_CRUMBLE_DELAY 2U      /* p0:delay_ms p1:fb_u16 p2:mix_u16 p3:tone_u16 */
#define FB_DSP_OP_DIST2         3U      /* p0:kind p1:drive_u16 p2:tone_u16 p3:wet_u16 p4:dry_u16 */
#define FB_DSP_OP_SINEFOLD      4U      /* p0:drive_u16 p1:grit_u16 p2:mix_u16 */
#define FB_DSP_OP_LOFI2         5U      /* p0:bits*100 p1:rate_u16 p2:wet_u16 p3:dry_u16 */
#define FB_DSP_OP_DIG_FILTER    6U      /* p0:cutoff_u16 p1:q_u16 p2:cheby8 */
#define FB_DSP_OP_MAXIMIZER     7U      /* p0:drive_q8_8 p1:ceil_u16 */

#define FB_DSP_FLAG_ACTIVE      0x01U

/* Section directory entry */
typedef struct {
    fb_u32 offset;
    fb_u16 count;
    fb_u16 stride;
} fb_song_sec_t;

/* Parsed FBS1 header (populated via UB-free explicit LE reads) */
typedef struct {
    fb_u16 version;
    fb_u16 flags;
    fb_u16 bpm_x100;
    fb_u8  lpb;
    fb_u8  tpl;
    fb_u8  num_tracks;
    fb_u8  num_buses;
    fb_u16 master_gain_q8_8;
    fb_u32 total_decoded_samples;
    char   title[17];
    fb_song_sec_t ord;
    fb_song_sec_t pat;
    fb_song_sec_t cel;
    fb_song_sec_t ins;
    fb_song_sec_t smp;
    fb_song_sec_t env;
    fb_song_sec_t dsp;
    fb_u32 track_gain_offset;
} fb_song_hdr_t;

FB_SONG_LOCAL fb_u16 fb_song_rd_u16(const fb_u8 *p) {
    return (fb_u16)((fb_u16)p[0] | ((fb_u16)p[1] << 8));
}

FB_SONG_LOCAL fb_i16 fb_song_rd_i16(const fb_u8 *p) {
    fb_u32 v = (fb_u32)p[0] | ((fb_u32)p[1] << 8);
    if (v >= 0x8000U) {
        return (fb_i16)((fb_i32)v - 65536);
    }
    return (fb_i16)v;
}

FB_SONG_LOCAL fb_u32 fb_song_rd_u32(const fb_u8 *p) {
    return (fb_u32)p[0]
        | ((fb_u32)p[1] << 8)
        | ((fb_u32)p[2] << 16)
        | ((fb_u32)p[3] << 24);
}

FB_SONG_LOCAL int fb_song_sec_valid(const fb_song_sec_t *s, fb_u32 rom_len, fb_u16 min_stride) {
    fb_u32 bytes;
    if (s->count == 0U) {
        return 1;
    }
    if (s->stride < min_stride) {
        return 0;
    }
    if (s->offset > rom_len) {
        return 0;
    }
    bytes = (fb_u32)s->count * (fb_u32)s->stride;
    if (bytes > rom_len - s->offset) {
        return 0;
    }
    return 1;
}

FB_SONG_LOCAL void fb_song_rd_sec(const fb_u8 *p, fb_song_sec_t *out) {
    out->offset = fb_song_rd_u32(p);
    out->count = fb_song_rd_u16(p + 4U);
    out->stride = fb_song_rd_u16(p + 6U);
}

FB_SONG_LOCAL int fb_song_parse_header(const fb_u8 *rom, fb_u32 rom_len, fb_song_hdr_t *h) {
    fb_u32 i;
    if (rom == (const fb_u8 *)0 || h == (fb_song_hdr_t *)0 || rom_len < FB_SONG_HDR_BYTES) {
        return 0;
    }
    if (fb_song_rd_u32(rom) != (fb_u32)FB_SONG_MAGIC) {
        return 0;
    }
    h->version = fb_song_rd_u16(rom + 4U);
    if (h->version == 0U) {
        return 0;
    }
    h->flags = fb_song_rd_u16(rom + 6U);
    h->bpm_x100 = fb_song_rd_u16(rom + 8U);
    h->lpb = rom[10];
    h->tpl = rom[11];
    h->num_tracks = rom[12];
    h->num_buses = rom[13];
    h->master_gain_q8_8 = fb_song_rd_u16(rom + 14U);
    h->total_decoded_samples = fb_song_rd_u32(rom + 16U);
    for (i = 0U; i < 16U; ++i) {
        fb_u8 ch = rom[20U + i];
        h->title[i] = (ch >= 32U && ch < 127U) ? (char)ch : ' ';
    }
    h->title[16] = '\0';

    fb_song_rd_sec(rom + 36U, &h->ord);
    fb_song_rd_sec(rom + 44U, &h->pat);
    fb_song_rd_sec(rom + 52U, &h->cel);
    fb_song_rd_sec(rom + 60U, &h->ins);
    fb_song_rd_sec(rom + 68U, &h->smp);
    fb_song_rd_sec(rom + 76U, &h->env);
    fb_song_rd_sec(rom + 84U, &h->dsp);
    h->track_gain_offset = fb_song_rd_u32(rom + 92U);

    if (h->num_tracks == 0U || h->num_tracks > 32U) {
        return 0;
    }
    if (!fb_song_sec_valid(&h->ord, rom_len, FB_SONG_ORD_STRIDE)) return 0;
    if (!fb_song_sec_valid(&h->pat, rom_len, FB_SONG_PAT_STRIDE)) return 0;
    if (!fb_song_sec_valid(&h->cel, rom_len, FB_SONG_CEL_STRIDE)) return 0;
    if (!fb_song_sec_valid(&h->ins, rom_len, FB_SONG_INS_STRIDE)) return 0;
    if (!fb_song_sec_valid(&h->smp, rom_len, FB_SONG_SMP_STRIDE)) return 0;
    if (!fb_song_sec_valid(&h->env, rom_len, FB_SONG_ENV_STRIDE)) return 0;
    if (!fb_song_sec_valid(&h->dsp, rom_len, FB_SONG_DSP_STRIDE)) return 0;
    if (h->track_gain_offset != 0U) {
        fb_u32 tg_bytes = (fb_u32)h->num_tracks * 2U;
        if (h->track_gain_offset > rom_len || tg_bytes > rom_len - h->track_gain_offset) {
            return 0;
        }
    }
    if (h->ord.count == 0U || h->pat.count == 0U || h->ins.count == 0U) {
        return 0;
    }
    return 1;
}

/* --- Strict C89 Wavebank Decoders (Pure i32, Zero Heap, Zero `long long`) --- */

FB_SONG_LOCAL fb_i32 fb_song_asr(fb_i32 v, fb_u32 sh) {
    if (v >= 0) {
        return (fb_i32)((fb_u32)v >> sh);
    }
    return (fb_i32)(~((~(fb_u32)v) >> sh));
}

FB_SONG_LOCAL fb_i16 fb_song_clamp16(fb_i32 v) {
    if (v > 32767) return (fb_i16)32767;
    if (v < -32768) return (fb_i16)(-32768);
    return (fb_i16)v;
}

/*
 * Stateful SNES BRR block decoder (9 bytes -> up to 16 i16 samples per block).
 * Supports incremental pipelined decoding across 48 MHz boot ticks via (*p1, *p2).
 */
FB_SONG_LOCAL fb_u32 fb_brr_decode_blocks(
    const fb_u8 *src,
    fb_u32 num_blocks,
    fb_u32 max_samples,
    fb_i16 *dst,
    fb_i32 *p1_io,
    fb_i32 *p2_io
) {
    fb_i32 p1 = *p1_io;
    fb_i32 p2 = *p2_io;
    fb_u32 b;
    fb_u32 out = 0U;

    for (b = 0U; b < num_blocks && out < max_samples; ++b) {
        fb_u8 hdr = src[0];
        fb_u32 shift = (fb_u32)(hdr >> 4) & 0x0FU;
        fb_u32 filt = (fb_u32)(hdr >> 2) & 0x03U;
        fb_u32 i;
        for (i = 0U; i < 8U && out < max_samples; ++i) {
            fb_u8 byte = src[1U + i];
            fb_u32 k;
            for (k = 0U; k < 2U && out < max_samples; ++k) {
                fb_i32 nib = (k == 0U) ? (fb_i32)(byte >> 4) : (fb_i32)(byte & 0x0FU);
                fb_i32 s;
                if (nib >= 8) nib -= 16;
                if (shift <= 12U) {
                    s = fb_song_asr((fb_i32)((fb_u32)nib << shift), 1U);
                } else {
                    s = (nib < 0) ? -2048 : 0;
                }
                if (filt == 1U) {
                    s += p1 + fb_song_asr(-p1, 4U);
                } else if (filt == 2U) {
                    s += (p1 * 2) + fb_song_asr(-(p1 * 3), 5U) - p2 + fb_song_asr(p2, 4U);
                } else if (filt == 3U) {
                    s += (p1 * 2) + fb_song_asr(-(p1 * 13), 6U) - p2 + fb_song_asr(p2 * 3, 4U);
                }
                s = (fb_i32)fb_song_clamp16(s);
                dst[out++] = (fb_i16)s;
                p2 = p1;
                p1 = s;
            }
        }
        src += 9U;
    }
    *p1_io = p1;
    *p2_io = p2;
    return out;
}

/* G.711 mu-law decoder (1 byte -> 1 signed 16-bit PCM sample, zero LUT RAM) */
FB_SONG_LOCAL fb_i16 fb_mulaw_decode_u8(fb_u8 u) {
    fb_u32 inv = (fb_u32)(~u) & 0xFFU;
    fb_u32 sign = inv & 0x80U;
    fb_u32 exp = (inv >> 4) & 0x07U;
    fb_u32 mant = inv & 0x0FU;
    fb_i32 mag = (fb_i32)(((mant << 3) + 0x84U) << exp) - 0x84;
    return (fb_i16)(sign ? -mag : mag);
}

FB_SONG_LOCAL fb_u32 fb_mulaw_decode_slice(const fb_u8 *src, fb_u32 count, fb_i16 *dst) {
    fb_u32 i;
    for (i = 0U; i < count; ++i) {
        dst[i] = fb_mulaw_decode_u8(src[i]);
    }
    return count;
}

#endif /* FB_SONG_H */
