// Device grants belong to one cartridge instance, across every room.
package simulation

import cfg "direct:cart/config"

import fe "computer:posix"

configure_device :: proc(caps: ^fe.Host_Caps) -> fe.Error {
    for grade in cfg.grades {
        n := grade.edge
        if n*n > caps.max_texture_edge || 4*n*n*n > caps.max_texture_bytes {
            return .Unsupported
        }
    }
    if caps.max_pcm_frames > cfg.PCM_LIMIT { return .Invalid }

    camera_init(caps.max_texture_edge,caps.max_live_asset_bytes)
    // Share the host residency grant with colour, probes and live panes.
    edge := u32(1)
    for edge<=caps.max_texture_edge/2 && edge<32768 &&
        u64(edge)*u64(edge)*16<=u64(caps.max_live_asset_bytes/4) {
        edge*=2
    }
    shadow_atlas.limit=edge
    board_io.edge, board_io.bytes = caps.max_texture_edge, caps.max_texture_bytes
    port_reads = caps.max_syscalls
    board_io.granted = caps.granted_authority & fe.CAP_EVENT != 0
    print_limit = 0
    if caps.max_texture_edge >= cfg.PRINT_WIDTH {
        print_limit = u32(min(u64(caps.max_texture_bytes),u64(caps.max_texture_edge)*cfg.PRINT_WIDTH*4))
    }
    max_draws, max_batch = caps.max_frame_instances, caps.max_instances_per_batch
    // Leave room for the running circuits, audio and screen transfers.
    edit_chunk = min(caps.max_syscall_io/2,caps.max_response,cfg.RESPONSE_BYTES)
    room_io = caps.max_syscall_io
    max_pcm_frames = caps.max_pcm_frames
    session.pixel_ratio, session.texture_edge = 1, f32(caps.max_texture_edge)
    session.width, session.height = f32(caps.display_width), f32(caps.display_height)
    assets.commands = caps.max_commands
    assets.first = true
    return .None
}
