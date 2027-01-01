/* FE-POSIX. Local structs are never wire images. All lengths are bytes. */
#ifndef FE_POSIX_H
#define FE_POSIX_H

#include "fb_bytes.h"

#define FE_POSIX_ABI_V0 0U
#define FE_POSIX_ABI_VERSION 1U
#define FE_TIME_UNITS_PER_SEC 300U
#define FE_TIME_STEP_100HZ 3U
#define FE_TIME_STEP_60HZ 5U
#define FE_TIME_STEP_30HZ 10U

#define FE_MAX_TEX_UPLOAD_BYTES 2147483608U
#define FE_MAX_DYNAMIC_TRIS_BYTES 262144U
#define FE_CMD_HEADER_BYTES 8U

typedef fb_i32 fe_status_t;
#define FE_OK 0
#define FE_ERR_INVALID (-1)
#define FE_ERR_NOMEM (-2)
#define FE_ERR_NOT_FOUND (-3)
#define FE_ERR_UNSUPPORTED (-4)
#define FE_ERR_OVERFLOW (-5)
#define FE_ERR_AGAIN (-6)
/* The frame adapter carries these command diagnostics as negative tick results.
 * The individual writer still returns FE_ERR_INVALID. */
#define FE_RING_INVALID 1000U
#define FE_RING_PULL_FLAGS 1001U
#define FE_RING_PULL_RANGE 1002U
#define FE_RING_BUFFER_RANGE 1003U
#define FE_RING_PULL_BLEND 1004U

/* 32-bit generational slab handle (`index:16 | gen:16`, 0 = invalid). */
typedef fb_u32 fe_alloc_id_t;
#define FE_ALLOC_INVALID 0U
#define FE_ALLOC_MAKE(idx, gen) ((((fb_u32)(gen) & 0xFFFFU) << 16) | ((fb_u32)(idx) & 0xFFFFU))
#define FE_ALLOC_INDEX(id) ((fb_u32)(id) & 0xFFFFU)
#define FE_ALLOC_GEN(id) (((fb_u32)(id) >> 16) & 0xFFFFU)

typedef struct {
    float pos[3];
    float normal[3];
    float uv[2];
    fb_u32 color_rgba8;
} fe_vtx_t;

typedef char fe_assert_vtx[(sizeof(fe_vtx_t) == 36) ? 1 : -1];

typedef struct {
    float v0[3];
    float v1[3];
    float v2[3];
    fb_u32 surface_flags;
    fb_u32 entity_id;
} fe_world_tri_t;

typedef char fe_assert_world_tri[(sizeof(fe_world_tri_t) == 44) ? 1 : -1];

/* CommandFrame-aligned button mask (matches reference/godot/engine/sim/command_frame.gd). */
#define FE_BTN_JUMP      1U
#define FE_BTN_CROUCH    2U
#define FE_BTN_PRIMARY   4U
#define FE_BTN_SECONDARY 8U
#define FE_BTN_ALT_1     16U
#define FE_BTN_ALT_2     32U
#define FE_BTN_SPRINT    64U
#define FE_BTN_INTERACT  128U

typedef struct {
    fb_u32 tick;
    fb_u32 time_units_300;
    fb_u32 dt_units_300;
    float dt_sec;
    float move_forward;
    float move_right;
    float look_yaw;
    float look_pitch;
    fb_u32 buttons;
    fb_u32 buttons_pressed;
    fb_u32 buttons_released;
    fb_u32 key_mods;
} fe_tick_in_t;

/* Standard is the default. Lab requires explicit selection by the host.
 * Batch count must fit the byte addressing of 48-byte rows plus prefix.
 * Inline rows also consume TX. Retained draws only send a descriptor.
 * The decoded charge is the padded wire size plus 256 bytes per command. */
#define FE_MAX_FRAME_INSTANCES 65536U
#define FE_MAX_INSTANCES_PER_BATCH 89478484U
/* Signed tick returns, aligned records, u32 decode accounting and packed u16 coordinates. */
#define FE_LAB_MAX_TX 2147483632U
#define FE_LAB_MAX_COMMANDS 16777215U
/* Maximum count expressible by the lab command count times batch width.
 * No host allocates this many rows. Each descriptor has its own backing. */
#define FE_LAB_MAX_FRAME_INSTANCES 1073741824U
#define FE_LAB_MAX_DECODED 4294967295U
/* DRAW_INSTANCES payload flags. Zero selects nearest / clamp-to-edge.
 * Both axes use the same address mode. Envelope flags remain zero. */
#define FE_DRAW_LINEAR 1U
#define FE_DRAW_REPEAT 2U
#define FE_DRAW_SAMPLER_MASK 3U
/* Straight-alpha meshes read the linear target, never write depth.
 * ALWAYS skips the depth test and is valid only with a blend operation. */
#define FE_DRAW_OVER 4U
#define FE_DRAW_ADD 8U
#define FE_DRAW_BLEND_MASK 12U
#define FE_DRAW_ALWAYS 16U
#define FE_DRAW_WRITE_DEPTH 32U
/* All meshes in a pane share one sample count and resolve. */
#define FE_DRAW_SAMPLE4 64U
/* Pixel-centre shading with SAMPLE4. Required for fixed scene pipelines. */
#define FE_DRAW_PIXEL_CENTER 128U
/* Bits 8..15 select an admitted raster program. Zero is the base mesh. */
#define FE_DRAW_PROGRAM_1 256U
/* Interpret the texture operand as a one-based borrowed input handle.
 * Resolve its name at mount time. Local texture IDs never alias inputs. */
#define FE_DRAW_INPUT 65536U
/* Convert fragment alpha to MSAA coverage when samples > 1. Ignored at 1x. */
#define FE_DRAW_ALPHA_TO_COVERAGE 131072U
#define FE_DRAW_FLAGS_MASK 197119U
#define FE_DRAW_BATCH_HEADER_BYTES 24U
#define FE_DRAW_BATCH_PREFIX_BYTES 32U
#define FE_DRAW_INSTANCE_BYTES 48U
#define FE_MAX_LIVE_INSTANCE_BYTES 3145728U
#define FE_LAB_MAX_LIVE_INSTANCE_BYTES 4294966272U
#define FE_MAX_INSTANCE_BUFFERS 256U
#define FE_MAX_TEXTURE_EDGE 65535U
#define FE_MAX_SURFACE_EDGE 65535U
#define FE_MAX_SURFACES 65535U
#define FE_MAX_MESH_BYTES 2147483608U
/* FE_PREFER_HOST_KIB in bytes. The validator enforces the provider's offer. */
#define FE_MAX_LIVE_ASSET_BYTES 4294966272U
/* Largest whole KiB expressible by the FBM1 byte conversion. A preference,
 * never a physical reservation. The host negotiates the actual ceiling. */
#define FE_PREFER_HOST_KIB 4194303U
#define FE_MAX_PCM_FRAMES 4096U
#define FE_PALETTE_BYTES 768U

typedef struct {
    fb_u32 max_tx_bytes;
    fb_u32 max_commands;
    fb_u32 max_frame_instances;
    fb_u32 max_decoded_bytes;
    fb_u32 max_live_instance_bytes;
    fb_u32 max_instance_buffers;
} fe_budget_t;

fe_budget_t fe_budget_standard(void);
fe_budget_t fe_budget_lab(void);
fe_budget_t fe_budget_lab_compact(void);

/* One crossing per tick. Writers require a 16-byte aligned base.
 * Received byte strings may be unaligned until copied into the host slot. */
typedef struct {
    fb_u8 *buf;
    fb_u32 cap;
    fb_u32 write_pos;
    fb_u32 count;
    fb_u32 overflow; /* sticky first failure, 1 for capacity, FE_RING_* for invalid input */
    fb_u32 instances;
    fb_u32 pending;
    fb_u32 pending_update;
    fe_budget_t budget;
} fe_cmd_ring_t;

/* tx = (op:u16, flags:u16=0, payload_len, payload, zero pad whole record to 16).
 * Scalar words are u32 unless marked f (binary32). V is three f, S is
 * a byte length and UTF-8, vertex is V position, V normal, 2f UV, RGBA8.
 * 1 id,w,h,flags,rgba8[]                 2 id,nv,ni,vertex[nv],index[ni]
 * 3 mesh,tex,flags,layers,count,zero,instances[count] (opaque, tex 0 = untextured)
 * 3 index_buffer,tex,flags,offset,bytes,width (pulled vertices, no rows)
 * 4 tex,flags,nv,tint,vertex[nv]         5 rate,channels,frames,flags,f[]
 * 6 V,gain:f,pitch:f,flags,S             7 V,3f angles,fov:f,near:f,far:f,flags
 * 8 id,tag,len,value (1 float, 2 UTF-8)
 * 9 handle,capacity                     10 handle,first,count,layout,zero,zero,records[]
 * 11 handle,mesh,texture,layers,count,first    12 handle,zero
 * 13 texture,w,h,palette_bytes,rgb[palette_bytes],indices[w*h]
 * 14 slab_id,action,slab_bytes,draw_count,flags,fgs1[]
 * 15 action,handle,... (0 create, 1 upload_rect, 2 composite, 3 destroy)
 * 16 type:u16,count:u16,key,(slot:u8,tag:u8,len:u16,value) per schema
 * 17 type:u16,zero:u16,key               18 S game,S map,S role
 * 19 event,target,len,bytes
 */
#define FE_CMD_TEX_UPLOAD_RGBA8  1U
/* (id, 0, 0) with no data releases a retained mesh. */
#define FE_CMD_MESH_UPLOAD       2U
/* Bit 31 of vertex count. Preserve the declared shape and every index.
 * Wire: id, nv|flag, ni, first, then one or more encoded vertices.
 * Decoded u[3] is first+1, or zero for a complete replacement. */
#define FE_MESH_VERTEX_RANGE     0x80000000U
#define FE_CMD_DRAW_INSTANCES    3U
#define FE_CMD_DRAW_DYNAMIC_TRIS 4U
#define FE_CMD_AUDIO_PCM_PUSH    5U
#define FE_CMD_PLAY_SOUND        6U
#define FE_CMD_SET_CAMERA        7U
#define FE_CMD_SET_UI_PROP       8U

#define FE_CMD_INST_BUF_CREATE    9U
#define FE_CMD_INST_BUF_UPDATE    10U
#define FE_CMD_INST_BUF_DRAW      11U
#define FE_CMD_INST_BUF_DESTROY   12U
#define FE_CMD_TEX_UPLOAD_INDEXED 13U
#define FE_CMD_VECTOR_SLAB        14U
#define FE_CMD_SURFACE            15U

#define FE_SURF_ACT_CREATE        0U
#define FE_SURF_ACT_UPLOAD_RECT   1U
#define FE_SURF_ACT_COMPOSITE     2U
#define FE_SURF_ACT_DESTROY       3U
#define FE_SURF_FILTER_NEAREST    0U
#define FE_SURF_FILTER_LINEAR     1U
/* Local straight-alpha overlay, sampled at nearest. */
#define FE_SURF_FILTER_NEAREST_OVER 2U
/* Select a borrowed pane instead of a local surface. No slots are reserved. */
#define FE_SURF_IMPORT 128U
/* A cartridge fragment uses a one-based program above the sampler byte.
 * The extended composite appends four little-endian f32 arguments. */
#define FE_SURF_PROGRAM_SHIFT 8U

#define FE_VEC_ACT_UPLOAD_STATIC   0U
#define FE_VEC_ACT_DRAW_FRAME      1U
#define FE_VEC_ACT_UPLOAD_AND_DRAW 2U
#define FE_VEC_ACT_DESTROY_STATIC  3U

#define FE_INST_LAYOUT_FULL_48       0U
#define FE_INST_LAYOUT_POS3_12       1U
#define FE_INST_LAYOUT_POS_SCALE_24  2U
#define FE_INST_LAYOUT_Y_SY_8        3U

/* Layer 2: FE-WORLD / Host-Intent opcodes (16..31). */
#define FE_CMD_NET_UPSERT        16U
#define FE_CMD_NET_DESPAWN       17U
#define FE_CMD_PORTAL_WARP       18U
#define FE_CMD_WORLD_EVENT       19U
#define FE_CMD_HOST_INTENT       20U

/* GPU commands use explicit co-processor grants beyond the Layer 2 range. */
#define FE_CMD_GPU_WORK          32U
/* [local image, w, h, load, clear_rgba8]. 0,0,0 selects the current pane.
 * Typed targets use [id,w,h,layout,clear_f32x4]. Layout from low to high
 * packs load:8, format:8, samples:6, retained depth:2, level:4, last level:4.
 * A nonzero trailing batch count binds that many mesh draws to the image.
 * A layer selection after the count packs plane:16, layers:14, kind:2.
 * Instead, an 8-byte MSAA suffix selects the resolve ID and packs
 * store:8, destination level:8, destination plane:16. */
#define FE_CMD_GPU_TARGET        33U
/* Program, destination, width, height, two input IDs, four f32 arguments.
 * Compute writes an image or storage. A mesh invocation binds the next batch. */
#define FE_CMD_GPU_RUN           34U
#define FE_GPU_RUN_BYTES         40U
/* OR into a linear or instance count. arguments[0] selects up to that count. */
#define FE_GPU_INDIRECT          2147483648U
/* Storage grid in GPU_RUN: [gx | gy << 16, gz | GRID | optional INDIRECT]. */
#define FE_GPU_GRID              1073741824U
/* Mesh primitive bits in GPU_RUN.h with a 16-byte geometry tail. */
#define FE_PRIM_TRIANGLES  0U
#define FE_PRIM_STRIP      1U
#define FE_PRIM_LINES      2U
#define FE_PRIM_LINE_STRIP 3U
#define FE_PRIM_POINTS     4U
/* PLAIN selects a vertex range instead of an index range. */
#define FE_PRIM_PLAIN      8U
#define FE_PRIM_TWO_SIDED 16U
#define FE_PRIM_CULL_FRONT 32U
#define FE_PRIM_CW        64U
/* LIST is set by fe_cmd_gpu_draws. */
#define FE_PRIM_LIST     128U
#define FE_PROGRAM_SURFACE       1U
#define FE_PROGRAM_MESH          2U
#define FE_PROGRAM_COMPUTE       3U
#define FE_PROGRAM_STORAGE       4U
#define FE_PROGRAM_GRID          5U
/* Local resource ID, byte capacity, byte offset, byte length, LE words.
 * Zero capacity releases. WebGPU's baseline storage binding is 128 MiB. */
#define FE_CMD_GPU_BUFFER        35U
#define FE_CMD_GPU_COPY          36U
#define FE_CMD_GPU_VIEW          37U
/* Last record. [tag, flags, optional visibility buffer ID, byte offset].
 * The driver derives pass and draw counts from the admitted transaction. */
#define FE_CMD_GPU_QUERY         38U
/* Allocate a 2D image for copies and sampling. [id,w,h,format] */
#define FE_CMD_GPU_IMAGE         39U
/* Bind scene-wide @group(1) lighting resources for subsequent mesh draws.
 * [lights_buf, shadow_atlas, irradiance_vol, reflections] (0 = built-in dummy). */
#define FE_CMD_GPU_SCENE         40U
#define FE_QUERY_TIME             1U
#define FE_QUERY_VISIBILITY       2U
#define FE_QUERY_HEADER_BYTES    16U
/* Largest aligned wire size. Query GPU2 for the actual binding grant. */
#define FE_GPU_BUFFER_MAX_BYTES  4294967292U
#define FE_TARGET_CLEAR          0U
#define FE_TARGET_LOAD           1U
#define FE_STORE_KEEP          0U
#define FE_STORE_DISCARD       1U
#define FE_STORE_RESOLVE       2U
#define FE_STORE_RESOLVE_KEEP  3U
/* Consecutive mesh targets are one pass. Pass FE_TARGET_MORE as the
 * batch count on all but the last colour. The first owns depth. */
#define FE_TARGET_MORE           2147483648U
#define FE_COLOR_TARGETS         8U

/* Filterable color attachments. The public image is always single sampled. */
#define FE_FORMAT_RGBA8       0U
#define FE_FORMAT_RGBA16F     1U
#define FE_FORMAT_R8          2U
#define FE_FORMAT_RG8         3U
#define FE_FORMAT_R16F        4U
#define FE_FORMAT_RG16F       5U
#define FE_FORMAT_RGBA8_SRGB  6U
#define FE_FORMAT_RGB10A2     7U
#define FE_FORMAT_RGBA32F     8U
#define FE_FORMAT_COLOR_COUNT 9U
#define FE_FORMAT_BC1         9U
#define FE_FORMAT_BC2         10U
#define FE_FORMAT_BC3         11U
#define FE_FORMAT_BC4         12U
#define FE_FORMAT_BC5         13U
#define FE_FORMAT_BC6H_S      14U
#define FE_FORMAT_BC6H_U      15U
#define FE_FORMAT_BC7         16U
#define FE_FORMAT_BC1_SRGB    17U
#define FE_FORMAT_BC2_SRGB    18U
#define FE_FORMAT_BC3_SRGB    19U
#define FE_FORMAT_BC7_SRGB    20U
#define FE_FORMAT_ASTC_4X4    21U
#define FE_FORMAT_ASTC_5X4    22U
#define FE_FORMAT_ASTC_5X5    23U
#define FE_FORMAT_ASTC_6X5    24U
#define FE_FORMAT_ASTC_6X6    25U
#define FE_FORMAT_ASTC_8X5    26U
#define FE_FORMAT_ASTC_8X6    27U
#define FE_FORMAT_ASTC_8X8    28U
#define FE_FORMAT_ASTC_10X5   29U
#define FE_FORMAT_ASTC_10X6   30U
#define FE_FORMAT_ASTC_10X8   31U
#define FE_FORMAT_ASTC_10X10  32U
#define FE_FORMAT_ASTC_12X10  33U
#define FE_FORMAT_ASTC_12X12  34U
#define FE_FORMAT_COUNT       35U
/* Mesh pass only. D16 or D32 retention selects the sole attachment.
 * Clear depth with GPU_VIEW. No colour clear or fragment stage runs. */
#define FE_FORMAT_DEPTH_ONLY 255U
#define FE_IMAGE_SAMPLE       1U
#define FE_IMAGE_COLOR        2U
#define FE_IMAGE_BLEND        4U
#define FE_IMAGE_COPY         8U
#define FE_IMAGE_STORAGE     16U
#define FE_IMAGE_LEVELS      32U
#define FE_IMAGE_SAMPLED_DEPTH 64U
#define FE_IMAGE_MESH_TARGET 128U
#define FE_IMAGE_LAYERS      256U
#define FE_IMAGE_LINEAR      512U
typedef struct { fb_u32 w, h, bytes; } fe_gpu_block_t;
typedef struct {
    fe_gpu_block_t block;
    fb_u32 uses, sample_counts;
} fe_gpu_format_t;

#define FE_INTENT_CLIPBOARD_SET     0U
#define FE_INTENT_ROUTE_SET         1U
#define FE_INTENT_OPEN_BOARD_PRESET 2U
#define FE_INTENT_PRINT_FGS1        3U

/* xyzw quaternion. RGBA8 has R in the low byte. Native values are encoded
 * field by field even on aligned little-endian machines. */
typedef struct {
    float pos[3];
    float rot[4];
    float scale[3];
    fb_u32 tint_rgba8;
    fb_u32 pad0;
} fe_draw_instance_t;

typedef char fe_assert_instance_size[(sizeof(fe_draw_instance_t) == 48U &&
    FE_DRAW_INSTANCE_BYTES == 48U && FE_DRAW_INSTANCE_BYTES % 16U == 0U) ? 1 : -1];
typedef char fe_assert_batch_prefix[(FE_DRAW_BATCH_PREFIX_BYTES == 32U &&
    FE_DRAW_BATCH_PREFIX_BYTES == FE_CMD_HEADER_BYTES + FE_DRAW_BATCH_HEADER_BYTES &&
    FE_DRAW_BATCH_PREFIX_BYTES % 16U == 0U) ? 1 : -1];
/* Freestanding carts also compile with -nostdinc. MSVC C needs stddef.h. */
#if defined(_MSC_VER) && !defined(__clang__)
#include <stddef.h>
#define FE_OFFSET_OF offsetof
#else
#define FE_OFFSET_OF __builtin_offsetof
#endif
typedef char fe_assert_instance_offsets[(
    FE_OFFSET_OF(fe_draw_instance_t, pos) == 0U &&
    FE_OFFSET_OF(fe_draw_instance_t, rot) == 12U &&
    FE_OFFSET_OF(fe_draw_instance_t, scale) == 28U &&
    FE_OFFSET_OF(fe_draw_instance_t, tint_rgba8) == 40U &&
    FE_OFFSET_OF(fe_draw_instance_t, pad0) == 44U) ? 1 : -1];
#undef FE_OFFSET_OF

/* Native call arguments for the singleton convenience writer. */
typedef struct {
    float pos[3];
    float rot[4];
    float scale[3];
    fb_u32 mesh_id;
    fb_u32 tex_id;
    fb_u32 tint_rgba8;
    fb_u32 flags;
    fb_u32 layer_mask;
    fb_u32 pad0;
} fe_cmd_draw_mesh_t;

typedef char fe_assert_draw_mesh[(sizeof(fe_cmd_draw_mesh_t) == 64) ? 1 : -1];

typedef struct {
    float pos[3];
    float yaw;
    float pitch;
    float roll;
    float fov_deg;
    float near_z;
    float far_z;
    fb_u32 flags;
} fe_cmd_set_camera_t;

typedef struct {
    float pos[3];
    float vel[3];
    float radius;
    float height;
    float dt_sec;
    fb_u32 layer_mask;
} fe_move_slide_in_t;

typedef struct {
    float pos[3];
    float vel[3];
    float ground_normal[3];
    fb_u32 on_ground;
    fb_u32 collided;
} fe_move_slide_out_t;
/* fe_sys returns bytes written or a negative status. Requests and replies:
 * 1 S -> size                           2 offset,count,S -> bytes
 * 3 fallback:f,S -> f                   4 kind,S -> id
 * 16 V origin,V dir,max:f,mask -> hit    17 V feet,V delta,r:f,height:f,mask -> hit
 * hit = found,distance:f (fraction for sweep),V position,V normal,flags,entity
 * 18 V center,r:f,mask,cap -> required,written,ids[]
 * 19 V min,V max,mask,cap -> required,written,(V,V,V,flags,entity)[]
 * 20 V from,V to,mask -> found,V         21 V,mask -> f
 */
#define FE_SYS_VFS_STAT 1U
#define FE_SYS_VFS_READ 2U
#define FE_SYS_CVAR_GET_F32 3U
#define FE_SYS_ASSET_FIND 4U
#define FE_SYS_HOST_CAPS 5U
/* Optional host-selected document slot. offset,total,bytes -> next offset.
 * Only the final contiguous chunk replaces mnt/document. No guest path.
 * FE_CAP_FILES permits asking. A separate host grant is required to write. */
#define FE_SYS_DOCUMENT_REPLACE 6U
/* Same framing, independent transaction. A host-selected pure transform
 * publishes derived bytes at mnt/preview without saving the document. */
#define FE_SYS_DOCUMENT_PREVIEW 7U
#define FE_SYS_GPU_READ 8U
/* Select an existing host-granted document by opaque key (1..64 bytes).
 * On success mnt/document, mnt/source and mnt/preview change together.
 * Returns a four-byte acknowledgement (key length). No guest paths. */
#define FE_SYS_DOCUMENT_SELECT 9U
#define FE_SYS_DOCUMENT_NOTE 10U
/* Same authority and request as READ. Retry after FE_ERR_AGAIN with a
 * fresh destination. No guest pointer survives the call. */
#define FE_SYS_VFS_TRY_READ 11U
#define FE_SYS_CJ 12U
#define FE_SYS_AUDIO_BINAURAL 0x4155U
#define FE_SYS_AUDIO_ACOUSTIC_SCENE 0x4156U
#define FE_SYS_WORLD_RAYCAST 16U
#define FE_SYS_WORLD_SWEEP_CAPSULE 17U
#define FE_SYS_WORLD_OVERLAP_SPHERE 18U
#define FE_SYS_WORLD_QUERY_TRIS 19U
#define FE_SYS_WORLD_NAV_NEXT 20U
#define FE_SYS_WORLD_LIGHT_PROBE 21U
#define FE_MAX_TX 8388608U
#define FE_MAX_COMMANDS 4096U
#define FE_MAX_DECODED 9437184U
#define FE_MAX_QUERY 4096U
#define FE_MAX_REQUEST 1024U
#define FE_MAX_RESPONSE 4194304U
#define FE_TICK_BYTES 72U
#define FE_RX_HEADER_BYTES 80U
#define FE_RX_REC_HEADER_BYTES 16U
#define FE_MAX_RX_BYTES 15360U
#define FE_MAX_VEC_SLAB_BYTES 4194304U
#define FE_MAX_VEC_STATIC_SLABS 64U
#define FE_RX_HID_KEY 1U
#define FE_RX_HID_TEXT 2U
#define FE_RX_HID_PTR 3U
#define FE_PTR_KIND_MOVE 0U
#define FE_PTR_KIND_DOWN 1U
#define FE_PTR_KIND_UP 2U
#define FE_PTR_KIND_WHEEL 3U
#define FE_PTR_KIND_LEAVE 4U
#define FE_RX_MIDI_UMP 4U
#define FE_RX_VIEWPORT 5U
#define FE_RX_HOST_INTENT 6U
/* Tags 7..10 are in use by Stitch. Payload: tag, length, status (0 ok, 1 failed), zero. */
#define FE_RX_GPU_READY 11U
#define FE_RX_INTENT_ROUTE_OPEN 0U
#define FE_RX_INTENT_PASTE_UTF8 1U
#define FE_RX_INTENT_FIND_OPEN 2U
#define FE_RX_INTENT_PRINT_REQ 3U
#define FE_RX_INTENT_THEME_CHANGE 4U
#define FE_MOD_SHIFT 1U
#define FE_MOD_CTRL 2U
#define FE_MOD_ALT 4U
#define FE_MOD_META 8U
#define FE_CAP_NET 1U
#define FE_CAP_WARP 2U
#define FE_CAP_EVENT 4U
#define FE_CAP_FILES 8U
#define FE_CAP_HOST_INTENT 16U

/* HOST_CAPS: request schema=1 or 2. Feature bit (op-1) for FE commands 1..15,
 * bit 15 = FE_FEATURE_RX_RING, world bit (op-16), layout bit (layout). Authority is separate. */
#define FE_HOST_CAPS_SCHEMA 1U
#define FE_HOST_CAPS_BYTES 128U
#define FE_HOST_CAPS_SCHEMA_V2 2U
#define FE_HOST_CAPS_V2_BYTES 144U
#define FE_COPROC_GTE_SIMD128 1U
#define FE_COPROC_SLUG_GPU 2U
#define FE_COPROC_CLIP_TRIS 4U
#define FE_COPROC_MESH_SAMPLER 8U
#define FE_COPROC_GPU_WORK 16U
#define FE_COPROC_RASTER 32U
#define FE_COPROC_DEPTH 64U
#define FE_COPROC_PASS 128U
#define FE_COPROC_BLEND 256U
#define FE_COPROC_FRAGMENT 512U
#define FE_COPROC_TARGET 1024U
#define FE_COPROC_PROGRAM 2048U
#define FE_COPROC_STORAGE 4096U
#define FE_COPROC_ARGUMENTS 8192U
#define FE_COPROC_MIPMAPS 16384U
#define FE_COPROC_COPY 32768U
#define FE_COPROC_DOWNLOAD 65536U
#define FE_COPROC_VIEW 131072U
#define FE_COPROC_INDIRECT 262144U
#define FE_COPROC_FORMATS 524288U
#define FE_COPROC_QUERY 1048576U
#define FE_COPROC_DRAW 2097152U
#define FE_COPROC_STATE 4194304U
#define FE_COPROC_LEVELS 8388608U
#define FE_COPROC_GRID 16777216U
#define FE_COPROC_SAMPLED_DEPTH 33554432U
#define FE_COPROC_SAMPLERS 67108864U
#define FE_COPROC_MESH_TARGET 134217728U
#define FE_COPROC_PULL 268435456U
#define FE_COPROC_LAYERS 536870912U
#define FE_COPROC_ALL 1073741823U
/* Capability tiers grouping common co-processor baselines. */
#define FE_COPROC_TIER_CLIP2D (FE_COPROC_GTE_SIMD128 | FE_COPROC_SLUG_GPU | \
    FE_COPROC_CLIP_TRIS | FE_COPROC_MESH_SAMPLER | FE_COPROC_RASTER | \
    FE_COPROC_DEPTH | FE_COPROC_PASS | FE_COPROC_BLEND | FE_COPROC_FRAGMENT)
#define FE_COPROC_TIER_WEBGPU (FE_COPROC_TIER_CLIP2D | FE_COPROC_TARGET | \
    FE_COPROC_PROGRAM | FE_COPROC_STORAGE | FE_COPROC_ARGUMENTS | \
    FE_COPROC_MIPMAPS | FE_COPROC_COPY | FE_COPROC_DOWNLOAD | FE_COPROC_VIEW | \
    FE_COPROC_INDIRECT | FE_COPROC_FORMATS | FE_COPROC_DRAW | FE_COPROC_STATE | \
    FE_COPROC_LEVELS | FE_COPROC_GRID | FE_COPROC_SAMPLED_DEPTH | \
    FE_COPROC_SAMPLERS | FE_COPROC_MESH_TARGET | FE_COPROC_PULL | FE_COPROC_LAYERS)
#define FE_TEX_MIPMAPS 2147483648U
/* Clip triangles are op 4 with (base texture, flags, vertex count, second
 * texture). Vertices are clip XYZW (Z in [0,W]), UV0, UV1 and packed RGBA8.
 * Texture zero samples white. Op 1's fourth word can specify a row update
 * (total height << 16 | first row). Only hosts granting CLIP_TRIS accept it. */
/* Release a resident image with (id, 0, 0, FE_TEX_RELEASE), no pixels. */
#define FE_TEX_RELEASE 0xffffffffU
#define FE_MAX_CLIP_TEXTURES 1024U
#define FE_TRI_CLIP       0x80000000U
#define FE_TRI_LEQUAL     1U
#define FE_TRI_GEQUAL     2U
#define FE_TRI_EQUAL      3U
#define FE_TRI_WRITE_Z    4U
#define FE_TRI_CULL_BACK  8U
#define FE_TRI_CULL_FRONT 16U
#define FE_TRI_ALPHA      32U
#define FE_TRI_ADD        64U
#define FE_TRI_MULTIPLY   96U
#define FE_TRI_ADD_ALPHA  128U
#define FE_TRI_NEAREST    256U
#define FE_TRI_CLAMP      512U
/* A zero selector samples the whole chain. Otherwise bind just one level. */
#define FE_TRI_LEVEL_SHIFT 10U
#define FE_TRI_LEVEL(n) (((n)+1U)<<FE_TRI_LEVEL_SHIFT)
/* Private targets always write RGBA. A blit also carries alpha to a pane. */
#define FE_TRI_WRITE_ALPHA 16384U
/* Explicit source level. The second ID becomes a target-style shape.
 * For a volume, bind that mip with plane zero and supply W in UV1.x. */
#define FE_TRI_SLICE 32768U
#define FE_BLIT_FLIP_X 1U
#define FE_BLIT_FLIP_Y 2U
#define FE_BLIT_NEAREST FE_TRI_NEAREST
#define FE_TRI_CUTOFF     16U /* shift for alpha threshold, 0 = disabled */
#define FE_UI_FRAME_PRESSURE 0x46505231U /* FPR1, demand in bytes for a skipped visual */
#define FE_UI_TEXT_INPUT 0x54585431U /* TXT1, text input focus */
/* One GPU work record per camera frame. Bytes 0..3 select admitted stages.
 * Stage zero skips a slot. The final stage selects the uniform length.
 * Program 4 consumes 48 bytes, program 5 also reads the view depth and
 * eight f32 arguments at byte 48. All fields are little-endian. Append
 * at most one nonzero local RGBA texture ID for the resolve stage. Its contents
 * are pinned from this command through the end of the frame.
 * u32 history generation (nonzero), sample generation, wrapping clock.
 * f32 curve, low, high, rate, target %, bright %, floor %, seconds per tick.
 * Compute is enabled iff low > 0. Change history generation to reset a view. */
/* Optional prefix to GPU_WORK. One depth-only projection of the selected
 * draw layers precedes the linear view. u32 program, square edge, layer
 * mask, wrapping geometry revision, then a column-major f32 matrix. Repeat
 * the entire prefix to reuse a view-local result. No host handles. */
#define FE_GPU_PROJECT 6U
#define FE_GPU_PROJECT_BYTES 80U
#define FE_GPU_WORK_BYTES 48U
#define FE_GPU_WORK_IMAGE_BYTES 52U
#define FE_GPU_WORK_DEPTH_BYTES 80U
#define FE_GPU_LINEAR  1U
#define FE_GPU_METER   2U
#define FE_GPU_ADAPT   3U
#define FE_GPU_RESOLVE 4U
#define FE_GPU_RESOLVE_DEPTH 5U
#define FE_UI_DISPLAY_FOCUS 0x50494e31U /* PIN1, centred input 0 width fraction, 0 releases */
/* A committed scalar 1 closes only the issuing pane. A trap remains a fault. */
#define FE_UI_CLOSE 0x434c5331U /* CLS1 */
#define FE_UI_RELATIVE_POINTER 0x50545231U /* PTR1, 1 requests relative mode */
#define FE_WORLD_BIT(op) (1U << ((op) - FE_SYS_WORLD_RAYCAST))
#define FE_WORLD_ALL 63U
#define FE_LAYOUT_ALL 15U
#define FE_FEATURE_BASE_V1 8191U
#define FE_FEATURE_ALL 8191U
#define FE_FEATURE_VECTOR_SLAB 8192U
#define FE_FEATURE_SURFACES 16384U
#define FE_FEATURE_RX_RING 32768U
#define FE_FEATURE_KNOWN 65535U
#define FE_DEVICE_ALL 15U
#define FE_DEVICE_DISPLAY 1U
#define FE_DEVICE_GPU 2U
#define FE_DEVICE_AUDIO 4U
#define FE_DEVICE_INPUT 8U
#define FE_FEATURE_INST_BUF 3840U
#define FE_FEATURE_INDEXED 4096U
typedef struct {
    fb_u32 schema, bytes, fe_abi, feature_bits;
    fb_u32 device_bits, instance_layout_mask, world_query_mask, material_profile;
    fb_u32 display_width, display_height, refresh_millihz, pcm_rate;
    fb_u32 max_tx_bytes, max_commands, max_decoded_bytes, max_instances_per_batch;
    fb_u32 max_frame_instances, max_live_instance_bytes, max_instance_buffers, max_texture_edge;
    fb_u32 max_texture_bytes, max_mesh_bytes, max_dynamic_tris_bytes, max_live_asset_bytes;
    fb_u32 max_request, max_response, max_syscalls, max_syscall_io;
    fb_u32 max_init_io, max_file_bytes, max_pcm_frames, granted_authority;
} fe_host_caps_t;
typedef char fe_assert_caps[(sizeof(fe_host_caps_t) == FE_HOST_CAPS_BYTES) ? 1 : -1];
fb_i32 fe_host_caps_encode(const fe_host_caps_t *, fb_u8 *, fb_u32);
fb_i32 fe_host_caps_decode(const fb_u8 *, fb_u32, fe_host_caps_t *);

typedef struct {
    fe_host_caps_t prefix;
    fb_u32 provisioned_ram_bytes, granted_coproc_bits, reserved[2];
} fe_host_caps_v2_t;
typedef char fe_assert_caps_v2[(sizeof(fe_host_caps_v2_t) == FE_HOST_CAPS_V2_BYTES) ? 1 : -1];
fb_i32 fe_host_caps_v2_encode(const fe_host_caps_v2_t *, fb_u8 *, fb_u32);
fb_i32 fe_host_caps_v2_decode(const fb_u8 *, fb_u32, fe_host_caps_v2_t *);
int fe_command_allowed(fb_u32 op, fb_u32 features, fb_u32 authority);
int fe_syscall_allowed(fb_u32 op, fb_u32 world, fb_u32 authority);

/* Native handle valid only for the duration of a trusted call. Wasm uses token 0. */
typedef struct fe_host *fe_host_h;
fb_i32 fe_sys(fe_host_h, fb_u32, const fb_u8 *, fb_u32, fb_u8 *, fb_u32);

/* Decoded scalars in field order, spans relative to the start of the input. */
typedef struct {
    fb_u32 op, u[6];
    float f[10];
    fb_u32 off[3], len[3];
} fe_view_t;
typedef char fe_assert_view[(sizeof(fe_view_t) == 92) ? 1 : -1];
typedef char fe_assert_tick[(sizeof(fe_tick_in_t) == 48) ? 1 : -1];
typedef char fe_assert_camera[(sizeof(fe_cmd_set_camera_t) == 40) ? 1 : -1];

/* Incoming timestamped RX event decoded from in[80 .. 80 + rx_bytes). */
typedef struct {
    fb_u32 tag;
    fb_u32 subtick_us;
    fb_u32 seq;
    fb_u32 u[6];
    float f[6];
    fb_u32 off;
    fb_u32 len;
} fe_rx_event_t;

fb_i32 fe_tick_encode(fb_u8 *, fb_u32, const fe_tick_in_t *);
fb_i32 fe_tick_decode(const fb_u8 *, fb_u32, fe_tick_in_t *);
fb_i32 fe_rx_validate(const fb_u8 *, fb_u32, fe_tick_in_t *, fb_u32 *dropped_out);
fb_i32 fe_rx_next(const fb_u8 *, fb_u32, fb_u32 *cursor, fe_rx_event_t *);
void fe_cmd_ring_init(fe_cmd_ring_t *, fb_u8 *, fb_u32);
void fe_cmd_ring_init_budget(fe_cmd_ring_t *, fb_u8 *, fb_u32, const fe_budget_t *);
/* Borrow the next payload until the next write. Returns the largest payload
 * that fits and the number of commands already written. Push the filled
 * prefix normally. A full or reserved ring lends no bytes. */
fb_u8 *fe_cmd_ring_tail(fe_cmd_ring_t *, fb_u32 *bytes, fb_u32 *count);
fb_i32 fe_cmd_ring_push(fe_cmd_ring_t *, fb_u16, fb_u16, const fb_u8 *, fb_u32);
fb_i32 fe_cmd_push_camera(fe_cmd_ring_t *, const fe_cmd_set_camera_t *);
/* Checks the draw encoding only. The frame still requires its grants. */
fb_i32 fe_draw_flags_valid(fb_u32 flags);
/* Non-mutating room check for optional effects. The caller also observes
 * the device's negotiated batch size. A reservation still validates IDs
 * and flags, and an invalid mandatory draw still fails the frame. */
int fe_cmd_instances_fit(const fe_cmd_ring_t *, fb_u32 count);
/* Reserve, fill exactly count records with fe_write_instance or byte helpers,
 * then commit once. No other command can be emitted during a reservation. */
fb_u8 *fe_cmd_reserve_draw_instances(fe_cmd_ring_t *, fb_u32 mesh, fb_u32 tex,
                                    fb_u32 flags, fb_u32 layers, fb_u32 count);
void fe_write_instance(fb_u8 *, const fe_draw_instance_t *);
fb_i32 fe_cmd_commit_draw_instances(fe_cmd_ring_t *);
/* UPDATE reserves count * stride bytes at record offset 32. A FULL_48
 * initializes rows. Other layouts patch only the named geometric lanes. */
fb_i32 fe_cmd_push_inst_buf_create(fe_cmd_ring_t *, fb_u32 handle, fb_u32 capacity);
fb_u8 *fe_cmd_reserve_inst_buf_update(fe_cmd_ring_t *, fb_u32 handle, fb_u32 first,
                                      fb_u32 count, fb_u32 layout);
fb_i32 fe_cmd_commit_inst_buf_update(fe_cmd_ring_t *);
fb_i32 fe_cmd_push_inst_buf_draw(fe_cmd_ring_t *, fb_u32 handle, fb_u32 mesh, fb_u32 tex,
                                 fb_u32 layers, fb_u32 count, fb_u32 first);
fb_i32 fe_cmd_push_inst_buf_destroy(fe_cmd_ring_t *, fb_u32 handle);
/* A zero-length palette reuses the committed palette at the same size. */
fb_i32 fe_cmd_push_tex_upload_indexed(fe_cmd_ring_t *, fb_u32 texture, fb_u32 width,
                                      fb_u32 height, const fb_u8 *palette, fb_u32 palette_bytes,
                                      const fb_u8 *indices, fb_u32 index_bytes);
typedef struct {
    fb_u32 handle;
    fb_u32 filter;
    fb_u32 epoch;
    fb_u32 src_x, src_y, src_w, src_h;
    fb_i32 dst_x, dst_y;
    fb_u32 dst_w, dst_h;
    fb_i32 clip_x, clip_y;
    fb_u32 clip_w, clip_h;
} fe_surf_composite_t;

fb_i32 fe_cmd_push_vector_slab(fe_cmd_ring_t *, fb_u32 slab_id, fb_u32 action,
                               fb_u32 draw_instance_count, fb_u32 flags,
                               const fb_u8 *slab_data, fb_u32 slab_bytes);
fb_i32 fe_cmd_push_surface_create(fe_cmd_ring_t *, fb_u32 handle, fb_u32 width, fb_u32 height);
fb_i32 fe_cmd_push_surface_upload_rect(fe_cmd_ring_t *, fb_u32 handle, fb_u32 x, fb_u32 y,
                                       fb_u32 width, fb_u32 height, const fb_u8 *rgba,
                                       fb_u32 rgba_bytes);
fb_i32 fe_cmd_push_surface_composite(fe_cmd_ring_t *, const fe_surf_composite_t *);
fb_i32 fe_cmd_push_surface_fragment(fe_cmd_ring_t *, const fe_surf_composite_t *,
                                    fb_u32 program, const float args[4]);
/* Per-group work charge includes one word per invocation plus rounded scratch. */
fb_u32 fe_grid_group_bytes(const fb_u8 *, fb_u32 bytes);
/* Returns the stage or zero. Bits 0/1 select source/detail depth and
 * bits 2/3 select samplers. Bits 4..6 and 7..9 select the image view
 * for each input (0 flat, 1 array, 2 cube, 3 volume, 4 cube array, 5 depth array). */
/* Mesh result arity minus one occupies bits 10..12. Bits 13/14 select
 * comparison samplers. Bits 15/16 mark simultaneous colour + depth reads.
 * Bit 17 marks a mesh program that uses the @group(1) scene lighting table. */
#define FE_INPUT_COMPARE 8192U
#define FE_INPUT_BOTH 32768U
#define FE_PROGRAM_SCENE 131072U
#define FE_PROGRAM_COLORS(mask)  (1U + (((mask)>>10)&7U))
#define FE_VIEW_CUBES 4U
#define FE_VIEW_DEPTH_ARRAY 5U
#define FE_INPUT_VIEW(mask,slot) (((mask) >> (4U + 3U*(slot))) & 7U)
#include "fe_shader.h"
/* Query portable image uses from the negotiated grant. Byte counts include
 * the resolved view. Zero means the image dimensions or layout are invalid. */
/* GPU1 device reply. FLOAT32 requires filterable, blendable RGBA32F. */
#define FE_HOST_CAPS_GPU3 861229127U /* GPU2 + device storage, grant, remaining and enabled profile */
#define FE_HOST_CAPS_GPU2 844451911U /* GPU1 followed by max_storage_bytes */
#define FE_HOST_CAPS_GPU  827674695U
#define FE_GPU_FLOAT32    1U
#define FE_GPU_BC         2U
#define FE_GPU_ASTC       4U
fe_gpu_block_t fe_gpu_block(fb_u32 format);
typedef struct { fb_u32 granted, max_edge, features; } fe_gpu_caps_t;
fb_i32 fe_gpu_caps(fe_host_h, fe_gpu_caps_t *);
fb_i32 fe_gpu_format(const fe_gpu_caps_t *, fb_u32 format, fe_gpu_format_t *);
fb_u32 fe_gpu_image_bytes(fb_u32 format, fb_u32 samples, fb_u32 w, fb_u32 h);
fb_i32 fe_cmd_gpu_target(fe_cmd_ring_t *, fb_u32 id, fb_u32 w, fb_u32 h,
                         fb_u32 format, fb_u32 samples, fb_u32 load, const float *clear);
/* Mesh state extends GPU_VIEW for one draw (including every record in a list).
 * All mesh draws in that pass agree on depth format and the three clears.
 * Alpha and RGB each have their own equation. Mask bits are R=1 G=2 B=4 A=8. */
#define FE_DEPTH_D32 0U
#define FE_DEPTH_D16 1U
#define FE_DEPTH_D24S8 2U
/* Retain one D32 or D16 plane alongside a single-sample colour image.
 * Clear resets depth to 1. Load preserves both planes. A later shader
 * receives source_depth or detail_depth with its existing input ID. */
fb_i32 fe_cmd_gpu_depth_target(fe_cmd_ring_t *, fb_u32 id, fb_u32 w, fb_u32 h,
                               fb_u32 format, fb_u32 depth, fb_u32 load, const float *clear);
#define FE_CMP_NEVER 0U
#define FE_CMP_LESS 1U
#define FE_CMP_EQUAL 2U
#define FE_CMP_LESS_EQUAL 3U
#define FE_CMP_GREATER 4U
#define FE_CMP_NOT_EQUAL 5U
#define FE_CMP_GREATER_EQUAL 6U
#define FE_CMP_ALWAYS 7U
#define FE_STENCIL_KEEP 0U
#define FE_STENCIL_ZERO 1U
#define FE_STENCIL_REPLACE 2U
#define FE_STENCIL_INC_CLAMP 3U
#define FE_STENCIL_DEC_CLAMP 4U
#define FE_STENCIL_INVERT 5U
#define FE_STENCIL_INC_WRAP 6U
#define FE_STENCIL_DEC_WRAP 7U
#define FE_FACTOR_ZERO 0U
#define FE_FACTOR_ONE 1U
#define FE_FACTOR_SRC 2U
#define FE_FACTOR_ONE_MINUS_SRC 3U
#define FE_FACTOR_DST 4U
#define FE_FACTOR_ONE_MINUS_DST 5U
#define FE_FACTOR_SRC_ALPHA 6U
#define FE_FACTOR_ONE_MINUS_SRC_ALPHA 7U
#define FE_FACTOR_DST_ALPHA 8U
#define FE_FACTOR_ONE_MINUS_DST_ALPHA 9U
#define FE_FACTOR_CONSTANT 10U
#define FE_FACTOR_ONE_MINUS_CONSTANT 11U
#define FE_FACTOR_SRC_ALPHA_SATURATED 12U
#define FE_BLEND_DISABLED 0U
#define FE_BLEND_ADD 1U
#define FE_BLEND_SUBTRACT 2U
#define FE_BLEND_REVERSE_SUBTRACT 3U
#define FE_BLEND_MIN 4U
#define FE_BLEND_MAX 5U
#define FE_GPU_STATE_BYTES 48U
typedef struct { fb_u8 compare, fail, depth_fail, pass; } fe_stencil_face_t;
typedef struct { fb_u8 src, dst, op; } fe_blend_t;
typedef struct { fb_u8 color_mask; fe_blend_t rgb, alpha; } fe_gpu_color_t;
typedef struct {
    fb_u8 format, compare, depth_write, color_mask;
    fe_stencil_face_t front, back;
    fb_u8 read_mask, write_mask;
    fe_blend_t rgb, alpha;
    fb_u8 reference, clear_stencil;
    fb_i8 depth_bias, depth_bias_slope; /* slope in 1/8 units (-16..+15.875) */
    float clear_depth, constant[4];
    fb_u32 clear_rgba8;
} fe_gpu_state_t;
typedef char fe_assert_gpu_state[(sizeof(fe_gpu_state_t) == FE_GPU_STATE_BYTES) ? 1 : -1];
void fe_gpu_state_init(fe_gpu_state_t *);
/* Top-left pixel rectangles for one draw. Null selects the entire attachment. */
typedef struct { fb_u32 x, y, w, h; } fe_gpu_rect_t;
/* Image dimensions always describe level zero. One level is an ordinary target.
 * A blit samples one source level into the current attachment. Null rectangles
 * mean the full source level and destination respectively. */
typedef struct { fb_u32 id, w, h, format, levels; } fe_gpu_image_t;
/* Round logical dimensions up to complete blocks. Keep the original
 * rectangle for blits. Transfers and allocations use the padded extent. */
fb_i32 fe_gpu_pad_image(fe_gpu_image_t *);
/* Zero layers selects a plain 2D texture, one or more a sampled 2D array. */
fb_i32 fe_cmd_gpu_image_layers(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 layers);
fb_i32 fe_cmd_gpu_image(fe_cmd_ring_t *, const fe_gpu_image_t *);
fb_i32 fe_cmd_gpu_scene(fe_cmd_ring_t *, fb_u32 lights, fb_u32 shadow_atlas,
                        fb_u32 irradiance_vol, fb_u32 reflections);
/* Base layers stay constant across array/cube mips. Volume depth halves.
 * One slice is a render target. Box transfers count pixels and rows, not bytes.
 * Zero pitches select the standard aligned row and tightly stacked images. */
#define FE_IMAGE_ARRAY  1U
#define FE_IMAGE_CUBE   2U
#define FE_IMAGE_VOLUME 3U
typedef struct { fb_u32 id, start, level, z; } fe_gpu_location_t;
typedef struct { fb_u32 w, h, d, pixels_per_row, rows_per_layer; } fe_gpu_box_t;
fb_u32 fe_gpu_layer_bytes(fb_u32 format, fb_u32 w, fb_u32 h, fb_u32 levels,
                          fb_u32 kind, fb_u32 layers);
fb_i32 fe_cmd_gpu_slice(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 kind, fb_u32 layers,
                        fb_u32 plane, fb_u32 level, fb_u32 batches, fb_u32 load, const float *clear);
fb_i32 fe_cmd_gpu_copy_box(fe_cmd_ring_t *, const fe_gpu_location_t *src,
                           const fe_gpu_location_t *dst, const fe_gpu_box_t *extent);
/* An explicit 4x image owns only samples. Zero batches selects clip.
 * Resolve into a different single-sample image. Its first use may define
 * a flat target. Predeclare chains and layers with their usual target. */
typedef struct { fb_u32 op, id, level, plane; } fe_gpu_store_t;
fb_i32 fe_cmd_gpu_msaa(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 batches,
                       fb_u32 load, const float *clear, const fe_gpu_store_t *);
/* Each batch is a programmable draw, including an entire indirect list.
 * At the last draw the target becomes readable. The next draw defaults
 * to the pane. Retained depth requires one sample and one level. */
#define FE_RETAIN_NONE 0U
#define FE_RETAIN_D32  1U
#define FE_RETAIN_D16  2U
/* Local preflight, shared with the validator. Flat images use kind 0 and one
 * layer. Separate 4x samples exclude the independently named resolve image. */
typedef struct { fb_u32 kind, layers, samples, retain, separate; } fe_gpu_layout_t;
typedef struct { fb_u32 uses, bytes; } fe_gpu_plan_t;
fb_i32 fe_gpu_plan(const fe_gpu_caps_t *, const fe_gpu_image_t *,
                   const fe_gpu_layout_t *, fe_gpu_plan_t *);
/* Render one plane of a single-level depth array. Sample all planes with
 * source_depth_array or detail_depth_array on the same image ID. */
fb_u32 fe_gpu_depth_bytes(fb_u32 w, fb_u32 h, fb_u32 layers, fb_u32 retain);
fb_i32 fe_cmd_gpu_depth_slice(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 layers,
                              fb_u32 plane, fb_u32 batches, fb_u32 retain, fb_u32 load);
fb_i32 fe_cmd_gpu_mesh_target(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 batches,
                              fb_u32 level, fb_u32 samples, fb_u32 retain,
                              fb_u32 load, const float *clear);
fb_u32 fe_gpu_levels(fb_u32 w, fb_u32 h);
fb_u32 fe_gpu_chain_bytes(fb_u32 format, fb_u32 w, fb_u32 h, fb_u32 levels);
fb_i32 fe_cmd_gpu_level(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 level,
                        fb_u32 load, const float *clear);
fb_i32 fe_cmd_gpu_blit(fe_cmd_ring_t *, const fe_gpu_image_t *src, fb_u32 level,
                       const fe_gpu_rect_t *from, const fe_gpu_rect_t *to, fb_u32 flags);
fb_i32 fe_cmd_gpu_mips(fe_cmd_ring_t *, const fe_gpu_image_t *);
fb_i32 fe_cmd_gpu_blit_slice(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 kind, fb_u32 layers,
                             fb_u32 plane, fb_u32 level, const fe_gpu_rect_t *from,
                             const fe_gpu_rect_t *to, fb_u32 flags);
fb_i32 fe_cmd_gpu_layer_mips(fe_cmd_ring_t *, const fe_gpu_image_t *, fb_u32 kind, fb_u32 layers);
fb_i32 fe_cmd_gpu_copy_levels(fe_cmd_ring_t *, fb_u32 src, fb_u32 dst, fb_u32 from,
                              fb_u32 to, fb_u32 w, fb_u32 h, fb_u32 src_level, fb_u32 dst_level);
/* GPU_VIEW may supply one mask and two equations for each additional colour. */
fb_i32 fe_cmd_gpu_color_state(fe_cmd_ring_t *, const fe_gpu_rect_t *, const fe_gpu_rect_t *,
                              float lo, float hi, const fe_gpu_state_t *,
                              const fe_gpu_color_t *extra, fb_u32 count);
fb_i32 fe_cmd_gpu_state(fe_cmd_ring_t *, const fe_gpu_rect_t *, const fe_gpu_rect_t *,
                        float lo, float hi, const fe_gpu_state_t *);
fb_i32 fe_cmd_gpu_view(fe_cmd_ring_t *, const fe_gpu_rect_t *viewport,
                       const fe_gpu_rect_t *scissor, float min_depth, float max_depth);

/* One outstanding request per cart. Read packed rows until the next accepted request. */
fb_i32 fe_cmd_gpu_download(fe_cmd_ring_t *, fb_u32 tag, fb_u32 src, fb_u32 from,
                           fb_u32 width, fb_u32 height);
/* FE_RX_GPU_READY returns [f32 ns_per_tick, passes, draws, reserved],
 * then u64 pass durations in ticks and u64 visibility results (nonzero = visible).
 * Zero ns_per_tick means timing unavailable. Untagged visibility stays on GPU. */
fb_i32 fe_cmd_gpu_query(fe_cmd_ring_t *, fb_u32 tag, fb_u32 flags, fb_u32 id, fb_u32 offset);
fb_i32 fe_cmd_gpu_fence(fe_cmd_ring_t *, fb_u32 tag);
fb_i32 fe_gpu_read(fe_host_h, fb_u32 tag, fb_u32 offset, fb_u8 *dst, fb_u32 len);
/* Ordered transfers between distinct IDs. A start is a byte offset for
 * storage or (y<<16)|x for an image. Width counts texels if either end
 * is an image and words otherwise. Mixed rows have 256-byte pitch alignment. */
fb_i32 fe_cmd_gpu_copy(fe_cmd_ring_t *, fb_u32 src, fb_u32 dst, fb_u32 from, fb_u32 to,
                       fb_u32 width, fb_u32 height);
fb_i32 fe_cmd_gpu_buffer(fe_cmd_ring_t *, fb_u32 id, fb_u32 capacity, fb_u32 offset,
                         const fb_u8 *bytes, fb_u32 length);
/* A checked word range in an existing buffer. The portable binding offset
 * is 256-byte aligned. A null range preserves the short record. */
typedef struct { fb_u32 id, offset, bytes; } fe_gpu_range_t;
/* GPU_RUN keeps the original two sampler bytes. Bits 12..15 carry the
 * source and detail W modes. Zero means nearest and clamp. 4x requires linear filters.
 * Invalid arguments yield program zero, rejected by every encoder. */
#define FE_SAMPLE_MIN_LINEAR 1U
#define FE_SAMPLE_MAG_LINEAR 2U
#define FE_SAMPLE_MIP_LINEAR 4U
#define FE_SAMPLE_LINEAR 7U
#define FE_SAMPLE_ANISO4 8U
#define FE_SAMPLE_REPEAT_U 16U
#define FE_SAMPLE_MIRROR_U 32U
#define FE_SAMPLE_REPEAT_V 64U
#define FE_SAMPLE_MIRROR_V 128U
#define FE_SAMPLE_REPEAT 80U
#define FE_SAMPLE_MIRROR 160U
#define FE_SAMPLE_REPEAT_W 256U
#define FE_SAMPLE_MIRROR_W 512U
/* W=3 selects a 2D comparison. OR with FE_CMP_* and optional U/V
 * address modes. Linear filtering averages the four test results. */
#define FE_SAMPLE_COMPARE 768U
#define FE_COMPARE_LINEAR 8U
#define FE_PROGRAM_MASK 4095U /* upper 20 bits carry two sampler descriptors */
#define FE_PROGRAM_ID(word) ((word)&FE_PROGRAM_MASK)
#define FE_PROGRAM_SAMPLER(word,i) ((((word)>>(16U+8U*(i)))&255U) | (((word)>>(4U+2U*(i)))&768U))
fb_u32 fe_gpu_sampled(fb_u32 program, fb_u32 source, fb_u32 detail);

/* Apply to the next instance batch. first_instance biases the shader ID,
 * while the first encoded row always applies to the first local instance. */
typedef struct { fb_u32 first, count; fb_i32 vertex_offset; fb_u32 first_instance; } fe_gpu_span_t;
/* SDL-shaped records start offset bytes into the root. A zero byte stride
 * selects packed records. The two maxima apply independently to each draw.
 * [elements,instances,first,(indexed only: signed vertex offset),first instance] */
typedef struct { fb_u32 offset, count, stride, max_elements; } fe_gpu_list_t;
fb_i32 fe_cmd_gpu_draw(fe_cmd_ring_t *, fb_u32 program, fb_u32 repeat, fb_u32 primitive,
                       const fe_gpu_span_t *, fb_u32 src, fb_u32 aux, const float *args,
                       const fe_gpu_range_t *root);
fb_i32 fe_cmd_gpu_draws(fe_cmd_ring_t *, fb_u32 program, fb_u32 max_instances, fb_u32 primitive,
                        const fe_gpu_list_t *, fb_u32 src, fb_u32 aux, const float *args,
                        const fe_gpu_range_t *root);
/* Finish a span or list with no fixed vertex or instance records.
 * Supply repeat >= 1. Plain draws take NULL,0. Indexed draws name a
 * byte range and an element width of 2 or 4. first is relative to it. */
fb_i32 fe_cmd_gpu_pull(fe_cmd_ring_t *, const fe_gpu_range_t *indices, fb_u32 width,
                       fb_u32 material, fb_u32 flags);
/* Counts are workgroups, or per-axis maxima when flags is FE_GPU_INDIRECT.
 * The first three words of an indirect argument range select the actual grid. */
fb_i32 fe_cmd_gpu_grid(fe_cmd_ring_t *, fb_u32 program, fb_u32 dst, const fb_u32 *groups,
                       fb_u32 flags, fb_u32 src, fb_u32 aux, const float *args,
                       const fe_gpu_range_t *root);
/* dst with h=0 launches w storage invocations. Without dst, w optionally
 * broadcasts one row to w instances of the immediately following draw. */
fb_i32 fe_cmd_gpu_invoke(fe_cmd_ring_t *, fb_u32 program, fb_u32 dst, fb_u32 w, fb_u32 h,
                         fb_u32 src, fb_u32 aux, const float *args, const fe_gpu_range_t *root);
fb_i32 fe_cmd_gpu_run(fe_cmd_ring_t *, fb_u32 program, fb_u32 dst, fb_u32 w, fb_u32 h,
                      fb_u32 src, fb_u32 aux, const float *args);

fb_i32 fe_cmd_push_surface_destroy(fe_cmd_ring_t *, fb_u32 handle);
int fe_surface_locate(fb_i32 px, fb_i32 py, const fe_surf_composite_t *, fb_u32 *out_x, fb_u32 *out_y);
fb_i32 fe_cmd_push_host_intent(fe_cmd_ring_t *, fb_u32 intent,
                               const fb_u8 *body, fb_u32 body_len);
fb_i32 fe_cmd_push_draw_instances(fe_cmd_ring_t *, fb_u32 mesh, fb_u32 tex,
                                 fb_u32 flags, fb_u32 layers, const fe_draw_instance_t *, fb_u32 count);
fb_i32 fe_cmd_push_draw_mesh(fe_cmd_ring_t *, const fe_cmd_draw_mesh_t *);
fb_i32 fe_cmd_push_ui(fe_cmd_ring_t *, fb_u32, float);
fb_i32 fe_cmd_push_position(fe_cmd_ring_t *, fb_u16, fb_u32, const float *);
void fe_write_vertex(fb_u8 *, const fe_vtx_t *);
fb_i32 fe_cmd_mesh_vertices(fe_cmd_ring_t *, fb_u32 id, fb_u32 nv, fb_u32 ni,
                            fb_u32 first, const fb_u8 *vertices, fb_u32 count);
void fe_read_vertex(const fb_u8 *, fe_vtx_t *);
fb_i32 fe_tx_validate_features(const fb_u8 *, fb_u32, fb_u32 features, fb_u32 caps,
                               const fe_budget_t *, fb_u32 abi);
fb_i32 fe_tx_validate_version(const fb_u8 *, fb_u32, fb_u32 caps, const fe_budget_t *, fb_u32 abi);
fb_i32 fe_tx_validate_budget(const fb_u8 *, fb_u32, fb_u32 caps, const fe_budget_t *);
fb_i32 fe_tx_validate(const fb_u8 *, fb_u32, fb_u32 caps);
/* For immutable validated input only. Skips bulk instance, vertex and index scans. */
fb_i32 fe_tx_next_validated(const fb_u8 *, fb_u32, fb_u32 caps, fb_u32 *cursor, fe_view_t *);
fb_i32 fe_tx_next(const fb_u8 *, fb_u32, fb_u32 caps, fb_u32 *cursor, fe_view_t *);

fb_i32 fe_request_decode(fb_u32, const fb_u8 *, fb_u32, fe_view_t *);
fb_i32 fe_world_request(const fe_view_t *, fb_u8 *, fb_u32);
fb_i32 fe_reply_encode(const fe_view_t *, const fb_u32 *ids, const fe_world_tri_t *, fb_u8 *, fb_u32);
fb_i32 fe_world_result(fb_u32, const fb_u8 *, fb_u32, fe_view_t *);
fb_i32 fe_world_move_slide(fe_host_h, const fe_move_slide_in_t *, fe_move_slide_out_t *);
fb_i32 fe_world_query_tris(fe_host_h, const float *, const float *, fb_u32, fb_u8 *, fb_u32);
/* Guest helpers, no new wire operations. read_at returns a byte count. */
fb_i32 fe_read_at(fe_host_h, const char *, fb_u32 offset, fb_u8 *, fb_u32);
fb_i32 fe_read_file(fe_host_h, const char *, fb_u8 *, fb_u32);
/* One RGBA8 texture upload. Fill every pixel before
 * returning the positive byte count. On failure no frame bytes are written. */
fb_i32 fe_frame_rgba8(fb_u8 *tx, fb_u32 cap, fb_u32 texture, fb_u32 width,
                      fb_u32 height, fb_u8 **pixels);

#include "fe_gpu.h"
/* One tick returns its complete tx length or an error. */
fb_i32 fe_cart_init(fe_host_h);
fb_i32 fe_cart_tick(fe_host_h, const fb_u8 *, fb_u32, fb_u8 *, fb_u32);
void fe_cart_destroy(void);
#endif
