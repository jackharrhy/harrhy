/*
 * fb_string.c - Initialization, string, and stdlib primitives
 */
#define FB_LIBC_IMPL 1
#include <fb_libc.h>
#include <ctype.h>
#include <errno.h>
#include <inttypes.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

extern void fb_libc_set_heap(void *heap_base, size_t heap_bytes);

int errno = 0;

void fb_libc_init(
    void *heap_base,
    size_t heap_bytes,
    const uint64_t *time_units_300,
    fb_console_write_fn con_write
) {
    errno = 0;
    fb_libc_set_heap(heap_base, heap_bytes);
    fb_libc_set_clock(time_units_300);
    fb_libc_set_console_write(con_write);
}

size_t strlen(const char *s) {
    const char *p = s;
    while (*p != '\0') p++;
    return (size_t)(p - s);
}

size_t strnlen(const char *s, size_t maxlen) {
    size_t n = 0U;
    while (n < maxlen && s[n] != '\0') n++;
    return n;
}

int strcmp(const char *a, const char *b) {
    while (*a != '\0' && (*a == *b)) { a++; b++; }
    return (int)(uint8_t)*a - (int)(uint8_t)*b;
}

int strncmp(const char *a, const char *b, size_t n) {
    while (n > 0U && *a != '\0' && (*a == *b)) { a++; b++; n--; }
    return n > 0U ? ((int)(uint8_t)*a - (int)(uint8_t)*b) : 0;
}

int strcasecmp(const char *a, const char *b) {
    while (*a != '\0') {
        int ca = tolower((unsigned char)*a);
        int cb = tolower((unsigned char)*b);
        if (ca != cb) return ca - cb;
        a++;
        b++;
    }
    return tolower((unsigned char)*a) - tolower((unsigned char)*b);
}

int strncasecmp(const char *a, const char *b, size_t n) {
    while (n > 0U && *a != '\0') {
        int ca = tolower((unsigned char)*a);
        int cb = tolower((unsigned char)*b);
        if (ca != cb) return ca - cb;
        a++;
        b++;
        n--;
    }
    return n > 0U ? (tolower((unsigned char)*a) - tolower((unsigned char)*b)) : 0;
}

int ffs(int i) {
    if (i == 0) return 0;
    return __builtin_ctz((unsigned int)i) + 1;
}

char *strcpy(char *dst, const char *src) {
    char *r = dst;
    while ((*dst++ = *src++) != '\0') {}
    return r;
}

char *strncpy(char *dst, const char *src, size_t n) {
    size_t i = 0U;
    for (; i < n && src[i] != '\0'; ++i) dst[i] = src[i];
    for (; i < n; ++i) dst[i] = '\0';
    return dst;
}

char *strcat(char *dst, const char *src) {
    char *r = dst;
    while (*dst != '\0') dst++;
    while ((*dst++ = *src++) != '\0') {}
    return r;
}

char *strncat(char *dst, const char *src, size_t n) {
    char *r = dst;
    while (*dst != '\0') dst++;
    while (n > 0U && *src != '\0') {
        *dst++ = *src++;
        n--;
    }
    *dst = '\0';
    return r;
}

char *strchr(const char *s, int c) {
    char ch = (char)c;
    while (*s != '\0') {
        if (*s == ch) return (char *)s;
        s++;
    }
    return (ch == '\0') ? (char *)s : (char *)0;
}

char *strrchr(const char *s, int c) {
    char ch = (char)c;
    const char *last = (const char *)0;
    do {
        if (*s == ch) last = s;
    } while (*s++ != '\0');
    return (char *)last;
}

char *strstr(const char *h, const char *n) {
    size_t nl = strlen(n);
    if (nl == 0U) return (char *)h;
    for (; *h != '\0'; ++h) {
        if (*h == *n && strncmp(h, n, nl) == 0) return (char *)h;
    }
    return (char *)0;
}

size_t strspn(const char *s, const char *accept) {
    size_t n = 0U;
    while (s[n] != '\0' && strchr(accept, (unsigned char)s[n]) != (char *)0) n++;
    return n;
}

size_t strcspn(const char *s, const char *reject) {
    size_t n = 0U;
    while (s[n] != '\0' && strchr(reject, (unsigned char)s[n]) == (char *)0) n++;
    return n;
}

char *strpbrk(const char *s, const char *accept) {
    while (*s != '\0') {
        if (strchr(accept, (unsigned char)*s) != (char *)0) return (char *)s;
        s++;
    }
    return (char *)0;
}

char *strtok_r(char *str, const char *delim, char **saveptr) {
    char *tok;
    if (str == (char *)0) str = *saveptr;
    if (str == (char *)0) return (char *)0;
    str += strspn(str, delim);
    if (*str == '\0') {
        *saveptr = (char *)0;
        return (char *)0;
    }
    tok = str;
    str += strcspn(str, delim);
    if (*str != '\0') {
        *str++ = '\0';
        *saveptr = str;
    } else {
        *saveptr = (char *)0;
    }
    return tok;
}

char *strtok(char *str, const char *delim) {
    static char *g_tok_save = (char *)0;
    return strtok_r(str, delim, &g_tok_save);
}

char *strdup(const char *s) {
    return strndup(s, SIZE_MAX);
}

char *strndup(const char *s, size_t n) {
    size_t len = strnlen(s, n);
    char *p = (char *)malloc(len + 1U);
    if (p != (char *)0) {
#if defined(__wasm_bulk_memory__)
        memcpy(p, s, len);
#else
        for (size_t i = 0; i < len; ++i) p[i] = s[i];
#endif
        p[len] = '\0';
    }
    return p;
}

char *strerror(int errnum) {
    switch (errnum) {
        case 0:      return (char *)"ok";
        case EPERM:  return (char *)"operation not permitted";
        case ENOENT: return (char *)"no such entry";
        case EIO:    return (char *)"copper i/o error";
        case EAGAIN: return (char *)"resource temporarily unavailable";
        case ENOMEM: return (char *)"out of sram";
        case EACCES: return (char *)"permission denied";
        case EBUSY:  return (char *)"device busy";
        case EINVAL: return (char *)"invalid argument";
        case EROFS:  return (char *)"write protected";
        case ERANGE: return (char *)"out of range";
        case ENOSYS: return (char *)"not implemented";
        default:     return (char *)"fb-w32 error";
    }
}

int strerror_r(int errnum, char *buf, size_t buflen) {
    const char *msg = strerror(errnum);
    if (buf != (char *)0 && buflen > 0U) {
        size_t i = 0U;
        while (msg[i] != '\0' && i + 1U < buflen) {
            buf[i] = msg[i];
            i++;
        }
        buf[i] = '\0';
    }
    return 0;
}

/* --- stdlib core helpers --- */

__attribute__((noreturn)) void abort(void) { __builtin_trap(); }
__attribute__((noreturn)) void exit(int status) { (void)status; __builtin_trap(); }
__attribute__((noreturn)) void _Exit(int status) { (void)status; __builtin_trap(); }
int atexit(void (*func)(void)) { (void)func; return 0; }

int abs(int j) { return j < 0 ? -j : j; }
long labs(long j) { return j < 0 ? -j : j; }
long long llabs(long long j) { return j < 0 ? -j : j; }
intmax_t imaxabs(intmax_t j) { return j < 0 ? -j : j; }
div_t div(int n, int d) { div_t r; r.quot = n / d; r.rem = n % d; return r; }
ldiv_t ldiv(long n, long d) { ldiv_t r; r.quot = n / d; r.rem = n % d; return r; }
lldiv_t lldiv(long long n, long long d) { lldiv_t r; r.quot = n / d; r.rem = n % d; return r; }

static uint32_t g_rng_state = 0x12345678U;
void srand(unsigned int seed) { g_rng_state = seed != 0U ? seed : 1U; }
int rand(void) {
    g_rng_state ^= g_rng_state << 13U;
    g_rng_state ^= g_rng_state >> 17U;
    g_rng_state ^= g_rng_state << 5U;
    return (int)(g_rng_state & 0x7FFFFFFFU);
}

char *getenv(const char *name) { (void)name; return (char *)0; }
int setenv(const char *n, const char *v, int o) { (void)n; (void)v; (void)o; errno = ENOSYS; return -1; }
int unsetenv(const char *n) { (void)n; errno = ENOSYS; return -1; }
int system(const char *cmd) { (void)cmd; errno = ENOSYS; return -1; }

static int digit_val(int c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'z') return c - 'a' + 10;
    if (c >= 'A' && c <= 'Z') return c - 'A' + 10;
    return 99;
}

unsigned long long strtoull(const char *s, char **endptr, int base) {
    const char *p = s;
    unsigned long long acc = 0ULL;
    int neg = 0, any = 0, ovf = 0;
    unsigned long long cutoff, cutlim;
    while (isspace((unsigned char)*p)) p++;
    if (*p == '-') { neg = 1; p++; }
    else if (*p == '+') { p++; }
    if ((base == 0 || base == 16) && p[0] == '0' && (p[1] == 'x' || p[1] == 'X')) {
        if (digit_val((unsigned char)p[2]) < 16) {
            base = 16;
            p += 2;
        }
    } else if (base == 0) {
        base = (*p == '0') ? 8 : 10;
    }
    if (base < 2 || base > 36) {
        errno = EINVAL;
        if (endptr != (char **)0) *endptr = (char *)s;
        return 0ULL;
    }
    cutoff = (~0ULL) / (unsigned long long)base;
    cutlim = (~0ULL) % (unsigned long long)base;
    while (*p != '\0') {
        int d = digit_val((unsigned char)*p);
        if (d >= base) break;
        if (acc > cutoff || (acc == cutoff && (unsigned long long)d > cutlim)) {
            ovf = 1;
        } else {
            acc = acc * (unsigned long long)base + (unsigned long long)d;
        }
        any = 1;
        p++;
    }
    if (endptr != (char **)0) *endptr = (char *)(any ? p : s);
    if (ovf) {
        errno = ERANGE;
        return ~0ULL;
    }
    return neg ? (0ULL - acc) : acc;
}

long long strtoll(const char *s, char **endptr, int base) {
    const char *p = s;
    unsigned long long acc = 0ULL;
    int neg = 0, any = 0, ovf = 0;
    unsigned long long limit, cutoff, cutlim;
    while (isspace((unsigned char)*p)) p++;
    if (*p == '-') { neg = 1; p++; }
    else if (*p == '+') { p++; }
    if ((base == 0 || base == 16) && p[0] == '0' && (p[1] == 'x' || p[1] == 'X')) {
        if (digit_val((unsigned char)p[2]) < 16) {
            base = 16;
            p += 2;
        }
    } else if (base == 0) {
        base = (*p == '0') ? 8 : 10;
    }
    if (base < 2 || base > 36) {
        errno = EINVAL;
        if (endptr != (char **)0) *endptr = (char *)s;
        return 0LL;
    }
    limit = neg ? ((1ULL << 63U)) : ((1ULL << 63U) - 1ULL);
    cutoff = limit / (unsigned long long)base;
    cutlim = limit % (unsigned long long)base;
    while (*p != '\0') {
        int d = digit_val((unsigned char)*p);
        if (d >= base) break;
        if (acc > cutoff || (acc == cutoff && (unsigned long long)d > cutlim)) {
            ovf = 1;
        } else {
            acc = acc * (unsigned long long)base + (unsigned long long)d;
        }
        any = 1;
        p++;
    }
    if (endptr != (char **)0) *endptr = (char *)(any ? p : s);
    if (ovf) {
        errno = ERANGE;
        return neg ? (-9223372036854775807LL - 1LL) : 9223372036854775807LL;
    }
    return neg ? (long long)(0ULL - acc) : (long long)acc;
}

unsigned long strtoul(const char *s, char **endptr, int base) {
    return (unsigned long)strtoull(s, endptr, base);
}
long strtol(const char *s, char **endptr, int base) {
    return (long)strtoll(s, endptr, base);
}
intmax_t strtoimax(const char *s, char **endptr, int base) {
    return (intmax_t)strtoll(s, endptr, base);
}
uintmax_t strtoumax(const char *s, char **endptr, int base) {
    return (uintmax_t)strtoull(s, endptr, base);
}
int atoi(const char *s) { return (int)strtol(s, (char **)0, 10); }
long atol(const char *s) { return strtol(s, (char **)0, 10); }
long long atoll(const char *s) { return strtoll(s, (char **)0, 10); }
double atof(const char *s) { return strtod(s, (char **)0); }

double strtod(const char *s, char **endptr) {
    const char *p = s;
    double val = 0.0;
    int neg = 0, any = 0;
    while (isspace((unsigned char)*p)) p++;
    if (*p == '-') { neg = 1; p++; }
    else if (*p == '+') { p++; }
    if ((p[0] == 'i' || p[0] == 'I') && (p[1] == 'n' || p[1] == 'N') && (p[2] == 'f' || p[2] == 'F')) {
        p += 3;
        if (strncasecmp(p, "inity", 5U) == 0) p += 5;
        if (endptr != (char **)0) *endptr = (char *)p;
        return neg ? -INFINITY : INFINITY;
    }
    if ((p[0] == 'n' || p[0] == 'N') && (p[1] == 'a' || p[1] == 'A') && (p[2] == 'n' || p[2] == 'N')) {
        p += 3;
        if (endptr != (char **)0) *endptr = (char *)p;
        return NAN;
    }
    /* Hex float 0x...p... support (used by QuickJS/SQLite) */
    if (p[0] == '0' && (p[1] == 'x' || p[1] == 'X') &&
        (isxdigit((unsigned char)p[2]) || (p[2] == '.' && isxdigit((unsigned char)p[3])))) {
        p += 2;
        while (isxdigit((unsigned char)*p)) {
            val = val * 16.0 + (double)digit_val((unsigned char)*p);
            any = 1;
            p++;
        }
        if (*p == '.') {
            double frac = 1.0 / 16.0;
            p++;
            while (isxdigit((unsigned char)*p)) {
                val += (double)digit_val((unsigned char)*p) * frac;
                frac *= (1.0 / 16.0);
                any = 1;
                p++;
            }
        }
        if (any && (*p == 'p' || *p == 'P')) {
            const char *ep = p + 1;
            int eneg = 0, exp = 0, eany = 0;
            if (*ep == '-') { eneg = 1; ep++; }
            else if (*ep == '+') { ep++; }
            while (isdigit((unsigned char)*ep)) {
                if (exp < 2000) exp = exp * 10 + (*ep - '0');
                eany = 1;
                ep++;
            }
            if (eany) {
                p = ep;
                val = ldexp(val, eneg ? -exp : exp);
            }
        }
        if (endptr != (char **)0) *endptr = (char *)(any ? p : s);
        return neg ? -val : val;
    }

    while (isdigit((unsigned char)*p)) {
        val = val * 10.0 + (double)(*p - '0');
        any = 1;
        p++;
    }
    if (*p == '.') {
        double frac = 0.1;
        p++;
        while (isdigit((unsigned char)*p)) {
            val += (double)(*p - '0') * frac;
            frac *= 0.1;
            any = 1;
            p++;
        }
    }
    if (any && (*p == 'e' || *p == 'E')) {
        const char *ep = p + 1;
        int eneg = 0, exp = 0, eany = 0;
        if (*ep == '-') { eneg = 1; ep++; }
        else if (*ep == '+') { ep++; }
        while (isdigit((unsigned char)*ep)) {
            if (exp < 400) exp = exp * 10 + (*ep - '0');
            eany = 1;
            ep++;
        }
        if (eany) {
            double mul = 1.0;
            double b = 10.0;
            int e = exp;
            p = ep;
            while (e > 0) {
                if ((e & 1) != 0) mul *= b;
                b *= b;
                e >>= 1;
            }
            val = eneg ? (val / mul) : (val * mul);
        }
    }
    if (endptr != (char **)0) *endptr = (char *)(any ? p : s);
    return neg ? -val : val;
}

float strtof(const char *s, char **endptr) {
    return (float)strtod(s, endptr);
}

static void swap_bytes(uint8_t *a, uint8_t *b, size_t sz) {
    while (sz-- > 0U) {
        uint8_t t = *a;
        *a++ = *b;
        *b++ = t;
    }
}

void qsort(void *base, size_t nmemb, size_t size, int (*compar)(const void *, const void *)) {
    uint8_t *arr = (uint8_t *)base;
    size_t gap, i, j;
    if (nmemb < 2U || size == 0U) return;
    /* Deterministic zero-recursion Shell sort (safe on tight Wasm stacks) */
    for (gap = nmemb / 2U; gap > 0U; gap /= 2U) {
        for (i = gap; i < nmemb; ++i) {
            for (j = i; j >= gap; j -= gap) {
                if (compar(arr + (j - gap) * size, arr + j * size) > 0) {
                    swap_bytes(arr + (j - gap) * size, arr + j * size, size);
                } else {
                    break;
                }
            }
        }
    }
}

void *bsearch(
    const void *key,
    const void *base,
    size_t nmemb,
    size_t size,
    int (*compar)(const void *, const void *)
) {
    const uint8_t *arr = (const uint8_t *)base;
    size_t lo = 0U, hi = nmemb;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2U;
        const void *elem = arr + mid * size;
        int cmp = compar(key, elem);
        if (cmp < 0) {
            hi = mid;
        } else if (cmp > 0) {
            lo = mid + 1U;
        } else {
            return (void *)elem;
        }
    }
    return (void *)0;
}
