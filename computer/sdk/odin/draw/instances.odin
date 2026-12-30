// A Batch borrows the guest's command ring for one draw. No GPU or host
// pointer crosses FE. The existing C writer encodes each row in place.
package draw

import fe "computer:posix"

Ring :: distinct rawptr
Option :: enum { Linear, Repeat, Over, Add, Always, Write_Depth, Sample4, Pixel_Center, Program_1 = 8, Input = 16, Alpha_To_Coverage = 17 }
Options :: bit_set[Option; u32]

// Resolve once per mount. The host supplies a one-based pin on this pane.
// The connection behind that pin may change between submissions.
Image_Input :: distinct u32

image_input :: proc(host: fe.Host, path: cstring) -> Image_Input {
    bytes: [4]u8
    data, err := fe.read_file(host,path,bytes[:])
    if err != .None || len(data)!=len(bytes) { return 0 }
    return Image_Input(transmute(u32le)bytes)
}

Camera :: struct {
    pos: [3]f32,
    yaw, pitch, roll, fov_deg, near_z, far_z: f32,
    flags: u32,
}
#assert(size_of(Camera) == 40 && offset_of(Camera, yaw) == 12)

Instance :: struct {
    pos: [3]f32,
    rot: [4]f32,
    scale: [3]f32,
    tint: u32,
    pad: u32,
}
#assert(size_of(Instance) == 48 && offset_of(Instance, tint) == 40)

Batch :: struct {
    ring: Ring,
    dst: [^]u8,
    remaining: u32,
}

foreign import encoder "footbag.o"
@(private, default_calling_convention="c")
foreign encoder {
    fe_cmd_instances_fit :: proc(r: Ring, count: u32) -> i32 ---
    fe_cmd_reserve_draw_instances :: proc(r: Ring, mesh, tex, flags, layers, n: u32) -> [^]u8 ---
    fe_write_instance :: proc(dst: [^]u8, row: ^Instance) ---
    fe_cmd_commit_draw_instances :: proc(r: Ring) -> i32 ---
}

instance :: proc(pos: [3]f32, size: f32 = 1, tint: u32 = 0xffffffff) -> Instance {
    return {pos = pos, rot = {0,0,0,1}, scale = {size,size,size}, tint = tint}
}

// Optional work can check the ring before starting. A failed reservation
// for required work invalidates the frame, exactly as it does in C.
fits :: proc(r: Ring, n, max_batch: u32) -> bool {
    return n <= max_batch && fe_cmd_instances_fit(r, n) != 0
}

begin :: proc(r: Ring, mesh, count: u32, tex: u32 = 0, options: Options = {}, layers: u32 = 1) -> (Batch, bool) {
    dst := fe_cmd_reserve_draw_instances(r, mesh, tex, transmute(u32)options, layers, count)
    if dst == nil { return {}, false }
    return {r, dst, count}, true
}

push :: proc(b: ^Batch, row: Instance) {
    if b.remaining == 0 {
        b.dst = nil
        return
    }
    it := row
    fe_write_instance(b.dst, &it)
    b.dst = b.dst[size_of(Instance):]
    b.remaining -= 1
}

finish :: proc(b: ^Batch) -> fe.Error {
    if b.dst == nil || b.remaining != 0 { return .Invalid }
    r := b.ring
    b^ = {}
    return fe.Error(fe_cmd_commit_draw_instances(r))
}
