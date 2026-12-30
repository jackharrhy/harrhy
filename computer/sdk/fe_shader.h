#ifndef FE_SHADER_H
#define FE_SHADER_H

/* Shader program profile checking and policy API.
 * Included by fe_posix.h; may also be included standalone by offline tools
 * and host validators that already define fb_u8 / fb_u32. */

#define FE_PROGRAM_ALLOW_LOOPS 1U

#define FE_SAMPLER_MODE_NONE    0U
#define FE_SAMPLER_MODE_FILTER  1U
#define FE_SAMPLER_MODE_COMPARE 2U

typedef struct fe_program_policy {
    fb_u32 flags;
} fe_program_policy_t;

typedef struct fe_shader_slot {
    fb_u8 view;         /* 0 = flat/none, or FE_IMAGE_ARRAY/CUBE/VOLUME / FE_VIEW_* */
    fb_u8 sampler_mode; /* FE_SAMPLER_MODE_NONE | FILTER | COMPARE */
    fb_u8 is_depth;     /* 1 if depth plane read */
    fb_u8 is_both;      /* 1 if flat & layered conflict-free dual input */
} fe_shader_slot_t;

typedef struct fe_program_info {
    fb_u8 stage;
    fb_u8 color_outputs;
    fb_u16 reserved;
    fb_u32 grid_group_charge_bytes;
    fe_shader_slot_t inputs[2];
    const char *error_reason;
    fb_u32 error_offset;
} fe_program_info_t;

/* Preferred structured inspection API. Returns FE_OK (0) on success, or
 * FE_ERR_INVALID with error_reason/error_offset populated. */
fb_i32 fe_program_inspect(const fb_u8 *wgsl, fb_u32 bytes,
                          const fe_program_policy_t *policy,
                          fe_program_info_t *out);

fb_u32 fe_program_check_policy(const fb_u8 *wgsl, fb_u32 bytes,
                               const fe_program_policy_t *policy,
                               fb_u32 *input_mask, const char **reason,
                               fb_u32 *offset);
fb_u32 fe_program_check(const fb_u8 *wgsl, fb_u32 bytes, fb_u32 *input_mask,
                        const char **reason, fb_u32 *offset);
fb_u32 fe_program_inputs(const fb_u8 *wgsl, fb_u32 bytes, fb_u32 *input_mask);
fb_u32 fe_program_profile(const fb_u8 *wgsl, fb_u32 bytes);
int fe_fragment_profile(const fb_u8 *wgsl, fb_u32 bytes);

#endif /* FE_SHADER_H */
