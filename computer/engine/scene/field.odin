// A procedural population lives on the GPU. Materials can share its rows
// and the same view without copying an instance stream through the CPU.
package scene

import "computer:draw"
import fe "computer:posix"

Field :: struct {
    program, buffer, count, stride: u32,
    inputs: [2]u32,
}

reserve :: proc(r: draw.Ring, field: Field) -> fe.Error {
    if field.count == 0 || field.stride == 0 || field.stride%4 != 0 { return .Invalid }
    if field.count > max(u32)/field.stride { return .Overflow }
    return draw.storage(r, field.buffer, field.count*field.stride)
}

// A material may draw a single sheet, the population or a coarser proxy.
// A zero count omits the draw completely, including its resource bindings.
Span :: struct { first, count: u32 }

Layer :: struct {
    program: u32,
    instances: Span,
    inputs: [2]u32,
    texture: u32,
    options: draw.Options,
}

render :: proc(r: draw.Ring, field: Field, view_id: u32, view: []u8,
               args: [4]f32, layers: []Layer, multisample: bool) -> fe.Error {
    if len(view) == 0 || len(view)%16 != 0 || u64(len(view)) > u64(max(u32))-256 { return .Invalid }
    block := draw.GPU_Range{id=view_id, offset=256, bytes=u32(len(view))}
    draw.storage(r, view_id, block.offset+block.bytes, block.offset, view) or_return
    draw.dispatch_buffer(r, field.program, field.buffer, field.count, field.inputs, args) or_return
    for layer in layers {
        if layer.instances.count == 0 { continue }
        strip := draw.Span{count=4, first_instance=layer.instances.first}
        flags := layer.options
        if multisample { flags += {.Sample4} }
        draw.mesh_span(r, layer.program, strip, {topology=.Triangle_Strip, plain=true},
                       layer.inputs, args, layer.instances.count, &block) or_return
        draw.pull(r, tex=layer.texture, options=flags) or_return
    }
    return .None
}

texture :: proc(r: draw.Ring, id, w, h: u32, rgba: []u8, mipmaps := true) -> fe.Error {
    space, _ := draw.tail(r)
    packet, pixels := draw.texture_packet(space, id, w, h, mipmaps)
    if len(packet) == 0 { return .Overflow }
    if len(pixels) != len(rgba) { return .Invalid }
    copy(pixels, rgba)
    return draw.submit(r, .Texture, packet)
}
