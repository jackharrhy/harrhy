/*
 * fb_qoa.h - Strict ISO C89 Standard QOA ("qoaf") Audio Decoder for FB-W32 Silicon
 *
 * Implements the unmodified QOA specification (https://qoaformat.org/) for
 * standalone long-form audio tape ROMs (radio, voice logs, ambient loops).
 *
 * Rules (Dependable C89 / RFD 0008):
 *   - Compiles cleanly under `-std=c89 -pedantic -Wall -Wextra -Werror`.
 *   - Zero libc headers, zero heap allocation, zero `long long`, zero UB.
 *   - Safe on corrupted / circuit-bent ROM bytes (wrapping u32 LMS math + bounds checks).
 *
 * Usage:
 *   #include "fb_qoa.h"
 *   fb_qoa_desc_t desc;
 *   fb_u32 off = fb_qoa_decode_header(rom, rom_len, &desc);
 *   fb_u32 frame_samples = 0U;
 *   fb_u32 consumed = fb_qoa_decode_frame(rom + off, rom_len - off, &desc, pcm_out, &frame_samples);
 */
#ifndef FB_QOA_H
#define FB_QOA_H

#include "fb_abi.h"

#if defined(__GNUC__) || defined(__clang__)
#define FB_QOA_LOCAL static __attribute__((unused))
#else
#define FB_QOA_LOCAL static
#endif

#define FB_QOA_MAGIC            0x716F6166UL /* "qoaf" */
#define FB_QOA_MIN_FILESIZE     16U
#define FB_QOA_MAX_CHANNELS     8U
#define FB_QOA_SLICE_LEN        20U
#define FB_QOA_SLICES_PER_FRAME 256U
#define FB_QOA_FRAME_LEN        (FB_QOA_SLICES_PER_FRAME * FB_QOA_SLICE_LEN)
#define FB_QOA_LMS_LEN          4U

typedef struct {
    fb_i32 history[FB_QOA_LMS_LEN];
    fb_i32 weights[FB_QOA_LMS_LEN];
} fb_qoa_lms_t;

typedef struct {
    fb_u32 channels;
    fb_u32 samplerate;
    fb_u32 samples;
    fb_qoa_lms_t lms[FB_QOA_MAX_CHANNELS];
} fb_qoa_desc_t;

static const fb_i16 fb_qoa_dequant_tab[16][8] = {
    {    1,    -1,     3,    -3,     5,    -5,      7,     -7 },
    {    5,    -5,    18,   -18,    32,   -32,     49,    -49 },
    {   16,   -16,    53,   -53,    95,   -95,    147,   -147 },
    {   34,   -34,   113,  -113,   203,  -203,    315,   -315 },
    {   63,   -63,   210,  -210,   378,  -378,    588,   -588 },
    {  104,  -104,   345,  -345,   621,  -621,    966,   -966 },
    {  158,  -158,   528,  -528,   950,  -950,   1477,  -1477 },
    {  228,  -228,   760,  -760,  1368, -1368,   2128,  -2128 },
    {  316,  -316,  1053, -1053,  1895, -1895,   2947,  -2947 },
    {  422,  -422,  1405, -1405,  2529, -2529,   3934,  -3934 },
    {  548,  -548,  1828, -1828,  3290, -3290,   5117,  -5117 },
    {  696,  -696,  2320, -2320,  4176, -4176,   6496,  -6496 },
    {  868,  -868,  2893, -2893,  5207, -5207,   8099,  -8099 },
    { 1064, -1064,  3548, -3548,  6386, -6386,   9933,  -9933 },
    { 1286, -1286,  4288, -4288,  7718, -7718,  12005, -12005 },
    { 1536, -1536,  5120, -5120,  9216, -9216,  14336, -14336 }
};

FB_QOA_LOCAL fb_u32 fb_qoa_rd_u32_be(const fb_u8 *p) {
    return ((fb_u32)p[0] << 24)
        |  ((fb_u32)p[1] << 16)
        |  ((fb_u32)p[2] << 8)
        |  ((fb_u32)p[3]);
}

FB_QOA_LOCAL fb_i16 fb_qoa_rd_i16_be(const fb_u8 *p) {
    fb_u32 v = ((fb_u32)p[0] << 8) | (fb_u32)p[1];
    if (v >= 0x8000U) {
        return (fb_i16)((fb_i32)v - 65536);
    }
    return (fb_i16)v;
}

FB_QOA_LOCAL fb_i32 fb_qoa_asr(fb_i32 v, fb_u32 shift) {
    if (v >= 0) {
        return (fb_i32)((fb_u32)v >> shift);
    }
    return (fb_i32)(~((~(fb_u32)v) >> shift));
}

FB_QOA_LOCAL fb_i16 fb_qoa_clamp_s16(fb_i32 v) {
    if (v < -32768) {
        return (fb_i16)(-32768);
    }
    if (v > 32767) {
        return (fb_i16)(32767);
    }
    return (fb_i16)v;
}

FB_QOA_LOCAL fb_i32 fb_qoa_lms_predict(const fb_qoa_lms_t *lms) {
    fb_u32 acc = 0U;
    fb_u32 i;
    for (i = 0U; i < FB_QOA_LMS_LEN; ++i) {
        acc += (fb_u32)lms->weights[i] * (fb_u32)lms->history[i];
    }
    return fb_qoa_asr((fb_i32)acc, 13U);
}

FB_QOA_LOCAL void fb_qoa_lms_update(fb_qoa_lms_t *lms, fb_i32 sample, fb_i32 residual) {
    fb_i32 delta = fb_qoa_asr(residual, 4U);
    fb_u32 i;
    for (i = 0U; i < FB_QOA_LMS_LEN; ++i) {
        fb_i32 step = (lms->history[i] < 0) ? -delta : delta;
        lms->weights[i] = (fb_i32)((fb_u32)lms->weights[i] + (fb_u32)step);
    }
    lms->history[0] = lms->history[1];
    lms->history[1] = lms->history[2];
    lms->history[2] = lms->history[3];
    lms->history[3] = sample;
}

/*
 * Parse the 8-byte QOA file header and peek the first frame header.
 * Returns byte offset of the first frame (8) on success, or 0 on error.
 */
FB_QOA_LOCAL fb_u32 fb_qoa_decode_header(const fb_u8 *bytes, fb_u32 size, fb_qoa_desc_t *qoa) {
    fb_u32 magic;
    fb_u32 fhdr_hi;
    fb_u32 channels;
    fb_u32 samplerate;

    if (bytes == (const fb_u8 *)0 || qoa == (fb_qoa_desc_t *)0 || size < FB_QOA_MIN_FILESIZE) {
        return 0U;
    }

    magic = fb_qoa_rd_u32_be(bytes);
    if (magic != (fb_u32)FB_QOA_MAGIC) {
        return 0U;
    }

    qoa->samples = fb_qoa_rd_u32_be(bytes + 4U);

    fhdr_hi = fb_qoa_rd_u32_be(bytes + 8U);
    channels = (fhdr_hi >> 24) & 0xFFU;
    samplerate = fhdr_hi & 0x00FFFFFFU;

    if (channels == 0U || channels > FB_QOA_MAX_CHANNELS || samplerate == 0U) {
        return 0U;
    }

    qoa->channels = channels;
    qoa->samplerate = samplerate;
    return 8U;
}

/*
 * Decode one QOA frame into interleaved signed 16-bit PCM (`sample_data` must hold
 * at least `FB_QOA_FRAME_LEN * qoa->channels` samples).
 * Writes decoded samples-per-channel to `*out_frame_len`.
 * Returns frame bytes consumed (> 0) on success, or 0 on error / truncation.
 */
FB_QOA_LOCAL fb_u32 fb_qoa_decode_frame(
    const fb_u8 *bytes,
    fb_u32 size,
    fb_qoa_desc_t *qoa,
    fb_i16 *sample_data,
    fb_u32 *out_frame_len
) {
    fb_u32 fhdr_hi;
    fb_u32 fhdr_lo;
    fb_u32 channels;
    fb_u32 samplerate;
    fb_u32 samples;
    fb_u32 frame_size;
    fb_u32 data_size;
    fb_u32 num_slices;
    fb_u32 max_total_samples;
    fb_u32 p;
    fb_u32 c;
    fb_u32 i;
    fb_u32 sample_index;

    if (out_frame_len != (fb_u32 *)0) {
        *out_frame_len = 0U;
    }
    if (bytes == (const fb_u8 *)0 || qoa == (fb_qoa_desc_t *)0 || sample_data == (fb_i16 *)0) {
        return 0U;
    }
    if (size < 8U) {
        return 0U;
    }

    fhdr_hi = fb_qoa_rd_u32_be(bytes);
    fhdr_lo = fb_qoa_rd_u32_be(bytes + 4U);

    channels = (fhdr_hi >> 24) & 0xFFU;
    samplerate = fhdr_hi & 0x00FFFFFFU;
    samples = (fhdr_lo >> 16) & 0xFFFFU;
    frame_size = fhdr_lo & 0xFFFFU;

    if (channels == 0U || channels > FB_QOA_MAX_CHANNELS || samplerate == 0U) {
        return 0U;
    }
    if (channels != qoa->channels || samplerate != qoa->samplerate) {
        return 0U;
    }
    if (samples == 0U || samples > FB_QOA_FRAME_LEN) {
        return 0U;
    }
    if (frame_size > size || frame_size < 8U + channels * FB_QOA_LMS_LEN * 4U) {
        return 0U;
    }

    data_size = frame_size - 8U - channels * FB_QOA_LMS_LEN * 4U;
    if ((data_size & 7U) != 0U) {
        return 0U;
    }
    num_slices = data_size >> 3;
    max_total_samples = num_slices * FB_QOA_SLICE_LEN;
    if (samples * channels > max_total_samples) {
        return 0U;
    }

    p = 8U;
    for (c = 0U; c < channels; ++c) {
        for (i = 0U; i < FB_QOA_LMS_LEN; ++i) {
            qoa->lms[c].history[i] = (fb_i32)fb_qoa_rd_i16_be(bytes + p);
            p += 2U;
        }
        for (i = 0U; i < FB_QOA_LMS_LEN; ++i) {
            qoa->lms[c].weights[i] = (fb_i32)fb_qoa_rd_i16_be(bytes + p);
            p += 2U;
        }
    }

    for (sample_index = 0U; sample_index < samples; sample_index += FB_QOA_SLICE_LEN) {
        fb_u32 slice_len = samples - sample_index;
        if (slice_len > FB_QOA_SLICE_LEN) {
            slice_len = FB_QOA_SLICE_LEN;
        }
        for (c = 0U; c < channels; ++c) {
            fb_u32 hi;
            fb_u32 lo;
            fb_u32 sf;
            fb_u32 si;
            fb_u32 out_idx;

            if (p + 8U > frame_size) {
                return 0U;
            }
            hi = fb_qoa_rd_u32_be(bytes + p);
            lo = fb_qoa_rd_u32_be(bytes + p + 4U);
            p += 8U;

            sf = (hi >> 28) & 0x0FU;
            hi = (hi << 4) | (lo >> 28);
            lo = lo << 4;

            out_idx = sample_index * channels + c;
            for (si = 0U; si < slice_len; ++si) {
                fb_u32 quantized = (hi >> 29) & 0x07U;
                fb_i32 predicted;
                fb_i32 dequantized;
                fb_i32 reconstructed;

                hi = (hi << 3) | (lo >> 29);
                lo = lo << 3;

                predicted = fb_qoa_lms_predict(&qoa->lms[c]);
                dequantized = (fb_i32)fb_qoa_dequant_tab[sf][quantized];
                reconstructed = (fb_i32)fb_qoa_clamp_s16(predicted + dequantized);

                sample_data[out_idx] = (fb_i16)reconstructed;
                fb_qoa_lms_update(&qoa->lms[c], reconstructed, dequantized);
                out_idx += channels;
            }
        }
    }

    if (out_frame_len != (fb_u32 *)0) {
        *out_frame_len = samples;
    }
    return frame_size;
}

#endif /* FB_QOA_H */
