#ifndef FB_LIBC_STDLIB_H
#define FB_LIBC_STDLIB_H

#include <stddef.h>
#include <stdint.h>

#ifndef NULL
#define NULL ((void *)0)
#endif

#define EXIT_SUCCESS 0
#define EXIT_FAILURE 1
#define RAND_MAX     0x7fffffff

typedef struct { int quot; int rem; } div_t;
typedef struct { long quot; long rem; } ldiv_t;
#if (defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L) || defined(FB_LIBC_IMPL)
typedef struct { long long quot; long long rem; } lldiv_t;
#endif

void *malloc(size_t size);
void *calloc(size_t nmemb, size_t size);
void *realloc(void *ptr, size_t size);
void  free(void *ptr);
void *aligned_alloc(size_t alignment, size_t size);
#ifndef alloca
#define alloca(n) __builtin_alloca(n)
#endif

__attribute__((noreturn)) void abort(void);
__attribute__((noreturn)) void exit(int status);
__attribute__((noreturn)) void _Exit(int status);
int atexit(void (*func)(void));

int       abs(int j);
long      labs(long j);
div_t     div(int numer, int denom);
ldiv_t    ldiv(long numer, long denom);
#if (defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L) || defined(FB_LIBC_IMPL)
long long llabs(long long j);
lldiv_t   lldiv(long long numer, long long denom);
#endif

double             strtod(const char *nptr, char **endptr);
float              strtof(const char *nptr, char **endptr);
long               strtol(const char *nptr, char **endptr, int base);
unsigned long      strtoul(const char *nptr, char **endptr, int base);
int                atoi(const char *nptr);
long               atol(const char *nptr);
double             atof(const char *nptr);
#if (defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L) || defined(FB_LIBC_IMPL)
long long          strtoll(const char *nptr, char **endptr, int base);
unsigned long long strtoull(const char *nptr, char **endptr, int base);
long long          atoll(const char *nptr);
#endif

char *getenv(const char *name);
int   setenv(const char *name, const char *value, int overwrite);
int   unsetenv(const char *name);
int   system(const char *cmd);

int  rand(void);
void srand(unsigned int seed);

void qsort(void *base, size_t nmemb, size_t size, int (*compar)(const void *, const void *));
void *bsearch(const void *key, const void *base, size_t nmemb, size_t size,
              int (*compar)(const void *, const void *));

#endif /* FB_LIBC_STDLIB_H */
