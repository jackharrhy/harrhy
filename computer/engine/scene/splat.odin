package scene

import "computer:draw"
import fe "computer:posix"

// Screen-space input, in physical pixels. Coverage is solid up to inner,
// fades to zero at outer and clips at cutoff. Use 0 <= inner < outer,
// 0 < cutoff <= 1.5. RGB is straight colour in [0,1].
Splat :: struct {
    center: [2]f32le,
    inner, outer: f32le,
    rgb: [3]f32le,
    cutoff: f32le,
}
#assert(size_of(Splat) == 32)

Splat_Layer :: struct {
    clear, scatter, resolve: u32, // program IDs
    sums, image: u32,           // private storage and output texture
    size: [2]u32,
}

// Call once per frame. Targets belong to this layer's resource lease.
// The output may be sampled by any later draw. Optical depth contributes
// at most 12*256 per point, even when every point hits the same pixel.
raster_points :: proc(r: draw.Ring, layer: ^Splat_Layer, size: [2]u32,
                      points, count: u32, opacity: f32 = 1) -> fe.Error {
    if size.x == 0 || size.y == 0 || !(opacity >= 0 && opacity <= 1) { return .Invalid }
    if size.x > max(u32)/20/size.y || count > max(u32)/(12*256) { return .Overflow }
    area := size.x*size.y
    if layer.size != size {
        if layer.size != {} {
            draw.storage(r, layer.sums, 0) or_return
            draw.release_image(r, layer.image) or_return
        }
        draw.storage(r, layer.sums, area*20) or_return
    }
    draw.dispatch_buffer(r, layer.clear, layer.sums, area) or_return
    if count > 0 {
        args := [4]f32{f32(size.x), f32(size.y), f32(count), opacity}
        draw.dispatch_grid(r, layer.scatter, layer.sums, {(count+63)/64,1,1}, {points,0}, args) or_return
    }
    draw.dispatch(r, layer.resolve, layer.image, size.x, size.y, {layer.sums,0}) or_return
    layer.size = size
    return .None
}
