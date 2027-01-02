/*
 * fb_math.c - Freestanding double & float32 libm for Wasm32 and ARM64
 */
#define FB_LIBC_IMPL 1
#include <math.h>
#include <stdint.h>

/* Hardware Wasm32 float/double ops */
double fabs(double x)            { return __builtin_fabs(x); }
float  fabsf(float x)            { return __builtin_fabsf(x); }
double floor(double x)           { return __builtin_floor(x); }
float  floorf(float x)           { return __builtin_floorf(x); }
double ceil(double x)            { return __builtin_ceil(x); }
float  ceilf(float x)            { return __builtin_ceilf(x); }
double trunc(double x)           { return __builtin_trunc(x); }
float  truncf(float x)           { return __builtin_truncf(x); }
double rint(double x)            { return __builtin_rint(x); }
float  rintf(float x)            { return __builtin_rintf(x); }
double nearbyint(double x)       { return __builtin_nearbyint(x); }
double sqrt(double x)            { return __builtin_sqrt(x); }
float  sqrtf(float x)            { return __builtin_sqrtf(x); }
double copysign(double x, double y) { return __builtin_copysign(x, y); }
float  copysignf(float x, float y)  { return __builtin_copysignf(x, y); }
double fmax(double x, double y) {
    /* A freestanding builtin can lower to a recursive libcall on Wasm32. */
    if (isnan(x)) return y;
    if (isnan(y)) return x;
    if (x == y) return __builtin_signbit(x) ? y : x;
    return x > y ? x : y;
}
float fmaxf(float x, float y) {
    if (isnan(x)) return y;
    if (isnan(y)) return x;
    if (x == y) return __builtin_signbit(x) ? y : x;
    return x > y ? x : y;
}
double fmin(double x, double y) {
    if (isnan(x)) return y;
    if (isnan(y)) return x;
    if (x == y) return __builtin_signbit(x) ? x : y;
    return x < y ? x : y;
}
float fminf(float x, float y) {
    if (isnan(x)) return y;
    if (isnan(y)) return x;
    if (x == y) return __builtin_signbit(x) ? x : y;
    return x < y ? x : y;
}

double round(double x) { return x >= 0.0 ? floor(x + 0.5) : ceil(x - 0.5); }
float  roundf(float x) { return x >= 0.0f ? floorf(x + 0.5f) : ceilf(x - 0.5f); }
long   lrint(double x) { return (long)rint(x); }
long long llrint(double x) { return (long long)rint(x); }
long   lround(double x) { return (long)round(x); }
long long llround(double x) { return (long long)round(x); }
double fma(double x, double y, double z) { return x * y + z; }
float  fmaf(float x, float y, float z)   { return x * y + z; }

double fmod(double x, double y) {
    if (isnan(x) || isnan(y) || isinf(x) || y == 0.0) return NAN;
    if (isinf(y)) return x;
    return x - trunc(x / y) * y;
}
float fmodf(float x, float y) { return (float)fmod((double)x, (double)y); }

double remainder(double x, double y) {
    if (isnan(x) || isnan(y) || isinf(x) || y == 0.0) return NAN;
    if (isinf(y)) return x;
    return x - rint(x / y) * y;
}
float remainderf(float x, float y) { return (float)remainder((double)x, (double)y); }

double modf(double x, double *iptr) {
    double i = trunc(x);
    if (iptr != (double *)0) *iptr = i;
    return isinf(x) ? copysign(0.0, x) : (x - i);
}
float modff(float x, float *iptr) {
    float i = truncf(x);
    if (iptr != (float *)0) *iptr = i;
    return isinf(x) ? copysignf(0.0f, x) : (x - i);
}

double ldexp(double x, int exp) {
    while (exp > 512)  { x *= 1.3407807929942597e154; exp -= 512; }
    while (exp < -512) { x *= 7.458340731200207e-155; exp += 512; }
    while (exp > 0)    { x *= 2.0; exp--; }
    while (exp < 0)    { x *= 0.5; exp++; }
    return x;
}
float  ldexpf(float x, int exp) { return (float)ldexp((double)x, exp); }
double scalbn(double x, int n)  { return ldexp(x, n); }
float  scalbnf(float x, int n)  { return ldexpf(x, n); }

double frexp(double x, int *exp) {
    int e = 0;
    double ax;
    if (x == 0.0 || isnan(x) || isinf(x)) {
        if (exp != (int *)0) *exp = 0;
        return x;
    }
    ax = fabs(x);
    while (ax >= 1.0) { ax *= 0.5; e++; }
    while (ax < 0.5)  { ax *= 2.0; e--; }
    if (exp != (int *)0) *exp = e;
    return copysign(ax, x);
}
float frexpf(float x, int *exp) { return (float)frexp((double)x, exp); }

/* Payne-Hanek reduction for positive, finite x. The leading 192 bits of
 * 2/pi suffice for all binary32 inputs. Slide that window for larger
 * binary64 exponents, dropping only multiples of four from the product.
 * Base 2^16 keeps every multiply, add and carry within uint32_t. */
static double quarters(double x) {
    static const uint16_t inv[] = {
        0xa2f9U, 0x836eU, 0x4e44U, 0x1529U, 0xfc27U, 0x57d1U, 0xf534U, 0xddc0U,
        0xdb62U, 0x9599U, 0x3c43U, 0x9041U, 0xfe51U, 0x63abU, 0xdebbU, 0xc561U,
        0xb724U, 0x6e3aU, 0x424dU, 0xd2e0U, 0x0649U, 0x2eeaU, 0x09d1U, 0x921cU,
        0xfe1dU, 0xeb1cU, 0xb129U, 0xa73eU, 0xe882U, 0x35f5U, 0x2ebbU, 0x4484U,
        0xe99cU, 0x7026U, 0xb45fU, 0x7e41U, 0x3991U, 0xd639U, 0x8353U, 0x39f4U,
        0x9c84U, 0x5f8bU, 0xbdf9U, 0x283bU, 0x1ff8U, 0x97ffU, 0xde05U, 0x980fU,
        0xef2fU, 0x118bU, 0x5a0aU, 0x6d1fU, 0x6d36U, 0x7ecfU, 0x27cbU, 0x09b7U,
        0x4f46U, 0x3f66U, 0x9e5fU, 0xea2dU, 0x7527U, 0xbac7U, 0xebe5U, 0xf17bU,
        0x3d07U, 0x39f7U, 0x8a52U, 0x92eaU, 0x6bfbU, 0x5fb1U, 0x1f8dU, 0x5d08U
    };
    union { double d; uint64_t u; } bits;
    uint16_t product[16] = { 0 };
    int exponent;
    uint64_t m;
    unsigned skip;
    unsigned hi;
    double q = 0;
    unsigned i, j;
    bits.d = x;
    exponent = (int)(bits.u >> 52) - 1023;
    m = (bits.u & 0xfffffffffffffULL) | (1ULL << 52);
    skip = exponent > 127 ? (unsigned)(exponent - 54) / 16U : 0U;
    /* x = m * 2^(exponent - 52). Start at the two's bit of x * 2/pi. */
    hi = (unsigned)(192 + 16 * (int)skip + 53 - exponent);
    for (i = 0; i < 4; ++i, m >>= 16) {
        uint32_t carry = 0, digit = (uint16_t)m;
        for (j = 0; j < 12; ++j) {
            carry += digit * inv[skip + 11 - j] + product[i + j];
            product[i + j] = (uint16_t)carry;
            carry >>= 16;
        }
        product[i + 12] = (uint16_t)carry;
    }
    for (i = 0; i < 60; ++i) {
        unsigned bit = hi - i;
        q = q * 2 + ((product[bit / 16] >> (bit % 16)) & 1U);
    }
    return q / 288230376151711744.0;
}

/* Match the EFI binary32 kernel, including its small-angle fast path. */
static float trig(float x, int cosine) {
    double q, r, z, y;
    int i;
    if (!isfinite(x))
        return x - x;
    q = fabsf(x);
    q = q < 1048576.0 ? q * M_2_PI : quarters(q);
    i = (int)(q + 0.5);
    r = (q - i) * 1.57079632679489661923;
    i += cosine;
    z = r * r;
    if (i & 1)
        y = 1 + z * (-0.5 + z * (1.0 / 24 + z * (-1.0 / 720 + z * (1.0 / 40320 - z / 3628800))));
    else
        y = r * (1 + z * (-1.0 / 6 +
                          z * (1.0 / 120 + z * (-1.0 / 5040 + z * (1.0 / 362880 - z / 39916800)))));
    if (i & 2)
        y = -y;
    return (float)((!cosine && signbit(x)) ? -y : y);
}
float sinf(float x) {
    return trig(x, 0);
}
float cosf(float x) {
    return trig(x, 1);
}

static double trig64(double x, int cosine) {
    double q, r, term, sum;
    int i, odd, k;
    if (!isfinite(x)) return x - x;
    /* Split pi/2 into pieces of at most 33 bits. Below 2^19 the quadrant
       fits in 19 bits, so each product is exact even near a zero. */
    if (fabs(x) < 0x1p19) {
        i = (int)(fabs(x) * M_2_PI + 0.5);
        r = fabs(x) - i * 0x1.921fb544p+0;
        r -= i * 0x1.0b4611a6p-34;
        r -= i * 0x1.3198a2ep-69;
        r -= i * 0x1.b839a24p-104;
    } else {
        q = quarters(fabs(x));
        i = (int)(q + 0.5);
        r = (q - i) * M_PI_2;
    }
    i += cosine;
    odd = !(i & 1);
    term = odd ? r : 1.0;
    sum = term;
    for (k = 2 + odd; k <= 19; k += 2) {
        term *= -(r * r) / (double)(k * (k - 1));
        sum += term;
    }
    if (i & 2) sum = -sum;
    return !cosine && signbit(x) ? -sum : sum;
}
double sin(double x) { return trig64(x, 0); }
double cos(double x) { return trig64(x, 1); }
double tan(double x) { return sin(x) / cos(x); }
float  tanf(float x) { return sinf(x) / cosf(x); }

double exp(double x) {
    int k, n;
    double r, sum = 1.0, term = 1.0;
    if (isnan(x)) return NAN;
    if (x > 709.78) return INFINITY;
    if (x < -745.0) return 0.0;
    n = (int)round(x * M_LOG2E);
    r = x - (double)n * M_LN2;
    for (k = 1; k <= 14; ++k) {
        term *= r / (double)k;
        sum += term;
    }
    return ldexp(sum, n);
}
float  expf(float x)   { return (float)exp((double)x); }
double exp2(double x)  { return exp(x * M_LN2); }
float  exp2f(float x)  { return (float)exp2((double)x); }
double expm1(double x) { return (fabs(x) < 1e-4) ? (x + 0.5 * x * x + x * x * x / 6.0) : (exp(x) - 1.0); }
float  expm1f(float x) { return (float)expm1((double)x); }

double log(double x) {
    int e = 0, k;
    double m, y, y2, term, sum = 0.0;
    if (isnan(x) || x < 0.0) return NAN;
    if (x == 0.0) return -INFINITY;
    if (isinf(x)) return INFINITY;
    m = frexp(x, &e);
    if (m < M_SQRT1_2) { m *= 2.0; e--; }
    y = (m - 1.0) / (m + 1.0);
    y2 = y * y;
    term = y;
    for (k = 1; k <= 21; k += 2) {
        sum += term / (double)k;
        term *= y2;
    }
    return 2.0 * sum + (double)e * M_LN2;
}
float  logf(float x)   { return (float)log((double)x); }
double log2(double x)  { return log(x) * M_LOG2E; }
float  log2f(float x)  { return (float)log2((double)x); }
double log10(double x) { return log(x) * M_LOG10E; }
float  log10f(float x) { return (float)log10((double)x); }
double log1p(double x) { return (fabs(x) < 1e-4) ? (x - 0.5 * x * x + x * x * x / 3.0) : log(1.0 + x); }
float  log1pf(float x) { return (float)log1p((double)x); }

double pow(double x, double y) {
    if (y == 0.0) return 1.0;
    if (isnan(x) || isnan(y)) return NAN;
    if (x == 1.0) return 1.0;
    if (x == 0.0) {
        if (y > 0.0) return 0.0;
        return INFINITY;
    }
    if (x < 0.0) {
        double yi = trunc(y);
        double r;
        if (yi != y) return NAN;
        r = exp(y * log(-x));
        return (((int64_t)yi & 1LL) != 0LL) ? -r : r;
    }
    return exp(y * log(x));
}
float powf(float x, float y) { return (float)pow((double)x, (double)y); }

double atan(double x) {
    int neg = 0, inv = 0, k;
    double x2, sum, term;
    if (isnan(x)) return NAN;
    if (x < 0.0) { neg = 1; x = -x; }
    if (isinf(x)) return neg ? -M_PI_2 : M_PI_2;
    if (x > 1.0) { inv = 1; x = 1.0 / x; }
    if (x > 0.2679491924311227) {
        x = (x * 1.7320508075688772 - 1.0) / (1.7320508075688772 + x);
        x2 = x * x; sum = x; term = x;
        for (k = 1; k <= 9; ++k) { term *= -x2; sum += term / (double)(2 * k + 1); }
        sum += M_PI / 6.0;
    } else {
        x2 = x * x; sum = x; term = x;
        for (k = 1; k <= 9; ++k) { term *= -x2; sum += term / (double)(2 * k + 1); }
    }
    if (inv) sum = M_PI_2 - sum;
    return neg ? -sum : sum;
}
float atanf(float x) { return (float)atan((double)x); }

double atan2(double y, double x) {
    if (isnan(x) || isnan(y)) return NAN;
    if (x > 0.0) return atan(y / x);
    if (x < 0.0 && y >= 0.0) return atan(y / x) + M_PI;
    if (x < 0.0 && y < 0.0)  return atan(y / x) - M_PI;
    if (y > 0.0) return M_PI_2;
    if (y < 0.0) return -M_PI_2;
    return 0.0;
}
float atan2f(float y, float x) {
    double a = fabsf(x), b = fabsf(y), t, z, v, offset = 0;
    int i;
    if (isnan(x) || isnan(y))
        return x + y;
    if (a == b)
        t = a == 0 ? 0 : 1;
    else
        t = b > a ? a / b : b / a;
    if (t > 0.41421356237) {
        t = (t - 1) / (t + 1);
        offset = 0.7853981633974483;
    }
    z = t * t;
    v = 0;
    for (i = 21; i >= 1; i -= 2)
        v = 1.0 / i - z * v;
    v = t * v + offset;
    if (b > a)
        v = 1.5707963267948966 - v;
    if (signbit(x))
        v = 3.141592653589793 - v;
    return (float)(signbit(y) ? -v : v);
}

double asin(double x)  { return (fabs(x) > 1.0) ? NAN : atan2(x, sqrt(1.0 - x * x)); }
float  asinf(float x)  { return (float)asin((double)x); }
double acos(double x)  { return (fabs(x) > 1.0) ? NAN : (M_PI_2 - asin(x)); }
float  acosf(float x)  { return (float)acos((double)x); }

double sinh(double x)  { return 0.5 * (exp(x) - exp(-x)); }
float  sinhf(float x)  { return (float)sinh((double)x); }
double cosh(double x)  { return 0.5 * (exp(x) + exp(-x)); }
float  coshf(float x)  { return (float)cosh((double)x); }
double tanh(double x) {
    if (x > 20.0) return 1.0;
    if (x < -20.0) return -1.0;
    { double e = exp(2.0 * x); return (e - 1.0) / (e + 1.0); }
}
float  tanhf(float x)  { return (float)tanh((double)x); }
double asinh(double x) { return log(x + sqrt(x * x + 1.0)); }
float  asinhf(float x) { return (float)asinh((double)x); }
double acosh(double x) { return x < 1.0 ? NAN : log(x + sqrt(x * x - 1.0)); }
float  acoshf(float x) { return (float)acosh((double)x); }
double atanh(double x) { return fabs(x) >= 1.0 ? (x == 1.0 ? INFINITY : (x == -1.0 ? -INFINITY : NAN)) : 0.5 * log((1.0 + x) / (1.0 - x)); }
float  atanhf(float x) { return (float)atanh((double)x); }

double cbrt(double x)  { return x == 0.0 ? 0.0 : copysign(exp(log(fabs(x)) / 3.0), x); }
float  cbrtf(float x)  { return (float)cbrt((double)x); }
double hypot(double x, double y) { return sqrt(x * x + y * y); }
float  hypotf(float x, float y)  { return (float)hypot((double)x, (double)y); }

double erf(double x) {
    double a = fabs(x);
    double t = 1.0 / (1.0 + 0.3275911 * a);
    double r = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-a * a);
    return x >= 0.0 ? r : -r;
}
float  erff(float x)   { return (float)erf((double)x); }
double erfc(double x)  { return 1.0 - erf(x); }
float  erfcf(float x)  { return (float)erfc((double)x); }

double lgamma(double x) {
    if (x <= 0.0) return INFINITY;
    return (x - 0.5) * log(x) - x + 0.9189385332046727 + 1.0 / (12.0 * x);
}
double tgamma(double x) { return exp(lgamma(x)); }

double nextafter(double x, double y) {
    union { double d; uint64_t u; } v;
    if (isnan(x) || isnan(y)) return x + y;
    if (x == y) return y;
    v.d = x;
    if (x == 0.0) {
        v.u = (y < 0.0) ? (1ULL << 63U) | 1ULL : 1ULL;
        return v.d;
    }
    if ((x > 0.0) == (y > x)) v.u++;
    else v.u--;
    return v.d;
}

float nextafterf(float x, float y) {
    union { float f; uint32_t u; } v;
    if (isnan(x) || isnan(y)) return x + y;
    if (x == y) return y;
    v.f = x;
    if (x == 0.0f) {
        v.u = (y < 0.0f) ? (1U << 31U) | 1U : 1U;
        return v.f;
    }
    if ((x > 0.0f) == (y > x)) v.u++;
    else v.u--;
    return v.f;
}
