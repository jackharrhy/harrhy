/*
 * fb_stdio.c - Full vsnprintf, vsscanf, open_memstream, fmemopen, and console streams
 */
#define FB_LIBC_IMPL 1
#include <fb_libc.h>
#include <ctype.h>
#include <errno.h>
#include <math.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static fb_console_write_fn g_con_write = (fb_console_write_fn)0;
static fb_fopen_hook_fn    g_fopen_hook = (fb_fopen_hook_fn)0;

static FILE g_stdin_obj  = { 0, 0, 1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
static FILE g_stdout_obj = { 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
static FILE g_stderr_obj = { 2, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };

FILE *stdin  = &g_stdin_obj;
FILE *stdout = &g_stdout_obj;
FILE *stderr = &g_stderr_obj;

void fb_libc_set_console_write(fb_console_write_fn fn) {
    g_con_write = fn;
}

void fb_libc_console_write(const char *data, size_t len) {
    if (g_con_write != (fb_console_write_fn)0 && data != (const char *)0 && len > 0U) {
        g_con_write(data, len);
    }
}

void fb_libc_set_fopen_hook(fb_fopen_hook_fn hook) {
    g_fopen_hook = hook;
}

FILE *fb_file_open_custom(const fb_file_ops_t *ops, void *ctx) {
    FILE *f = (FILE *)calloc(1U, sizeof(FILE));
    if (f == (FILE *)0) return (FILE *)0;
    f->fd = -1;
    f->unget_ch = -1;
    f->kind = 3;
    f->ops = ops;
    f->ctx = ctx;
    return f;
}

/* ============================================================================
 * Formatted Output (vsnprintf / snprintf / vfprintf / printf)
 * ============================================================================ */

typedef struct {
    char  *buf;
    size_t cap;
    size_t pos;
} fmt_out_t;

static void fmt_emit(fmt_out_t *f, char c) {
    if (f->buf != (char *)0 && f->pos + 1U < f->cap) {
        f->buf[f->pos] = c;
    }
    f->pos++;
}

static void fmt_emit_n(fmt_out_t *f, const char *s, size_t n) {
    size_t i;
    for (i = 0U; i < n; ++i) fmt_emit(f, s[i]);
}

static void fmt_pad(fmt_out_t *f, char c, int count) {
    while (count-- > 0) fmt_emit(f, c);
}

static void fmt_str(fmt_out_t *f, const char *s, int width, int prec, int left) {
    size_t len = 0U;
    if (s == (const char *)0) s = "(null)";
    if (prec >= 0) {
        while (len < (size_t)prec && s[len] != '\0') len++;
    } else {
        len = strlen(s);
    }
    if (!left && width > (int)len) fmt_pad(f, ' ', width - (int)len);
    fmt_emit_n(f, s, len);
    if (left && width > (int)len) fmt_pad(f, ' ', width - (int)len);
}

static void fmt_int(
    fmt_out_t *f,
    uint64_t val,
    unsigned base,
    int upper,
    char sign_ch,
    const char *prefix,
    int width,
    int prec,
    int left,
    int zero_pad
) {
    char digs[32];
    const char *tab = upper ? "0123456789ABCDEF" : "0123456789abcdef";
    int n = 0;
    int pfx_len = prefix ? (int)strlen(prefix) : 0;
    int sign_len = sign_ch ? 1 : 0;
    int zero_prec = 0;
    int total_len;

    if (val == 0ULL) {
        if (prec != 0) digs[n++] = '0';
    } else {
        while (val > 0ULL && n < 31) {
            digs[n++] = tab[val % base];
            val /= base;
        }
    }
    if (prec > n) zero_prec = prec - n;
    if (prec >= 0) zero_pad = 0;
    total_len = sign_len + pfx_len + zero_prec + n;

    if (!left && !zero_pad && width > total_len) {
        fmt_pad(f, ' ', width - total_len);
    }
    if (sign_ch != '\0') fmt_emit(f, sign_ch);
    if (pfx_len > 0) fmt_emit_n(f, prefix, (size_t)pfx_len);
    if (!left && zero_pad && width > total_len) {
        fmt_pad(f, '0', width - total_len);
    }
    if (zero_prec > 0) fmt_pad(f, '0', zero_prec);
    while (n > 0) fmt_emit(f, digs[--n]);
    if (left && width > total_len) {
        fmt_pad(f, ' ', width - total_len);
    }
}

static void fmt_float_raw(char *out, size_t cap, double v, int prec, int spec, char sign_ch, int alt) {
    fmt_out_t tmp;
    int neg = 0;
    int upper = (spec == 'F' || spec == 'E' || spec == 'G');
    int lo = upper ? (spec + 32) : spec;
    tmp.buf = out;
    tmp.cap = cap;
    tmp.pos = 0U;

    if (isnan(v)) {
        if (signbit(v)) fmt_emit(&tmp, '-');
        fmt_emit_n(&tmp, upper ? "NAN" : "nan", 3U);
        if (cap > 0U) out[tmp.pos < cap ? tmp.pos : cap - 1U] = '\0';
        return;
    }
    if (v < 0.0 || signbit(v)) { neg = 1; v = -v; }
    if (isinf(v)) {
        if (neg) fmt_emit(&tmp, '-');
        else if (sign_ch) fmt_emit(&tmp, sign_ch);
        fmt_emit_n(&tmp, upper ? "INF" : "inf", 3U);
        if (cap > 0U) out[tmp.pos < cap ? tmp.pos : cap - 1U] = '\0';
        return;
    }

    if (neg) fmt_emit(&tmp, '-');
    else if (sign_ch) fmt_emit(&tmp, sign_ch);

    if (prec < 0) prec = 6;
    if (prec > 15) prec = 15;

    if (lo == 'g') {
        int sig = prec == 0 ? 1 : prec;
        int exp = 0;
        double av = v;
        if (av > 0.0) {
            while (av >= 10.0) { av *= 0.1; exp++; }
            while (av < 1.0) { av *= 10.0; exp--; }
        }
        if (v != 0.0 && (exp < -4 || exp >= sig)) {
            lo = 'e';
            prec = sig - 1;
        } else {
            lo = 'f';
            prec = sig - 1 - exp;
            if (prec < 0) prec = 0;
        }
    }

    if (lo == 'e' || (lo == 'f' && v >= 1e18)) {
        int exp = 0;
        if (v > 0.0) {
            while (v >= 10.0) { v *= 0.1; exp++; }
            while (v < 1.0) { v *= 10.0; exp--; }
        }
        {
            double scale = 1.0;
            int k;
            uint64_t scaled;
            for (k = 0; k < prec; ++k) scale *= 10.0;
            scaled = (uint64_t)(v * scale + 0.5);
            if (scaled >= (uint64_t)(10.0 * scale + 0.5)) {
                scaled /= 10ULL;
                exp++;
            }
            {
                char fbuf[24];
                int flen = prec;
                uint64_t ip = scaled;
                for (k = prec - 1; k >= 0; --k) {
                    fbuf[k] = (char)('0' + (ip % 10ULL));
                    ip /= 10ULL;
                }
                fmt_int(&tmp, ip, 10U, 0, '\0', (const char *)0, 0, -1, 0, 0);
                if ((spec == 'g' || spec == 'G') && !alt) {
                    while (flen > 0 && fbuf[flen - 1] == '0') flen--;
                }
                if (flen > 0 || alt) {
                    fmt_emit(&tmp, '.');
                    fmt_emit_n(&tmp, fbuf, (size_t)flen);
                }
            }
        }
        fmt_emit(&tmp, upper ? 'E' : 'e');
        if (exp < 0) { fmt_emit(&tmp, '-'); exp = -exp; }
        else fmt_emit(&tmp, '+');
        fmt_int(&tmp, (uint64_t)exp, 10U, 0, '\0', (const char *)0, 2, -1, 0, 1);
    } else {
        uint64_t ip = (uint64_t)v;
        double frac = v - (double)ip;
        double scale = 1.0;
        char fbuf[24];
        int k, flen = prec;
        uint64_t fp;
        for (k = 0; k < prec; ++k) scale *= 10.0;
        fp = (uint64_t)(frac * scale + 0.5);
        if (prec > 0 && (double)fp >= scale) {
            ip++;
            fp = 0ULL;
        } else if (prec == 0 && frac >= 0.5) {
            ip++;
        }
        fmt_int(&tmp, ip, 10U, 0, '\0', (const char *)0, 0, -1, 0, 0);
        for (k = prec - 1; k >= 0; --k) {
            fbuf[k] = (char)('0' + (fp % 10ULL));
            fp /= 10ULL;
        }
        if ((spec == 'g' || spec == 'G') && !alt) {
            while (flen > 0 && fbuf[flen - 1] == '0') flen--;
        }
        if (flen > 0 || alt) {
            fmt_emit(&tmp, '.');
            fmt_emit_n(&tmp, fbuf, (size_t)flen);
        }
    }

    if (cap > 0U) out[tmp.pos < cap ? tmp.pos : cap - 1U] = '\0';
}

int vsnprintf(char *str, size_t size, const char *fmt, va_list ap) {
    fmt_out_t f;
    f.buf = str;
    f.cap = size;
    f.pos = 0U;

    while (*fmt != '\0') {
        if (*fmt != '%') {
            fmt_emit(&f, *fmt++);
            continue;
        }
        fmt++;
        {
            int left = 0, plus = 0, space = 0, alt = 0, zero_pad = 0;
            int width = 0, prec = -1, lng = 0, shrt = 0;
            char sign_ch = '\0';

            while (*fmt == '-' || *fmt == '+' || *fmt == ' ' || *fmt == '#' || *fmt == '0') {
                if (*fmt == '-') left = 1;
                else if (*fmt == '+') plus = 1;
                else if (*fmt == ' ') space = 1;
                else if (*fmt == '#') alt = 1;
                else if (*fmt == '0') zero_pad = 1;
                fmt++;
            }
            if (plus) sign_ch = '+';
            else if (space) sign_ch = ' ';

            if (*fmt == '*') {
                width = va_arg(ap, int);
                if (width < 0) { left = 1; width = -width; }
                fmt++;
            } else {
                while (isdigit((unsigned char)*fmt)) {
                    width = width * 10 + (*fmt++ - '0');
                }
            }
            if (*fmt == '.') {
                fmt++;
                prec = 0;
                if (*fmt == '*') {
                    prec = va_arg(ap, int);
                    if (prec < 0) prec = -1;
                    fmt++;
                } else {
                    while (isdigit((unsigned char)*fmt)) {
                        prec = prec * 10 + (*fmt++ - '0');
                    }
                }
            }
            while (*fmt == 'l' || *fmt == 'h' || *fmt == 'z' || *fmt == 't' || *fmt == 'j') {
                if (*fmt == 'l') lng++;
                else if (*fmt == 'h') shrt++;
                else if (*fmt == 'j') lng = 2;
                fmt++;
            }
            switch (*fmt) {
                case '%':
                    fmt_emit(&f, '%');
                    break;
                case 'c': {
                    char ch = (char)va_arg(ap, int);
                    if (!left && width > 1) fmt_pad(&f, ' ', width - 1);
                    fmt_emit(&f, ch);
                    if (left && width > 1) fmt_pad(&f, ' ', width - 1);
                    break;
                }
                case 's':
                    fmt_str(&f, va_arg(ap, const char *), width, prec, left);
                    break;
                case 'd':
                case 'i': {
                    int64_t v;
                    uint64_t uv;
                    char sc = sign_ch;
                    if (lng >= 2) v = va_arg(ap, long long);
                    else if (lng == 1) v = va_arg(ap, long);
                    else if (shrt >= 2) v = (signed char)va_arg(ap, int);
                    else if (shrt == 1) v = (short)va_arg(ap, int);
                    else v = va_arg(ap, int);
                    if (v < 0) {
                        sc = '-';
                        uv = (uint64_t)(0ULL - (uint64_t)v);
                    } else {
                        uv = (uint64_t)v;
                    }
                    fmt_int(&f, uv, 10U, 0, sc, (const char *)0, width, prec, left, zero_pad);
                    break;
                }
                case 'u':
                case 'x':
                case 'X':
                case 'o': {
                    uint64_t v;
                    unsigned base = (*fmt == 'u') ? 10U : (*fmt == 'o' ? 8U : 16U);
                    const char *pfx = (const char *)0;
                    if (lng >= 2) v = va_arg(ap, unsigned long long);
                    else if (lng == 1) v = va_arg(ap, unsigned long);
                    else if (shrt >= 2) v = (unsigned char)va_arg(ap, unsigned int);
                    else if (shrt == 1) v = (unsigned short)va_arg(ap, unsigned int);
                    else v = va_arg(ap, unsigned int);
                    if (alt && v != 0ULL) {
                        if (*fmt == 'x') pfx = "0x";
                        else if (*fmt == 'X') pfx = "0X";
                        else if (*fmt == 'o') pfx = "0";
                    }
                    fmt_int(&f, v, base, *fmt == 'X', '\0', pfx, width, prec, left, zero_pad);
                    break;
                }
                case 'p': {
                    uintptr_t v = (uintptr_t)va_arg(ap, void *);
                    fmt_int(&f, (uint64_t)v, 16U, 0, '\0', "0x", width, prec, left, zero_pad);
                    break;
                }
                case 'f':
                case 'F':
                case 'e':
                case 'E':
                case 'g':
                case 'G': {
                    char fbuf[96];
                    double v = va_arg(ap, double);
                    fmt_float_raw(fbuf, sizeof(fbuf), v, prec, *fmt, sign_ch, alt);
                    {
                        size_t flen = strlen(fbuf);
                        if (!left && width > (int)flen) {
                            if (zero_pad && (fbuf[0] == '-' || fbuf[0] == '+' || fbuf[0] == ' ')) {
                                fmt_emit(&f, fbuf[0]);
                                fmt_pad(&f, '0', width - (int)flen);
                                fmt_emit_n(&f, fbuf + 1, flen - 1U);
                                break;
                            }
                            fmt_pad(&f, zero_pad ? '0' : ' ', width - (int)flen);
                        }
                        fmt_emit_n(&f, fbuf, flen);
                        if (left && width > (int)flen) fmt_pad(&f, ' ', width - (int)flen);
                    }
                    break;
                }
                case 'n': {
                    int *np = va_arg(ap, int *);
                    if (np != (int *)0) *np = (int)f.pos;
                    break;
                }
                default:
                    if (*fmt != '\0') fmt_emit(&f, *fmt);
                    break;
            }
            if (*fmt != '\0') fmt++;
        }
    }
    if (str != (char *)0 && size > 0U) {
        str[f.pos < size ? f.pos : size - 1U] = '\0';
    }
    return (int)f.pos;
}

int snprintf(char *str, size_t size, const char *fmt, ...) {
    va_list ap;
    int n;
    va_start(ap, fmt);
    n = vsnprintf(str, size, fmt, ap);
    va_end(ap);
    return n;
}

int vsprintf(char *str, const char *fmt, va_list ap) {
    return vsnprintf(str, 1U << 20U, fmt, ap);
}

int sprintf(char *str, const char *fmt, ...) {
    va_list ap;
    int n;
    va_start(ap, fmt);
    n = vsnprintf(str, 1U << 20U, fmt, ap);
    va_end(ap);
    return n;
}

int vfprintf(FILE *stream, const char *fmt, va_list ap) {
    char tmp[512];
    va_list ap2;
    int n;
#if defined(va_copy)
    va_copy(ap2, ap);
#elif defined(__GNUC__) || defined(__clang__)
    __builtin_va_copy(ap2, ap);
#else
    ap2 = ap;
#endif
    n = vsnprintf(tmp, sizeof(tmp), fmt, ap);
    if (n > 0) {
        if ((size_t)n < sizeof(tmp)) {
            fwrite(tmp, 1U, (size_t)n, stream);
        } else {
            char *big = (char *)malloc((size_t)n + 1U);
            if (big != (char *)0) {
                vsnprintf(big, (size_t)n + 1U, fmt, ap2);
                fwrite(big, 1U, (size_t)n, stream);
                free(big);
            } else {
                fwrite(tmp, 1U, sizeof(tmp) - 1U, stream);
            }
        }
    }
    va_end(ap2);
    return n;
}

int fprintf(FILE *stream, const char *fmt, ...) {
    va_list ap;
    int n;
    va_start(ap, fmt);
    n = vfprintf(stream, fmt, ap);
    va_end(ap);
    return n;
}

int vprintf(const char *fmt, va_list ap) {
    return vfprintf(stdout, fmt, ap);
}

int printf(const char *fmt, ...) {
    va_list ap;
    int n;
    va_start(ap, fmt);
    n = vfprintf(stdout, fmt, ap);
    va_end(ap);
    return n;
}

/* ============================================================================
 * Formatted Input (vsscanf / sscanf / vfscanf / fscanf)
 * ============================================================================ */

int vsscanf(const char *str, const char *fmt, va_list ap) {
    const char *s = str;
    int assigned = 0;

    while (*fmt != '\0') {
        if (isspace((unsigned char)*fmt)) {
            while (isspace((unsigned char)*fmt)) fmt++;
            while (isspace((unsigned char)*s)) s++;
            continue;
        }
        if (*fmt != '%') {
            if (*s != *fmt) break;
            s++;
            fmt++;
            continue;
        }
        fmt++;
        if (*fmt == '%') {
            if (*s != '%') break;
            s++;
            fmt++;
            continue;
        }
        {
            int suppress = 0, width = 0, lng = 0, shrt = 0;
            if (*fmt == '*') { suppress = 1; fmt++; }
            while (isdigit((unsigned char)*fmt)) {
                width = width * 10 + (*fmt++ - '0');
            }
            while (*fmt == 'l' || *fmt == 'h' || *fmt == 'z') {
                if (*fmt == 'l') lng++;
                else if (*fmt == 'h') shrt++;
                fmt++;
            }
            if (*fmt == 'n') {
                if (!suppress) {
                    int *np = va_arg(ap, int *);
                    if (np != (int *)0) *np = (int)(s - str);
                }
                fmt++;
                continue;
            }
            if (*fmt == 'c') {
                int cnt = width > 0 ? width : 1;
                char *dst = suppress ? (char *)0 : va_arg(ap, char *);
                int i;
                for (i = 0; i < cnt; ++i) {
                    if (*s == '\0') return assigned > 0 ? assigned : EOF;
                    if (dst != (char *)0) dst[i] = *s;
                    s++;
                }
                if (!suppress) assigned++;
                fmt++;
                continue;
            }
            while (isspace((unsigned char)*s)) s++;
            if (*s == '\0') return assigned > 0 ? assigned : EOF;

            if (*fmt == 's') {
                char *dst = suppress ? (char *)0 : va_arg(ap, char *);
                int n = 0;
                while (*s != '\0' && !isspace((unsigned char)*s) && (width == 0 || n < width)) {
                    if (dst != (char *)0) dst[n] = *s;
                    s++;
                    n++;
                }
                if (n == 0) break;
                if (dst != (char *)0) dst[n] = '\0';
                if (!suppress) assigned++;
                fmt++;
            } else if (*fmt == 'd' || *fmt == 'i' || *fmt == 'u' || *fmt == 'x' || *fmt == 'X' || *fmt == 'o') {
                char buf[64];
                int n = 0;
                int base = (*fmt == 'd' || *fmt == 'u') ? 10 : (*fmt == 'o' ? 8 : (*fmt == 'i' ? 0 : 16));
                char *endp = (char *)0;
                int maxn = (width > 0 && width < 63) ? width : 63;
                while (*s != '\0' && !isspace((unsigned char)*s) && n < maxn) {
                    buf[n++] = *s++;
                }
                buf[n] = '\0';
                if (n == 0) break;
                if (*fmt == 'd' || *fmt == 'i') {
                    long long v = strtoll(buf, &endp, base);
                    if (endp == buf) break;
                    s -= (n - (int)(endp - buf));
                    if (!suppress) {
                        if (lng >= 2) *va_arg(ap, long long *) = v;
                        else if (lng == 1) *va_arg(ap, long *) = (long)v;
                        else if (shrt >= 2) *va_arg(ap, signed char *) = (signed char)v;
                        else if (shrt == 1) *va_arg(ap, short *) = (short)v;
                        else *va_arg(ap, int *) = (int)v;
                        assigned++;
                    }
                } else {
                    unsigned long long v = strtoull(buf, &endp, base);
                    if (endp == buf) break;
                    s -= (n - (int)(endp - buf));
                    if (!suppress) {
                        if (lng >= 2) *va_arg(ap, unsigned long long *) = v;
                        else if (lng == 1) *va_arg(ap, unsigned long *) = (unsigned long)v;
                        else if (shrt >= 2) *va_arg(ap, unsigned char *) = (unsigned char)v;
                        else if (shrt == 1) *va_arg(ap, unsigned short *) = (unsigned short)v;
                        else *va_arg(ap, unsigned int *) = (unsigned int)v;
                        assigned++;
                    }
                }
                fmt++;
            } else if (*fmt == 'f' || *fmt == 'e' || *fmt == 'g' || *fmt == 'F' || *fmt == 'E' || *fmt == 'G') {
                char buf[64];
                int n = 0;
                char *endp = (char *)0;
                int maxn = (width > 0 && width < 63) ? width : 63;
                double v;
                while (*s != '\0' && !isspace((unsigned char)*s) && n < maxn) {
                    buf[n++] = *s++;
                }
                buf[n] = '\0';
                v = strtod(buf, &endp);
                if (endp == buf) break;
                s -= (n - (int)(endp - buf));
                if (!suppress) {
                    if (lng >= 1) *va_arg(ap, double *) = v;
                    else *va_arg(ap, float *) = (float)v;
                    assigned++;
                }
                fmt++;
            } else {
                break;
            }
        }
    }
    return assigned;
}

int sscanf(const char *str, const char *fmt, ...) {
    va_list ap;
    int n;
    va_start(ap, fmt);
    n = vsscanf(str, fmt, ap);
    va_end(ap);
    return n;
}

int vfscanf(FILE *stream, const char *fmt, va_list ap) {
    char line[512];
    if (fgets(line, (int)sizeof(line), stream) == (char *)0) return EOF;
    return vsscanf(line, fmt, ap);
}

int fscanf(FILE *stream, const char *fmt, ...) {
    va_list ap;
    int n;
    va_start(ap, fmt);
    n = vfscanf(stream, fmt, ap);
    va_end(ap);
    return n;
}

/* ============================================================================
 * Streams, Memory Streams (open_memstream / fmemopen), and Custom Vtable Files
 * ============================================================================ */

static void memstream_sync(FILE *s) {
    if (s->kind == 2) {
        if (s->ms_ptr != (char **)0) *(s->ms_ptr) = (char *)s->mem_buf;
        if (s->ms_size != (size_t *)0) *(s->ms_size) = s->mem_len;
    }
}

FILE *fmemopen(void *buf, size_t size, const char *mode) {
    FILE *f = (FILE *)calloc(1U, sizeof(FILE));
    int writable = 0;
    if (f == (FILE *)0) return (FILE *)0;
    f->fd = -1;
    f->unget_ch = -1;
    f->kind = 1;
    if (mode != (const char *)0 && (strchr(mode, 'w') || strchr(mode, 'a') || strchr(mode, '+'))) {
        writable = 1;
    }
    f->mem_writable = writable;
    if (buf == (void *)0) {
        f->mem_buf = (unsigned char *)calloc(1U, size > 0U ? size : 1U);
        if (f->mem_buf == (unsigned char *)0) { free(f); return (FILE *)0; }
        f->mem_owned = 1;
        f->mem_cap = size;
        f->mem_len = 0U;
    } else {
        f->mem_buf = (unsigned char *)buf;
        f->mem_cap = size;
        f->mem_len = (mode != (const char *)0 && mode[0] == 'w') ? 0U : size;
        if (mode != (const char *)0 && mode[0] == 'a') {
            f->mem_len = strnlen((const char *)buf, size);
            f->mem_pos = f->mem_len;
        }
    }
    return f;
}

FILE *open_memstream(char **ptr, size_t *sizeloc) {
    FILE *f = (FILE *)calloc(1U, sizeof(FILE));
    if (f == (FILE *)0) return (FILE *)0;
    f->fd = -1;
    f->unget_ch = -1;
    f->kind = 2;
    f->mem_cap = 64U;
    f->mem_buf = (unsigned char *)calloc(1U, f->mem_cap);
    if (f->mem_buf == (unsigned char *)0) { free(f); return (FILE *)0; }
    f->mem_writable = 1;
    f->ms_ptr = ptr;
    f->ms_size = sizeloc;
    memstream_sync(f);
    return f;
}

size_t fwrite(const void *ptr, size_t size, size_t nmemb, FILE *stream) {
    size_t total;
    if (stream == (FILE *)0 || size == 0U || nmemb == 0U) return 0U;
    total = size * nmemb;

    if (stream->kind == 0) {
        if (stream == stdout || stream == stderr) {
            fb_libc_console_write((const char *)ptr, total);
            return nmemb;
        }
        stream->err = 1;
        return 0U;
    }
    if (stream->kind == 1) {
        size_t avail;
        if (!stream->mem_writable) { stream->err = 1; return 0U; }
        avail = stream->mem_cap > stream->mem_pos ? (stream->mem_cap - stream->mem_pos) : 0U;
        if (total > avail) total = avail;
        if (total > 0U) {
            memcpy(stream->mem_buf + stream->mem_pos, ptr, total);
            stream->mem_pos += total;
            if (stream->mem_pos > stream->mem_len) stream->mem_len = stream->mem_pos;
        }
        return total / size;
    }
    if (stream->kind == 2) {
        size_t need = stream->mem_pos + total + 1U;
        if (need > stream->mem_cap) {
            size_t ncap = stream->mem_cap ? stream->mem_cap : 64U;
            unsigned char *nb;
            while (ncap < need) ncap *= 2U;
            nb = (unsigned char *)realloc(stream->mem_buf, ncap);
            if (nb == (unsigned char *)0) { stream->err = 1; return 0U; }
            if (ncap > stream->mem_cap) memset(nb + stream->mem_cap, 0, ncap - stream->mem_cap);
            stream->mem_buf = nb;
            stream->mem_cap = ncap;
        }
        memcpy(stream->mem_buf + stream->mem_pos, ptr, total);
        stream->mem_pos += total;
        if (stream->mem_pos > stream->mem_len) stream->mem_len = stream->mem_pos;
        stream->mem_buf[stream->mem_len] = '\0';
        memstream_sync(stream);
        return nmemb;
    }
    if (stream->kind == 3 && stream->ops != (const fb_file_ops_t *)0 && stream->ops->write != 0) {
        size_t got = stream->ops->write(stream->ctx, ptr, total);
        return got / size;
    }
    stream->err = 1;
    return 0U;
}

size_t fread(void *ptr, size_t size, size_t nmemb, FILE *stream) {
    size_t total;
    size_t got = 0U;
    unsigned char *dst = (unsigned char *)ptr;
    if (stream == (FILE *)0 || size == 0U || nmemb == 0U) return 0U;
    total = size * nmemb;

    if (stream->unget_ch >= 0) {
        dst[0] = (unsigned char)stream->unget_ch;
        stream->unget_ch = -1;
        dst++;
        got = 1U;
        total--;
        if (total == 0U) return got / size;
    }

    if (stream->kind == 0) {
        stream->eof = 1;
        return got / size;
    }
    if (stream->kind == 1 || stream->kind == 2) {
        size_t avail = stream->mem_len > stream->mem_pos ? (stream->mem_len - stream->mem_pos) : 0U;
        size_t n = total < avail ? total : avail;
        if (n > 0U) {
            memcpy(dst, stream->mem_buf + stream->mem_pos, n);
            stream->mem_pos += n;
            got += n;
        }
        if (n < total) stream->eof = 1;
        return got / size;
    }
    if (stream->kind == 3 && stream->ops != (const fb_file_ops_t *)0 && stream->ops->read != 0) {
        size_t n = stream->ops->read(stream->ctx, dst, total);
        got += n;
        if (n < total) stream->eof = 1;
        return got / size;
    }
    stream->eof = 1;
    return got / size;
}

int fputs(const char *s, FILE *stream) {
    size_t n = strlen(s);
    return (fwrite(s, 1U, n, stream) == n) ? 0 : EOF;
}

int puts(const char *s) {
    if (fputs(s, stdout) == EOF) return EOF;
    return fputc('\n', stdout) == EOF ? EOF : 0;
}

int fputc(int c, FILE *stream) {
    unsigned char ch = (unsigned char)c;
    return (fwrite(&ch, 1U, 1U, stream) == 1U) ? (int)ch : EOF;
}

int putc(int c, FILE *stream) { return fputc(c, stream); }
int putchar(int c) { return fputc(c, stdout); }

int fgetc(FILE *stream) {
    unsigned char ch = 0U;
    if (fread(&ch, 1U, 1U, stream) == 1U) return (int)ch;
    return EOF;
}

int getc(FILE *stream) { return fgetc(stream); }
int getchar(void) { return fgetc(stdin); }

int ungetc(int c, FILE *stream) {
    if (c == EOF || stream == (FILE *)0 || stream->unget_ch >= 0) return EOF;
    stream->unget_ch = (unsigned char)c;
    stream->eof = 0;
    return (unsigned char)c;
}

char *fgets(char *buf, int sz, FILE *stream) {
    int i = 0;
    if (buf == (char *)0 || sz <= 0 || stream == (FILE *)0) return (char *)0;
    while (i + 1 < sz) {
        int c = fgetc(stream);
        if (c == EOF) {
            if (i == 0) return (char *)0;
            break;
        }
        buf[i++] = (char)c;
        if (c == '\n') break;
    }
    buf[i] = '\0';
    return buf;
}

int fflush(FILE *stream) {
    if (stream == (FILE *)0) return 0;
    if (stream->kind == 2) { memstream_sync(stream); return 0; }
    if (stream->kind == 3 && stream->ops != (const fb_file_ops_t *)0 && stream->ops->flush != 0) {
        return stream->ops->flush(stream->ctx);
    }
    return 0;
}

int feof(FILE *s) { return s ? s->eof : 1; }
int ferror(FILE *s) { return s ? s->err : 0; }
void clearerr(FILE *s) { if (s) { s->err = 0; s->eof = 0; } }
void rewind(FILE *s) { if (s) { fseek(s, 0L, SEEK_SET); clearerr(s); } }

FILE *fopen(const char *path, const char *mode) {
    if (g_fopen_hook != (fb_fopen_hook_fn)0) {
        return g_fopen_hook(path, mode);
    }
    (void)path;
    (void)mode;
    errno = ENOENT;
    return (FILE *)0;
}

FILE *fdopen(int fd, const char *mode) {
    (void)mode;
    if (fd == 0) return stdin;
    if (fd == 1) return stdout;
    if (fd == 2) return stderr;
    errno = EBADF;
    return (FILE *)0;
}

int fclose(FILE *s) {
    int rc = 0;
    if (s == (FILE *)0 || s->kind == 0) return 0;
    if (s->kind == 1 && s->mem_owned && s->mem_buf != (unsigned char *)0) {
        free(s->mem_buf);
    } else if (s->kind == 2) {
        memstream_sync(s);
    } else if (s->kind == 3 && s->ops != (const fb_file_ops_t *)0 && s->ops->close != 0) {
        rc = s->ops->close(s->ctx);
    }
    free(s);
    return rc;
}

int fseek(FILE *s, long offset, int whence) {
    if (s == (FILE *)0) return -1;
    s->unget_ch = -1;
    s->eof = 0;
    if (s->kind == 1 || s->kind == 2) {
        long base = (whence == SEEK_SET) ? 0L : (whence == SEEK_CUR ? (long)s->mem_pos : (long)s->mem_len);
        long target = base + offset;
        if (target < 0L) { errno = EINVAL; return -1; }
        if (s->kind == 1 && (size_t)target > s->mem_cap) { errno = EINVAL; return -1; }
        s->mem_pos = (size_t)target;
        return 0;
    }
    if (s->kind == 3 && s->ops != (const fb_file_ops_t *)0 && s->ops->seek != 0) {
        return s->ops->seek(s->ctx, offset, whence);
    }
    errno = ESPIPE;
    return -1;
}

long ftell(FILE *s) {
    if (s == (FILE *)0) return -1L;
    if (s->kind == 1 || s->kind == 2) return (long)s->mem_pos;
    if (s->kind == 3 && s->ops != (const fb_file_ops_t *)0 && s->ops->tell != 0) {
        return s->ops->tell(s->ctx);
    }
    return -1L;
}

int fileno(FILE *s) { return s ? s->fd : -1; }
int remove(const char *p) { (void)p; errno = ENOSYS; return -1; }
int rename(const char *a, const char *b) { (void)a; (void)b; errno = ENOSYS; return -1; }
FILE *tmpfile(void) { errno = ENOSYS; return (FILE *)0; }
int setvbuf(FILE *s, char *b, int m, size_t sz) { (void)s; (void)b; (void)m; (void)sz; return 0; }

void perror(const char *s) {
    if (s != (const char *)0 && s[0] != '\0') {
        fprintf(stderr, "%s: %s\n", s, strerror(errno));
    } else {
        fprintf(stderr, "%s\n", strerror(errno));
    }
}
