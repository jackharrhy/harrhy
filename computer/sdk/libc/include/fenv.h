#ifndef FB_LIBC_FENV_H
#define FB_LIBC_FENV_H

#define FE_TONEAREST  0
#define FE_DOWNWARD   1
#define FE_UPWARD     2
#define FE_TOWARDZERO 3

#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L
#define FB_FENV_LOCAL static inline
#elif defined(__GNUC__) || defined(__clang__)
#define FB_FENV_LOCAL static __attribute__((unused))
#else
#define FB_FENV_LOCAL static
#endif

FB_FENV_LOCAL int fegetround(void) { return FE_TONEAREST; }
FB_FENV_LOCAL int fesetround(int mode) { return mode == FE_TONEAREST ? 0 : -1; }

#endif /* FB_LIBC_FENV_H */
