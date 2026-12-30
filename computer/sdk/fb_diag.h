/*
 * fb_diag.h - Strict ISO C89 Standalone Technical Diagram Compiler (.fdiag -> FGS1)
 *
 * Compiles `data/diagrams/<id>.fdiag` (kinds: "wire", "block", "state") and embedded
 * `.fstd` diagram blocks (`packet_layout`, `layer_dag`) directly into canonical
 * `FGS1` quadratic-Bezier vector slabs via `sdk/fb_vec.h`.
 *
 * Rules:
 *   - Strict ISO C89 (`-std=c89 -pedantic -Wall -Wextra -Werror -Wcast-align -ffp-contract=off`).
 *   - Zero malloc, zero globals, caller-supplied 256 KiB `fb_arena_t`, fail closed on overflow.
 */
#ifndef FB_DIAG_H
#define FB_DIAG_H

#include "fb_kv3.h"
#include "fb_std.h"
#include "fb_vec.h"

#define FB_DIAG_MAX_ITEMS  64U
#define FB_DIAG_MAX_EDGES  128U
#define FB_DIAG_MAX_LAYERS 16U
#define FB_DIAG_MAX_PORTS  8U
#define FB_DIAG_MAX_LABEL  96U

/* Compile a standalone `.fdiag` KV3 source string into a validated FGS1 vector slab.
 * Returns 1 on success, 0 on error (writing a concise message into `err_buf` if provided). */
int fb_diag_compile_kv3(
    const char *src,
    fb_u32 src_len,
    fb_arena_t *arena,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len,
    char *err_buf,
    fb_u32 err_cap
);

/* Raw-arena FFI wrapper for Rust callers. */
int fb_diag_compile_kv3_raw(
    const char *src,
    fb_u32 src_len,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len,
    char *err_buf,
    fb_u32 err_cap
);

/* Embedded `.fstd` packet ruler helper drawn directly into an open `fb_vec_builder_t`. */
void fb_diag_emit_packet_box(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    const fb_kv_val_t *pkt
);

/* Embedded `.fstd` layer DAG helper drawn directly into an open `fb_vec_builder_t`. */
void fb_diag_emit_layer_dag_box(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    const fb_std_registry_t *reg,
    const char *title
);

#endif /* FB_DIAG_H */
