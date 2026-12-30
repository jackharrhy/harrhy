package rules

foreign import sdk "footbag.o"
foreign sdk {
    fb_bom_decode :: proc "c"(arg0: [^]u8, arg1: u32, arg2: [^]fb_bom_t) -> i32 ---
    fe_program_inputs :: proc "c"(arg0: [^]u8, bytes: u32, input_mask: [^]u32) -> u32 ---
    fe_program_inspect :: proc "c"(wgsl: [^]u8, bytes: u32, policy: ^fe_program_policy_t, out: ^fe_program_info_t) -> i32 ---
    fe_grid_group_bytes :: proc "c"(arg0: [^]u8, bytes: u32) -> u32 ---
    fe_host_caps_encode :: proc "c"(arg0: [^]fe_host_caps_t, arg1: [^]u8, arg2: u32) -> i32 ---
    fe_host_caps_v2_encode :: proc "c"(arg0: [^]fe_host_caps_v2_t, arg1: [^]u8, arg2: u32) -> i32 ---
    fe_marshal_validate :: proc "c"(slab: fe_bytes_t) -> i32 ---
    fe_tick_encode :: proc "c"(arg0: [^]u8, arg1: u32, arg2: [^]fe_tick_in_t) -> i32 ---
    fb_color_neutral :: proc "c"(step_idx: u32) -> fb_oklab_t ---
    fb_color_warm :: proc "c"(step_idx: u32) -> fb_oklab_t ---
    fb_oklab_to_srgb8 :: proc "c"(lab: fb_oklab_t, alpha: u8) -> u32 ---
    fb_color_matrix :: proc "c"(hue_idx: u32, l_idx: u32, grade: u32) -> fb_oklab_t ---
    fb_oklab_mix :: proc "c"(a: fb_oklab_t, b: fb_oklab_t, t: f32) -> fb_oklab_t ---
    fe_rx_validate :: proc "c"(arg0: [^]u8, arg1: u32, arg2: [^]fe_tick_in_t, dropped_out: [^]u32) -> i32 ---
    fe_tick_decode :: proc "c"(arg0: [^]u8, arg1: u32, arg2: [^]fe_tick_in_t) -> i32 ---
    fe_rx_next :: proc "c"(arg0: [^]u8, arg1: u32, cursor: [^]u32, arg3: [^]fe_rx_event_t) -> i32 ---
    fe_tx_validate_features :: proc "c"(arg0: [^]u8, arg1: u32, features: u32, caps: u32, arg4: [^]fe_budget_t, abi: u32) -> i32 ---
    fe_tx_next_validated :: proc "c"(arg0: [^]u8, arg1: u32, caps: u32, cursor: [^]u32, arg4: [^]fe_view_t) -> i32 ---
    fe_gpu_plan :: proc "c"(arg0: [^]fe_gpu_caps_t, arg1: [^]fe_gpu_image_t, arg2: [^]fe_gpu_layout_t, arg3: [^]fe_gpu_plan_t) -> i32 ---
    fe_gpu_block :: proc "c"(format: u32) -> fe_gpu_block_t ---
    fe_gpu_format :: proc "c"(arg0: [^]fe_gpu_caps_t, format: u32, arg2: [^]fe_gpu_format_t) -> i32 ---
    fe_gpu_image_bytes :: proc "c"(format: u32, samples: u32, w: u32, h: u32) -> u32 ---
    fe_gpu_chain_bytes :: proc "c"(format: u32, w: u32, h: u32, levels: u32) -> u32 ---
    fe_gpu_levels :: proc "c"(w: u32, h: u32) -> u32 ---
    fb_vec_validate :: proc "c"(data: [^]u8, len: u32, out_view: [^]fb_vec_view_t) -> i32 ---
    fb_vec_validate_ex :: proc "c"(data: [^]u8, len: u32, allow_external_slab_refs: i32, out_view: [^]fb_vec_view_t) -> i32 ---
    fb_vec_pack_gpu :: proc "c"(data: [^]u8, len: u32, pack: [^]fb_vec_gpu_pack_t) -> i32 ---
    fb_vec_asset_charge :: proc "c"(slab_bytes: u32, curve_count: u32, shape_count: u32) -> u32 ---
    fb_vec_paper_rgba8 :: proc "c"(paper_id: u8) -> u32 ---
    fb_vec_pen_rgba8 :: proc "c"(paper_id: u8, pen_id: u8) -> u32 ---
    fb_vec_to_svg_ex :: proc "c"(data: [^]u8, len: u32, paper_override: u8, title: [^]u8, out: [^]fb_buf_t) -> i32 ---
    fb_vec_to_rgba_ex :: proc "c"(data: [^]u8, len: u32, paper_override: u8, rgba_out: [^]u8, out_w: u32, out_h: u32) -> i32 ---
    fb_theme_preset_bytes :: proc "c"(preset_id: u32, out: [^]u8, out_cap: u32) -> i32 ---
    fb_theme_validate_bytes :: proc "c"(buf: [^]u8, len: u32) -> i32 ---
}
