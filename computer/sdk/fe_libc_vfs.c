/* Read-only FE files. Keep the length-prefixed path with the handle so a
 * cache fill needs only the offset and count written into the request. */
#include "fe_libc_vfs.h"
#include <errno.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PATH_BYTES 512U
#define CACHE_BYTES 65536U

typedef struct {
    fb_u8 req[12 + PATH_BYTES];
    fb_u32 req_len, size;
} vfs_file;

typedef struct {
    vfs_file file;
    FILE *stream;
    fb_u32 pos, start, valid;
    fb_u8 cache[CACHE_BYTES];
} vfs_reader;

static fe_host_h current_host;
static fe_vfs_alias_fn rom_alias;

void fe_vfs_set_alias_hook(fe_vfs_alias_fn hook) {
    rom_alias = hook;
}

static fe_status_t prepare(vfs_file *file, const char *path) {
    size_t n = path ? strnlen(path, PATH_BYTES + 1) : 0;
    if (!n || n > PATH_BYTES) return FE_ERR_INVALID;
    file->req_len = 12 + (fb_u32)n;
    fb_wr_u32(file->req + 8, (fb_u32)n);
    memcpy(file->req + 12, path, n);
    return FE_OK;
}

static fe_status_t file_stat(fe_host_h h, vfs_file *file) {
    fb_u8 size[4];
    fb_i32 rc = fe_sys(h, FE_SYS_VFS_STAT, file->req + 8, file->req_len - 8, size, 4);
    if (rc < 0) return rc;
    if (rc != 4) return FE_ERR_INVALID;
    file->size = fb_rd_u32(size);
    return FE_OK;
}

static fe_status_t read_exact(fe_host_h h, vfs_file *file, fb_u32 off, fb_u8 *dst, fb_u32 n) {
    fb_i32 rc;
    fb_wr_u32(file->req, off);
    fb_wr_u32(file->req + 4, n);
    rc = fe_sys(h, FE_SYS_VFS_READ, file->req, file->req_len, dst, n);
    if (rc < 0) return rc;
    return (fb_u32)rc == n ? FE_OK : FE_ERR_INVALID;
}

fe_status_t fe_vfs_map_or_read(fe_host_h h, const char *path, const fb_u8 **out_ptr,
                               fb_u32 *out_len, int *out_owned, fb_u32 max_bytes) {
    vfs_file file;
    fe_status_t rc;
    fb_u32 len = 0;
    const fb_u8 *alias;
    fb_u8 *data;
    fb_u32 off;
    if (!out_ptr || !out_len || !out_owned) return FE_ERR_INVALID;
    *out_ptr = NULL;
    *out_len = 0;
    *out_owned = 0;
    rc = prepare(&file, path);
    if (rc) return rc;
    alias = rom_alias ? rom_alias(h, path, &len) : NULL;
    if (alias) {
        if (len > max_bytes) return FE_ERR_OVERFLOW;
        *out_ptr = alias;
        *out_len = len;
        return FE_OK;
    }

    rc = file_stat(h, &file);
    if (rc) return rc;
    if (file.size > max_bytes) return FE_ERR_OVERFLOW;
    data = malloc(file.size ? file.size : 1);
    if (!data) return FE_ERR_NOMEM;
    for (off = 0; off < file.size;) {
        fb_u32 n = file.size - off;
        if (n > FE_MAX_RESPONSE) n = FE_MAX_RESPONSE;
        rc = read_exact(h, &file, off, data + off, n);
        if (rc) {
            free(data);
            return rc;
        }
        off += n;
    }
    *out_ptr = data;
    *out_len = file.size;
    *out_owned = 1;
    return FE_OK;
}

static int file_errno(fe_status_t rc) {
    switch (rc) {
    case FE_ERR_NOT_FOUND: return ENOENT;
    case FE_ERR_NOMEM: return ENOMEM;
    case FE_ERR_UNSUPPORTED: return ENOTSUP;
    case FE_ERR_OVERFLOW: return EOVERFLOW;
    case FE_ERR_INVALID: return EINVAL;
    default: return EIO;
    }
}

static size_t cached_read(void *ctx, void *dst, size_t n) {
    vfs_reader *r = ctx;
    size_t done = 0;
    while (done < n && r->pos < r->file.size) {
        fb_u32 offset;
        size_t take;
        if (r->pos < r->start || r->pos - r->start >= r->valid) {
            fb_u32 count;
            fe_status_t rc;
            r->start = r->pos & ~(CACHE_BYTES - 1U);
            r->valid = 0;
            count = r->file.size - r->start;
            if (count > CACHE_BYTES) count = CACHE_BYTES;
            rc = read_exact(current_host, &r->file, r->start, r->cache, count);
            if (rc) {
                r->stream->err = rc;
                errno = file_errno(rc);
                break;
            }
            r->valid = count;
        }
        offset = r->pos - r->start;
        take = r->valid - offset;
        if (take > n - done) take = n - done;
        memcpy((fb_u8 *)dst + done, r->cache + offset, take);
        r->pos += (fb_u32)take;
        done += take;
    }
    return done;
}

static size_t read_only(void *ctx, const void *src, size_t n) {
    vfs_reader *r = ctx;
    (void)src;
    (void)n;
    r->stream->err = 1;
    errno = EROFS;
    return 0;
}

static int file_seek(void *ctx, long off, int whence) {
    vfs_reader *r = ctx;
    fb_u32 base;
    switch (whence) {
    case SEEK_SET: base = 0; break;
    case SEEK_CUR: base = r->pos; break;
    case SEEK_END: base = r->file.size; break;
    default: errno = EINVAL; return -1;
    }
    if (off < -(long)base) {
        errno = EINVAL;
        return -1;
    }
    if (off > LONG_MAX - (long)base || (off > 0 && (unsigned long)off > UINT32_MAX - base)) {
        errno = EOVERFLOW;
        return -1;
    }
    r->pos = (fb_u32)((long)base + off);
    return 0;
}

static long file_tell(void *ctx) {
    return (long)((vfs_reader *)ctx)->pos;
}

static int file_close(void *ctx) {
    free(ctx);
    return 0;
}

static FILE *open_read_only(const char *path, const char *mode) {
    static const fb_file_ops_t ops = {
        cached_read, read_only, file_seek, file_tell, NULL, file_close
    };
    vfs_file file;
    fe_status_t rc;
    vfs_reader *r;
    memset(&file, 0, sizeof(file));
    if (!mode || (strcmp(mode, "r") && strcmp(mode, "rb"))) {
        errno = mode && strpbrk(mode, "wa+") ? EROFS : EINVAL;
        return NULL;
    }
    rc = prepare(&file, path);
    if (!rc) rc = file_stat(current_host, &file);
    if (rc) {
        errno = file_errno(rc);
        return NULL;
    }
    if (file.size > (fb_u32)LONG_MAX) {
        errno = EOVERFLOW;
        return NULL;
    }
    r = malloc(sizeof(*r));
    if (!r) return NULL;
    r->file = file;
    r->pos = r->start = r->valid = 0;
    r->stream = fb_file_open_custom(&ops, r);
    if (!r->stream) {
        free(r);
        return NULL;
    }
    return r->stream;
}

void fe_libc_vfs_init(fe_host_h h) {
    current_host = h;
    fb_libc_set_fopen_hook(open_read_only);
}
