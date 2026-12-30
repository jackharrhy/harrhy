// Clip geometry and render targets share the same ordered FE command ring.
package draw

import le "core:encoding/endian"
import fe "computer:posix"

// Byte range in storage. Align arguments to 256 bytes and indices to their width.
GPU_Range :: struct { id, offset, bytes: u32 }
#assert(size_of(GPU_Range) == 12)

GPU_Format :: enum u32 {
    RGBA8, RGBA16F, R8, RG8, R16F, RG16F, RGBA8_SRGB, RGB10A2, RGBA32F,
    BC1, BC2, BC3, BC4, BC5, BC6H_S, BC6H_U, BC7, BC1_SRGB, BC2_SRGB, BC3_SRGB, BC7_SRGB,
    ASTC_4X4, ASTC_5X4, ASTC_5X5, ASTC_6X5, ASTC_6X6, ASTC_8X5, ASTC_8X6,
    ASTC_8X8, ASTC_10X5, ASTC_10X6, ASTC_10X8, ASTC_10X10, ASTC_12X10, ASTC_12X12,
    Depth_Only = 255,
}
Image_Use :: enum { Sample, Color, Blend, Copy, Storage, Levels, Sampled_Depth, Mesh_Target, Layers, Linear }
GPU_Caps :: struct { granted, max_edge, features: u32 }
#assert(size_of(GPU_Caps) == 12)
GPU_Format_Info :: struct {
    block: struct {w, h, bytes: u32},
    uses: bit_set[Image_Use; u32],
    sample_counts: u32,
}
#assert(size_of(GPU_Format_Info) == 20)

Depth_Format :: enum u8 { D32, D16, D24S8 }
Compare :: enum u8 { Never, Less, Equal, Less_Equal, Greater, Not_Equal, Greater_Equal, Always }
Stencil_Op :: enum u8 { Keep, Zero, Replace, Inc_Clamp, Dec_Clamp, Invert, Inc_Wrap, Dec_Wrap }
Blend_Factor :: enum u8 { Zero, One, Src, One_Minus_Src, Dst, One_Minus_Dst, Src_Alpha, One_Minus_Src_Alpha, Dst_Alpha, One_Minus_Dst_Alpha, Constant, One_Minus_Constant, Src_Alpha_Saturated }
Blend_Op :: enum u8 { Disabled, Add, Subtract, Reverse_Subtract, Min, Max }
Stencil_Face :: struct {
    compare: Compare,
    fail, depth_fail, pass: Stencil_Op,
}
Blend :: struct {
    src, dst: Blend_Factor,
    op: Blend_Op,
}
GPU_Color :: struct {
    color_mask: u8,
    rgb, alpha: Blend,
}
#assert(size_of(GPU_Color) == 7)
GPU_State :: struct {
    format: Depth_Format,
    compare: Compare,
    depth_write: bool,
    color_mask: u8,
    front, back: Stencil_Face,
    read_mask, write_mask: u8,
    rgb, alpha: Blend,
    reference, clear_stencil: u8,
    depth_bias, depth_bias_slope: i8, // slope in 1/8 units (-16..+15.875)
    clear_depth: f32,
    constant: [4]f32,
    clear_rgba8: u32,
}
#assert(size_of(GPU_State) == 48 && offset_of(GPU_State, clear_depth) == 24)

foreign import programs "footbag.o"
@(private, default_calling_convention="c")
foreign programs {
    fe_gpu_caps :: proc(h: fe.Host, out: ^GPU_Caps) -> i32 ---
    fe_gpu_format :: proc(caps: ^GPU_Caps, format: GPU_Format, info: ^GPU_Format_Info) -> i32 ---
    fe_gpu_image_bytes :: proc(format: GPU_Format, samples, w, h: u32) -> u32 ---
    fe_cmd_gpu_depth_target :: proc(r: Ring, id, w, h: u32, format: GPU_Format, depth: u32, load: Target_Load, clear: ^[4]f32) -> i32 ---
    fe_cmd_gpu_target :: proc(r: Ring, id, w, h: u32, format: GPU_Format, samples: u32, load: Target_Load, clear: ^[4]f32) -> i32 ---
    fe_cmd_gpu_query :: proc(r: Ring, tag, flags, id, offset: u32) -> i32 ---
    fe_gpu_state_init :: proc(state: ^GPU_State) ---
    fe_cmd_gpu_color_state :: proc(r: Ring, viewport, scissor: ^[4]u32, lo, hi: f32, state: ^GPU_State, extra: [^]GPU_Color, count: u32) -> i32 ---
    fe_cmd_gpu_copy_levels :: proc(r: Ring, src, dst, from, to, w, h, src_level, dst_level: u32) -> i32 ---
    fe_cmd_gpu_buffer :: proc(r: Ring, id, capacity, offset: u32, data: [^]u8, size: u32) -> i32 ---
    fe_cmd_gpu_pull :: proc(r: Ring, indices: ^GPU_Range, width, tex, flags: u32) -> i32 ---
    fe_cmd_gpu_draw :: proc(r: Ring, program, repeat, primitive: u32, span: ^Span, src, aux: u32, args: ^[4]f32, block: ^GPU_Range) -> i32 ---
    fe_cmd_gpu_draws :: proc(r: Ring, program, max_instances, primitive: u32, list: ^Draw_List, src, aux: u32, args: ^[4]f32, block: ^GPU_Range) -> i32 ---
    fe_cmd_gpu_grid :: proc(r: Ring, program, dst: u32, groups: ^[3]u32, flags, src, aux: u32, args: ^[4]f32, block: ^GPU_Range) -> i32 ---
    fe_gpu_sampled :: proc(program, source, detail: u32) -> u32 ---
    fe_cmd_gpu_invoke :: proc(r: Ring, program, dst, w, h, src, aux: u32, args: ^[4]f32, block: ^GPU_Range) -> i32 ---
    fe_cmd_gpu_scene :: proc(r: Ring, lights, shadow_atlas, irradiance_vol, reflections: u32) -> i32 ---
}

scene_lighting :: proc(r: Ring, lights: u32 = 0, shadow_atlas: u32 = 0, irradiance_vol: u32 = 0, reflections: u32 = 0) -> fe.Error {
    return fe.Error(fe_cmd_gpu_scene(r, lights, shadow_atlas, irradiance_vol, reflections))
}

gpu_state :: proc() -> (state: GPU_State) {
    fe_gpu_state_init(&state)
    return
}

// Optional x,y,w,h in attachment pixels. Consumed by the next draw.
gpu_view :: proc(r: Ring, viewport: ^[4]u32 = nil, scissor: ^[4]u32 = nil, depth := [2]f32{0,1}, state: ^GPU_State = nil, extra: []GPU_Color = nil) -> fe.Error {
    if len(extra) > 7 { return .Invalid }
    return fe.Error(fe_cmd_gpu_color_state(r,viewport,scissor,depth[0],depth[1],state,raw_data(extra),u32(len(extra))))
}

// Offsets are bytes for buffers and packed y:x for images. Width counts texels if either end is an image, otherwise words.
gpu_copy :: proc(r: Ring, src, dst, from, to, width: u32, height: u32 = 1, src_level: u32 = 0, dst_level: u32 = 0) -> fe.Error {
    return fe.Error(fe_cmd_gpu_copy_levels(r,src,dst,from,to,width,height,src_level,dst_level))
}

gpu_download :: proc(r: Ring, tag, src, from, width: u32, height: u32 = 1, level: u32 = 0) -> fe.Error {
    if src == 0 { return .Invalid }
    return gpu_copy(r,src,0,from,tag,width,height,level)
}

Query :: enum { Time, Visibility }
Queries :: bit_set[Query; u32]

// End this frame with an asynchronous report and/or GPU visibility words.
gpu_query :: proc(r: Ring, tag: u32, queries: Queries, id: u32 = 0, offset: u32 = 0) -> fe.Error {
    return fe.Error(fe_cmd_gpu_query(r,tag,transmute(u32)queries,id,offset))
}

gpu_fence :: proc(r: Ring, tag: u32) -> fe.Error {
    return gpu_copy(r,0,0,0,tag,0,0)
}

// Independent filters on the program's two additional input images.
Sampler :: bit_set[enum { Min_Linear, Mag_Linear, Mip_Linear, Aniso4, Repeat_U, Mirror_U, Repeat_V, Mirror_V, Repeat_W, Mirror_W }; u16]
comparison :: proc(op: Compare, linear := false, address: Sampler = {}) -> Sampler {
    if transmute(u16)address & ~u16(0xf0) != 0 { return transmute(Sampler)u16(1024) }
    bits := u16(768) | u16(op) | (linear ? u16(8) : 0)
    return transmute(Sampler)bits | address
}
sampled :: proc(program: u32, source: Sampler, detail: Sampler = {}) -> u32 {
    return fe_gpu_sampled(program, u32(transmute(u16)source), u32(transmute(u16)detail))
}

// A complete image write. Missing inputs read opaque white.
dispatch :: proc(r: Ring, program, dst, w, h: u32, inputs: [2]u32 = {}, args: [4]f32 = {}, block: ^GPU_Range = nil) -> fe.Error {
    if dst == 0 || h == 0 { return .Invalid }
    values := args
    return fe.Error(fe_cmd_gpu_invoke(r,program,dst,w,h,inputs[0],inputs[1],&values,block))
}

// Capacity and offset are in bytes. Release with capacity zero.
storage :: proc(r: Ring, id, capacity: u32, offset: u32 = 0, data: []u8 = nil) -> fe.Error {
    if u64(len(data)) > 0xffffffff { return .Invalid }
    return fe.Error(fe_cmd_gpu_buffer(r,id,capacity,offset,raw_data(data),u32(len(data))))
}

// OR into count or repeat. The first argument word supplies the live count.
GPU_INDIRECT :: u32(1 << 31)
// With indirect, the first three argument words select the number of groups
// on each axis, up to the declared limits.
dispatch_grid :: proc(r: Ring, program, dst: u32, groups: [3]u32, inputs: [2]u32 = {}, args: [4]f32 = {}, block: ^GPU_Range = nil, indirect := false) -> fe.Error {
    limits, values := groups, args
    flags: u32 = GPU_INDIRECT if indirect else 0
    return fe.Error(fe_cmd_gpu_grid(r,program,dst,&limits,flags,inputs[0],inputs[1],&values,block))
}

dispatch_buffer :: proc(r: Ring, program, dst, count: u32, inputs: [2]u32 = {}, args: [4]f32 = {}, block: ^GPU_Range = nil) -> fe.Error {
    if dst == 0 { return .Invalid }
    values := args
    return fe.Error(fe_cmd_gpu_invoke(r,program,dst,count,0,inputs[0],inputs[1],&values,block))
}

// Applies only to the immediately following instance batch.
mesh_program :: proc(r: Ring, program: u32, inputs: [2]u32 = {}, args: [4]f32 = {}, repeat: u32 = 0, block: ^GPU_Range = nil) -> fe.Error {
    values := args
    return fe.Error(fe_cmd_gpu_invoke(r,program,0,repeat,0,inputs[0],inputs[1],&values,block))
}

Topology :: enum u32 { Triangles, Triangle_Strip, Lines, Line_Strip, Points }
Cull :: enum u32 { Back, None, Front }
Primitive :: struct {
    topology: Topology,
    plain: bool,
    cull: Cull,
    clockwise: bool,
}
Span :: struct { first, count: u32, vertex_offset: i32, first_instance: u32 }
Draw_List :: struct { offset, count, stride, max_elements: u32 }
#assert(size_of(Span) == 16 && size_of(Draw_List) == 16)

@(private)
primitive_bits :: proc(p: Primitive) -> u32 {
    return u32(p.topology) | u32(p.plain)<<3 | u32(p.cull)<<4 | u32(p.clockwise)<<6
}

// The next instance batch supplies rows for this vertex or index range.
mesh_span :: proc(r: Ring, program: u32, span: Span, primitive: Primitive = {}, inputs: [2]u32 = {}, args: [4]f32 = {}, repeat: u32 = 0, block: ^GPU_Range = nil) -> fe.Error {
    s, values := span, args
    return fe.Error(fe_cmd_gpu_draw(r,program,repeat,primitive_bits(primitive),&s,inputs[0],inputs[1],&values,block))
}

// Offsets and strides are bytes relative to the start of the argument range.
mesh_list :: proc(r: Ring, program, max_instances: u32, list: Draw_List, block: ^GPU_Range, primitive: Primitive = {}, inputs: [2]u32 = {}, args: [4]f32 = {}) -> fe.Error {
    l, values := list, args
    return fe.Error(fe_cmd_gpu_draws(r,program,max_instances,primitive_bits(primitive),&l,inputs[0],inputs[1],&values,block))
}

// After a span or list with a nonzero repeat. A plain draw needs no buffers.
pull :: proc(r: Ring, indices: ^GPU_Range = nil, width: u32 = 0, tex: u32 = 0, options: Options = {}) -> fe.Error {
    return fe.Error(fe_cmd_gpu_pull(r,indices,width,tex,transmute(u32)options))
}

Target_Load :: enum u32 { Clear, Load }

gpu_caps :: proc(h: fe.Host) -> (caps: GPU_Caps, err: fe.Error) {
    err = fe.Error(fe_gpu_caps(h,&caps))
    return
}

format_info :: proc(caps: ^GPU_Caps, format: GPU_Format) -> (info: GPU_Format_Info, err: fe.Error) {
    err = fe.Error(fe_gpu_format(caps,format,&info))
    return
}

image_bytes :: proc(format: GPU_Format, samples, w, h: u32) -> u32 {
    return fe_gpu_image_bytes(format,samples,w,h)
}

// The sampled view resolves automatically. Load preserves the original samples.
attachment :: proc(r: Ring, id, w, h: u32, format: GPU_Format, samples: u32, load: Target_Load, clear: ^[4]f32 = nil) -> fe.Error {
    return fe.Error(fe_cmd_gpu_target(r,id,w,h,format,samples,load,clear))
}

depth_attachment :: proc(r: Ring, id, w, h: u32, format: GPU_Format, depth: Depth_Format, load: Target_Load, clear: ^[4]f32 = nil) -> fe.Error {
    return fe.Error(fe_cmd_gpu_depth_target(r,id,w,h,format,u32(depth),load,clear))
}

Clip_Vertex :: struct {
    position: [4]f32,
    uv, uv2: [2]f32,
    rgba: u32,
}

target_packet :: proc(id, w, h: u32, load: Target_Load, rgba: u32 = 0) -> (packet: [20]u8, ok: bool) {
    if id == 0 {
        if w != 0 || h != 0 { return }
    } else if w == 0 || h == 0 || w > 16384 || h > 16384 { return }
    if load == .Load && rgba != 0 { return }
    for v,i in ([5]u32{id,w,h,u32(load),rgba}) { le.put_u32(packet[4*i:],.Little,v) }
    return packet, true
}

// The pane is (0,0,0). LOAD preserves color only. Each pass starts with fresh depth.
target :: proc(r: Ring, id, w, h: u32, load: Target_Load, rgba: u32 = 0) -> fe.Error {
    packet, ok := target_packet(id,w,h,load,rgba)
    if !ok { return .Invalid }
    return submit(r,.GPU_Target,packet[:])
}

release_image :: proc(r: Ring, id: u32) -> fe.Error {
    if id == 0 { return .Invalid }
    packet: [16]u8
    le.put_u32(packet[:],.Little,id)
    le.put_u32(packet[12:],.Little,0xffffffff)
    return submit(r,.Texture,packet[:])
}

// Flags use FE_TRI_* from fe_posix.h. A zero sampler reads opaque white.
clip_triangles :: proc(r: Ring, vertices: []Clip_Vertex, image: u32 = 0, second: u32 = 0, flags: u32 = 0) -> fe.Error {
    if len(vertices) == 0 || len(vertices)%3 != 0 || len(vertices) > 262144/36 { return .Invalid }
    packet, _ := tail(r)
    n := 16 + 36*len(vertices)
    if len(packet) < n { return .Overflow }
    for v,i in ([4]u32{image,flags|0x80000000,u32(len(vertices)),second}) {
        le.put_u32(packet[4*i:],.Little,v)
    }
    for v,i in vertices {
        p := packet[16+36*i:]
        for x,j in v.position { le.put_u32(p[4*j:],.Little,transmute(u32)x) }
        for x,j in v.uv       { le.put_u32(p[16+4*j:],.Little,transmute(u32)x) }
        for x,j in v.uv2      { le.put_u32(p[24+4*j:],.Little,transmute(u32)x) }
        le.put_u32(p[32:],.Little,v.rgba)
    }
    return submit(r,.Triangles,packet[:n])
}
