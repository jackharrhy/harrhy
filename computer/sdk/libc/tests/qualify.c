/* The runner supplies 2 GiB of aligned address space. Large tests touch
 * only block boundaries. Return the failing source line on either target. */
#include <errno.h>
#include <fb_libc.h>
#include <math.h>
#include <time.h>
#include <stdlib.h>
#include <string.h>

extern void fb_libc_set_heap(void *base, size_t bytes);

#define CHECK(expr) do { if (!(expr)) return __LINE__; } while (0)
#define RUN(test) do { int line = (test); if (line) return line; } while (0)
#define FAILS(call, code) do { errno = 0; CHECK((call) == NULL && errno == (code)); } while (0)
#define LIMIT 0x80000000U
#define SENTINEL_BYTES (16U + 2U * sizeof(void *))

static int valid(const void *p, size_t n) {
    return p != NULL && ((uintptr_t)p & 15U) == 0U &&
           fb_libc_malloc_usable_size(p) >= n && (fb_libc_malloc_usable_size(p) & 15U) == 0U;
}

static uint32_t random_word(void) {
    static uint32_t x = 0x17ac39beU;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    return x;
}

static int memory_tests(unsigned iterations) {
    unsigned char src[288], dst[288];
    for (size_t i = 0; i < sizeof(src); ++i) src[i] = (unsigned char)(i * 37U);
    for (unsigned step = 0; step < 257 + iterations; ++step) {
        size_t n = step <= 256 ? step : random_word() % 257;
        size_t shift = step <= 256 ? 5 : 1 + random_word() % 15;
        unsigned char *s = src + shift;
        unsigned char *p = dst + (step <= 256 ? 7 : 1 + random_word() % 16);
        CHECK(memset(dst, 0x1a5, sizeof(dst)) == dst);
        CHECK(memset(p, -1, n) == p);
        CHECK(p[-1] == 0xa5 && p[n] == 0xa5);
        for (size_t i = 0; i < n; ++i) CHECK(p[i] == 255);
        CHECK(memcpy(p, s, n) == p);
        CHECK(p[-1] == 0xa5 && p[n] == 0xa5);
        for (size_t i = 0; i < n; ++i) CHECK(p[i] == s[i]);
        CHECK(memcmp(p, s, n) == 0);
        CHECK(memchr(p, p[n], 0) == NULL);
        if (n) {
            CHECK(memchr(p, p[n - 1] + 256, n) == p + n - 1);
            CHECK(memchr(p, p[n - 1], n - 1) == NULL);
            unsigned char last = s[n - 1];
            p[n - 1] = 255;
            s[n - 1] = 1;
            CHECK(memcmp(p, s, n) > 0 && memcmp(s, p, n) < 0);
            s[n - 1] = last;
        }
        for (size_t offset = 0; offset <= 2 * shift; offset += shift) {
            CHECK(memcpy(dst, src, sizeof(dst)) == dst);
            CHECK(memmove(dst + offset, dst + shift, n) == dst + offset);
            for (size_t i = 0; i < sizeof(dst); ++i) {
                size_t from = i >= offset && i < offset + n ? i - offset + shift : i;
                CHECK(dst[i] == src[from]);
            }
        }
    }
    return 0;
}

/* Inspect boundary tags independently of the allocator's traversal helpers. */
static int check_heap(unsigned char *first, unsigned char *sentinel) {
    unsigned char *prev = NULL;
    size_t used = 0;
    int was_free = 0;
    for (unsigned char *b = first; ; ) {
        void *back;
        uint64_t flags;
        memcpy(&back, b, sizeof(back));
        memcpy(&flags, b + 8, sizeof(flags));
        CHECK(back == prev);
        if (b == sentinel) {
            CHECK(flags == 2 && used == fb_libc_heap_used());
            return 0;
        }
        uint64_t size = flags & ~(uint64_t)15;
        int is_free = (flags & 1U) != 0;
        CHECK((flags & 14U) == 0 && !(was_free && is_free));
        CHECK(size >= 16 && size <= (size_t)(sentinel - b) - 16);
        if (!is_free) used += (size_t)size + 16;
        prev = b;
        was_free = is_free;
        b += 16 + (size_t)size;
    }
}

static int small_heaps(unsigned char *arena) {
    fb_libc_set_heap(NULL, 4096);
    FAILS(malloc(1), ENOMEM);
    fb_libc_set_heap(arena, SIZE_MAX);
    FAILS(malloc(1), ENOMEM);
    fb_libc_set_heap((void *)(UINTPTR_MAX - 7U), 128);
    FAILS(malloc(1), ENOMEM);
    CHECK(fb_libc_malloc_usable_size(NULL) == 0);
    free(NULL);
    for (size_t offset = 0; offset < 16; ++offset) {
        unsigned char *base = arena + offset;
        unsigned char *first = offset ? arena + 16 : arena;
        size_t minimum = (size_t)(first - base) + 32 + SENTINEL_BYTES;
        memset(arena, 0xa5, 1024);
        fb_libc_set_heap(base, minimum - 1);
        FAILS(malloc(1), ENOMEM);
        fb_libc_set_heap(base, minimum);
        unsigned char *p = malloc(0);
        CHECK(valid(p, 16) && p == first + 16);
        FAILS(malloc(1), ENOMEM);
        RUN(check_heap(first, first + 32));
        free(p);
        RUN(check_heap(first, first + 32));
        for (unsigned char *q = arena; q < first; ++q) CHECK(*q == 0xa5);
        CHECK(base[minimum] == 0xa5);

        /* Exhaust an odd-sized arena with minimum blocks. */
        void *blocks[16];
        size_t capacity = minimum + 15 * 32 + 9;
        fb_libc_set_heap(base, capacity);
        CHECK(fb_libc_heap_capacity() == capacity);
        for (size_t i = 0; i < 16; ++i) {
            blocks[i] = malloc(i + 1);
            CHECK(valid(blocks[i], i + 1) && blocks[i] == first + 16 + i * 32);
        }
        FAILS(malloc(1), ENOMEM);
        FAILS(realloc(blocks[0], 17), ENOMEM);
        RUN(check_heap(first, first + 512));
        for (size_t i = 0; i < 16; i += 2) free(blocks[i]);
        for (size_t i = 1; i < 16; i += 2) free(blocks[i]);
        RUN(check_heap(first, first + 512));
        CHECK(malloc(496) == first + 16);
        fb_libc_heap_reset();
        CHECK(fb_libc_heap_used() == 0 && malloc(496) == first + 16);
        free(first + 16);
        CHECK(base[capacity] == 0xa5);
    }
    return 0;
}

static int resize_tests(unsigned char *arena) {
    fb_libc_set_heap(arena, 4096);
    const size_t bad[] = {0, 3, 32, 64, SIZE_MAX};
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); ++i)
        FAILS(aligned_alloc(bad[i], 64), EINVAL);
    for (size_t a = 1; a <= 16; a *= 2) {
        void *p = aligned_alloc(a, 64);
        CHECK(valid(p, 64));
        free(p);
    }
    FAILS(calloc(SIZE_MAX / 2 + 1, 2), ENOMEM);
    FAILS(malloc(SIZE_MAX), ENOMEM);
#if SIZE_MAX > UINT32_MAX
    FAILS(malloc((size_t)UINT32_MAX + 33U), ENOMEM);
#endif
    char *full = strdup("guest");
    char *part = strndup("guest", 3);
    CHECK(valid(full, 6) && memcmp(full, "guest", 6) == 0);
    CHECK(valid(part, 4) && memcmp(part, "gue", 4) == 0);
    free(full);
    free(part);
    unsigned char *p = realloc(NULL, 80);
    void *adjacent = malloc(128);
    unsigned char *guard = calloc(7, 13);
    CHECK(valid(p, 80) && valid(adjacent, 128) && valid(guard, 91));
    for (size_t i = 0; i < 91; ++i) CHECK(guard[i] == 0);
    memset(p, 0xe2, 80);
    free(adjacent);
    CHECK(realloc(p, 32) == p && fb_libc_malloc_usable_size(p) == 32);
    CHECK(realloc(p, 159) == p && fb_libc_malloc_usable_size(p) == 160);
    CHECK(realloc(p, 208) == p && fb_libc_malloc_usable_size(p) == 224);
    FAILS(realloc(p, SIZE_MAX), ENOMEM);
    for (size_t i = 0; i < 32; ++i) CHECK(p[i] == 0xe2);
    unsigned char *moved = realloc(p, 512);
    CHECK(valid(moved, 512) && moved != p);
    for (size_t i = 0; i < 32; ++i) CHECK(moved[i] == 0xe2);
    for (size_t i = 0; i < 91; ++i) CHECK(guard[i] == 0);
    CHECK(realloc(moved, 0) == NULL);
    free(guard);
    CHECK(fb_libc_heap_used() == 0);
    return 0;
}

static int size_classes(unsigned char *arena) {
    size_t max = (LIMIT - 16U - SENTINEL_BYTES) & ~(size_t)15;
    fb_libc_set_heap(arena, LIMIT);
    for (unsigned bit = 8; bit <= 30; ++bit) {
        for (unsigned sl = 0; sl < 16; ++sl) {
            size_t edge = (16U + sl) << (bit - 4);
            for (size_t n = edge - 1; n <= edge + 1; ++n) {
                unsigned char *p = malloc(n);
                CHECK(valid(p, n) && p == arena + 16);
                p[n - 1] = 0x5a;
                RUN(check_heap(arena, arena + 16 + max));
                free(p);
            }
        }
    }
    FAILS(malloc(max + 1), ENOMEM);
    FAILS(malloc(LIMIT - 1), ENOMEM);
    FAILS(malloc(LIMIT), ENOMEM);
    FAILS(malloc(UINT32_MAX), ENOMEM);
    unsigned char *p = malloc(max);
    CHECK(valid(p, max) && p == arena + 16);
    p[max - 1] = 0x81;
    FAILS(malloc(1), ENOMEM);
    FAILS(realloc(p, max + 1), ENOMEM);
    CHECK(p[max - 1] == 0x81);
    CHECK(realloc(p, 17) == p);
    CHECK(realloc(p, max) == p);
    free(p);
    RUN(check_heap(arena, arena + 16 + max));
    return 0;
}

typedef struct {
    unsigned char *ptr;
    size_t size;
    unsigned char tag;
} slot_t;

static int random_tests(unsigned char *arena, unsigned iterations) {
    enum { SLOTS = 32, BYTES = 16384 };
    slot_t slots[SLOTS];
    unsigned char *first = arena + 16;
    unsigned char *sentinel = first + BYTES;
    memset(slots, 0, sizeof(slots));
    memset(arena, 0xc7, BYTES + 64);
    fb_libc_set_heap(arena + 3, 13 + BYTES + SENTINEL_BYTES);
    for (unsigned step = 0; step < iterations; ++step) {
        slot_t *s = &slots[random_word() % SLOTS];
        size_t n = 1 + random_word() % 1536;
        unsigned op = random_word() % 4;
        if (s->ptr && op == 0) {
            free(s->ptr);
            s->ptr = NULL;
        } else {
            int resize = s->ptr != NULL;
            int zero = !resize && op == 1;
            errno = 0;
            unsigned char *p = resize ? realloc(s->ptr, n) : zero ? calloc(n, 1) : malloc(n);
            if (!p) {
                CHECK(errno == ENOMEM);
            } else {
                CHECK(valid(p, n) && p >= first + 16 && p + n <= sentinel);
                if (zero) {
                    for (size_t i = 0; i < n; ++i) CHECK(p[i] == 0);
                } else if (resize) {
                    for (size_t i = 0; i < n && i < s->size; ++i)
                        CHECK(p[i] == (unsigned char)(s->tag + i));
                }
                for (slot_t *t = slots; t < slots + SLOTS; ++t) {
                    if (t != s && t->ptr) CHECK(p + n <= t->ptr || t->ptr + t->size <= p);
                }
                s->ptr = p;
                s->size = n;
                s->tag = (unsigned char)random_word();
                for (size_t i = 0; i < n; ++i) p[i] = (unsigned char)(s->tag + i);
            }
        }
        size_t used = 0;
        for (slot_t *t = slots; t < slots + SLOTS; ++t) {
            if (!t->ptr) continue;
            used += 16 + fb_libc_malloc_usable_size(t->ptr);
            for (size_t i = 0; i < t->size; ++i)
                CHECK(t->ptr[i] == (unsigned char)(t->tag + i));
        }
        CHECK(fb_libc_heap_used() == used);
        RUN(check_heap(first, sentinel));
        for (size_t i = 0; i < 16; ++i)
            CHECK(arena[i] == 0xc7 && sentinel[SENTINEL_BYTES + i] == 0xc7);
    }
    for (size_t i = 0; i < SLOTS; ++i) free(slots[i].ptr);
    CHECK(fb_libc_heap_used() == 0);
    CHECK(malloc(BYTES - 16) == first + 16);
    free(first + 16);
    return 0;
}

static uint32_t bits(float x) {
    union { float f; uint32_t u; } v = { x };
    return v.u;
}

static uint32_t math_prng(uint32_t *state) {
    uint32_t x = *state;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *state = x;
    return x;
}

static int math_tests(void) {
    /* room.input transitions from zero to yaw=0.2, pitch=-0.1 at tick 9.
     * Exact IEEE-754 bit vectors captured from the retired EFI trig reference
     * across both sides of the reduction threshold and all 255 exponents. */
    static const float angles[] = {
        0.0f, -0.0f, 0.2f, -0.1f, 1.570796326794897f, 1.370796326794897f,
        1.670796326794897f, 1e6f, 1048576.0f, -1e12f, 1e20f, 0x1.fffffep127f
    };
    static const uint32_t golden_angles[12][3] = {
        {0x00000000U, 0x3f800000U, 0x40490fdbU},
        {0x80000000U, 0x3f800000U, 0x80000000U},
        {0x3e4b6ff9U, 0x3f7ae5a5U, 0x4016cbe4U},
        {0xbdcc7577U, 0x3f7eb898U, 0xbf490fdbU},
        {0x3f800000U, 0xb33bbd2eU, 0x4016cbe4U},
        {0x3f7ae5a5U, 0x3e4b6ff9U, 0x4016cbe4U},
        {0x3f7eb898U, 0xbdcc756fU, 0x4016cbe4U},
        {0xbeb33259U, 0x3f6fcefdU, 0x4016cbe4U},
        {0x3ea93666U, 0x3f719d6dU, 0x4016cbe4U},
        {0x3caa6b01U, 0x3f7ff1d1U, 0xbf490fdbU},
        {0x3f281569U, 0x3f411723U, 0x4016cbe4U},
        {0xbf0599b3U, 0x3f5a5f96U, 0x4016cbe4U},
    };
    static const double large[][3] = {
        {0x1.fffffffffffffp18, 0.16761802716327018, 0.9858520157558605},
        {0x1p19, 0.1676180272206543, 0.9858520157461037},
        {0x1.0000000000001p19, 0.16761802733542258, 0.9858520157265904},
        {1e6, -0.34999350217129294, 0.9367521275331447},
        {1e12, -0.6112387023768895, 0.7914463018528903},
        {1e20, -0.6452512852657808, 0.7639704044417283},
        {1e200, -0.6439687185395058, 0.7650518214752429},
        {0x1.fffffffffffffp1023, 0.004961954789184062, -0.9999876894265599}
    };
    uint32_t rng = 0x17ac39beU, h_sin = 2166136261U, h_cos = 2166136261U;
    for (size_t i = 0; i < sizeof(angles) / sizeof(*angles); ++i) {
        float x = angles[i];
        CHECK(bits(sinf(x)) == golden_angles[i][0]);
        CHECK(bits(cosf(x)) == golden_angles[i][1]);
        CHECK(bits(atan2f(x, -x)) == golden_angles[i][2]);
    }
    for (uint32_t e = 0; e < 255; ++e) {
        union { uint32_t u; float f; } x = { (e << 23) | (math_prng(&rng) & 0x807fffffU) };
        h_sin = (h_sin ^ bits(sinf(x.f))) * 16777619U;
        h_cos = (h_cos ^ bits(cosf(x.f))) * 16777619U;
    }
    CHECK(h_sin == 0xea1b8585U && h_cos == 0x3fe4a649U);
    for (size_t i = 0; i < sizeof(large) / sizeof(*large); ++i) {
        CHECK(fabs(sin(large[i][0]) - large[i][1]) < 1e-15);
        CHECK(fabs(cos(large[i][0]) - large[i][2]) < 1e-15);
    }
    /* The nearest binary64 values to these multiples retain a nonzero residual. */
    CHECK(fabs(sin(M_PI) - 1.2246467991473532e-16) < 1e-30);
    CHECK(fabs(cos(M_PI_2) - 6.123233995736766e-17) < 1e-30);
    CHECK(fabs(sin(-M_PI) + 1.2246467991473532e-16) < 1e-30);
    CHECK(signbit(sinf(-0.0f)) && !signbit(sinf(0.0f)) && cosf(-0.0f) == 1.0f);
    CHECK(signbit(sin(-0.0)) && !signbit(sin(0.0)) && cos(-0.0) == 1.0);
    CHECK(isnan(sinf(INFINITY)) && isnan(cosf(-INFINITY)) && isnan(sinf(NAN)) && isnan(cosf(NAN)));
    CHECK(isnan(sin(INFINITY)) && isnan(cos(-INFINITY)) && isnan(atan2f(NAN, 1)));
    return 0;
}

static int clock_tests(unsigned char *arena) {
    static const uint64_t samples[] = {
        0, 1, 3, 5, 299, 300, UINT32_MAX, 1ULL << 32, (1ULL << 48) + 299, INT64_MAX
    };
    uint64_t u = 0;
    fb_libc_init(arena, 4096, &u, NULL);
    CHECK(CLOCKS_PER_SEC == 300 && fb_libc_heap_capacity() == 4096);
    for (size_t i = 0; i < sizeof(samples) / sizeof(*samples); ++i) {
        struct timespec mono, real;
        struct timeval tv;
        time_t now;
        u = samples[i];
        CHECK(clock() == (clock_t)u && fb_libc_time_units_300() == u);
        CHECK(clock_gettime(CLOCK_MONOTONIC, &mono) == 0);
        CHECK(clock_gettime(CLOCK_REALTIME, &real) == 0);
        CHECK(mono.tv_sec == (time_t)(u / 300) && real.tv_sec == mono.tv_sec + 1767225600LL);
        CHECK(real.tv_nsec == mono.tv_nsec && real.tv_nsec == (long)((u % 300) * 10000000 / 3));
        CHECK(time(&now) == real.tv_sec && now == real.tv_sec);
        CHECK(gettimeofday(&tv, NULL) == 0 && tv.tv_sec == now && tv.tv_usec == mono.tv_nsec / 1000);
    }
    fb_libc_set_clock(NULL);
    CHECK(clock() == 0 && time(NULL) == 1767225600LL);
    return 0;
}

int qualify(unsigned char *arena, unsigned iterations) {
    CHECK(((uintptr_t)arena & 15U) == 0U);
    RUN(memory_tests(iterations));
    RUN(small_heaps(arena));
    RUN(resize_tests(arena));
    RUN(size_classes(arena));
    RUN(random_tests(arena, iterations));
    RUN(math_tests());
    RUN(clock_tests(arena));
    return 0;
}
