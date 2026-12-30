/* FGS1. All offsets are relative to the start of the slab.
 * Header: magic, version:u16, flags:u16, types, slots, byte_len, root_handle.
 * Types in id order: id, revision, stride, fields, followed by field records.
 * Field: stable id, tag:u16, arity:u16, offset, referenced type or zero.
 * Slots in index order: handle, type, row count, byte offset.
 * Slots pack the data in order. Handle zero is nullable except at the root.
 */
#ifndef FE_MARSHAL_H
#define FE_MARSHAL_H
#include "fe_posix.h"
#define FE_FGS_BYTES 1U
#define FE_FGS_U32 2U
#define FE_FGS_I32 3U
#define FE_FGS_F32 4U
#define FE_FGS_HANDLE 5U
#define FE_FGS_MAX 33554432U
#define FE_PLAN_MAX 4194304U

typedef struct { const fb_u8 *p; fb_u32 n; } fe_bytes_t;
typedef struct { fb_u8 *p; fb_u32 n; } fe_buffer_t;
fb_i32 fe_marshal_validate(fe_bytes_t slab);
fb_i32 fe_marshal_validate_bytes(const fb_u8 *p, fb_u32 n);
/* Output must be separate from the inputs. A null output measures the plan. */
fb_i32 fe_marshal_compile(fe_bytes_t src, fe_bytes_t layout, fe_buffer_t plan);
/* Plan at offset zero, then two disjoint slab spans. All failures precede writes. */
fb_i32 fe_marshal_exec(fe_buffer_t arena, fb_u32 plan_len, fb_u32 src_off, fb_u32 src_len,
                       fb_u32 dst_off, fb_u32 dst_len);
/* Build a single root array with numeric stable field ids. */
typedef struct { fb_u32 id, tag, arity, offset; } fe_field_t;
fb_i32 fe_marshal_array(fe_buffer_t out, fb_u32 stride, fb_u32 count,
                        const fe_field_t *fields, fb_u32 field_count);
#endif
