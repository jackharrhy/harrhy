// Immediate primitives in logical display pixels. The caller owns the list
// and GPU names. No textures, readbacks or per-widget GPU allocations.
package display

import "core:mem"
import "computer:draw"
import fe "computer:posix"
import "computer:vector"

Point :: [2]f32
// Layout shared with engine/scene/display.mesh.bento. Colours are 0xRRGGBB.
Command :: struct {
    origin, extent: Point,
    ink, kind: u32,
    weight: f32,
    rows: u32,
}
#assert(size_of(Command) == 32)

List :: struct {
    storage: []Command,
    count: int,
}

push :: proc "contextless" (d: ^List, cmd: Command) {
    if d.count < len(d.storage) { d.storage[d.count] = cmd }
    d.count += 1 // count through overflow, so the caller can size a retry
}

box :: proc "contextless" (d: ^List, x,y,w,h: f32, ink: u32) {
    if w > 0 && h > 0 { push(d, {{x,y},{w,h},ink,0,0,0}) }
}

line :: proc "contextless" (d: ^List, a,b: Point, ink: u32, width: f32 = 1) {
    if width > 0 { push(d, {a,b-a,ink,1,width,0}) }
}

trace :: proc "contextless" (d: ^List, points: []Point, ink: u32, width: f32 = 1) {
    for i in 1..<len(points) { line(d,points[i-1],points[i],ink,width) }
}

// Rising stack of LEDs. Signal and warning threshold are fractions of full scale.
meter :: proc(d: ^List, bounds: vector.Cell, segments: int, level,warning: f32, lit,hot,off: u32, gap := 1) {
    for j in 0..<segments {
        cell := vector.cell(bounds,1,segments,0,segments-1-j,gap)
        q := (f32(j)+0.5)/f32(segments)
        ink := q >= warning ? hot : lit
        box(d,f32(cell.x),f32(cell.y),f32(cell.w),f32(cell.h),q <= level ? ink : off)
    }
}

text :: proc "contextless" (d: ^List, x,y: f32, value: string, ink: u32, scale: f32 = 1, face: vector.ROM_Face = .Regular) {
    if scale <= 0 { return }
    w,h,base := u32(8),u32(16),u32(0)
    if face == .Small { w,h,base = 5,8,95*16 }
    for c,i in transmute([]u8)value {
        if c == 32 { continue }
        glyph := u32(c-32) if c >= 32 && c <= 126 else u32('?' - 32)
        push(d, {{x+f32(i)*f32(w)*scale,y},{f32(w)*scale,f32(h)*scale},ink,w,scale,base+glyph*h})
    }
}

// Upload once per residency, including after a renderer reset.
upload_font :: proc(h: fe.Host, r: draw.Ring, font: u32) -> fe.Error {
    rows: [95*(16+8)]u8
    rom := fe.read_file(h,"/lib/bitmap/spleen",rows[:]) or_return
    if len(rom) != len(rows) { return .Invalid }
    return draw.storage(r,font,size_of(rows),data=rows[:])
}

submit :: proc(r: draw.Ring, d: List, program,buffer,font: u32, size: Point) -> fe.Error {
    if size.x <= 0 || size.y <= 0 || d.count < 0 { return .Invalid }
    if d.count == 0 { return .None }
    if d.count > len(d.storage) || u64(len(d.storage))*size_of(Command) > u64(max(u32)) { return .Overflow }
    bytes := mem.slice_to_bytes(d.storage[:d.count])
    draw.storage(r,buffer,u32(len(d.storage))*size_of(Command),data=bytes) or_return
    draw.mesh_span(r,program,{count=4},{topology=.Triangle_Strip,plain=true},
                   {buffer,font},{size.x,size.y,0,0},u32(d.count)) or_return
    return draw.pull(r,options={.Over,.Always})
}
