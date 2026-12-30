#ifndef FE_GPU_H
#define FE_GPU_H

/* Orthogonal GPU descriptor API (Slice 3 of fe-posix-review.md).
 * Included by fe_posix.h after core types and fe_gpu_range_t are declared. */

#define FE_RESOURCE_TEXTURE 1U
#define FE_RESOURCE_BUFFER  2U
#define FE_RESOURCE_MESH    3U

typedef struct fe_resource_destroy {
    fb_u32 kind; /* FE_RESOURCE_TEXTURE | BUFFER | MESH */
    fb_u32 id;
} fe_resource_destroy_t;

typedef struct fe_pass_color {
    fb_u32 image_id;       /* 0 = current pane */
    fb_u16 level;
    fb_u16 slice;
    fb_u8  load_op;        /* FE_TARGET_CLEAR | FE_TARGET_LOAD */
    fb_u8  store_op;       /* FE_STORE_* */
    fb_u16 resolve_level;
    fb_u16 resolve_slice;
    fb_u16 reserved;
    fb_u32 resolve_id;     /* 0 unless explicit MSAA resolve target */
    float  clear[4];
} fe_pass_color_t;

typedef struct fe_gpu_pass {
    fb_u32 width;
    fb_u32 height;
    fb_u32 draw_count;     /* 0 = open clip pass; >0 = exact mesh draws */
    fb_u8  samples;        /* 1 or 4 */
    fb_u8  depth_format;   /* 0 or FE_DEPTH_* */
    fb_u8  depth_load;     /* FE_TARGET_CLEAR | FE_TARGET_LOAD */
    fb_u8  color_count;    /* 0..8 */
    fb_u32 depth_image_id; /* 0 = transient; >0 = retained depth */
    fb_u16 depth_slice;
    fb_u16 reserved;
    float  clear_depth;
    fb_u8  clear_stencil;
    fb_u8  pad[3];
    const fe_pass_color_t *colors;
} fe_gpu_pass_t;

typedef struct fe_gpu_bind {
    fb_u32 program_id;
    fb_u16 samplers[2];
    fb_u32 inputs[2];
    float  args[4];
    fe_gpu_range_t arg_block;
} fe_gpu_bind_t;

typedef struct fe_gpu_dispatch {
    fe_gpu_bind_t bind;
    fb_u32 dst_id;
    fb_u32 groups[3];
    fb_u32 flags;
} fe_gpu_dispatch_t;

typedef struct fe_gpu_readback {
    fb_u32 tag;
    fb_u32 src_id; /* 0 = pure fence */
    fb_u16 level;
    fb_u16 z;
    fb_u32 offset_or_xy;
    fb_u32 width;
    fb_u32 height;
} fe_gpu_readback_t;

/* Unified resource release helper targeting texture, buffer, or mesh slots. */
fb_i32 fe_cmd_resource_destroy(fe_cmd_ring_t *r, const fe_resource_destroy_t *desc);

#endif /* FE_GPU_H */
