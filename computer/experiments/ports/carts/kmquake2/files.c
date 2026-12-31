/* File handles stay inside the cart. Only immutable FE reads cross the boundary. */
#include <stdio.h>
#include <stdlib.h>
#include <strings.h>
#include <string.h>
#include <stdint.h>
#include <errno.h>
#include <sys/stat.h>
#include "fe_posix.h"
#include "unix/glob.h"

typedef struct {
    const char *path;
    unsigned size;
} Entry;
static const Entry media[] = {
#include "files.inc"
};
#define COUNT(a) (sizeof(a) / sizeof *(a))
#define SAVE_LIMIT (8u << 20)
typedef struct {
    char path[256];
    unsigned char *data;
    unsigned size, cap;
} Save;
static Save saves[128];
static unsigned reserved;
typedef struct {
    const Entry *e;
    Save *s;
    unsigned pos;
} Open;
extern void Sys_Error(const char *, ...);

static const char *relative(const char *s) {
    while (*s == '/')
        ++s;
    if (!strncmp(s, "./", 2))
        s += 2;
    if (!strncmp(s, "profile/", 8))
        s += 8;
    return s;
}
static const Entry *lookup(const char *name) {
    unsigned a = 0, b = COUNT(media);
    while (a < b) {
        unsigned i = a + (b - a) / 2;
        int c = strcasecmp(name, media[i].path);
        if (!c)
            return &media[i];
        if (c > 0)
            a = i + 1;
        else
            b = i;
    }
    return NULL;
}
static Save *save(const char *name, int create) {
    Save *free_slot = NULL;
    if (!name[0] || strlen(name) >= 256 || strstr(name, ".."))
        return NULL;
    for (unsigned i = 0; i < COUNT(saves); i++) {
        if (!strcasecmp(name, saves[i].path))
            return &saves[i];
        if (!saves[i].path[0])
            free_slot = &saves[i];
    }
    if (!create || !free_slot)
        return NULL;
    strcpy(free_slot->path, name);
    return free_slot;
}
static ssize_t rd(void *handle, char *buf, size_t n) {
    Open *o = handle;
    unsigned size = o->s ? o->s->size : o->e->size;
    if (o->pos >= size)
        return 0;
    if (n > size - o->pos)
        n = size - o->pos;
    if (o->s)
        memcpy(buf, o->s->data + o->pos, n);
    else {
        unsigned char req[524];
        size_t len = 6 + strlen(o->e->path);
        if (len > 512)
            return -1;
        memcpy(req + 12, "carts/", 6);
        memcpy(req + 18, o->e->path, len - 6);
        fb_wr_u32(req + 8, len);
        for (unsigned got = 0; got < n;) {
            unsigned take = n - got;
            if (take > 4u << 20)
                take = 4u << 20;
            fb_wr_u32(req, o->pos + got);
            fb_wr_u32(req + 4, take);
            int status =
                fe_sys(0, FE_SYS_VFS_READ, req, 12 + len, (unsigned char *)buf + got, take);
            if (status != (int)take)
                Sys_Error("reading %s at %u length %u failed %d", o->e->path, o->pos + got, take,
                          status);
            got += take;
        }
    }
    o->pos += n;
    return n;
}
static ssize_t wr(void *handle, const char *buf, size_t n) {
    Open *o = handle;
    Save *s = o->s;
    if (!s || o->pos > SAVE_LIMIT || n > SAVE_LIMIT - o->pos)
        return -1;
    if (o->pos + n > s->cap) {
        unsigned cap = (o->pos + n + 4095) & ~4095u;
        if (cap - s->cap > SAVE_LIMIT - reserved)
            return -1;
        void *p = realloc(s->data, cap);
        if (!p)
            return -1;
        reserved += cap - s->cap;
        s->data = p;
        s->cap = cap;
    }
    if (o->pos > s->size)
        memset(s->data + s->size, 0, o->pos - s->size);
    memcpy(s->data + o->pos, buf, n);
    o->pos += n;
    if (o->pos > s->size)
        s->size = o->pos;
    return n;
}
static int seek_file(void *handle, off_t *offset, int how) {
    Open *o = handle;
    unsigned size = o->s ? o->s->size : o->e->size;
    off_t pos = how == SEEK_SET ? 0 : how == SEEK_END ? size : o->pos;
    if (*offset < -pos || *offset > INT32_MAX - pos)
        return -1;
    o->pos = (*offset += pos);
    return 0;
}
static int release(void *h) {
    free(h);
    return 0;
}
FILE *__wrap_fopen(const char *name, const char *mode) {
    const char *s = relative(name);
    int create = mode[0] == 'w' || mode[0] == 'a';
    Save *v = save(s, create);
    const Entry *e = lookup(s);
    if (!v && (!e || create)) {
        errno = ENOENT;
        return NULL;
    }
    Open *o = calloc(1, sizeof *o);
    if (!o)
        return NULL;
    o->s = v;
    o->e = e;
    if (v && mode[0] == 'w')
        v->size = 0;
    if (v && mode[0] == 'a')
        o->pos = v->size;
    FILE *fp = fopencookie(o, mode, (cookie_io_functions_t){rd, wr, seek_file, release});
    if (!fp)
        free(o);
    return fp;
}
int __wrap_mkdir(const char *p, mode_t m) {
    (void)p;
    (void)m;
    return 0;
}
int __wrap_remove(const char *n) {
    Save *s = save(relative(n), 0);
    if (!s)
        return -1;
    s->path[0] = 0;
    s->size = 0;
    return 0;
}
int __wrap_rename(const char *a, const char *b) {
    Save *s = save(relative(a), 0);
    const char *dst = relative(b);
    if (!s || strlen(dst) >= sizeof s->path)
        return -1;
    if (s != save(dst, 0)) {
        __wrap_remove(dst);
        strcpy(s->path, dst);
    }
    return 0;
}
int __wrap_stat(const char *p, struct stat *st) {
    const Entry *e = lookup(relative(p));
    Save *s = save(relative(p), 0);
    if (!s && !e)
        return -1;
    memset(st, 0, sizeof *st);
    st->st_mode = S_IFREG | 0444;
    st->st_size = s ? s->size : e->size;
    return 0;
}
static char pattern[320], found[320];
static unsigned next;
char *Sys_FindNext(unsigned must, unsigned skip) {
    (void)must;
    (void)skip;
    while (next < COUNT(media) + COUNT(saves)) {
        unsigned i = next++;
        const char *s = i < COUNT(media) ? media[i].path : saves[i - COUNT(media)].path;
        if (*s && glob_match(pattern, (char *)s)) {
            snprintf(found, sizeof found, "/%s", s);
            return found;
        }
    }
    return NULL;
}
char *Sys_FindFirst(char *s, unsigned must, unsigned skip) {
    snprintf(pattern, sizeof pattern, "%s", relative(s));
    next = 0;
    return Sys_FindNext(must, skip);
}
void Sys_FindClose(void) {
    next = COUNT(media) + COUNT(saves);
}
const char *Sys_ExeDir(void) {
    return "/";
}
const char *Sys_PrefDir(void) {
    return "/profile";
}
const char *Sys_DownloadDir(void) {
    return "/profile";
}
char *Sys_GetCurrentDirectory(void) {
    return "/";
}
void Sys_Mkdir(const char *d) {
    (void)d;
}
void Sys_Rmdir(const char *d) {
    (void)d;
}
