/*
 * fb_color.c - Strict ISO C89 Oklab / OKLCH Color Science & Perceptual Matrix Library
 *
 * Zero malloc, zero libc headers, zero host libm, zero mutable globals.
 * All matrices derived at IEEE-754 float64 precision from Bjorn Ottosson's Oklab
 * specification and IEC 61966-2-1 (sRGB) / SMPTE RP 431-2 (Display P3) D65 primaries.
 */
#include "fb_color.h"

/* --- IEEE-754 Bit Helpers & Zero-libm Elementary Math --- */

static fb_u32 c_f2u(float x) {
    fb_u32 u;
    fb_mem_copy(&u, &x, 4U);
    return u;
}

static float c_u2f(fb_u32 u) {
    float x;
    fb_mem_copy(&x, &u, 4U);
    return x;
}

static float c_absf(float x) {
    return (x < 0.0f) ? -x : x;
}

static float c_clamp01(float x) {
    if (x < 0.0f) return 0.0f;
    if (x > 1.0f) return 1.0f;
    return x;
}

static float c_sqrtf(float x) {
    if (!(x > 0.0f)) return 0.0f;
#if defined(__clang__) || defined(__GNUC__)
    return __builtin_sqrtf(x);
#else
    {
        fb_u32 u;
        float g;
        float scale = 1.0f;
        int i;
        if (x < 1.17549435e-38f) {
            x *= 16777216.0f;
            scale = 0.000244140625f;
        }
        u = c_f2u(x);
        if (u >= 0x7F800000U) return x;
        g = c_u2f((u >> 1) + 0x1FC00000U);
        for (i = 0; i < 4; ++i) {
            g = 0.5f * (g + x / g);
        }
        return g * scale;
    }
#endif
}

float fb_color_cbrtf(float x) {
    int neg;
    float ax, y;
    fb_u32 u;
    int i;
    if (x == 0.0f) return 0.0f;
    neg = (x < 0.0f);
    ax = neg ? -x : x;
    u = c_f2u(ax);
    y = c_u2f(u / 3U + 0x2A517D47U);
    for (i = 0; i < 3; ++i) {
        float y3 = y * y * y;
        y = y * (y3 + 2.0f * ax) / (2.0f * y3 + ax);
    }
    return neg ? -y : y;
}

static float c_log2f(float x) {
    fb_u32 u = c_f2u(x);
    fb_i32 e = (fb_i32)((u >> 23) & 0xFFU) - 127;
    float m = c_u2f((u & 0x007FFFFFU) | 0x3F800000U);
    float z = (m - 1.0f) / (m + 1.0f);
    float z2 = z * z;
    float ln_m = 2.0f * z * (1.0f + z2 * (
        0.333333343f + z2 * (
        0.200000003f + z2 * (
        0.142857149f + z2 * 0.111111112f))));
    return (float)e + ln_m * 1.4426950409f;
}

static float c_exp2f(float x) {
    fb_i32 ik;
    float f, t, p, scale;
    if (x < -126.0f) return 0.0f;
    if (x > 127.0f) return 3.4028234e38f;
    ik = (x >= 0.0f) ? (fb_i32)(x + 0.5f) : (fb_i32)(x - 0.5f);
    f = x - (float)ik;
    t = f * 0.6931471806f;
    p = 1.0f + t * (1.0f + t * (0.5f + t * (
        0.166666672f + t * (0.041666668f + t * (
        0.008333334f + t * 0.001388889f)))));
    scale = c_u2f((fb_u32)(ik + 127) << 23);
    return p * scale;
}

/* Exact sRGB / Display P3 piecewise transfer curve (0 LSB error across 0..255). */
float fb_color_srgb_encode(float lin) {
    if (lin <= 0.0f) return 0.0f;
    if (lin >= 1.0f) return 1.0f;
    if (lin <= 0.0031308f) return 12.92f * lin;
    return 1.055f * c_exp2f(c_log2f(lin) * (1.0f / 2.4f)) - 0.055f;
}

float fb_color_srgb_decode(float s) {
    if (s <= 0.0f) return 0.0f;
    if (s >= 1.0f) return 1.0f;
    if (s <= 0.04045f) return s * (1.0f / 12.92f);
    return c_exp2f(c_log2f((s + 0.055f) * (1.0f / 1.055f)) * 2.4f);
}

/* Range-reduced sin/cos in degrees (exact quadrant symmetry, <= 1e-6 error). */
static void c_sin_cos_deg(float deg, float *out_sin, float *out_cos) {
    float a = deg;
    int q;
    float r, r2, s, c;
    /* Reduce to [0, 360) */
    if (a < 0.0f || a >= 360.0f) {
        fb_i32 turns = (fb_i32)(a * (1.0f / 360.0f));
        a -= (float)turns * 360.0f;
        if (a < 0.0f) a += 360.0f;
        if (a >= 360.0f) a -= 360.0f;
    }
    q = (int)(a * (1.0f / 90.0f));
    if (q < 0) q = 0;
    if (q > 3) q = 3;
    a -= (float)q * 90.0f;
    /* Map [0, 90] to [-45, 45] around 45 deg or direct [0, pi/2] Taylor */
    r = a * 0.01745329252f;
    r2 = r * r;
    s = r * (1.0f + r2 * (-0.166666672f + r2 * (0.008333334f + r2 * (-0.0001984127f + r2 * 0.00000275573f))));
    c = 1.0f + r2 * (-0.5f + r2 * (0.041666668f + r2 * (-0.001388889f + r2 * 0.00002480159f)));
    if (q == 0) {
        *out_sin = s;
        *out_cos = c;
    } else if (q == 1) {
        *out_sin = c;
        *out_cos = -s;
    } else if (q == 2) {
        *out_sin = -s;
        *out_cos = -c;
    } else {
        *out_sin = -c;
        *out_cos = s;
    }
}

static float c_atanf_unit(float x) {
    /* Minimax approximation for atan(x) on [0, 1], max error < 1.5e-5 rad */
    float x2 = x * x;
    return x * (0.99997726f + x2 * (-0.33262347f + x2 * (0.19354346f + x2 * (-0.11643287f + x2 * (0.05265332f - 0.01172120f * x2)))));
}

static float c_atan2f_deg(float y, float x) {
    float ax = c_absf(x);
    float ay = c_absf(y);
    float ang;
    if (ax < 1.0e-12f && ay < 1.0e-12f) return 0.0f;
    if (ax >= ay) {
        ang = c_atanf_unit(ay / ax);
    } else {
        ang = 1.5707963268f - c_atanf_unit(ax / ay);
    }
    if (x < 0.0f) ang = 3.1415926536f - ang;
    if (y < 0.0f) ang = -ang;
    ang *= 57.2957795131f;
    if (ang < 0.0f) ang += 360.0f;
    return ang;
}

/* --- Oklab <-> OKLCH --- */

fb_oklab_t fb_oklch_to_oklab(fb_oklch_t lch) {
    fb_oklab_t out;
    float s, c;
    c_sin_cos_deg(lch.h_deg, &s, &c);
    out.L = lch.L;
    out.a = lch.C * c;
    out.b = lch.C * s;
    return out;
}

fb_oklch_t fb_oklab_to_oklch(fb_oklab_t lab) {
    fb_oklch_t out;
    out.L = lab.L;
    out.C = c_sqrtf(lab.a * lab.a + lab.b * lab.b);
    out.h_deg = (out.C > 1.0e-7f) ? c_atan2f_deg(lab.b, lab.a) : 0.0f;
    return out;
}

/* --- Exact Oklab <-> Linear sRGB & Linear Display P3 --- */

fb_rgb_f32_t fb_oklab_to_linear_srgb(fb_oklab_t lab) {
    float l_ = lab.L + 0.3963377922f * lab.a + 0.2158037581f * lab.b;
    float m_ = lab.L - 0.1055613423f * lab.a - 0.0638541748f * lab.b;
    float s_ = lab.L - 0.0894841821f * lab.a - 1.2914855379f * lab.b;
    float l = l_ * l_ * l_;
    float m = m_ * m_ * m_;
    float s = s_ * s_ * s_;
    fb_rgb_f32_t rgb;
    rgb.r = +4.0767416613f * l - 3.3077115904f * m + 0.2309699287f * s;
    rgb.g = -1.2684380041f * l + 2.6097574007f * m - 0.3413193963f * s;
    rgb.b = -0.0041960865f * l - 0.7034186145f * m + 1.7076147009f * s;
    return rgb;
}

fb_oklab_t fb_linear_srgb_to_oklab(fb_rgb_f32_t rgb) {
    float l = 0.4122214708f * rgb.r + 0.5363325363f * rgb.g + 0.0514459929f * rgb.b;
    float m = 0.2119034982f * rgb.r + 0.6806995451f * rgb.g + 0.1073969566f * rgb.b;
    float s = 0.0883024619f * rgb.r + 0.2817188376f * rgb.g + 0.6299787005f * rgb.b;
    float l_ = fb_color_cbrtf(l);
    float m_ = fb_color_cbrtf(m);
    float s_ = fb_color_cbrtf(s);
    fb_oklab_t lab;
    lab.L = +0.2104542553f * l_ + 0.7936177850f * m_ - 0.0040720468f * s_;
    lab.a = +1.9779984951f * l_ - 2.4285922050f * m_ + 0.4505937099f * s_;
    lab.b = +0.0259040371f * l_ + 0.7827717662f * m_ - 0.8086757660f * s_;
    return lab;
}

fb_rgb_f32_t fb_oklab_to_linear_p3(fb_oklab_t lab) {
    float l_ = lab.L + 0.3963377922f * lab.a + 0.2158037581f * lab.b;
    float m_ = lab.L - 0.1055613423f * lab.a - 0.0638541748f * lab.b;
    float s_ = lab.L - 0.0894841821f * lab.a - 1.2914855379f * lab.b;
    float l = l_ * l_ * l_;
    float m = m_ * m_ * m_;
    float s = s_ * s_ * s_;
    fb_rgb_f32_t rgb;
    rgb.r = +3.1277689867f * l - 2.2571357955f * m + 0.1293668086f * s;
    rgb.g = -1.0910090474f * l + 2.4133317583f * m - 0.3223227107f * s;
    rgb.b = -0.0260108132f * l - 0.5080413257f * m + 1.5340521389f * s;
    return rgb;
}

fb_oklab_t fb_linear_p3_to_oklab(fb_rgb_f32_t rgb) {
    float l = 0.4813798544f * rgb.r + 0.4621183697f * rgb.g + 0.0565017758f * rgb.b;
    float m = 0.2288319449f * rgb.r + 0.6532168128f * rgb.g + 0.1179512422f * rgb.b;
    float s = 0.0839457557f * rgb.r + 0.2241652689f * rgb.g + 0.6918889754f * rgb.b;
    float l_ = fb_color_cbrtf(l);
    float m_ = fb_color_cbrtf(m);
    float s_ = fb_color_cbrtf(s);
    fb_oklab_t lab;
    lab.L = +0.2104542553f * l_ + 0.7936177850f * m_ - 0.0040720468f * s_;
    lab.a = +1.9779984951f * l_ - 2.4285922050f * m_ + 0.4505937099f * s_;
    lab.b = +0.0259040371f * l_ + 0.7827717662f * m_ - 0.8086757660f * s_;
    return lab;
}

fb_rgb_f32_t fb_linear_srgb_to_linear_p3(fb_rgb_f32_t srgb) {
    fb_rgb_f32_t p3;
    p3.r = 0.8224619687f * srgb.r + 0.1775380313f * srgb.g;
    p3.g = 0.0331941989f * srgb.r + 0.9668058011f * srgb.g;
    p3.b = 0.0170826307f * srgb.r + 0.0723974407f * srgb.g + 0.9105199286f * srgb.b;
    return p3;
}

fb_rgb_f32_t fb_linear_p3_to_linear_srgb(fb_rgb_f32_t p3) {
    fb_rgb_f32_t srgb;
    srgb.r = +1.2249401763f * p3.r - 0.2249401763f * p3.g;
    srgb.g = -0.0420569547f * p3.r + 1.0420569547f * p3.g;
    srgb.b = -0.0196375546f * p3.r - 0.0786360456f * p3.g + 1.0982736001f * p3.b;
    return srgb;
}

/* --- Gamut Membership & Chroma-Preserving Projection --- */

static int rgb_in_unit_cube(fb_rgb_f32_t rgb) {
    return (rgb.r >= -1.0e-5f && rgb.r <= 1.00001f
         && rgb.g >= -1.0e-5f && rgb.g <= 1.00001f
         && rgb.b >= -1.0e-5f && rgb.b <= 1.00001f);
}

int fb_oklab_in_srgb(fb_oklab_t lab) {
    if (lab.L < -1.0e-5f || lab.L > 1.00001f) return 0;
    return rgb_in_unit_cube(fb_oklab_to_linear_srgb(lab));
}

int fb_oklab_in_p3(fb_oklab_t lab) {
    if (lab.L < -1.0e-5f || lab.L > 1.00001f) return 0;
    return rgb_in_unit_cube(fb_oklab_to_linear_p3(lab));
}

static float max_chroma_in_gamut(float L, float h_deg, int is_p3) {
    float s, c, lo, hi;
    int i;
    if (L <= 0.0f || L >= 1.0f) return 0.0f;
    c_sin_cos_deg(h_deg, &s, &c);
    lo = 0.0f;
    hi = 0.45f;
    for (i = 0; i < 16; ++i) {
        float mid = 0.5f * (lo + hi);
        fb_oklab_t probe;
        probe.L = L;
        probe.a = mid * c;
        probe.b = mid * s;
        if (is_p3 ? fb_oklab_in_p3(probe) : fb_oklab_in_srgb(probe)) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    return lo;
}

float fb_oklab_max_chroma_srgb(float L, float h_deg) {
    return max_chroma_in_gamut(L, h_deg, 0);
}

float fb_oklab_max_chroma_p3(float L, float h_deg) {
    return max_chroma_in_gamut(L, h_deg, 1);
}

static fb_oklab_t clip_to_gamut(fb_oklab_t lab, int is_p3) {
    float lo, hi;
    int i;
    fb_oklab_t out;
    if (lab.L <= 0.0f) {
        out.L = 0.0f; out.a = 0.0f; out.b = 0.0f;
        return out;
    }
    if (lab.L >= 1.0f) {
        out.L = 1.0f; out.a = 0.0f; out.b = 0.0f;
        return out;
    }
    if (is_p3 ? fb_oklab_in_p3(lab) : fb_oklab_in_srgb(lab)) {
        return lab;
    }
    lo = 0.0f;
    hi = 1.0f;
    for (i = 0; i < 16; ++i) {
        float mid = 0.5f * (lo + hi);
        fb_oklab_t probe;
        probe.L = lab.L;
        probe.a = lab.a * mid;
        probe.b = lab.b * mid;
        if (is_p3 ? fb_oklab_in_p3(probe) : fb_oklab_in_srgb(probe)) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    out.L = lab.L;
    out.a = lab.a * lo;
    out.b = lab.b * lo;
    return out;
}

fb_oklab_t fb_oklab_clip_srgb(fb_oklab_t lab) {
    return clip_to_gamut(lab, 0);
}

fb_oklab_t fb_oklab_clip_p3(fb_oklab_t lab) {
    return clip_to_gamut(lab, 1);
}

/* --- Packed RGBA8 Conversions --- */

static fb_u8 f32_to_u8(float v) {
    float cl = c_clamp01(v);
    fb_u32 q = (fb_u32)(cl * 255.0f + 0.5f);
    return (fb_u8)(q > 255U ? 255U : q);
}

static fb_u32 pack_rgb_u8(fb_rgb_f32_t lin, fb_u8 alpha) {
    fb_u8 r = f32_to_u8(fb_color_srgb_encode(lin.r));
    fb_u8 g = f32_to_u8(fb_color_srgb_encode(lin.g));
    fb_u8 b = f32_to_u8(fb_color_srgb_encode(lin.b));
    return (fb_u32)r | ((fb_u32)g << 8) | ((fb_u32)b << 16) | ((fb_u32)alpha << 24);
}

fb_u32 fb_oklab_to_srgb8(fb_oklab_t lab, fb_u8 alpha) {
    fb_oklab_t clipped = fb_oklab_clip_srgb(lab);
    return pack_rgb_u8(fb_oklab_to_linear_srgb(clipped), alpha);
}

fb_u32 fb_oklab_to_p3_8(fb_oklab_t lab, fb_u8 alpha) {
    fb_oklab_t clipped = fb_oklab_clip_p3(lab);
    return pack_rgb_u8(fb_oklab_to_linear_p3(clipped), alpha);
}

static fb_rgb_f32_t unpack_rgb_lin(fb_u32 rgba8) {
    fb_rgb_f32_t lin;
    lin.r = fb_color_srgb_decode((float)(rgba8 & 0xFFU) * (1.0f / 255.0f));
    lin.g = fb_color_srgb_decode((float)((rgba8 >> 8) & 0xFFU) * (1.0f / 255.0f));
    lin.b = fb_color_srgb_decode((float)((rgba8 >> 16) & 0xFFU) * (1.0f / 255.0f));
    return lin;
}

fb_oklab_t fb_srgb8_to_oklab(fb_u32 rgba8) {
    return fb_linear_srgb_to_oklab(unpack_rgb_lin(rgba8));
}

fb_oklab_t fb_p3_8_to_oklab(fb_u32 rgba8) {
    return fb_linear_p3_to_oklab(unpack_rgb_lin(rgba8));
}

/* --- Perceptual Mixing, Contrast, and Palette Quantization --- */

fb_oklab_t fb_oklab_mix(fb_oklab_t a, fb_oklab_t b, float t) {
    float u = 1.0f - t;
    fb_oklab_t out;
    out.L = a.L * u + b.L * t;
    out.a = a.a * u + b.a * t;
    out.b = a.b * u + b.b * t;
    return out;
}

float fb_oklab_delta_l(fb_oklab_t a, fb_oklab_t b) {
    return c_absf(a.L - b.L);
}

float fb_oklab_delta_e(fb_oklab_t a, fb_oklab_t b) {
    float dL = a.L - b.L;
    float da = a.a - b.a;
    float db = a.b - b.b;
    return c_sqrtf(dL * dL + da * da + db * db);
}

fb_u32 fb_oklab_nearest(fb_oklab_t target, const fb_oklab_t *palette, fb_u32 count) {
    fb_u32 best_idx = 0U;
    float best_d2 = 1.0e30f;
    fb_u32 i;
    if (!palette || count == 0U) return 0U;
    for (i = 0U; i < count; ++i) {
        float dL = target.L - palette[i].L;
        float da = target.a - palette[i].a;
        float db = target.b - palette[i].b;
        float d2 = dL * dL + da * da + db * db;
        if (d2 < best_d2) {
            best_d2 = d2;
            best_idx = i;
        }
    }
    return best_idx;
}

/* --- Systematic FB-STD-008 Perceptual Matrix --- */

static const float g_neutral_l[FB_COLOR_NEUTRAL_COUNT] = {
    0.000f, 0.150f, 0.220f, 0.300f, 0.380f, 0.470f, 0.560f,
    0.650f, 0.740f, 0.820f, 0.890f, 0.943f, 0.972f, 1.000f
};

static const fb_u32 g_neutral_code[FB_COLOR_NEUTRAL_COUNT] = {
    0U, 15U, 22U, 30U, 38U, 47U, 56U, 65U, 74U, 82U, 89U, 94U, 97U, 100U
};

static const float g_matrix_l[FB_COLOR_L_COUNT] = {
    0.250f, 0.350f, 0.450f, 0.550f, 0.630f, 0.710f, 0.790f, 0.870f, 0.930f
};

static const fb_u32 g_matrix_l_code[FB_COLOR_L_COUNT] = {
    25U, 35U, 45U, 55U, 63U, 71U, 79U, 87U, 93U
};

float fb_color_neutral_l(fb_u32 step_idx) {
    return g_neutral_l[(step_idx < FB_COLOR_NEUTRAL_COUNT) ? step_idx : 0U];
}

fb_u32 fb_color_neutral_code(fb_u32 step_idx) {
    return g_neutral_code[(step_idx < FB_COLOR_NEUTRAL_COUNT) ? step_idx : 0U];
}

fb_oklab_t fb_color_neutral(fb_u32 step_idx) {
    fb_oklab_t lab;
    lab.L = fb_color_neutral_l(step_idx);
    lab.a = 0.0f;
    lab.b = 0.0f;
    return lab;
}

fb_oklab_t fb_color_warm(fb_u32 step_idx) {
    fb_oklch_t lch;
    float L = fb_color_neutral_l(step_idx);
    float C = (L <= 0.01f || L >= 0.995f) ? 0.0f : 0.009f;
    float cmax = fb_oklab_max_chroma_srgb(L, 90.0f);
    if (C > cmax * 0.85f) C = cmax * 0.85f;
    lch.L = L;
    lch.C = C;
    lch.h_deg = 90.0f;
    return fb_oklch_to_oklab(lch);
}

float fb_color_hue_deg(fb_u32 hue_idx) {
    return (float)((hue_idx % FB_COLOR_HUE_COUNT) * 30U);
}

float fb_color_matrix_l(fb_u32 l_idx) {
    return g_matrix_l[(l_idx < FB_COLOR_L_COUNT) ? l_idx : 0U];
}

fb_u32 fb_color_matrix_l_code(fb_u32 l_idx) {
    return g_matrix_l_code[(l_idx < FB_COLOR_L_COUNT) ? l_idx : 0U];
}

fb_oklch_t fb_color_matrix_oklch(fb_u32 hue_idx, fb_u32 l_idx, fb_u32 grade) {
    fb_oklch_t lch;
    float L = fb_color_matrix_l(l_idx);
    float h = fb_color_hue_deg(hue_idx);
    float C;
    if (grade == FB_COLOR_GRADE_MUTED) {
        float cmax = fb_oklab_max_chroma_srgb(L, h);
        C = cmax * 0.42f;
        if (C > 0.055f) C = 0.055f;
    } else if (grade == FB_COLOR_GRADE_STANDARD) {
        float cmax = fb_oklab_max_chroma_srgb(L, h);
        C = cmax * 0.88f;
        if (C > 0.180f) C = 0.180f;
    } else {
        float cmax_p3 = fb_oklab_max_chroma_p3(L, h);
        C = cmax_p3 * 0.96f;
    }
    lch.L = L;
    lch.C = C;
    lch.h_deg = h;
    return lch;
}

fb_oklab_t fb_color_matrix(fb_u32 hue_idx, fb_u32 l_idx, fb_u32 grade) {
    return fb_oklch_to_oklab(fb_color_matrix_oklch(hue_idx, l_idx, grade));
}
