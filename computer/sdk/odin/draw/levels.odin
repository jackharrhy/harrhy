// Level zero defines the extent. Every level belongs to the same lease and ID.
package draw

import fe "computer:posix"

GPU_Image :: struct {
    id, w, h: u32,
    format: GPU_Format,
    levels: u32,
}
#assert(size_of(GPU_Image) == 20)
Image_Kind :: enum u32 { Flat, Array, Cube, Volume }
GPU_Location :: struct { id, start, level, z: u32 }
GPU_Box :: struct { w, h, d, pixels_per_row, rows_per_layer: u32 }
#assert(size_of(GPU_Location) == 16 && size_of(GPU_Box) == 20)
Retain_Depth :: enum u32 { None, D32, D16 }
Image_Layout :: struct {
    kind: Image_Kind,
    layers, samples: u32,
    retain: Retain_Depth,
    separate: b32,
}
Image_Plan :: struct {
    uses: bit_set[Image_Use; u32],
    bytes: u32,
}
#assert(size_of(Image_Layout) == 20 && size_of(Image_Plan) == 8)
Store_Op :: enum u32 { Keep, Discard, Resolve, Resolve_Keep }
GPU_Store :: struct { op: Store_Op, id, level, plane: u32 }
#assert(size_of(GPU_Store) == 16)
Blit :: enum { Flip_X, Flip_Y, Nearest = 8 }
Blit_Options :: bit_set[Blit; u32]

foreign import images "footbag.o"
@(private, default_calling_convention="c")
foreign images {
    fe_gpu_pad_image :: proc(image: ^GPU_Image) -> i32 ---
    fe_cmd_gpu_image_layers :: proc(r: Ring, image: ^GPU_Image, layers: u32) -> i32 ---
    fe_gpu_plan :: proc(caps: ^GPU_Caps, image: ^GPU_Image, layout: ^Image_Layout, plan: ^Image_Plan) -> i32 ---
    fe_gpu_layer_bytes :: proc(format: GPU_Format, w, h, levels: u32, kind: Image_Kind, layers: u32) -> u32 ---
    fe_gpu_depth_bytes :: proc(w, h, layers: u32, retain: Retain_Depth) -> u32 ---
    fe_cmd_gpu_depth_slice :: proc(r: Ring, image: ^GPU_Image, layers, plane, batches: u32, retain: Retain_Depth, load: Target_Load) -> i32 ---
    fe_cmd_gpu_slice :: proc(r: Ring, image: ^GPU_Image, kind: Image_Kind, layers, plane, level, batches: u32, load: Target_Load, clear: ^[4]f32) -> i32 ---
    fe_cmd_gpu_copy_box :: proc(r: Ring, src, dst: ^GPU_Location, box: ^GPU_Box) -> i32 ---
    fe_gpu_levels :: proc(w, h: u32) -> u32 ---
    fe_gpu_chain_bytes :: proc(format: GPU_Format, w, h, levels: u32) -> u32 ---
    fe_cmd_gpu_msaa :: proc(r: Ring, image: ^GPU_Image, batches: u32, load: Target_Load, clear: ^[4]f32, store: ^GPU_Store) -> i32 ---
    fe_cmd_gpu_mesh_target :: proc(r: Ring, image: ^GPU_Image, batches, level, samples: u32, retain: Retain_Depth, load: Target_Load, clear: ^[4]f32) -> i32 ---
    fe_cmd_gpu_level :: proc(r: Ring, image: ^GPU_Image, level: u32, load: Target_Load, clear: ^[4]f32) -> i32 ---
    fe_cmd_gpu_blit :: proc(r: Ring, image: ^GPU_Image, level: u32, from, to: ^[4]u32, options: Blit_Options) -> i32 ---
    fe_cmd_gpu_mips :: proc(r: Ring, image: ^GPU_Image) -> i32 ---
    fe_cmd_gpu_blit_slice :: proc(r: Ring, image: ^GPU_Image, kind: Image_Kind, layers, plane, level: u32, from, to: ^[4]u32, options: Blit_Options) -> i32 ---
    fe_cmd_gpu_layer_mips :: proc(r: Ring, image: ^GPU_Image, kind: Image_Kind, layers: u32) -> i32 ---
}

pad_image :: proc(image: ^GPU_Image) -> fe.Error {
    return fe.Error(fe_gpu_pad_image(image))
}

allocate_image :: proc(r: Ring, image: GPU_Image, layers: u32 = 0) -> fe.Error {
    v := image
    return fe.Error(fe_cmd_gpu_image_layers(r, &v, layers))
}

image_plan :: proc(caps: ^GPU_Caps, image: GPU_Image, kind: Image_Kind = .Flat, layers: u32 = 1,
                   samples: u32 = 1, retain: Retain_Depth = .None, separate := false) -> (plan: Image_Plan, err: fe.Error) {
    v := image
    layout := Image_Layout{kind, layers, samples, retain, b32(separate)}
    err = fe.Error(fe_gpu_plan(caps, &v, &layout, &plan))
    return
}

mip_count :: proc(w, h: u32) -> u32 {
    return fe_gpu_levels(w,h)
}

chain_bytes :: proc(image: GPU_Image) -> u32 {
    return fe_gpu_chain_bytes(image.format,image.w,image.h,image.levels)
}

layer_bytes :: proc(image: GPU_Image, kind: Image_Kind, layers: u32) -> u32 {
    return fe_gpu_layer_bytes(image.format,image.w,image.h,image.levels,kind,layers)
}

depth_bytes :: proc(w, h, layers: u32, retain: Retain_Depth) -> u32 {
    return fe_gpu_depth_bytes(w,h,layers,retain)
}

depth_slice :: proc(r: Ring, image: GPU_Image, layers, plane, batches: u32, retain: Retain_Depth,
                    load: Target_Load = .Clear) -> fe.Error {
    v := image
    return fe.Error(fe_cmd_gpu_depth_slice(r,&v,layers,plane,batches,retain,load))
}

// Array layers and cube faces persist across levels. Volume depth halves.
attachment_slice :: proc(r: Ring, image: GPU_Image, kind: Image_Kind, layers, plane: u32,
                         level: u32 = 0, batches: u32 = 0, load: Target_Load = .Clear, clear: ^[4]f32 = nil) -> fe.Error {
    v := image
    return fe.Error(fe_cmd_gpu_slice(r,&v,kind,layers,plane,level,batches,load,clear))
}

copy_box :: proc(r: Ring, src, dst: GPU_Location, box: GPU_Box) -> fe.Error {
    a, b, extent := src, dst, box
    return fe.Error(fe_cmd_gpu_copy_box(r,&a,&b,&extent))
}

// Group successive attachments into a pass. Only the last gets a draw count.
TARGET_MORE :: u32(0x8000_0000)

// Keep samples separately from the resolved image. Zero batches selects clip.
msaa_target :: proc(r: Ring, image: GPU_Image, store: GPU_Store, batches: u32 = 0,
                    load: Target_Load = .Clear, clear: ^[4]f32 = nil) -> fe.Error {
    v, s := image, store
    return fe.Error(fe_cmd_gpu_msaa(r,&v,batches,load,clear,&s))
}

// The target closes automatically after exactly batches programmable draws.
mesh_target :: proc(r: Ring, image: GPU_Image, batches: u32, level: u32 = 0, samples: u32 = 1,
                    retain: Retain_Depth = .None, load: Target_Load = .Clear, clear: ^[4]f32 = nil) -> fe.Error {
    v := image
    return fe.Error(fe_cmd_gpu_mesh_target(r,&v,batches,level,samples,retain,load,clear))
}

attachment_level :: proc(r: Ring, image: GPU_Image, level: u32, load: Target_Load, clear: ^[4]f32 = nil) -> fe.Error {
    v := image
    return fe.Error(fe_cmd_gpu_level(r,&v,level,load,clear))
}

// One source level into the current attachment. Rectangles are in level pixels.
blit :: proc(r: Ring, src: GPU_Image, level: u32 = 0, from: ^[4]u32 = nil, to: ^[4]u32 = nil, options: Blit_Options = {}) -> fe.Error {
    v := src
    return fe.Error(fe_cmd_gpu_blit(r,&v,level,from,to,options))
}

blit_slice :: proc(r: Ring, src: GPU_Image, kind: Image_Kind, layers, plane: u32,
                   level: u32 = 0, from: ^[4]u32 = nil, to: ^[4]u32 = nil, options: Blit_Options = {}) -> fe.Error {
    v := src
    return fe.Error(fe_cmd_gpu_blit_slice(r,&v,kind,layers,plane,level,from,to,options))
}

generate_2d_mips :: proc(r: Ring, image: GPU_Image) -> fe.Error {
    v := image
    return fe.Error(fe_cmd_gpu_mips(r,&v))
}

generate_layer_mips :: proc(r: Ring, image: GPU_Image, kind: Image_Kind, layers: u32) -> fe.Error {
    v := image
    return fe.Error(fe_cmd_gpu_layer_mips(r,&v,kind,layers))
}

generate_mips :: proc{generate_2d_mips, generate_layer_mips}
