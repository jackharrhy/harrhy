#ifndef FB_LIBC_H
#define FB_LIBC_H

#include <stddef.h>
#include <stdint.h>

typedef void (*fb_console_write_fn)(const char *data, size_t len);

/* Initialize freestanding fb-libc with a caller-owned static SRAM heap,
 * optional 300-unit simulation clock, and optional stdout/stderr sink. */
void fb_libc_init(
    void *heap_base,
    size_t heap_bytes,
    const uint64_t *time_units_300,
    fb_console_write_fn con_write
);

/* Reset the TLSF SRAM allocator back to an empty slab (e.g. on soft/cold reset). */
void fb_libc_heap_reset(void);

size_t fb_libc_heap_used(void);
size_t fb_libc_heap_capacity(void);
size_t fb_libc_malloc_usable_size(const void *ptr);

/* Caller owns the counter. A detached clock reads zero. */
void fb_libc_set_clock(const uint64_t *time_units_300);
uint64_t fb_libc_time_units_300(void);

/* The shared Wasm runtime accepts a validated FGS1 clock only during
 * fe_cart_init. Save both words of fb_libc_time_units_300() on checkpoint. */
#ifdef __wasm__
int fe_wasm_restore_clock(uint64_t time_units_300);
#endif

/* Console sink hook. */
void fb_libc_set_console_write(fb_console_write_fn fn);
void fb_libc_console_write(const char *data, size_t len);

/* Optional pluggable FILE* backend (used by opt-in libfb_cuse.a; never built into core). */
struct fb_file;
typedef struct {
    size_t (*read)(void *ctx, void *dst, size_t n);
    size_t (*write)(void *ctx, const void *src, size_t n);
    int    (*seek)(void *ctx, long off, int whence);
    long   (*tell)(void *ctx);
    int    (*flush)(void *ctx);
    int    (*close)(void *ctx);
} fb_file_ops_t;

struct fb_file *fb_file_open_custom(const fb_file_ops_t *ops, void *ctx);

typedef struct fb_file *(*fb_fopen_hook_fn)(const char *path, const char *mode);
void fb_libc_set_fopen_hook(fb_fopen_hook_fn hook);

#endif /* FB_LIBC_H */
