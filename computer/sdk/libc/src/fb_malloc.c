/*
 * TLSF (Two-Level Segregated Fit) over a caller-owned span.
 *
 * Fixed SRAM uses only the supplied span. Growable Wasm extends the tail
 * on a bin miss. Successful growth never moves existing guest addresses.
 */
#include <fb_libc.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>

#define FB_TLSF_ALIGN      16U
#define FB_TLSF_HDR_BYTES  16U
#define FB_TLSF_MIN_BLOCK  16U
#define FB_TLSF_SL_BITS    4U
#define FB_TLSF_SL_COUNT   (1U << FB_TLSF_SL_BITS) /* 16 */
#define FB_TLSF_SMALL_MAX  256U                    /* 16 * 16 */
#ifdef FB_TLSF_GROWABLE
extern uint32_t fe_wasm_heap_end(uint32_t end);
#define FB_TLSF_FL_MAX     25U
#define FB_TLSF_LIMIT      0xffffffffU
#else
#define FB_TLSF_FL_MAX     24U
#define FB_TLSF_LIMIT      0x80000000U             /* 2 GiB arena, payload strictly smaller */
#endif

#define FB_BLK_FREE        1U
#define FB_BLK_SENTINEL    2U
#define FB_BLK_SIZE_MASK   (~(uint64_t)15U)

typedef struct fb_tlsf_blk {
    union {
        struct fb_tlsf_blk *prev_phys;
        uint64_t            padding;
    } phys;
    uint64_t            size_and_flags;
    /* Free list links occupy the first bytes of the payload. */
    struct fb_tlsf_blk *next_free;
    struct fb_tlsf_blk *prev_free;
} fb_tlsf_blk_t;

typedef char fb_tlsf_hdr_ok[(offsetof(fb_tlsf_blk_t, next_free) == FB_TLSF_HDR_BYTES) ? 1 : -1];
typedef char fb_tlsf_links_fit[(sizeof(fb_tlsf_blk_t) <= FB_TLSF_HDR_BYTES + FB_TLSF_MIN_BLOCK) ? 1 : -1];

typedef struct {
    uint8_t       *base;
    size_t         capacity;
    size_t         used_bytes;
    uint32_t       fl_bitmap;
    uint16_t       sl_bitmap[FB_TLSF_FL_MAX];
    fb_tlsf_blk_t *blocks[FB_TLSF_FL_MAX][FB_TLSF_SL_COUNT];
#ifdef FB_TLSF_GROWABLE
    fb_tlsf_blk_t *sentinel;
#endif
    int            initialized;
} fb_tlsf_t;

static fb_tlsf_t g_tlsf;

static uint32_t blk_size(const fb_tlsf_blk_t *b) {
    return (uint32_t)(b->size_and_flags & FB_BLK_SIZE_MASK);
}

static int blk_is_free(const fb_tlsf_blk_t *b) {
    return (b->size_and_flags & FB_BLK_FREE) != 0U;
}

static int blk_is_sentinel(const fb_tlsf_blk_t *b) {
    return (b->size_and_flags & FB_BLK_SENTINEL) != 0U;
}

static fb_tlsf_blk_t *blk_next_phys(fb_tlsf_blk_t *b) {
    return (fb_tlsf_blk_t *)((uint8_t *)b + FB_TLSF_HDR_BYTES + blk_size(b));
}

static void *blk_to_ptr(fb_tlsf_blk_t *b) {
    return (void *)((uint8_t *)b + FB_TLSF_HDR_BYTES);
}

static fb_tlsf_blk_t *ptr_to_blk(const void *p) {
    return (fb_tlsf_blk_t *)((uint8_t *)p - FB_TLSF_HDR_BYTES);
}

/* A zero result means failure. Bound the request before rounding or narrowing. */
static uint32_t request_size(size_t size) {
    if (!g_tlsf.initialized || size > FB_TLSF_LIMIT - FB_TLSF_ALIGN) return 0U;
    if (size < FB_TLSF_MIN_BLOCK) return FB_TLSF_MIN_BLOCK;
    return ((uint32_t)size + FB_TLSF_ALIGN - 1U) & ~(FB_TLSF_ALIGN - 1U);
}

/* Class zero is small. Each larger class covers one high bit. */
static void mapping_insert(uint32_t sz, uint32_t *fl_out, uint32_t *sl_out) {
    if (sz < FB_TLSF_SMALL_MAX) {
        *fl_out = 0U;
        *sl_out = sz >> 4U;
    } else {
        uint32_t msb = 31U - (uint32_t)__builtin_clz(sz);
        *fl_out = msb - 7U;
        *sl_out = (sz >> (msb - FB_TLSF_SL_BITS)) & (FB_TLSF_SL_COUNT - 1U);
    }
}

static void free_list_insert(fb_tlsf_blk_t *b) {
    uint32_t fl, sl;
    fb_tlsf_blk_t *head;
    mapping_insert(blk_size(b), &fl, &sl);
    head = g_tlsf.blocks[fl][sl];
    b->prev_free = (fb_tlsf_blk_t *)0;
    b->next_free = head;
    if (head != (fb_tlsf_blk_t *)0) {
        head->prev_free = b;
    }
    g_tlsf.blocks[fl][sl] = b;
    g_tlsf.fl_bitmap |= (1U << fl);
    g_tlsf.sl_bitmap[fl] |= (uint16_t)(1U << sl);
}

static void free_list_remove(fb_tlsf_blk_t *b) {
    uint32_t fl, sl;
    mapping_insert(blk_size(b), &fl, &sl);
    if (b->prev_free != (fb_tlsf_blk_t *)0) {
        b->prev_free->next_free = b->next_free;
    } else {
        g_tlsf.blocks[fl][sl] = b->next_free;
    }
    if (b->next_free != (fb_tlsf_blk_t *)0) {
        b->next_free->prev_free = b->prev_free;
    }
    if (g_tlsf.blocks[fl][sl] == (fb_tlsf_blk_t *)0) {
        g_tlsf.sl_bitmap[fl] &= (uint16_t)~(1U << sl);
        if (g_tlsf.sl_bitmap[fl] == 0U) {
            g_tlsf.fl_bitmap &= ~(1U << fl);
        }
    }
    b->prev_free = (fb_tlsf_blk_t *)0;
    b->next_free = (fb_tlsf_blk_t *)0;
}

static fb_tlsf_blk_t *search_suitable(uint32_t need) {
    uint32_t fl, sl;
    uint32_t sl_map;
    fb_tlsf_blk_t *head;
    mapping_insert(need, &fl, &sl);
    /* Try the containing bin first, even in the last class. Advance by
     * bitmap position to avoid rounding the byte count past the limit. */
    head = g_tlsf.blocks[fl][sl];
    if (head != NULL && blk_size(head) >= need) return head;
    sl_map = (uint32_t)g_tlsf.sl_bitmap[fl] & (~0U << (sl + 1U));
    if (sl_map == 0U) {
        uint32_t fl_map;
        if (fl + 1U >= FB_TLSF_FL_MAX) return NULL;
        fl_map = g_tlsf.fl_bitmap & (~0U << (fl + 1U));
        if (fl_map == 0U) return NULL;
        fl = (uint32_t)__builtin_ctz(fl_map);
        sl_map = (uint32_t)g_tlsf.sl_bitmap[fl];
        if (sl_map == 0U) return NULL;
    }
    sl = (uint32_t)__builtin_ctz(sl_map);
    return g_tlsf.blocks[fl][sl];
}

/* Both freed blocks and split tails must coalesce before entering a bin. */
static void release_block(fb_tlsf_blk_t *b) {
    fb_tlsf_blk_t *prev = b->phys.prev_phys;
    fb_tlsf_blk_t *next = blk_next_phys(b);
    uint32_t size = blk_size(b);
    if (!blk_is_sentinel(next) && blk_is_free(next)) {
        free_list_remove(next);
        size += FB_TLSF_HDR_BYTES + blk_size(next);
        next = blk_next_phys(next);
    }
    if (prev != NULL && blk_is_free(prev)) {
        free_list_remove(prev);
        size += FB_TLSF_HDR_BYTES + blk_size(prev);
        b = prev;
    }
    b->size_and_flags = size | FB_BLK_FREE;
    next->phys.prev_phys = b;
    free_list_insert(b);
}

static void split_and_trim(fb_tlsf_blk_t *b, uint32_t need) {
    uint32_t total = blk_size(b);
    fb_tlsf_blk_t *tail;
    if (total - need < FB_TLSF_HDR_BYTES + FB_TLSF_MIN_BLOCK) return;
    b->size_and_flags = need;
    tail = blk_next_phys(b);
    tail->phys.prev_phys = b;
    tail->size_and_flags = total - need - FB_TLSF_HDR_BYTES;
    release_block(tail);
}

#ifdef FB_TLSF_GROWABLE
/* All address arithmetic precedes the grow. On failure even the old
 * sentinel and free-list order remain unchanged. */
static fb_tlsf_blk_t *extend_tail(uint32_t need) {
    fb_tlsf_blk_t *tail = g_tlsf.sentinel;
    fb_tlsf_blk_t *prev = tail->phys.prev_phys;
    uint64_t required;
    uint32_t end, payload;
    if (blk_is_free(prev)) {
        if (blk_size(prev) >= need) return prev;
        tail = prev;
    }
    required = (uint64_t)(uintptr_t)tail + FB_TLSF_HDR_BYTES + need + sizeof(*tail);
    if (required > FB_TLSF_LIMIT) return NULL;
    end = fe_wasm_heap_end((uint32_t)required);
    if (end < required) return NULL;
    if (tail == prev) free_list_remove(tail);
    payload = end - (uintptr_t)tail - FB_TLSF_HDR_BYTES - sizeof(*tail);
    tail->size_and_flags = (payload & ~(FB_TLSF_ALIGN - 1U)) | FB_BLK_FREE;
    g_tlsf.sentinel = blk_next_phys(tail);
    g_tlsf.sentinel->phys.prev_phys = tail;
    g_tlsf.sentinel->size_and_flags = FB_BLK_SENTINEL;
    g_tlsf.capacity = end - (uintptr_t)g_tlsf.base;
    free_list_insert(tail);
    return tail;
}
#endif

void fb_libc_heap_reset(void) {
    uintptr_t raw = (uintptr_t)g_tlsf.base;
    size_t delta = (0U - raw) & (FB_TLSF_ALIGN - 1U);
    size_t overhead = delta + FB_TLSF_HDR_BYTES + sizeof(fb_tlsf_blk_t);
    size_t payload;
    fb_tlsf_blk_t *first;
    fb_tlsf_blk_t *sentinel;

    g_tlsf.fl_bitmap = 0U;
    g_tlsf.used_bytes = 0U;
    memset(g_tlsf.sl_bitmap, 0, sizeof(g_tlsf.sl_bitmap));
    memset(g_tlsf.blocks, 0, sizeof(g_tlsf.blocks));

    if (g_tlsf.base == NULL || g_tlsf.capacity < overhead + FB_TLSF_MIN_BLOCK ||
        g_tlsf.capacity > FB_TLSF_LIMIT || g_tlsf.capacity - 1U > UINTPTR_MAX - raw) {
        g_tlsf.initialized = 0;
        return;
    }

    payload = (g_tlsf.capacity - overhead) & ~(size_t)(FB_TLSF_ALIGN - 1U);
    first = (fb_tlsf_blk_t *)(g_tlsf.base + delta);
    first->phys.prev_phys = NULL;
    first->size_and_flags = payload | FB_BLK_FREE;

    sentinel = blk_next_phys(first);
    sentinel->phys.prev_phys = first;
    sentinel->size_and_flags = FB_BLK_SENTINEL;
#ifdef FB_TLSF_GROWABLE
    g_tlsf.sentinel = sentinel;
#endif

    free_list_insert(first);
    g_tlsf.initialized = 1;
}

void fb_libc_set_heap(void *heap_base, size_t heap_bytes) {
    g_tlsf.base = (uint8_t *)heap_base;
    g_tlsf.capacity = heap_bytes;
    fb_libc_heap_reset();
}

size_t fb_libc_heap_used(void) {
    return g_tlsf.used_bytes;
}

size_t fb_libc_heap_capacity(void) {
    return g_tlsf.capacity;
}

size_t fb_libc_malloc_usable_size(const void *ptr) {
    if (ptr == (const void *)0) return 0U;
    return (size_t)blk_size(ptr_to_blk(ptr));
}

void *malloc(size_t size) {
    uint32_t need = request_size(size);
    fb_tlsf_blk_t *b = need ? search_suitable(need) : NULL;
#ifdef FB_TLSF_GROWABLE
    if (need && !b) b = extend_tail(need);
#endif
    if (b == NULL || blk_size(b) < need) {
        errno = ENOMEM;
        return (void *)0;
    }
    free_list_remove(b);
    b->size_and_flags = blk_size(b);
    split_and_trim(b, need);
    g_tlsf.used_bytes += blk_size(b) + FB_TLSF_HDR_BYTES;
    return blk_to_ptr(b);
}

void *calloc(size_t nmemb, size_t size) {
    size_t total;
    void *p;
    if (nmemb != 0U && size > (size_t)-1 / nmemb) {
        errno = ENOMEM;
        return (void *)0;
    }
    total = nmemb * size;
    p = malloc(total);
    if (p != (void *)0 && total > 0U) {
        memset(p, 0, total);
    }
    return p;
}

void free(void *ptr) {
    fb_tlsf_blk_t *b;
    if (ptr == (void *)0 || !g_tlsf.initialized) return;
    b = ptr_to_blk(ptr);
    if (blk_is_free(b)) return;
    g_tlsf.used_bytes -= blk_size(b) + FB_TLSF_HDR_BYTES;
    release_block(b);
}

void *realloc(void *ptr, size_t size) {
    fb_tlsf_blk_t *b;
    fb_tlsf_blk_t *next;
    uint32_t old_sz;
    uint32_t need;
    void *np;

    if (ptr == (void *)0) return malloc(size);
    if (size == 0U) {
        free(ptr);
        return (void *)0;
    }
    need = request_size(size);
    if (need == 0U) {
        errno = ENOMEM;
        return (void *)0;
    }

    b = ptr_to_blk(ptr);
    old_sz = blk_size(b);
    if (need <= old_sz) {
        split_and_trim(b, need);
        g_tlsf.used_bytes -= old_sz - blk_size(b);
        return ptr;
    }

    next = blk_next_phys(b);
#ifdef FB_TLSF_GROWABLE
    if (next == g_tlsf.sentinel ||
        (blk_is_free(next) && blk_next_phys(next) == g_tlsf.sentinel)) {
        uint32_t extra = need - old_sz;
        if (extra > FB_TLSF_HDR_BYTES) extra -= FB_TLSF_HDR_BYTES;
        (void)extend_tail(extra);
    }
#endif
    if (!blk_is_sentinel(next) && blk_is_free(next)) {
        uint32_t combined = old_sz + FB_TLSF_HDR_BYTES + blk_size(next);
        if (combined >= need) {
            fb_tlsf_blk_t *after = blk_next_phys(next);
            free_list_remove(next);
            b->size_and_flags = combined;
            after->phys.prev_phys = b;
            split_and_trim(b, need);
            g_tlsf.used_bytes += blk_size(b) - old_sz;
            return ptr;
        }
    }

    np = malloc(size);
    if (np == (void *)0) return (void *)0;
    memcpy(np, ptr, old_sz);
    free(ptr);
    return np;
}

void *aligned_alloc(size_t alignment, size_t size) {
    if (alignment == 0U || alignment > FB_TLSF_ALIGN || (alignment & (alignment - 1U)) != 0U) {
        errno = EINVAL;
        return (void *)0;
    }
    return malloc(size);
}
