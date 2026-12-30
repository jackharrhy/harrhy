#ifndef FB_LIBC_STDIO_H
#define FB_LIBC_STDIO_H

#include <stddef.h>
#include <stdarg.h>
#include <fb_libc.h>

#define EOF (-1)
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
#define BUFSIZ   512
#define FILENAME_MAX 256
#define _IONBF 0
#define _IOLBF 1
#define _IOFBF 2

typedef struct fb_file {
    int fd;
    int err;
    int eof;
    int unget_ch; /* -1 when empty */
    int kind;     /* 0=std, 1=fmemopen, 2=open_memstream, 3=custom */
    /* Memory stream fields */
    unsigned char *mem_buf;
    size_t mem_pos;
    size_t mem_len;
    size_t mem_cap;
    int mem_owned;
    int mem_writable;
    char **ms_ptr;
    size_t *ms_size;
    /* Custom vtable (opt-in libfb_cuse) */
    const fb_file_ops_t *ops;
    void *ctx;
} FILE;

extern FILE *stdin;
extern FILE *stdout;
extern FILE *stderr;

int vsnprintf(char *str, size_t size, const char *fmt, va_list ap);
int snprintf(char *str, size_t size, const char *fmt, ...);
int vsprintf(char *str, const char *fmt, va_list ap);
int sprintf(char *str, const char *fmt, ...);
int vfprintf(FILE *stream, const char *fmt, va_list ap);
int fprintf(FILE *stream, const char *fmt, ...);
int vprintf(const char *fmt, va_list ap);
int printf(const char *fmt, ...);

int vsscanf(const char *str, const char *fmt, va_list ap);
int sscanf(const char *str, const char *fmt, ...);
int vfscanf(FILE *stream, const char *fmt, va_list ap);
int fscanf(FILE *stream, const char *fmt, ...);

size_t fread(void *ptr, size_t size, size_t nmemb, FILE *stream);
size_t fwrite(const void *ptr, size_t size, size_t nmemb, FILE *stream);
int fputs(const char *s, FILE *stream);
int puts(const char *s);
int fputc(int c, FILE *stream);
int putc(int c, FILE *stream);
int putchar(int c);
int fgetc(FILE *stream);
int getc(FILE *stream);
int getchar(void);
int ungetc(int c, FILE *stream);
char *fgets(char *s, int size, FILE *stream);
int fflush(FILE *stream);
int feof(FILE *stream);
int ferror(FILE *stream);
void clearerr(FILE *stream);
void rewind(FILE *stream);

FILE *fopen(const char *path, const char *mode);
FILE *fdopen(int fd, const char *mode);
FILE *fmemopen(void *buf, size_t size, const char *mode);
FILE *open_memstream(char **ptr, size_t *sizeloc);
int fclose(FILE *stream);
int fseek(FILE *stream, long offset, int whence);
long ftell(FILE *stream);
int fileno(FILE *stream);
int remove(const char *path);
int rename(const char *oldpath, const char *newpath);
FILE *tmpfile(void);
int setvbuf(FILE *stream, char *buf, int mode, size_t size);
void perror(const char *s);

#endif /* FB_LIBC_STDIO_H */
