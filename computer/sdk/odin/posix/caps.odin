package fe

import le "core:encoding/endian"

// Native result of the FE-POSIX v2 decoder. Only the codec sees wire bytes.
Host_Caps :: struct {
    schema, bytes, fe_abi, feature_bits: u32,
    device_bits, instance_layout_mask, world_query_mask, material_profile: u32,
    display_width, display_height, refresh_millihz, pcm_rate: u32,
    max_tx_bytes, max_commands, max_decoded_bytes, max_instances_per_batch: u32,
    max_frame_instances, max_live_instance_bytes, max_instance_buffers, max_texture_edge: u32,
    max_texture_bytes, max_mesh_bytes, max_dynamic_tris_bytes, max_live_asset_bytes: u32,
    max_request, max_response, max_syscalls, max_syscall_io: u32,
    max_init_io, max_file_bytes, max_pcm_frames, granted_authority: u32,
    provisioned_ram_bytes, granted_coproc_bits: u32,
    reserved: [2]u32,
}
#assert(size_of(Host_Caps) == 144)
@(private)
HOST_CAPS :: 5
CAP_EVENT :: 4
CAP_FILES :: 8
CAP_HOST_INTENT :: 16

foreign import fe "footbag.o"
@(private)
foreign fe {
    fe_host_caps_decode :: proc "c" (p: [^]u8, n: u32, out: ^Host_Caps) -> Error ---
    fe_host_caps_v2_decode :: proc "c" (p: [^]u8, n: u32, out: ^Host_Caps) -> Error ---
}

host_caps :: proc(host: Host) -> (Host_Caps, Error) {
    V2 :: 2
    req: [4]u8
    reply: [size_of(Host_Caps)]u8
    le.put_u32(req[:], .Little, V2)
    n := fe_sys(host, HOST_CAPS, raw_data(req[:]), len(req), raw_data(reply[:]), len(reply))
    if n != len(reply) { return {}, .Unsupported }
    caps: Host_Caps
    if fe_host_caps_v2_decode(raw_data(reply[:]), len(reply), &caps) != .None {
        return {}, .Unsupported
    }
    return caps, .None
}

// Only for apps which can run using the common v1 prefix. A corrupt v2
// response must never be mistaken for a valid grant.
display_caps :: proc(host: Host) -> (Host_Caps, Error) {
    caps, err := host_caps(host)
    if err == .None { return caps, err }
    req := [4]u8{1,0,0,0}
    reply: [128]u8
    n := fe_sys(host, HOST_CAPS, raw_data(req[:]), 4, raw_data(reply[:]), len(reply))
    if n != len(reply) || fe_host_caps_decode(raw_data(reply[:]), len(reply), &caps) != .None {
        return {}, .Unsupported
    }
    return caps, .None
}

GPU_Limits :: struct {
    granted, max_edge, features, max_storage_bytes: u32,
}

gpu_limits :: proc(host: Host) -> (GPU_Limits, Error) {
    req := [4]u8{'G','P','U','2'}
    reply: [16]u8
    n := fe_sys(host, HOST_CAPS, raw_data(req[:]), 4, raw_data(reply[:]), len(reply))
    if n != len(reply) { return {}, .Unsupported }
    return {le.unchecked_get_u32le(reply[:]),le.unchecked_get_u32le(reply[4:]),
            le.unchecked_get_u32le(reply[8:]),le.unchecked_get_u32le(reply[12:])}, .None
}

// GPU3 describes the enabled device separately from this instance's lease.
// Remaining bytes are a snapshot. A later allocation can still fail.
GPU_Profile :: struct {
    using limits: GPU_Limits,
    device_storage_bytes, asset_bytes, remaining_asset_bytes: u32,
    groups, storage_buffers, sampled_textures, samplers: u32,
    texture_3d, array_layers, storage_alignment, uniform_alignment: u32,
    workgroup_bytes, invocations, workgroups, threads_x, threads_y, threads_z: u32,
    storage_textures, uniform_buffers: u32,
}

gpu_profile :: proc(host: Host) -> (GPU_Profile, Error) {
    req := [4]u8{'G','P','U','3'}
    reply: [92]u8
    n := fe_sys(host, HOST_CAPS, raw_data(req[:]), 4, raw_data(reply[:]), len(reply))
    if n != len(reply) { return {}, .Unsupported }
    values: [23]u32
    for &v,i in values { v = le.unchecked_get_u32le(reply[4*i:]) }
    return transmute(GPU_Profile)values, .None
}
