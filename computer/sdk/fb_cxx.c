/* Satisfy libc++'s WASI preview1 references *inside* the cartridge.
 * No inherited environment, filesystem, timers or process handles. The
 * entry may supply fb_cxx_write to route stdout/stderr to its own surface. */
#include "fe_posix.h"

#define WASI(name) __imported_wasi_snapshot_preview1_##name
#define BADF 8
#define NOSYS 52
#define SPIPE 70

typedef struct { const fb_u8 *data; fb_u32 size; } span_t;

__attribute__((weak))
fb_i32 fb_cxx_write(fb_u32 fd, const fb_u8 *data, fb_u32 size) {
    (void)fd; (void)data; (void)size;
    return -1;
}

int WASI(fd_write)(fb_u32 fd, const span_t *vec, fb_u32 n, fb_u32 *done) {
    fb_u32 i;
    if (fd != 1 && fd != 2) return BADF;
    *done = 0;
    for (i = 0; i < n; ++i) {
        fb_i32 bytes = fb_cxx_write(fd, vec[i].data, vec[i].size);
        if (bytes < 0 || (fb_u32)bytes > vec[i].size)
            return *done ? 0 : BADF;
        *done += (fb_u32)bytes;
        if ((fb_u32)bytes < vec[i].size) break;
    }
    return 0;
}

int WASI(environ_sizes_get)(fb_u32 *count, fb_u32 *size) {
    *count = *size = 0;
    return 0;
}
int WASI(environ_get)(void *env, void *buf) {
    (void)env; (void)buf;
    return 0;
}
int WASI(fd_prestat_get)(int fd, void *out) {
    (void)fd; (void)out;
    return BADF;
}
int WASI(fd_prestat_dir_name)(int fd, void *buf, int size) {
    (void)fd; (void)buf; (void)size;
    return BADF;
}
int WASI(fd_fdstat_get)(int fd, void *out) {
    (void)fd; (void)out;
    return BADF;
}
int WASI(fd_read)(int fd, void *vec, int n, void *done) {
    (void)fd; (void)vec; (void)n; (void)done;
    return BADF;
}
int WASI(fd_close)(int fd) {
    (void)fd;
    return BADF;
}
__extension__ typedef __INT64_TYPE__ wasi_off;
int WASI(fd_seek)(int fd, wasi_off pos, int whence, void *out) {
    (void)pos; (void)whence; (void)out;
    return fd == 1 || fd == 2 ? SPIPE : BADF;
}
int WASI(poll_oneoff)(void *in, void *out, int count, void *done) {
    (void)in; (void)out; (void)count; (void)done;
    return NOSYS;
}
void WASI(proc_exit)(int code) {
    (void)code;
    __builtin_trap();
}
