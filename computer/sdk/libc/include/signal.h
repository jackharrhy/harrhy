#ifndef FB_LIBC_SIGNAL_H
#define FB_LIBC_SIGNAL_H

typedef int sig_atomic_t;
typedef void (*sighandler_t)(int);

#define SIGINT  2
#define SIGILL  4
#define SIGABRT 6
#define SIGFPE  8
#define SIGSEGV 11
#define SIGPIPE 13
#define SIGTERM 15

#define SIG_DFL ((sighandler_t)0)
#define SIG_IGN ((sighandler_t)1)
#define SIG_ERR ((sighandler_t)-1)

#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L
#define FB_SIGNAL_LOCAL static inline
#elif defined(__GNUC__) || defined(__clang__)
#define FB_SIGNAL_LOCAL static __attribute__((unused))
#else
#define FB_SIGNAL_LOCAL static
#endif

FB_SIGNAL_LOCAL sighandler_t signal(int sig, sighandler_t handler) {
    (void)sig;
    (void)handler;
    return SIG_DFL;
}

FB_SIGNAL_LOCAL int raise(int sig) {
    (void)sig;
    return -1;
}

#endif /* FB_LIBC_SIGNAL_H */
