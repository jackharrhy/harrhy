/* No WASI imports or preopened descriptors. Stdio uses guest cookie streams. */
#include <wasi/api.h>

__wasi_errno_t __wasi_fd_close(__wasi_fd_t fd) {
    return __WASI_ERRNO_BADF;
}
__wasi_errno_t __wasi_fd_fdstat_get(__wasi_fd_t fd, __wasi_fdstat_t *out) {
    return __WASI_ERRNO_BADF;
}
__wasi_errno_t __wasi_fd_prestat_get(__wasi_fd_t fd, __wasi_prestat_t *out) {
    return __WASI_ERRNO_BADF;
}
__wasi_errno_t __wasi_fd_prestat_dir_name(__wasi_fd_t fd, uint8_t *p, size_t n) {
    return __WASI_ERRNO_BADF;
}
__wasi_errno_t __wasi_fd_seek(__wasi_fd_t fd, __wasi_filedelta_t d, __wasi_whence_t w,
                              __wasi_filesize_t *p) {
    return __WASI_ERRNO_BADF;
}
__wasi_errno_t __wasi_fd_write(__wasi_fd_t fd, const __wasi_ciovec_t *v, size_t n, size_t *out) {
    return __WASI_ERRNO_BADF;
}
__wasi_errno_t __wasi_poll_oneoff(const __wasi_subscription_t *in, __wasi_event_t *ev, size_t n,
                                  size_t *k) {
    return __WASI_ERRNO_NOSYS;
}
_Noreturn void __wasi_proc_exit(__wasi_exitcode_t code) {
    __builtin_trap();
}
