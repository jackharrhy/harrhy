package rules

staging_ptr :: proc "contextless"(lease: ^Inventory) -> u32 {
    return u32(int(uintptr(lease.tx_buf) - address_base(lease)))
}

staging_cap :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.staging_bytes
}

rx_ptr :: proc "contextless"(lease: ^Inventory) -> u32 {
    return u32(int(uintptr(raw_data(lease.rx_buf[:])) - address_base(lease)))
}

rx_cap :: proc "contextless"() -> u32 {
    return (80 + 15360)
}

out_ptr :: proc "contextless"(lease: ^Inventory) -> u32 {
    return u32(int(uintptr(raw_data(lease.out_buf[:])) - address_base(lease)))
}

out_cap :: proc "contextless"() -> u32 {
    return (4 << 20)
}

caps_ptr :: proc "contextless"(lease: ^Inventory) -> u32 {
    return u32(int(uintptr(raw_data(lease.caps_buf[:])) - address_base(lease)))
}

bom_validate_and_provision :: proc "contextless"(lease: ^Inventory, bom_len: u32, init_pages: u32, max_pages: u32, has_webgpu: u32, has_rx_cap: u32, disp_w: u32, disp_h: u32, granted_auth: u32) -> i32 {
    b: fb_bom_t
    host_features: u32
    host_devices: u32
    host_coproc: u32
    asset_limit: u32
    lower_pages: u32
    upper_pages: u32
    pref_pages: u32
    grant_pages: u32
    dt_pick: u32
    tx_bytes: u32
    commands: u32
    max_insts: u32
    live_inst: u32
    live_assets: u32
    max_syscalls: u32
    max_file: u32
    max_init_io: u32
    decoded: u32
    if ((bom_len != FB_BOM_BYTES) || (fb_bom_decode(lease.tx_buf, bom_len, cast([^]fb_bom_t)(&b)) != FE_OK)) {
        return FE_ERR_INVALID
    }
    host_features = (((FE_FEATURE_BASE_V1 | FE_FEATURE_VECTOR_SLAB) | FE_FEATURE_SURFACES) | (FE_FEATURE_RX_RING if has_rx_cap != 0 else 0))
    host_devices = (((FE_DEVICE_DISPLAY | FE_DEVICE_AUDIO) | FE_DEVICE_INPUT) | (FE_DEVICE_GPU if has_webgpu != 0 else 0))
    host_coproc = (FE_COPROC_GTE_SIMD128 | ((((((((FE_COPROC_SLUG_GPU | FE_COPROC_MESH_SAMPLER) | FE_COPROC_GPU_WORK) | FE_COPROC_RASTER) | FE_COPROC_DEPTH) | FE_COPROC_PASS) | FE_COPROC_BLEND) | FE_COPROC_FRAGMENT) if has_webgpu != 0 else 0))
    if (has_webgpu & 2) != 0 {
        host_coproc |= FE_COPROC_CLIP_TRIS
    }
    if (has_webgpu & 4) != 0 {
        host_coproc |= FE_COPROC_TARGET
    }
    if (has_webgpu & 8) != 0 {
        host_coproc |= FE_COPROC_PROGRAM
    }
    if (has_webgpu & 16) != 0 {
        host_coproc |= FE_COPROC_STORAGE
    }
    if (has_webgpu & 32) != 0 {
        host_coproc |= FE_COPROC_ARGUMENTS
    }
    if (has_webgpu & 64) != 0 {
        host_coproc |= FE_COPROC_MIPMAPS
    }
    if (has_webgpu & 128) != 0 {
        host_coproc |= FE_COPROC_COPY
    }
    if (has_webgpu & 524288) != 0 {
        host_coproc |= FE_COPROC_MESH_TARGET
    }
    if ((b.req_coproc_bits & FE_COPROC_MESH_TARGET) != 0 && (((b.req_coproc_bits & FE_COPROC_PROGRAM) == 0) || ((b.req_coproc_bits & FE_COPROC_FORMATS) == 0))) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 262144) != 0 {
        host_coproc |= FE_COPROC_SAMPLERS
    }
    if ((b.req_coproc_bits & FE_COPROC_SAMPLERS) != 0 && ((b.req_coproc_bits & FE_COPROC_PROGRAM) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 131072) != 0 {
        host_coproc |= FE_COPROC_SAMPLED_DEPTH
    }
    if ((b.req_coproc_bits & FE_COPROC_SAMPLED_DEPTH) != 0 && (((b.req_coproc_bits & FE_COPROC_PROGRAM) == 0) || ((b.req_coproc_bits & FE_COPROC_FORMATS) == 0))) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 65536) != 0 {
        host_coproc |= FE_COPROC_GRID
    }
    if ((b.req_coproc_bits & FE_COPROC_GRID) != 0 && ((b.req_coproc_bits & FE_COPROC_STORAGE) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 32768) != 0 {
        host_coproc |= FE_COPROC_LEVELS
    }
    if ((b.req_coproc_bits & FE_COPROC_LEVELS) != 0 && (((b.req_coproc_bits & FE_COPROC_VIEW) == 0) || ((b.req_coproc_bits & FE_COPROC_FORMATS) == 0))) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 16384) != 0 {
        host_coproc |= FE_COPROC_STATE
    }
    if ((b.req_coproc_bits & FE_COPROC_STATE) != 0 && (((b.req_coproc_bits & FE_COPROC_VIEW) == 0) || ((b.req_coproc_bits & FE_COPROC_PROGRAM) == 0))) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 2097152) != 0 {
        host_coproc |= FE_COPROC_LAYERS
    }
    if ((b.req_coproc_bits & FE_COPROC_LAYERS) != 0 && (((b.req_coproc_bits & FE_COPROC_LEVELS) == 0) || ((b.req_coproc_bits & FE_COPROC_COPY) == 0))) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 1048576) != 0 {
        host_coproc |= FE_COPROC_PULL
    }
    if ((b.req_coproc_bits & FE_COPROC_PULL) != 0 && (((b.req_coproc_bits & FE_COPROC_DRAW) == 0) || ((b.req_coproc_bits & FE_COPROC_STORAGE) == 0))) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 8192) != 0 {
        host_coproc |= FE_COPROC_DRAW
    }
    if ((b.req_coproc_bits & FE_COPROC_DRAW) != 0 && ((b.req_coproc_bits & FE_COPROC_PROGRAM) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 4096) != 0 {
        host_coproc |= FE_COPROC_QUERY
    }
    if ((b.req_coproc_bits & FE_COPROC_QUERY) != 0 && ((b.req_coproc_bits & FE_COPROC_DOWNLOAD) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 2048) != 0 {
        host_coproc |= FE_COPROC_FORMATS
    }
    if (has_webgpu & 1024) != 0 {
        host_coproc |= FE_COPROC_INDIRECT
    }
    if ((b.req_coproc_bits & FE_COPROC_INDIRECT) != 0 && ((b.req_coproc_bits & FE_COPROC_ARGUMENTS) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if (has_webgpu & 512) != 0 {
        host_coproc |= FE_COPROC_VIEW
    }
    if ((has_webgpu & 256) != 0 && has_rx_cap != 0) {
        host_coproc |= FE_COPROC_DOWNLOAD
    }
    if ((b.req_coproc_bits & FE_COPROC_DOWNLOAD) != 0 && (((b.req_coproc_bits & FE_COPROC_COPY) == 0) || ((b.req_feature_bits & FE_FEATURE_RX_RING) == 0))) {
        return FE_ERR_UNSUPPORTED
    }
    if ((b.req_coproc_bits & FE_COPROC_ARGUMENTS) != 0 && ((b.req_coproc_bits & FE_COPROC_STORAGE) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if ((b.req_coproc_bits & (((FE_COPROC_MIPMAPS | FE_COPROC_COPY) | FE_COPROC_VIEW) | FE_COPROC_FORMATS)) != 0 && ((b.req_coproc_bits & FE_COPROC_TARGET) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if ((b.req_coproc_bits & (FE_COPROC_GRID | FE_COPROC_ARGUMENTS)) != 0 && ((b.req_coproc_bits & FE_COPROC_PROGRAM) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if ((b.req_coproc_bits & FE_COPROC_STORAGE) != 0 && !((b.req_coproc_bits & (FE_COPROC_PROGRAM | FE_COPROC_COPY)) != 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if ((b.req_coproc_bits & FE_COPROC_PROGRAM) != 0 && ((b.req_coproc_bits & FE_COPROC_TARGET) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if ((b.req_coproc_bits & FE_COPROC_TARGET) != 0 && ((b.req_coproc_bits & FE_COPROC_CLIP_TRIS) == 0)) {
        return FE_ERR_UNSUPPORTED
    }
    asset_limit = lease.assets
    if ((((((b.req_feature_bits & ~(host_features)) != 0) || ((b.req_device_bits & ~(host_devices)) != 0)) || ((b.req_layout_mask & ~u32(FE_LAYOUT_ALL)) != 0)) || (b.req_world_query_mask != 0)) || ((b.req_coproc_bits & ~(host_coproc)) != 0)) {
        return FE_ERR_UNSUPPORTED
    }
    if b.min_ram_kib > lease.ram_pages*64 ||
       b.min_tx_kib > FE_LAB_MAX_TX/1024 || b.min_commands > FE_LAB_MAX_DECODED/256 ||
       b.min_instances > 1<<30 || b.min_live_instance_kib > asset_limit/1024 ||
       b.min_live_asset_kib > asset_limit/1024 || b.min_syscalls > host_calls ||
       b.min_file_kib > lease.files/1024 || b.min_init_io_kib > lease.init_bytes/1024 {
        return FE_ERR_UNSUPPORTED
    }
    lower_pages = max_u32(init_pages, ceil_div_64(b.min_ram_kib))
    upper_pages = lease.ram_pages
    if ((max_pages > 0) && (max_pages < upper_pages)) {
        upper_pages = max_pages
    }
    if lower_pages > upper_pages {
        return FE_ERR_UNSUPPORTED
    }
    pref_pages = ceil_div_64(b.pref_ram_kib)
    grant_pages = pref_pages
    if grant_pages < lower_pages {
        grant_pages = lower_pages
    }
    if grant_pages > upper_pages {
        grant_pages = upper_pages
    }
    if ((b.min_dt_units_300 <= FE_TIME_STEP_60HZ) && (b.max_dt_units_300 >= FE_TIME_STEP_60HZ)) {
        dt_pick = FE_TIME_STEP_60HZ
    } else if ((b.min_dt_units_300 <= FE_TIME_STEP_100HZ) && (b.max_dt_units_300 >= FE_TIME_STEP_100HZ)) {
        dt_pick = FE_TIME_STEP_100HZ
    } else {
        dt_pick = b.min_dt_units_300
    }
    tx_bytes = min(u32(FE_LAB_MAX_TX), grant_pages*65536, b.pref_tx_kib*1024)
    tx_bytes &= ~u32(15)
    if (tx_bytes < (b.min_tx_kib * 1024)) {
        return FE_ERR_UNSUPPORTED
    }
    commands = min_u32((FE_LAB_MAX_DECODED / 256), b.pref_commands)
    max_insts = min_u32((1 << 30), b.pref_instances)
    live_inst = min_u32(asset_limit, min_u32(b.pref_live_instance_kib,FE_LAB_MAX_LIVE_INSTANCE_BYTES/1024)*1024)
    live_assets = min_u32(asset_limit, (b.pref_live_asset_kib * 1024))
    max_syscalls = min_u32(host_calls, b.pref_syscalls)
    max_file = min_u32(lease.files, (b.pref_file_kib * 1024))
    max_init_io = min_u32(lease.init_bytes, (b.pref_init_io_kib * 1024))
    if (b.min_commands > ((FE_LAB_MAX_DECODED - (b.min_tx_kib * 1024)) / 256)) {
        return FE_ERR_UNSUPPORTED
    }
    tx_bytes = min_u32(tx_bytes, (FE_LAB_MAX_DECODED - (b.min_commands * 256)))
    commands = min_u32(commands, ((FE_LAB_MAX_DECODED - tx_bytes) / 256))
    decoded = (tx_bytes + (256 * commands))
    // Keep host-visible offsets stable. Grow directory contents on demand.
    lease.scene_at = tx_bytes + commands*96
    if stage_reserve(lease,lease.scene_at+104) == 0 { return FE_ERR_NOMEM }
    reset_pool_state(lease)
    lease.budget.max_tx_bytes = tx_bytes
    lease.budget.max_commands = commands
    lease.budget.max_frame_instances = max_insts
    lease.budget.max_decoded_bytes = decoded
    lease.budget.max_live_instance_bytes = live_inst
    lease.budget.max_instance_buffers = (FE_MAX_INSTANCE_BUFFERS if (live_inst > 0) else 0)
    lease.prov_ram_bytes = (grant_pages * 65536)
    lease.prov_features = (host_features & b.pref_feature_bits)
    lease.prov_authority = (granted_auth & ((FE_CAP_FILES | FE_CAP_HOST_INTENT) | FE_CAP_EVENT))
    if ((max_syscalls == 0) || ((max_file == 0) && (max_init_io == 0))) {
        lease.prov_authority &= ~u32(FE_CAP_FILES)
    }
    lease.prov_devices = host_devices
    lease.program_count = 0
    fb_mem_zero(rawptr(raw_data(lease.program_kind[:])), u32(uintptr(size_of(lease.program_kind))))
    lease.prov_coproc = (b.req_coproc_bits | (host_coproc & FE_COPROC_SLUG_GPU))
    lease.gpu_caps.granted = lease.prov_coproc
    if lease.gpu_caps.max_edge == 0 { lease.gpu_caps.max_edge = FE_MAX_SURFACE_EDGE }
    lease.gpu_caps.features = (((has_webgpu >> 22) & ((FE_GPU_FLOAT32 | FE_GPU_BC) | FE_GPU_ASTC)) if (lease.prov_coproc & FE_COPROC_FORMATS) != 0 else 0)
    lease.prov_dt_units = dt_pick
    lease.prov_max_syscalls = max_syscalls
    lease.prov_max_syscall_io = lease.files
    lease.prov_max_init_io = max_init_io
    lease.prov_max_file_bytes = max_file
    lease.prov_max_live_assets = live_assets
    lease.prov_disp_w = (disp_w if (disp_w > 0) else 1280)
    lease.prov_disp_h = (disp_h if (disp_h > 0) else 800)
    lease.provisioned = 1
    return FE_OK
}

prov_ram_bytes :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_ram_bytes
}

prov_tx_bytes :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.budget.max_tx_bytes
}

prov_features :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_features
}

prov_authority :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_authority
}

prov_dt_units :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_dt_units
}

prov_max_syscalls :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_max_syscalls
}

prov_max_syscall_io :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_max_syscall_io
}

prov_max_init_io :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_max_init_io
}

prov_max_file_bytes :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_max_file_bytes
}

program_admit :: proc "contextless"(lease: ^Inventory, len: u32) -> u32 {
    info: fe_program_info_t
    kind: u32
    inputs: u32
    has_depth, has_view, has_filter: bool
    if len == 0 || lease.program_count >= FE_PROGRAM_MASK { return 0 }
    // The loader borrows the same growable scratch span as an FGS1 prefix.
    // Never relocate the live transaction buffer to admit a program.
    src := lease.tx_buf
    if len > lease.staging_bytes {
        if len > lease.pack_capacity { return 0 }
        src = rawptr_offset(cast([^]u8)address_base(lease),int(lease.pack_base))
    }
    if fe_program_inspect(src, len, nil, &info) != FE_OK {
        return 0
    }
    kind = u32(info.stage)
    has_depth = info.inputs[0].is_depth != 0 || info.inputs[1].is_depth != 0
    has_view = info.inputs[0].view != 0 || info.inputs[1].view != 0
    has_filter = info.inputs[0].sampler_mode != 0 || info.inputs[1].sampler_mode != 0
    if (has_depth && ((lease.prov_coproc & FE_COPROC_SAMPLED_DEPTH) == 0)) {
        return 0
    }
    if (has_view && ((lease.prov_coproc & FE_COPROC_LAYERS) == 0)) {
        return 0
    }
    if ((info.color_outputs > 1) && ((lease.prov_coproc & FE_COPROC_MESH_TARGET) == 0)) {
        return 0
    }
    if (has_filter && ((lease.prov_coproc & FE_COPROC_SAMPLERS) == 0)) {
        return 0
    }
    if ((kind == FE_PROGRAM_GRID) && ((lease.prov_coproc & FE_COPROC_GRID) == 0)) {
        return 0
    }
    if ((kind == FE_PROGRAM_STORAGE) && ((lease.prov_coproc & FE_COPROC_STORAGE) == 0)) {
        return 0
    }
    if ((kind == 0) || !((lease.prov_coproc & (FE_COPROC_FRAGMENT if (kind == FE_PROGRAM_SURFACE) else FE_COPROC_PROGRAM)) != 0)) {
        return 0
    }
    // Re-pack legacy input_mask used by prepare.odin until Slice 3 migrates it to fe_program_info_t.
    _ = fe_program_inputs(src, len, cast([^]u32)(&inputs))
    lease.program_kind[pre_inc(&lease.program_count)] = u8(kind)
    lease.program_inputs[lease.program_count] = inputs
    lease.grid_group_bytes[lease.program_count] = info.grid_group_charge_bytes
    return lease.program_count
}

program_inputs :: proc "contextless"(lease: ^Inventory, id: u32) -> u32 {
    return (lease.program_inputs[id] if (id != 0 && (id <= lease.program_count)) else 0)
}

prov_coproc_bits :: proc "contextless"(lease: ^Inventory) -> u32 {
    return lease.prov_coproc
}

encode_host_caps :: proc "contextless"(lease: ^Inventory, schema: u32, disp_w: u32, disp_h: u32) -> i32 {
    v2: fe_host_caps_v2_t
    asset_cap: u32
    if lease.provisioned == 0 {
        return FE_ERR_INVALID
    }
    if schema == FE_HOST_CAPS_GPU || schema == FE_HOST_CAPS_GPU2 || schema == FE_HOST_CAPS_GPU3 {
        fb_wr_u32(raw_data(lease.caps_buf[:]), lease.gpu_caps.granted)
        fb_wr_u32(rawptr_offset(raw_data(lease.caps_buf[:]), int(4)), lease.gpu_caps.max_edge)
        fb_wr_u32(rawptr_offset(raw_data(lease.caps_buf[:]), int(8)), lease.gpu_caps.features)
        if schema != FE_HOST_CAPS_GPU {
            fb_wr_u32(raw_data(lease.caps_buf[12:]), min(lease.storage_bytes, lease.prov_max_live_assets))
            if schema == FE_HOST_CAPS_GPU2 { return 16 }
            // A previous host can still serve GPU2. Partial profiles are never advertised.
            for value, i in lease.device_profile {
                if value == 0 { return FE_ERR_UNSUPPORTED }
                fb_wr_u32(raw_data(lease.caps_buf[28+4*i:]), value)
            }
            fb_wr_u32(raw_data(lease.caps_buf[16:]), lease.storage_bytes)
            fb_wr_u32(raw_data(lease.caps_buf[20:]), lease.prov_max_live_assets)
            fb_wr_u32(raw_data(lease.caps_buf[24:]), lease.prov_max_live_assets - min(lease.prov_max_live_assets,lease.live_asset_bytes))
            return 92
        }
        return 12
    }
    if disp_w > 0 {
        lease.prov_disp_w = disp_w
    }
    if disp_h > 0 {
        lease.prov_disp_h = disp_h
    }
    fb_mem_zero(&v2, size_of(fe_host_caps_v2_t))
    asset_cap = min_u32(lease.prov_max_live_assets, lease.budget.max_tx_bytes)
    v2.prefix.schema = schema
    v2.prefix.bytes = (FE_HOST_CAPS_V2_BYTES if (schema == FE_HOST_CAPS_SCHEMA_V2) else FE_HOST_CAPS_BYTES)
    v2.prefix.fe_abi = FE_POSIX_ABI_VERSION
    v2.prefix.feature_bits = lease.prov_features
    v2.prefix.device_bits = lease.prov_devices
    v2.prefix.instance_layout_mask = FE_LAYOUT_ALL
    v2.prefix.world_query_mask = 0
    v2.prefix.material_profile = 0
    v2.prefix.display_width = lease.prov_disp_w
    v2.prefix.display_height = lease.prov_disp_h
    v2.prefix.refresh_millihz = 60000
    v2.prefix.pcm_rate = 48000
    v2.prefix.max_tx_bytes = lease.budget.max_tx_bytes
    v2.prefix.max_commands = lease.budget.max_commands
    v2.prefix.max_decoded_bytes = lease.budget.max_decoded_bytes
    v2.prefix.max_instances_per_batch = min_u32(FE_MAX_INSTANCES_PER_BATCH, lease.budget.max_frame_instances)
    v2.prefix.max_frame_instances = lease.budget.max_frame_instances
    v2.prefix.max_live_instance_bytes = lease.budget.max_live_instance_bytes
    v2.prefix.max_instance_buffers = lease.budget.max_instance_buffers
    v2.prefix.max_texture_edge = lease.gpu_caps.max_edge
    v2.prefix.max_texture_bytes = min_u32(min_u32(FE_MAX_TEX_UPLOAD_BYTES, asset_cap), lease.budget.max_tx_bytes - min_u32(24,lease.budget.max_tx_bytes))
    v2.prefix.max_mesh_bytes = min_u32(min_u32(FE_MAX_MESH_BYTES, asset_cap), lease.budget.max_tx_bytes - min_u32(24,lease.budget.max_tx_bytes))
    v2.prefix.max_dynamic_tris_bytes = min_u32(FE_MAX_DYNAMIC_TRIS_BYTES, lease.budget.max_tx_bytes)
    v2.prefix.max_live_asset_bytes = lease.prov_max_live_assets
    v2.prefix.max_request = FE_MAX_REQUEST
    v2.prefix.max_response = FE_MAX_RESPONSE
    v2.prefix.max_syscalls = lease.prov_max_syscalls
    v2.prefix.max_syscall_io = lease.prov_max_syscall_io
    v2.prefix.max_init_io = lease.prov_max_init_io
    v2.prefix.max_file_bytes = lease.prov_max_file_bytes
    v2.prefix.max_pcm_frames = FE_MAX_PCM_FRAMES
    v2.prefix.granted_authority = lease.prov_authority
    if schema == FE_HOST_CAPS_SCHEMA {
        return fe_host_caps_encode(cast([^]fe_host_caps_t)(&v2.prefix), raw_data(lease.caps_buf[:]), FE_HOST_CAPS_BYTES)
    }
    if schema == FE_HOST_CAPS_SCHEMA_V2 {
        v2.provisioned_ram_bytes = lease.prov_ram_bytes
        v2.granted_coproc_bits = lease.prov_coproc
        v2.reserved[0] = 0
        v2.reserved[1] = 0
        return fe_host_caps_v2_encode(cast([^]fe_host_caps_v2_t)(&v2), raw_data(lease.caps_buf[:]), FE_HOST_CAPS_V2_BYTES)
    }
    return FE_ERR_UNSUPPORTED
}

fgs1_validate :: proc "contextless"(lease: ^Inventory, len: u32) -> i32 {
    b: fe_bytes_t
    if ((len == 0) || (len > lease.staging_bytes)) {
        return FE_ERR_INVALID
    }
    b.p = lease.tx_buf
    b.n = len
    return fe_marshal_validate(b)
}

// Relocate from the end backwards. Growing storage must preserve both inventories.
reserve_tail :: proc "contextless"(lease: ^Inventory, initial_prefix: u32, slots: u32, textures: u32) -> i32 {
    prefix := initial_prefix
    stride: u32 = ((2 * size_of(tracked_tex_t)) + 1)
    tp: u32 = lease.tex_pages
    tex: [^]tracked_tex_t
    scratch: [^]tracked_tex_t
    old: u32
    pages: u32
    capacity: u32
    i: u32
    base: u32
    live: [^]mesh_binding_t
    pending: [^]mesh_binding_t
    if textures > lease.tex_capacity {
        if (textures > (4294901760 / stride)) {
            return 0
        }
        tp = (((textures * stride) + 65535) / 65536)
    }
    if (((prefix <= lease.pack_capacity) && (slots <= lease.mesh_capacity)) && (tp == lease.tex_pages)) {
        return 1
    }
    if prefix > 4294901760 {
        return 0
    }
    prefix = ((prefix + 65535) & ~u32(65535))
    if prefix < lease.pack_capacity {
        prefix = lease.pack_capacity
    }
    capacity = lease.mesh_capacity
    if slots > capacity {
        capacity = u32((uintptr((capacity * 2)) if capacity != 0 else (uintptr(65536) / (uintptr(2) * uintptr(size_of(mesh_binding_t))))))
        if ((capacity < slots) || (uintptr(capacity) > (uintptr(4294967295) / (uintptr(2) * uintptr(size_of(mesh_binding_t)))))) {
            return 0
        }
    }
    pages = (((tp - lease.tex_pages) + ((prefix - lease.pack_capacity) / 65536)) + ((((capacity - lease.mesh_capacity) * (2 * size_of(mesh_binding_t))) + 65535) / 65536))
    old = lease.pages
    if ((pages > (65535 - old)) || grow_arena(lease, old, pages) == 0) {
        return 0
    }
    if lease.pack_base == 0 {
        lease.pack_base = (old * 65536)
    }
    base = ((lease.pack_base + prefix) + (tp * 65536))
    live = cast([^]mesh_binding_t)(rawptr_offset(cast([^]u8)address_base(lease), int(base)))
    pending = live[capacity:]
    // Surface records occupy the last pages. Move them before overlapping
    // mesh or texture growth, including any pending transaction.
    dst := cast([^]Surface_State)pending[capacity:]
    if dst != lease.slots {
        for j := lease.slot_count; j > 0; j -= 1 { dst[j-1] = lease.slots[j-1] }
        lease.slots = dst
    }
    for i = lease.prepared_mesh_count; i != 0; i -= 1 {
        pending[(i - 1)] = lease.prepared_mesh[(i - 1)]
    }
    if live != lease.mesh {
        for i = lease.mesh_count; i != 0; i -= 1 {
            live[(i - 1)] = lease.mesh[(i - 1)]
        }
    }
    lease.mesh = live
    lease.prepared_mesh = pending
    tex = cast([^]tracked_tex_t)(rawptr_offset(cast([^]u8)address_base(lease), int((lease.pack_base + prefix))))
    lease.tex_capacity = ((tp * 65536) / stride)
    scratch = tex[lease.tex_capacity:]
    if scratch != lease.prepared_tex {
        for i = lease.prepared_tex_count; i != 0; i -= 1 {
            scratch[(i - 1)] = lease.prepared_tex[(i - 1)]
        }
    }
    if tex != lease.tex {
        for i = lease.tex_count; i != 0; i -= 1 {
            tex[(i - 1)] = lease.tex[(i - 1)]
        }
    }
    lease.tex = tex
    lease.prepared_tex = scratch
    lease.tex_pages = tp
    lease.mesh_capacity = capacity
    lease.pack_capacity = prefix
    return 1
}

stage_reserve :: proc "contextless"(lease: ^Inventory, bytes: u32) -> i32 {
    if bytes <= lease.staging_bytes {
        return 1
    }
    if !(reserve_tail(lease, bytes, lease.mesh_capacity, 0) != 0) {
        return 0
    }
    lease.tx_buf = rawptr_offset(cast([^]u8)address_base(lease), int(lease.pack_base))
    lease.staging_bytes = lease.pack_capacity
    return 1
}

fgs1_prefix_ptr :: proc "contextless"(lease: ^Inventory, len: u32) -> u32 {
    if len <= lease.staging_bytes {
        return staging_ptr(lease)
    }
    return (lease.pack_base if reserve_tail(lease, len, lease.mesh_capacity, 0) != 0 else 0)
}

fgs1_pack_validate_prefix :: proc "contextless"(lease: ^Inventory, prefix_len: u32, total_bytes: u32) -> i32 {
    bytes: [^]u8 = lease.tx_buf
    if prefix_len > lease.staging_bytes {
        if prefix_len > lease.pack_capacity {
            return FE_ERR_INVALID
        }
        bytes = rawptr_offset(cast([^]u8)address_base(lease), int(lease.pack_base))
    }
    return fb_pack_validate_prefix(bytes, prefix_len, total_bytes, nil)
}

fgs1_pack_validate :: proc "contextless"(lease: ^Inventory, len: u32) -> i32 {
    if ((len == 0) || (len > lease.staging_bytes)) {
        return FE_ERR_INVALID
    }
    return fb_pack_validate(lease.tx_buf, len, nil)
}

fb_meta_validate :: proc "contextless"(lease: ^Inventory, len: u32) -> i32 {
    if ((len == 0) || (len > lease.staging_bytes)) {
        return FE_ERR_INVALID
    }
    return fb_pack_validate_meta(lease.tx_buf, len)
}

fb_defs_validate :: proc "contextless"(lease: ^Inventory, len: u32) -> i32 {
    if ((len == 0) || (len > lease.staging_bytes)) {
        return FE_ERR_INVALID
    }
    return fb_pack_validate_defs(lease.tx_buf, len)
}

// The command stream has already reserved the texture and mesh tail.
// Allocation is by high-water slot, independent of composite count.
ensure_slot :: proc "contextless"(lease: ^Inventory, slot: u32) -> bool {
    if slot < lease.slot_count { return true }
    pages := ((slot+1)*u32(size_of(Surface_State))+65535)/65536
    if pages > lease.slot_pages {
        extra := pages - lease.slot_pages
        if extra > 65535-lease.pages || grow_arena(lease,lease.pages,extra)==0 { return false }
        lease.slot_pages = pages
    }
    for i := lease.slot_count; i <= slot; i += 1 {
        lease.slots[i] = {live={generation=1},pending={generation=1}}
    }
    lease.slot_count = slot+1
    return true
}
