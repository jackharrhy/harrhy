/*
 * fb_arena.h - Freestanding Dependable C89 Types, Fixed Bump Arena, Slices & String Builder
 *
 * Rules:
 *   - Strict ISO C89 (`-std=c89 -pedantic -Wall -Wextra -Werror`).
 *   - Zero libc headers, zero heap allocation (`malloc`/`free`), zero `long long`.
 *   - Compiles identically on native host (ASan/UBSan) and freestanding `wasm32-unknown-unknown`.
 */
#ifndef FB_ARENA_H
#define FB_ARENA_H

#ifndef FB_TYPES_DEFINED
#define FB_TYPES_DEFINED
typedef unsigned char  fb_u8;
typedef signed char    fb_i8;
typedef unsigned short fb_u16;
typedef signed short   fb_i16;
typedef unsigned int   fb_u32;
typedef signed int     fb_i32;

typedef char fb_arena_assert_u8[(sizeof(fb_u8) == 1) ? 1 : -1];
typedef char fb_arena_assert_i8[(sizeof(fb_i8) == 1) ? 1 : -1];
typedef char fb_arena_assert_u16[(sizeof(fb_u16) == 2) ? 1 : -1];
typedef char fb_arena_assert_i16[(sizeof(fb_i16) == 2) ? 1 : -1];
typedef char fb_arena_assert_u32[(sizeof(fb_u32) == 4) ? 1 : -1];
typedef char fb_arena_assert_i32[(sizeof(fb_i32) == 4) ? 1 : -1];
#endif

#ifndef FB_UPTR_DEFINED
#define FB_UPTR_DEFINED
#if defined(__UINTPTR_TYPE__)
__extension__ typedef __UINTPTR_TYPE__ fb_uptr;
#elif defined(_WIN64)
typedef unsigned __int64 fb_uptr;
#else
typedef unsigned long fb_uptr;
#endif
typedef char fb_arena_assert_uptr[(sizeof(fb_uptr) == sizeof(void *)) ? 1 : -1];
#endif

#if defined(__GNUC__) || defined(__clang__)
#define FB_C_LOCAL static __attribute__((unused))
#else
#define FB_C_LOCAL static
#endif

typedef struct {
    const char *ptr;
    fb_u32 len;
} fb_str_t;

typedef struct {
    fb_u8 *base;
    fb_u32 cap;
    fb_u32 used;
    int overflow;
} fb_arena_t;

typedef struct {
    char *data;
    fb_u32 cap;
    fb_u32 len;
    int overflow;
} fb_buf_t;

FB_C_LOCAL void fb_mem_zero(void *dst, fb_u32 n) {
    fb_u8 *p = (fb_u8 *)dst;
    fb_u32 i;
    for (i = 0U; i < n; ++i) {
        p[i] = 0U;
    }
}

FB_C_LOCAL void fb_mem_copy(void *dst, const void *src, fb_u32 n) {
    fb_u8 *d = (fb_u8 *)dst;
    const fb_u8 *s = (const fb_u8 *)src;
    fb_u32 i;
    for (i = 0U; i < n; ++i) {
        d[i] = s[i];
    }
}

FB_C_LOCAL fb_u32 fb_cstr_len(const char *s) {
    fb_u32 n = 0U;
    if (!s) {
        return 0U;
    }
    while (s[n] != '\0') {
        n += 1U;
    }
    return n;
}

FB_C_LOCAL fb_str_t fb_str_from_cstr(const char *s) {
    fb_str_t r;
    r.ptr = s ? s : "";
    r.len = fb_cstr_len(s);
    return r;
}

FB_C_LOCAL fb_str_t fb_str_make(const char *ptr, fb_u32 len) {
    fb_str_t r;
    r.ptr = ptr ? ptr : "";
    r.len = len;
    return r;
}

FB_C_LOCAL int fb_str_eq(fb_str_t a, fb_str_t b) {
    fb_u32 i;
    if (a.len != b.len) {
        return 0;
    }
    for (i = 0U; i < a.len; ++i) {
        if (a.ptr[i] != b.ptr[i]) {
            return 0;
        }
    }
    return 1;
}

FB_C_LOCAL int fb_str_eq_cstr(fb_str_t a, const char *b) {
    return fb_str_eq(a, fb_str_from_cstr(b));
}

FB_C_LOCAL void fb_arena_init(fb_arena_t *a, void *mem, fb_u32 cap) {
    fb_u8 *p = (fb_u8 *)mem;
    if (p != (fb_u8 *)0) {
        fb_u32 mis = (fb_u32)((fb_uptr)p & (fb_uptr)15U);
        if (mis != 0U) {
            fb_u32 skip = 16U - mis;
            if (skip >= cap) {
                p += cap;
                cap = 0U;
            } else {
                p += skip;
                cap -= skip;
            }
        }
    }
    a->base = p;
    a->cap = cap;
    a->used = 0U;
    a->overflow = 0;
}

FB_C_LOCAL void *fb_arena_alloc_aligned(fb_arena_t *a, fb_u32 size, fb_u32 align) {
    fb_u32 aligned;
    fb_u32 mask;
    void *ptr;
    if (align == 0U) {
        align = 1U;
    }
    mask = align - 1U;
    if (a->used > a->cap) {
        a->overflow = 1;
        return (void *)0;
    }
    if ((a->used & mask) != 0U) {
        fb_u32 pad = align - (a->used & mask);
        if (pad > a->cap - a->used) {
            a->overflow = 1;
            return (void *)0;
        }
        aligned = a->used + pad;
    } else {
        aligned = a->used;
    }
    if (size > a->cap - aligned) {
        a->overflow = 1;
        return (void *)0;
    }
    ptr = (void *)(a->base + aligned);
    a->used = aligned + size;
    return ptr;
}

FB_C_LOCAL void *fb_arena_alloc_zero(fb_arena_t *a, fb_u32 size) {
    void *p = fb_arena_alloc_aligned(a, size, 8U);
    if (p) {
        fb_mem_zero(p, size);
    }
    return p;
}

FB_C_LOCAL char *fb_arena_strndup(fb_arena_t *a, const char *s, fb_u32 len) {
    char *out;
    if (len == 0xFFFFFFFFU) {
        a->overflow = 1;
        return (char *)0;
    }
    out = (char *)fb_arena_alloc_aligned(a, len + 1U, 1U);
    if (!out) {
        return (char *)0;
    }
    if (len > 0U) {
        fb_mem_copy(out, s, len);
    }
    out[len] = '\0';
    return out;
}

FB_C_LOCAL void fb_buf_init(fb_buf_t *b, char *mem, fb_u32 cap) {
    b->data = mem;
    b->cap = cap;
    b->len = 0U;
    b->overflow = 0;
    if (mem && cap > 0U) {
        mem[0] = '\0';
    }
}

FB_C_LOCAL void fb_buf_putc(fb_buf_t *b, char c) {
    if (b->overflow || !b->data || b->len + 1U >= b->cap) {
        b->overflow = 1;
        return;
    }
    b->data[b->len] = c;
    b->len += 1U;
    b->data[b->len] = '\0';
}

FB_C_LOCAL void fb_buf_putn(fb_buf_t *b, const char *s, fb_u32 n) {
    fb_u32 i;
    if (b->overflow || !b->data) {
        b->overflow = 1;
        return;
    }
    if (n >= b->cap || b->len + n >= b->cap) {
        b->overflow = 1;
        return;
    }
    for (i = 0U; i < n; ++i) {
        b->data[b->len + i] = s[i];
    }
    b->len += n;
    b->data[b->len] = '\0';
}

FB_C_LOCAL void fb_buf_puts(fb_buf_t *b, const char *s) {
    if (!s) {
        return;
    }
    fb_buf_putn(b, s, fb_cstr_len(s));
}

FB_C_LOCAL void fb_buf_put_str(fb_buf_t *b, fb_str_t s) {
    fb_buf_putn(b, s.ptr, s.len);
}

FB_C_LOCAL void fb_buf_put_u32(fb_buf_t *b, fb_u32 v) {
    char tmp[16];
    fb_u32 n = 0U;
    if (v == 0U) {
        fb_buf_putc(b, '0');
        return;
    }
    while (v > 0U) {
        tmp[n] = (char)('0' + (v % 10U));
        v /= 10U;
        n += 1U;
    }
    while (n > 0U) {
        n -= 1U;
        fb_buf_putc(b, tmp[n]);
    }
}

FB_C_LOCAL void fb_buf_put_hex_u32(fb_buf_t *b, fb_u32 v, fb_u32 min_digits) {
    static const char HEX[16] = {
        '0','1','2','3','4','5','6','7','8','9','A','B','C','D','E','F'
    };
    char tmp[16];
    fb_u32 n = 0U;
    fb_buf_puts(b, "0x");
    if (v == 0U) {
        tmp[0] = '0';
        n = 1U;
    } else {
        while (v > 0U) {
            tmp[n] = HEX[v & 0xFU];
            v >>= 4;
            n += 1U;
        }
    }
    while (n < min_digits && n < 8U) {
        tmp[n] = '0';
        n += 1U;
    }
    while (n > 0U) {
        n -= 1U;
        fb_buf_putc(b, tmp[n]);
    }
}

#endif /* FB_ARENA_H */
