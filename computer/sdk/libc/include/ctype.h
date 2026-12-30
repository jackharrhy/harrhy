#ifndef FB_LIBC_CTYPE_H
#define FB_LIBC_CTYPE_H

#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L
#define FB_CTYPE_LOCAL static inline
#elif defined(__GNUC__) || defined(__clang__)
#define FB_CTYPE_LOCAL static __attribute__((unused))
#else
#define FB_CTYPE_LOCAL static
#endif

FB_CTYPE_LOCAL int isdigit(int c)  { return c >= '0' && c <= '9'; }
FB_CTYPE_LOCAL int isxdigit(int c) { return isdigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }
FB_CTYPE_LOCAL int isupper(int c)  { return c >= 'A' && c <= 'Z'; }
FB_CTYPE_LOCAL int islower(int c)  { return c >= 'a' && c <= 'z'; }
FB_CTYPE_LOCAL int isalpha(int c)  { return islower(c) || isupper(c); }
FB_CTYPE_LOCAL int isalnum(int c)  { return isalpha(c) || isdigit(c); }
FB_CTYPE_LOCAL int isblank(int c)  { return c == ' ' || c == '\t'; }
FB_CTYPE_LOCAL int isspace(int c)  { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\v' || c == '\f'; }
FB_CTYPE_LOCAL int isprint(int c)  { return c >= 32 && c <= 126; }
FB_CTYPE_LOCAL int isgraph(int c)  { return c >= 33 && c <= 126; }
FB_CTYPE_LOCAL int iscntrl(int c)  { return (c >= 0 && c < 32) || c == 127; }
FB_CTYPE_LOCAL int ispunct(int c)  { return isgraph(c) && !isalnum(c); }
FB_CTYPE_LOCAL int isascii(int c)  { return (c & ~0x7F) == 0; }
FB_CTYPE_LOCAL int tolower(int c)  { return isupper(c) ? (c + 32) : c; }
FB_CTYPE_LOCAL int toupper(int c)  { return islower(c) ? (c - 32) : c; }

#endif /* FB_LIBC_CTYPE_H */
