/* Stage-0 memory primitives. Only bulk-memory Wasm can lower the builtins
 * directly to memory.copy and memory.fill without calling back into libc. */
#include <stdint.h>
#include <string.h>

#ifndef FB_RUNTIME_MEM
void *memcpy(void *dst, const void *src, size_t n) {
#if defined(__wasm_bulk_memory__)
    return __builtin_memcpy(dst, src, n);
#else
    unsigned char *d = dst;
    const unsigned char *s = src;
    size_t i;
    for (i = 0; i < n; ++i) d[i] = s[i];
    return dst;
#endif
}

void *memmove(void *dst, const void *src, size_t n) {
#if defined(__wasm_bulk_memory__)
    return __builtin_memmove(dst, src, n);
#else
    unsigned char *d = dst;
    const unsigned char *s = src;
    size_t i;
    if ((uintptr_t)d < (uintptr_t)s) {
        for (i = 0; i < n; ++i) d[i] = s[i];
    } else if (d != s) {
        for (i = n; i > 0; --i) d[i - 1U] = s[i - 1U];
    }
    return dst;
#endif
}

void *memset(void *dst, int c, size_t n) {
#if defined(__wasm_bulk_memory__)
    return __builtin_memset(dst, c, n);
#else
    unsigned char *d = dst;
    size_t i;
    for (i = 0; i < n; ++i) d[i] = (unsigned char)c;
    return dst;
#endif
}
#endif

int memcmp(const void *s1, const void *s2, size_t n) {
    const unsigned char *a = s1;
    const unsigned char *b = s2;
    size_t i;
#if defined(__wasm_bulk_memory__)
    while (n >= 4U) {
        uint32_t va, vb;
        __builtin_memcpy(&va, a, 4U);
        __builtin_memcpy(&vb, b, 4U);
        if (va != vb) break;
        a += 4U;
        b += 4U;
        n -= 4U;
    }
#endif
    for (i = 0; i < n; ++i) {
        if (a[i] != b[i]) return (int)a[i] - (int)b[i];
    }
    return 0;
}

void *memchr(const void *s, int c, size_t n) {
    const unsigned char *p = s;
    size_t i;
    for (i = 0; i < n; ++i) {
        if (p[i] == (unsigned char)c) return (void *)(p + i);
    }
    return NULL;
}
