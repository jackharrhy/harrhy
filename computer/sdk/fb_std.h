/*
 * fb_std.h - Freestanding Dependable C89 `.fstd` Standards Verifier & ABI Codegen
 *
 * Parses `data/standards/<std>.fstd` KV3 files, enforces:
 *   1. Strict acyclic layer DAG (`layer(dep) < layer(self)`) + status monotonicity.
 *   2. Scoped opcode uniqueness `(namespace, code)` + global disjointness.
 *   3. Directional GPIO pin uniqueness `(chip_class, dir, bit)` (0..31).
 *   4. Port uniqueness + dynamic `0xFE IDENT` law (forbids fixed `fb_w32` ports 0..6).
 *   5. Non-overlapping monotonic packet field geometry matching `wire_bytes`.
 *   6. Globally unique emitted ABI symbol names.
 *
 * Emits strict ISO C89 contract headers (`sdk/board/gen/fb_lN.h`) and committed `#![no_std]`
 * Rust `pub const` bindings (`core/crates/footbag-board/src/abi.rs`).
 */
#ifndef FB_STD_H
#define FB_STD_H

#include "fb_kv3.h"

#define FB_STD_MAX_DOCS     64U
#define FB_STD_MAX_SYMS     512U
#define FB_STD_MAX_OPCODES  256U
#define FB_STD_MAX_PINS     128U
#define FB_STD_MAX_PORTS    64U
#define FB_STD_MAX_DEPS     16U
#define FB_STD_MAX_EXPORTS  16U

typedef enum {
    FB_STD_STATUS_DRAFT = 0,
    FB_STD_STATUS_REVIEW = 1,
    FB_STD_STATUS_ACTIVE = 2,
    FB_STD_STATUS_FROZEN = 3,
    FB_STD_STATUS_DEPRECATED = 4
} fb_std_status_t;

typedef enum {
    FB_ABI_TY_U8 = 0,
    FB_ABI_TY_U16 = 1,
    FB_ABI_TY_U32 = 2,
    FB_ABI_TY_USIZE = 3
} fb_abi_ty_t;

typedef struct {
    fb_str_t name;
    fb_abi_ty_t ty;
    fb_u32 value;
    fb_u8 hex;
    fb_u8 hex_digits;
    fb_str_t doc;
    fb_u32 doc_idx;
} fb_std_sym_t;

typedef struct {
    fb_str_t ns;
    fb_u32 code;
    fb_str_t name;
    fb_str_t abi_symbol;
    fb_str_t doc;
    fb_u32 doc_idx;
} fb_std_opcode_t;

typedef struct {
    fb_str_t chip_class;
    fb_u32 bit;
    fb_u8 dir; /* 0=in, 1=out, 2=bidir */
    fb_u8 is_mask; /* 0=index, 1=mask */
    fb_str_t name;
    fb_str_t abi_symbol;
    fb_str_t doc;
    fb_u32 doc_idx;
} fb_std_pin_t;

typedef struct {
    fb_str_t chip_class;
    fb_u32 port;
    fb_u8 is_fixed;
    fb_str_t name;
    fb_str_t abi_symbol;
    fb_str_t doc;
    fb_u32 doc_idx;
} fb_std_port_t;

typedef struct {
    fb_str_t path;
    fb_str_t id;
    fb_str_t code;
    fb_str_t title;
    fb_str_t c_header;
    fb_u32 layer;
    fb_std_status_t status;
    fb_u32 revision;
    fb_u32 dep_count;
    fb_str_t deps[FB_STD_MAX_DEPS];
    fb_u32 export_count;
    fb_str_t exports[FB_STD_MAX_EXPORTS];
    const fb_kv_val_t *root;
} fb_std_doc_t;

typedef struct {
    fb_u32 doc_count;
    fb_std_doc_t docs[FB_STD_MAX_DOCS];
    fb_u32 sym_count;
    fb_std_sym_t syms[FB_STD_MAX_SYMS];
    fb_u32 opcode_count;
    fb_std_opcode_t opcodes[FB_STD_MAX_OPCODES];
    fb_u32 pin_count;
    fb_std_pin_t pins[FB_STD_MAX_PINS];
    fb_u32 port_count;
    fb_std_port_t ports[FB_STD_MAX_PORTS];
    char error[256];
} fb_std_registry_t;

typedef struct {
    const char *path;
    const char *src;
    fb_u32 src_len;
} fb_std_input_t;

/* Parse and verify a full set of `.fstd` inputs. Returns 1 on success, 0 on error. */
int fb_std_load_and_verify(
    const fb_std_input_t *inputs,
    fb_u32 input_count,
    fb_arena_t *arena,
    fb_std_registry_t *reg
);

/* Returns 1 if `reg->docs[doc_idx]` should emit a C89 header (`c_header` set & not draft/deprecated). */
int fb_std_doc_emits_abi(const fb_std_registry_t *reg, fb_u32 doc_idx);

/* Emit a strict ISO C89 contract header for `reg->docs[doc_idx]`. Returns 1 on success. */
int fb_std_emit_c89_header(const fb_std_registry_t *reg, fb_u32 doc_idx, fb_buf_t *out);

/* Emit the complete committed `#![no_std]` Rust `src/abi.rs` for all active/frozen docs. */
int fb_std_emit_rust_abi(const fb_std_registry_t *reg, fb_buf_t *out);

/* Opaque FFI-friendly helpers (zero mirrored struct layouts across C/Rust boundary). */
fb_u32 fb_std_registry_sizeof(void);
int fb_std_check_kv3(
    const char *src,
    fb_u32 src_len,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    char *err_buf,
    fb_u32 err_cap
);
int fb_std_load_and_verify_raw(
    const fb_std_input_t *inputs,
    fb_u32 input_count,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_std_registry_t *reg
);
const char *fb_std_error(const fb_std_registry_t *reg);
void fb_std_stats(const fb_std_registry_t *reg, fb_u32 out_stats[5]);
int fb_std_doc_header_path(const fb_std_registry_t *reg, fb_u32 idx, char *out, fb_u32 cap);
int fb_std_emit_c89_header_raw(
    const fb_std_registry_t *reg,
    fb_u32 idx,
    char *out,
    fb_u32 cap,
    fb_u32 *out_len
);
int fb_std_emit_rust_abi_raw(
    const fb_std_registry_t *reg,
    char *out,
    fb_u32 cap,
    fb_u32 *out_len
);

#endif /* FB_STD_H */
