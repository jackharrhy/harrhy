package rules

fb_buf_t :: struct {
    data: [^]u8,
    cap: u32,
    len: u32,
    overflow: i32,
}

fe_program_policy_t :: struct {
    flags: u32,
}

fe_shader_slot_t :: struct {
    view: u8,
    sampler_mode: u8,
    is_depth: u8,
    is_both: u8,
}

fe_program_info_t :: struct {
    stage: u8,
    color_outputs: u8,
    reserved: u16,
    grid_group_charge_bytes: u32,
    inputs: [2]fe_shader_slot_t,
    error_reason: [^]u8,
    error_offset: u32,
}

fb_pack_view_t :: struct {
    total_bytes: u32,
    slot_count: u32,
    entry_count: u32,
    entries_off: u32,
    paths_off: u32,
    paths_len: u32,
    data_off: u32,
    data_len: u32,
}

fe_bytes_t :: struct {
    p: [^]u8,
    n: u32,
}

fb_oklab_t :: struct {
    L: f32,
    a: f32,
    b: f32,
}

fe_rx_event_t :: struct {
    tag: u32,
    subtick_us: u32,
    seq: u32,
    u: [6]u32,
    f: [6]f32,
    off: u32,
    len: u32,
}

// Offsets are relative to the arena on native and absolute in Wasm memory.
// Keep the staging ring and the adjacent typed pools aligned to 16 bytes.
Inventory :: struct #align(16) {
    staging_bytes: u32,
    _padding: [12]u8,
    initial_stage: [FB_BOM_BYTES]u8,
    out_buf: [4194304]u8,
    rx_buf: [15440]u8,
    caps_buf: [144]u8,
    device_profile: [16]u32,
    slug_sizes: [13]u32,
    slug_pages, band_base, prepared_directory: u32,
    band_moved: bool,
    pool_curves: []f32,
    pool_bands: []u32,
    pool_shapes: []u8,
    pool_clips: []u8,
    pool_instances: []u8,
    pack_bands: []u32,
    static_insts: []u8,
    static_clips: []u8,
    tx_buf: [^]u8,
    budget: fe_budget_t,
    stage_b_parent: u32,
    catalog_count: u32,
    import_ports: []import_port_t,
    prov_ram_bytes: u32,
    prov_features: u32,
    prov_authority: u32,
    prov_devices: u32,
    prov_coproc: u32,
    storage_bytes: u32,
    gpu_caps: fe_gpu_caps_t,
    program_count: u32,
    program_kind: [FE_PROGRAM_MASK+1]u8,
    program_inputs: [FE_PROGRAM_MASK+1]u32,
    grid_group_bytes: [FE_PROGRAM_MASK+1]u32,
    prov_dt_units: u32,
    prov_max_syscalls: u32,
    prov_max_syscall_io: u32,
    prov_max_init_io: u32,
    prov_max_file_bytes: u32,
    prov_max_live_assets: u32,
    prov_disp_w: u32,
    prov_disp_h: u32,
    provisioned: u32,
    rx_write: u32,
    scene_at: u32,
    query_passes: u32,
    query_draws: u32,
    slabs: [64]static_slab_t,
    slab_order: [64]u8,
    slab_order_len: u32,
    tex: [^]tracked_tex_t,
    tex_capacity: u32,
    tex_pages: u32,
    tex_count: u32,
    prepared_tex_count: u32,
    mesh: [^]mesh_binding_t,
    prepared_mesh: [^]mesh_binding_t,
    mesh_count: u32,
    prepared_mesh_count: u32,
    mesh_capacity: u32,
    slots: [^]Surface_State,
    slot_pages, slot_count: u32,
    live_asset_bytes: u32,
    static_curves: u32,
    static_shapes: u32,
    static_band_end: u32,
    static_inst_used: u32,
    static_clip_used: u32,
    dirty_curve_from: u32,
    dirty_shape_from: u32,
    dirty_band_from: u32,
    total_curves: u32,
    total_shapes: u32,
    total_band_words: u32,
    total_clips: u32,
    total_instances: u32,
    prev_ephem_shapes: u32,
    pool_geom_dirty: u32,
    pool_draw_dirty: u32,
    draw_op_dirty: u32,
    batches: [32]vec_draw_batch_t,
    batch_count: u32,
    draw_ops: [^]draw_op_t,
    draw_op_count: u32,
    composites: [^]surf_comp_t,
    composite_count: u32,
    sb_routes: [64]sb_route_t,
    sb_route_count: u32,
    sb_vps: []sb_vp_t,
    sb_vp_count: u32,
    sb_ctls: []sb_ctl_t,
    sb_ctl_count: u32,
    prep_sb_routes: [64]sb_route_t,
    prep_sb_route_count: u32,
    prep_sb_vps: []sb_vp_t,
    prep_sb_vp_count: u32,
    prep_sb_ctls: []sb_ctl_t,
    prep_sb_ctl_count: u32,
    prepared_valid: u32,
    prepared_tag: u32,
    prepared_bytes: u32,
    pending_tag: u32,
    pending_bytes: u32,
    prepared_len: u32,
    prepared_cmds: i32,
    prepared_assets: u32,
    prepared_any_static: u32,
    prepared_any_vec_draw: u32,
    prepared_any_ordered_draw: u32,
    prepared_tex: [^]tracked_tex_t,
    prep_create_count: u32,
    pack_base: u32,
    pack_capacity: u32,
    limit_kind: u32,
    limit_need: u32,
    limit_cap: u32,
    pages: u32,
    ram_pages: u32,
    assets: u32,
    files: u32,
    init_bytes: u32,
}

mesh_binding_t :: struct {
    id: u32,
    bytes: u32,
    indices: u32,
    vertices: u32,
    drawn: u8,
}

static_slab_t :: struct {
    present: u8,
    slab_bytes: u32,
    charge_bytes: u32,
    paper_id: u32,
    medium_id: u32,
    w_mm_x10: u32,
    h_mm_x10: u32,
    curve_off: u32,
    curve_count: u32,
    shape_off: u32,
    shape_count: u32,
    band_off: u32,
    band_payload_words: u32,
    inst_off: u32,
    inst_count: u32,
    clip_off: u32,
    clip_count: u32,
}

Surface_State :: struct {
    live, pending: surf_slot_t,
    sealed: u8,
    create: prep_create_t,
}

surf_slot_t :: struct {
    present: u8,
    generation: u16,
    w: u32,
    h: u32,
    charge_bytes: u32,
}

vec_draw_batch_t :: struct {
    first_instance: u32,
    instance_count: u32,
    clear_to_paper: u32,
    paper_id: u32,
    w_mm_x10: u32,
    h_mm_x10: u32,
    medium_id: u32,
}

draw_op_t :: struct {
    kind: u8,
    index: u32,
}

surf_comp_t :: struct {
    handle: u32,
    filter: u32,
    epoch: u32,
    src_x: u32,
    src_y: u32,
    src_w: u32,
    src_h: u32,
    dst_x: i32,
    dst_y: i32,
    dst_w: u32,
    dst_h: u32,
    clip_x: i32,
    clip_y: i32,
    clip_w: u32,
    clip_h: u32,
    args: [4]u32,
}

prep_create_t :: struct {
    handle: u32,
    w: u32,
    h: u32,
}

sb_route_t :: struct {
    handle: u32,
    epoch: u32,
    ev_kind: u32,
    u: [6]u32,
    data_len: u32,
    data: [256]u8,
}

sb_vp_t :: struct {
    handle: u32,
    epoch: u32,
    w: u32,
    h: u32,
    dpr_x100: u32,
}

sb_ctl_t :: struct {
    port: u32,
    ctl_op: u32,
    handle: u32,
    arg: [3]u32,
}

tracked_tex_t :: struct {
    used: u8,
    has_palette: u8,
    resident: u8,
    target: u8,
    id: u32,
    w: u32,
    h: u32,
    charge_bytes: u32,
    format: u32,
    last_level: u32,
    depth: u32,
    msaa: u16,
    discarded: u16,
    shape: u32,
}

fe_gpu_block_t :: struct {
    w: u32,
    h: u32,
    bytes: u32,
}

copy_box_t :: struct {
    block: fe_gpu_block_t,
    w: u32,
    h: u32,
    d: u32,
    pitch: u32,
    rows: u32,
}

fb_bom_t :: struct {
    magic: u32,
    schema: u32,
    min_ram_kib: u32,
    pref_ram_kib: u32,
    min_tx_kib: u32,
    pref_tx_kib: u32,
    min_init_mfuel: u32,
    pref_init_mfuel: u32,
    min_tick_mfuel: u32,
    pref_tick_mfuel: u32,
    min_syscalls: u32,
    pref_syscalls: u32,
    min_instances: u32,
    pref_instances: u32,
    min_commands: u32,
    pref_commands: u32,
    min_live_instance_kib: u32,
    pref_live_instance_kib: u32,
    min_live_asset_kib: u32,
    pref_live_asset_kib: u32,
    min_file_kib: u32,
    pref_file_kib: u32,
    min_init_io_kib: u32,
    pref_init_io_kib: u32,
    req_feature_bits: u32,
    pref_feature_bits: u32,
    req_device_bits: u32,
    req_world_query_mask: u32,
    req_layout_mask: u32,
    req_coproc_bits: u32,
    min_dt_units_300: u32,
    max_dt_units_300: u32,
    reserved: [4]u32,
}

fe_budget_t :: struct {
    max_tx_bytes: u32,
    max_commands: u32,
    max_frame_instances: u32,
    max_decoded_bytes: u32,
    max_live_instance_bytes: u32,
    max_instance_buffers: u32,
}

fe_gpu_caps_t :: struct {
    granted: u32,
    max_edge: u32,
    features: u32,
}

fe_host_caps_v2_t :: struct {
    prefix: fe_host_caps_t,
    provisioned_ram_bytes: u32,
    granted_coproc_bits: u32,
    reserved: [2]u32,
}

fe_host_caps_t :: struct {
    schema: u32,
    bytes: u32,
    fe_abi: u32,
    feature_bits: u32,
    device_bits: u32,
    instance_layout_mask: u32,
    world_query_mask: u32,
    material_profile: u32,
    display_width: u32,
    display_height: u32,
    refresh_millihz: u32,
    pcm_rate: u32,
    max_tx_bytes: u32,
    max_commands: u32,
    max_decoded_bytes: u32,
    max_instances_per_batch: u32,
    max_frame_instances: u32,
    max_live_instance_bytes: u32,
    max_instance_buffers: u32,
    max_texture_edge: u32,
    max_texture_bytes: u32,
    max_mesh_bytes: u32,
    max_dynamic_tris_bytes: u32,
    max_live_asset_bytes: u32,
    max_request: u32,
    max_response: u32,
    max_syscalls: u32,
    max_syscall_io: u32,
    max_init_io: u32,
    max_file_bytes: u32,
    max_pcm_frames: u32,
    granted_authority: u32,
}

fe_tick_in_t :: struct {
    tick: u32,
    time_units_300: u32,
    dt_units_300: u32,
    dt_sec: f32,
    move_forward: f32,
    move_right: f32,
    look_yaw: f32,
    look_pitch: f32,
    buttons: u32,
    buttons_pressed: u32,
    buttons_released: u32,
    key_mods: u32,
}

import_port_t :: struct {
    present: u8,
    handle: u32,
    epoch: u32,
    w: u32,
    h: u32,
    prev_handle: u32,
    prev_epoch: u32,
}

fe_view_t :: struct {
    op: u32,
    u: [6]u32,
    f: [10]f32,
    off: [3]u32,
    len: [3]u32,
}

fe_gpu_image_t :: struct {
    id: u32,
    w: u32,
    h: u32,
    format: u32,
    levels: u32,
}

fe_gpu_layout_t :: struct {
    kind: u32,
    layers: u32,
    samples: u32,
    retain: u32,
    separate: u32,
}

fe_gpu_plan_t :: struct {
    uses: u32,
    bytes: u32,
}

fe_gpu_format_t :: struct {
    block: fe_gpu_block_t,
    uses: u32,
    sample_counts: u32,
}

fb_vec_view_t :: struct {
    schema_rev: u32,
    w_mm_x10: u32,
    h_mm_x10: u32,
    paper_id: u32,
    medium_id: u32,
    flags: u32,
    font_ascender_em: f32,
    font_descender_em: f32,
    font_line_gap_em: f32,
    slab: [^]u8,
    slab_len: u32,
    curves_ptr: [^]u8,
    curve_count: u32,
    shapes_ptr: [^]u8,
    shape_count: u32,
    instances_ptr: [^]u8,
    instance_count: u32,
    clips_ptr: [^]u8,
    clip_count: u32,
    glyphs_ptr: [^]u8,
    glyph_count: u32,
}

fb_vec_gpu_pack_t :: struct {
    curves_f32: [^]f32,
    curves_cap_floats: u32,
    curves_floats_written: u32,
    shapes: [^]fb_vec_gpu_shape_t,
    shapes_cap: u32,
    shapes_written: u32,
    band_words: [^]u32,
    band_words_cap: u32,
    band_words_written: u32,
    max_band_pop: u32,
}

fb_vec_gpu_shape_t :: struct {
    min_x: f32,
    min_y: f32,
    max_x: f32,
    max_y: f32,
    band_x_count: u32,
    band_y_count: u32,
    hband_off: u32,
    vband_off: u32,
}
