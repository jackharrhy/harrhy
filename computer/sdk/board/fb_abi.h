/*
 * fb_abi.h - Canonical Computer Hardware & FB-W32 FBA1 Calling Convention (Strict ISO C89)
 *
 * Thin umbrella header including @generated layer definitions from `data/standards/`
 * (`footbag spec sync` -> `sdk/board/gen/fb_l*.h` + `core/crates/footbag-board/src/abi.rs`).
 *
 * Rules (Dependable C89):
 *   - Must compile cleanly under `-std=c89 -pedantic -Wall -Wextra -Werror`.
 *   - Zero libc / WASI headers, zero C99/C11 keywords, zero struct padding on the wire.
 *   - All multi-byte wire fields are packed little-endian and accessed via explicit byte copies.
 */
#ifndef FB_ABI_H
#define FB_ABI_H

/* --- Exact-Width Integer Types (Zero <stdint.h> Dependency) --- */
#ifndef FB_TYPES_DEFINED
#define FB_TYPES_DEFINED
typedef unsigned char  fb_u8;
typedef signed char    fb_i8;
typedef unsigned short fb_u16;
typedef signed short   fb_i16;
typedef unsigned int   fb_u32;
typedef signed int     fb_i32;

typedef char fb_assert_u8_size[(sizeof(fb_u8) == 1) ? 1 : -1];
typedef char fb_assert_i8_size[(sizeof(fb_i8) == 1) ? 1 : -1];
typedef char fb_assert_u16_size[(sizeof(fb_u16) == 2) ? 1 : -1];
typedef char fb_assert_i16_size[(sizeof(fb_i16) == 2) ? 1 : -1];
typedef char fb_assert_u32_size[(sizeof(fb_u32) == 4) ? 1 : -1];
typedef char fb_assert_i32_size[(sizeof(fb_i32) == 4) ? 1 : -1];
#endif

/* --- @generated Layered Contract Headers (from data/standards/<std>.fstd) --- */
#include "gen/fb_l0_core.h"
#include "gen/fb_l1_bus.h"
#include "gen/fb_l2_periph.h"
#include "gen/fb_l2_flash.h"
#include "gen/fb_l3_jtag.h"
#include "gen/fb_l4_plot.h"
#include "gen/fb_l4_wire.h"

/* --- Canonical 64-Byte Cache-Line FBA1 Silicon Descriptor (FB-STD-000) --- */
typedef struct {
    fb_u32 magic;       /* +0:  0x31414246U ("FBA1" little-endian) */
    fb_u16 abi_version; /* +4:  FB_ABI_VERSION (1U) */
    fb_u16 desc_bytes;  /* +6:  FB_ABI_DESC_BYTES (64U) */
    fb_u32 flags;       /* +8:  FB_ABI_FLAG_* bitfield */
    fb_u32 tx_ptr;      /* +12: 4-byte aligned linear SRAM offset of TX mailbox/ring */
    fb_u32 tx_cap;      /* +16: TX total byte capacity (header + data) */
    fb_u32 rx_ptr;      /* +20: 4-byte aligned linear SRAM offset of RX mailbox/ring */
    fb_u32 rx_cap;      /* +24: RX total byte capacity (header + data) */
    fb_u32 pin_in_ptr;  /* +28: 4-byte aligned linear SRAM offset of fb_u32 PIN_IN */
    fb_u32 pin_out_ptr; /* +32: 4-byte aligned linear SRAM offset of fb_u32 PIN_OUT */
    fb_u32 memmap_ptr;  /* +36: Optional fb_mem_region_t[] SRAM offset (0 = none) */
    fb_u32 tick_hz;     /* +40: Nominal clock rate in Hz (0 or 60 = FB_TICK_HZ) */
    fb_u32 reserved[5]; /* +44..64: MUST be 0 in FBA1 (validated by host) */
} fb_abi_desc_t;

typedef char fb_assert_abi_desc_size[(sizeof(fb_abi_desc_t) == 64) ? 1 : -1];

/* --- Optional Named Memory Map Descriptor (RFD 0007 Sec. 5.2) --- */
typedef struct {
    char   name[16];
    fb_u32 addr;
    fb_u32 size;
    fb_u32 flags;
} fb_mem_region_t;

typedef char fb_assert_mem_region_size[(sizeof(fb_mem_region_t) == 28) ? 1 : -1];

/* --- FB-W32 Wasm32 FBA1 C-ABI Export Contract (Zero Host Imports) --- */
#if defined(__wasm__)
#define FB_EXPORT __attribute__((visibility("default")))
#else
#define FB_EXPORT
#endif

FB_EXPORT const fb_abi_desc_t *fb_abi_desc_ptr(void);
FB_EXPORT void                 init(void);
FB_EXPORT void                 tick(fb_u32 frame);

#endif /* FB_ABI_H */
