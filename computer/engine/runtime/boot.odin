// Mounts, room selection and startup commands are cartridge policy.
package simulation

import cfg "direct:cart/config"

import fe "computer:posix"
import "computer:draw"
import "engine:mapdata"
import "core:mem"

rooms: [cfg.ROOM_COUNT+1][32]u8

room_fog :: proc() -> [2][4]f32 {
    if room >= len(cfg.room_fog) { return {} }
    return cfg.room_fog[room]
}

room_name :: proc(index: u32) -> cstring {
    return cast(cstring)&rooms[index][0]
}

find_room :: proc(name: string) -> i32 {
    for i in 0..<room_count {
        if string(room_name(i)) == name { return i32(i) }
    }
    return -1
}

// A file can exceed a single response. FE reads may not alias TX, so only
// the ring writer borrows the mesh staging area for each chunk.
read_chunks :: proc(h: fe.Host, path: cstring, dst: []u8, stage: bool = false) -> i32 {
    size, err := fe.file_size(h,string(path))
    if err != .None { return i32(fe.Error.Not_Found) }
    if size > u32(len(dst)) { return i32(fe.Error.Overflow) }
    for at := u32(0); at < size; {
        // The command ring needs a staging copy. Direct reads into the
        // room bank can use a full response and leave calls for setup.
        n := min(size-at,cfg.UPLOAD_BYTES if stage else cfg.RESPONSE_BYTES)
        target := dst[at:at+n]
        data, e := fe.read_at(h,path,at,stage ? upload[:n] : target)
        if e != .None || len(data) == 0 { return i32(fe.Error.Invalid) }
        if stage { copy(target,data) }
        at += u32(len(data))
    }
    return i32(size)
}

start_room :: proc(h: fe.Host, index: u32) -> bool {
    if index >= room_count { return false }
    cfg.bind_cuts(&cutters, &cut_brushes)
    if preview == nil && !cut_mount(h,index) { return false }
    return load_room(h,index)
}

start :: proc(h: fe.Host, callbacks: Hooks) -> fe.Error {
    init_spill_curve()
    hooks = callbacks
    intermission = {}
    spawn_seed = 0
    replication = {}
    work_seat = 1
    caps, err := fe.host_caps(h)
    if err != .None { return err }
    if grant := configure_device(&caps); grant != .None { return grant }

    assets.idle_bytes = u64(caps.max_live_asset_bytes)/8
    scene_storage_limit = caps.max_live_asset_bytes
    if profile, enabled := fe.gpu_profile(h); enabled == .None {
        // Group 0 binds mesh inputs and geometry. Group 1 holds scene lighting.
        if profile.groups < 2 || profile.storage_buffers < 6 || profile.sampled_textures < 8 ||
           profile.samplers < 6 || profile.uniform_buffers < 2 || profile.invocations < 64 ||
           profile.threads_x < 64 || profile.storage_alignment > 256 { return .Unsupported }
        scene_storage_limit = min(scene_storage_limit, profile.max_storage_bytes)
    } else if limits, status := fe.gpu_limits(h); status == .None {
        scene_storage_limit = min(scene_storage_limit, limits.max_storage_bytes)
    }
    names := mem.slice_to_bytes(rooms[:])
    n := read_chunks(h,"assets/rooms.bin",names)
    if n <= 0 || n%32 != 0 || n > cfg.ROOM_COUNT*32 { return .Invalid }
    room_count = u32(n/32)
    for name in rooms[:room_count] {
        if name[0] == 0 || name[31] != 0 { return .Invalid }
    }

    requested: [32]u8
    room_inputs=draw.image_input(h,"mnt/display/outputs")
    session.display = draw.image_input(h,"mnt/display/main")
    _,workspaces:=fe.file_size(h,"mnt/desktop")
    session.workspace=workspaces==.None
    length := read_chunks(h,"mnt/map",requested[:31])
    if length == i32(fe.Error.Overflow) { return .Overflow }
    named := length > 0
    index: u32
    external := false
    if named {
        id := find_room(line_text(requested[:]))
        external = id < 0
        if external {
            // The extra document slot belongs to the mounted editor, never
            // the release catalog. Only the host can resolve a project path.
            index = room_count
            rooms[index] = requested
            room_count += 1
        } else {
            index = u32(id)
        }
    }
    // Only a missing mount means play the packaged room. If the host
    // refuses an oversized document, never silently open a different one.
    if _,author_err:=fe.file_size(h,"mnt/author"); author_err==.None {
        if result := fe.select_document(h,string(room_name(index))); result == .None {
            named = true
        } else if external { return result }
    } else if external { return .Not_Found }
    _, mount_err := fe.file_size(h,"mnt/preview")
    if mount_err == .Overflow || (external && mount_err != .None) { return mount_err }
    if mount_err == .None {
        if !named {
            index = room_count
            room_count += 1
            copy(rooms[index][:],"document")
        }
        if !mount_document(h,index,caps.max_file_bytes) { return .Invalid }
    }

    options: mapdata.Launch
    n = read_chunks(h,"mnt/launch",options[:])
    if n==i32(fe.Error.Not_Found) { n=0 } else if n!=len(options) { return .Invalid }
    if !launch_options(options[:n]) { return .Invalid }
    if !start_room(h,index) { return .Not_Found }
    next_room, pending_document = -1, {}
    _, patch_error := fe.file_size(h,"mnt/patch")
    watch_assets = patch_error == .None
    if !console_init(h) { return .Invalid }
    return .None
}
