/* Link with --export-memory. Layer 0 uses -DFE_WASM_NO_LIBC and needs
 * only the C89 wire codec. Layer 1 also links the scalar core archive. */
#include "fe_posix.h"
#ifndef FE_WASM_NO_LIBC
#include <fb_libc.h>
static uint64_t g_time_units_300;
static int initializing;

/* Guest-local helper, never a host export. */
int fe_wasm_restore_clock(uint64_t time_units_300) {
    if (!initializing) return FE_ERR_INVALID;
    g_time_units_300 = time_units_300;
    return FE_OK;
}
#endif

#define EXPORT(name) __attribute__((export_name(#name)))
#ifdef FE_WASM_GROWABLE
static fb_u8 guest_tx[FE_WASM_TX_CAP] __attribute__((aligned(16)));
static fb_u32 g_ram_limit;
EXPORT(fe_wasm_growable)
fb_u32 fe_wasm_growable(void) { return 1U; }

/* Request only reachable pages. A speculative larger grow must never
 * turn an affordable exact grow into an allocation failure. */
int fe_wasm_grow_to(fb_u32 end) {
    fb_u32 have, need, extra, want;
    if (end > g_ram_limit) return 0;
    have = __builtin_wasm_memory_size(0);
    need = end ? 1U + ((end - 1U) >> 16) : 0U;
    if (need <= have) return 1;
    extra = need - have;
    want = have / 4U;
    if (want > extra && want <= (g_ram_limit >> 16) - have &&
        __builtin_wasm_memory_grow(0, want) != (fb_u32)-1) return 1;
    return __builtin_wasm_memory_grow(0, extra) != (fb_u32)-1;
}

#ifndef FE_WASM_NO_LIBC
/* Only TLSF owns the tail in a libc cart. Return the actual end after a
 * successful grow so the allocator can reuse any speculative pages. */
fb_u32 fe_wasm_heap_end(fb_u32 end) {
    if (!fe_wasm_grow_to(end)) return 0;
    return __builtin_wasm_memory_size(0) << 16;
}
#elif !defined(FE_WASM_CXX)
/* One caller-owned arena beyond the linked image. Repeated requests grow
 * the same range. The runtime owns the memory instruction and the grant. */
void *fe_wasm_arena(fb_u32 bytes) {
    extern fb_u8 __heap_base;
    fb_u32 base = (fb_u32)&__heap_base;
    if (bytes > 0xffffffffU - base || !fe_wasm_grow_to(base + bytes))
        return (void *)0;
    return &__heap_base;
}
#endif
#else
extern fb_u8 __heap_base;
#endif
#if defined(FE_WASM_RX_CAP) && (FE_WASM_RX_CAP > 0)
#define FE_WASM_IN_CAP (FE_RX_HEADER_BYTES + (fb_u32)(FE_WASM_RX_CAP))
static fb_u8 input[FE_WASM_IN_CAP] __attribute__((aligned(16)));
#else
#define FE_WASM_IN_CAP FE_TICK_BYTES
static fb_u8 input[FE_TICK_BYTES];
#endif
static fb_u8 *g_cmd_ptr;
static fb_u32 g_cmd_cap;

EXPORT(fe_wasm_configure)
fe_status_t fe_wasm_configure(fb_u32 ram_bytes, fb_u32 max_tx_bytes) {
#ifdef FE_WASM_GROWABLE
    fb_u32 base = (fb_u32)guest_tx;
#else
    fb_u32 base = (fb_u32)&__heap_base;
#endif
    fb_u32 aligned_tx;
    if (g_cmd_ptr) return FE_ERR_INVALID;
    if (!ram_bytes || !max_tx_bytes ||
#ifdef FE_WASM_GROWABLE
        max_tx_bytes > sizeof(guest_tx) ||
#else
        ((ram_bytes - 1U) >> 16) >= __builtin_wasm_memory_size(0) ||
#endif
        base > 0xfffffff0U || max_tx_bytes > 0xfffffff0U)
        return FE_ERR_NOMEM;
    base = (base + 15U) & ~15U;
    aligned_tx = (max_tx_bytes + 15U) & ~15U;
    if (base > ram_bytes || aligned_tx > ram_bytes - base) return FE_ERR_NOMEM;
#ifdef FE_WASM_GROWABLE
    if (((base + aligned_tx - 1U) >> 16) >= __builtin_wasm_memory_size(0)) return FE_ERR_NOMEM;
    g_ram_limit = ram_bytes;
#endif
#ifndef FE_WASM_NO_LIBC
    {
#ifdef FE_WASM_GROWABLE
        extern fb_u8 __heap_base;
        fb_u32 heap = (fb_u32)&__heap_base;
        fb_u32 end, bytes;
        if (heap > ram_bytes || ram_bytes - heap < 56U) return FE_ERR_NOMEM;
        end = fe_wasm_heap_end(heap + 56U);
        if (!end || end > ram_bytes) return FE_ERR_NOMEM;
        bytes = end - heap;
#else
        fb_u32 heap = base + aligned_tx;
        fb_u32 bytes = ram_bytes - heap;
        /* Wasm32 TLSF needs a 16-byte header, 16-byte payload and 24-byte sentinel. */
        if (bytes < 56U || bytes > 0x80000000U) return FE_ERR_NOMEM;
#endif
        g_time_units_300 = 0;
        fb_libc_init((void *)heap, bytes, &g_time_units_300, 0);
    }
#endif
    g_cmd_ptr = (fb_u8 *)base;
    g_cmd_cap = max_tx_bytes;
    return FE_OK;
}

EXPORT(fe_wasm_tick_in_ptr)
fb_u32 fe_wasm_tick_in_ptr(void) { return (fb_u32)input; }

#if defined(FE_WASM_RX_CAP) && (FE_WASM_RX_CAP > 0)
EXPORT(fe_wasm_tick_in_cap)
fb_u32 fe_wasm_tick_in_cap(void) { return FE_WASM_IN_CAP; }
#endif

EXPORT(fe_wasm_cmd_buf_ptr)
fb_u32 fe_wasm_cmd_buf_ptr(void) { return (fb_u32)g_cmd_ptr; }

EXPORT(fe_wasm_cmd_buf_cap)
fb_u32 fe_wasm_cmd_buf_cap(void) { return g_cmd_cap; }

EXPORT(fe_wasm_init)
fe_status_t fe_wasm_init(void) {
    fe_status_t rc;
    if (!g_cmd_ptr) return FE_ERR_INVALID;
#ifndef FE_WASM_NO_LIBC
    initializing = 1;
#endif
#ifdef FE_WASM_CXX
    /* A reactor initializes once, under guest fuel, after memory setup. */
    {
        extern void __wasm_call_ctors(void);
        __wasm_call_ctors();
    }
#endif
    rc = fe_cart_init(0);
#ifndef FE_WASM_NO_LIBC
    initializing = 0;
#endif
    return rc;
}

EXPORT(fe_wasm_tick)
fb_i32 fe_wasm_tick(fb_u32 tick) {
    fe_tick_in_t in;
    fb_u32 in_len = FE_TICK_BYTES;
    if (!g_cmd_ptr || fe_tick_decode(input, FE_TICK_BYTES, &in) || in.tick != tick)
        return FE_ERR_INVALID;
#if defined(FE_WASM_RX_CAP) && (FE_WASM_RX_CAP > 0)
    {
        fb_u32 rx_bytes = fb_rd_u32(input + FE_TICK_BYTES);
        if (rx_bytes > (fb_u32)(FE_WASM_RX_CAP) || (rx_bytes & 15U) != 0U)
            return FE_ERR_INVALID;
        in_len = FE_RX_HEADER_BYTES + rx_bytes;
    }
#endif
#ifndef FE_WASM_NO_LIBC
    /* The wire time is a wrapping low word. Only validated deltas advance
     * the guest clock, even when the first submitted tick is nonzero. */
    if (in.dt_units_300 > UINT64_MAX - g_time_units_300) return FE_ERR_OVERFLOW;
    g_time_units_300 += in.dt_units_300;
#endif
    return fe_cart_tick(0, input, in_len, g_cmd_ptr, g_cmd_cap);
}

__attribute__((weak)) fb_i32 fe_cart_checkpoint(fb_u8 *out, fb_u32 cap) {
    (void)out;
    (void)cap;
    return FE_ERR_UNSUPPORTED;
}

EXPORT(fe_wasm_checkpoint)
fb_i32 fe_wasm_checkpoint(void) {
    return g_cmd_ptr ? fe_cart_checkpoint(g_cmd_ptr, g_cmd_cap) : FE_ERR_INVALID;
}
