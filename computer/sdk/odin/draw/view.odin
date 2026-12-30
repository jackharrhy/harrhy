// FE camera and work commands. The caller owns the view's clocks and
// projection. Each record is encoded before the call returns.
package draw

import le "core:encoding/endian"
import fe "computer:posix"

UI :: enum u32 { Text_Input = 0x54585431, Display_Focus = 0x50494e31, Relative_Pointer = 0x50545231, Close = 0x434c5331 }

foreign import view_api "footbag.o"
@(private, default_calling_convention="c")
foreign view_api {
    fe_cmd_push_camera :: proc(r: Ring, cam: ^Camera) -> i32 ---
    fe_cmd_push_ui :: proc(r: Ring, item: UI, value: f32) -> i32 ---
}

camera :: proc(r: Ring, cam: ^Camera) -> fe.Error {
    return fe.Error(fe_cmd_push_camera(r, cam))
}

ui :: proc(r: Ring, item: UI, value: f32) -> fe.Error {
    return fe.Error(fe_cmd_push_ui(r, item, value))
}

PROJECTION_BYTES :: 80

Projection :: struct {
    edge, layers, revision: u32,
    transform: [16]f32, // column major
}

View_Work :: struct {
    meter: bool,
    epoch, sample, clock: u32,
    response: [8]f32,
    depth: ^[8]f32,
    projection: ^Projection,
    grade: u32,
}

@(private)
Work_Op :: enum u8 { Linear = 1, Meter, Adapt, Resolve, Resolve_Depth, Project }

@(private)
write_floats :: proc(dst: []u8, values: []f32) {
    for v, i in values { le.put_u32(dst[4*i:], .Little, transmute(u32)v) }
}

// Encode only the requested stages. No native struct or pointer is sent.
view_work :: proc(r: Ring, work: ^View_Work) -> fe.Error {
    packet: [PROJECTION_BYTES+48+32+4]u8
    n := 0
    if p := work.projection; p != nil {
        le.put_u32(packet[:], .Little, u32(Work_Op.Project))
        le.put_u32(packet[4:], .Little, p.edge)
        le.put_u32(packet[8:], .Little, p.layers)
        le.put_u32(packet[12:], .Little, p.revision)
        write_floats(packet[16:], p.transform[:])
        n = PROJECTION_BYTES
    }
    view := packet[n:]
    view[0] = u8(Work_Op.Linear)
    if work.meter {
        view[1], view[2] = u8(Work_Op.Meter), u8(Work_Op.Adapt)
        le.put_u32(view[8:], .Little, work.sample)
    }
    view[3] = u8(Work_Op.Resolve)
    le.put_u32(view[4:], .Little, work.epoch)
    le.put_u32(view[12:], .Little, work.clock)
    write_floats(view[16:], work.response[:])
    n += 48
    if work.depth != nil {
        view[3] = u8(Work_Op.Resolve_Depth)
        write_floats(packet[n:], work.depth[:])
        n += 32
    }
    if work.grade != 0 {
        le.put_u32(packet[n:], .Little, work.grade)
        n += 4
    }
    return submit(r, .GPU_Work, packet[:n])
}
