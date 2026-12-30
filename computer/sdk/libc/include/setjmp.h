#ifndef FB_LIBC_SETJMP_H
#define FB_LIBC_SETJMP_H

#include <stdint.h>

typedef uint32_t jmp_buf[4];

int setjmp(jmp_buf env);
__attribute__((noreturn)) void longjmp(jmp_buf env, int val);

#define _setjmp  setjmp
#define _longjmp longjmp

#endif /* FB_LIBC_SETJMP_H */
