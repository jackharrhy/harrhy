#ifndef FB_LIBC_STRINGS_H
#define FB_LIBC_STRINGS_H

#include <stddef.h>

int strcasecmp(const char *s1, const char *s2);
int strncasecmp(const char *s1, const char *s2, size_t n);
int ffs(int i);

#endif /* FB_LIBC_STRINGS_H */
