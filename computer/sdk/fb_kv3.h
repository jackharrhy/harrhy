/*
 * fb_kv3.h - Freestanding Dependable C89 KV3 Parser & Formatter
 *
 * Parses KV3 documents (including 0x/0b integers, """multiline""" strings,
 * vec2/vec3/color/#RRGGBB[AA], typed asset refs `kind:"target"`, comments, and
 * root objects) into a caller-supplied `fb_arena_t` with zero malloc and zero libc.
 *
 * Compiles identically natively and on freestanding `FB-W32` (`wasm32-unknown-unknown`).
 */
#ifndef FB_KV3_H
#define FB_KV3_H

#include "fb_arena.h"

#define FB_KV3_MAX_DEPTH 64U

typedef enum {
    FB_KV_NULL = 0,
    FB_KV_BOOL = 1,
    FB_KV_INT = 2,
    FB_KV_FLOAT = 3,
    FB_KV_STRING = 4,
    FB_KV_ASSET_REF = 5,
    FB_KV_VEC2 = 6,
    FB_KV_VEC3 = 7,
    FB_KV_COLOR = 8,
    FB_KV_ARRAY = 9,
    FB_KV_OBJECT = 10
} fb_kv_kind_t;

typedef struct fb_kv_val fb_kv_val_t;
typedef struct fb_kv_item fb_kv_item_t;
typedef struct fb_kv_entry fb_kv_entry_t;

struct fb_kv_item {
    fb_kv_val_t *val;
    fb_kv_item_t *next;
    fb_u32 begin, end; /* Source span excluding separators and trivia. */
};

struct fb_kv_entry {
    fb_str_t key;
    fb_kv_val_t *val;
    fb_kv_entry_t *next;
    /* Half-open value span in the original text, excluding leading trivia. */
    fb_u32 begin, end;
};

struct fb_kv_val {
    fb_kv_kind_t kind;
    int bool_val;
    /* Lossless 32-bit unsigned + sign without C99 `long long` */
    fb_u32 int_mag;
    fb_u8 int_neg;
    fb_u8 int_is_hex;
    double float_val;
    fb_str_t str_val;
    fb_str_t ref_kind;
    double vec[4];
    fb_u32 count;
    fb_kv_item_t *arr_head;
    fb_kv_entry_t *obj_head;
};

typedef struct {
    fb_u32 line;
    fb_u32 col;
    char message[128];
} fb_kv_err_t;

/* Parse KV3 source text into `arena`. Returns root value or NULL on error. */
fb_kv_val_t *fb_kv3_parse(
    const char *src,
    fb_u32 src_len,
    fb_arena_t *arena,
    fb_kv_err_t *err_out
);

/* Arena bytes for this parse, -1 if short, -2 for invalid source. */
int fb_kv3_measure(const char *src, fb_u32 len, void *mem, fb_u32 capacity);

/* Object field lookup by C string key (returns NULL if not found or not an object). */
const fb_kv_val_t *fb_kv3_get(const fb_kv_val_t *obj, const char *key);

/* Convenience typed accessors (return 1 on success, 0 on missing/type mismatch). */
int fb_kv3_as_u32(const fb_kv_val_t *v, fb_u32 *out);
int fb_kv3_as_i32(const fb_kv_val_t *v, fb_i32 *out);
int fb_kv3_as_f64(const fb_kv_val_t *v, double *out);
int fb_kv3_as_bool(const fb_kv_val_t *v, int *out);
int fb_kv3_as_str(const fb_kv_val_t *v, fb_str_t *out);

/* Canonical formatter (preserves """multiline""" raw strings). Returns 1 on success. */
int fb_kv3_format(const fb_kv_val_t *val, fb_buf_t *out);

#endif /* FB_KV3_H */
