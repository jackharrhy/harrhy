#ifndef FE_LIBC_VFS_H
#define FE_LIBC_VFS_H

#include "fe_posix.h"

/* Bind stdio to the current guest call. Rebind when a native host token
 * changes. Wasm and FBA1 always use token zero. */
void fe_libc_vfs_init(fe_host_h h);

/* A board may lend an immutable ROM span for a matching virtual path.
 * Return NULL to fall back to STAT/READ. Register NULL to detach. */
typedef const fb_u8 *(*fe_vfs_alias_fn)(fe_host_h h, const char *path, fb_u32 *len);
void fe_vfs_set_alias_hook(fe_vfs_alias_fn hook);

/* FE_OK returns a borrowed span or a malloc allocation (out_owned = 1).
 * On failure all outputs are empty and negative host statuses are preserved. */
fe_status_t fe_vfs_map_or_read(fe_host_h h, const char *path, const fb_u8 **out_ptr,
                               fb_u32 *out_len, int *out_owned, fb_u32 max_bytes);

#endif
