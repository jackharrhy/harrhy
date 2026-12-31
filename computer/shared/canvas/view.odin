package canvas_view

import "../graph"
import "core:math"

View :: struct {
    origin: [2]f32,
    zoom, bar: f32,
}

screen :: proc(view: View, point: [2]f32) -> [2]f32 {
    return graph.screen(point, view.origin, view.zoom, view.bar)
}

placement :: proc(view: View, pointer, grab: [2]f32) -> [2]f32 {
    return graph.placement(pointer, grab, view.origin, view.zoom, view.bar)
}

// Wheel deltas are logical pixels. Splitting a gesture across input events
// must preserve both its magnification and the point under the pointer.
zoom_at :: proc(view: View, anchor: [2]f32, delta, low, high: f32) -> View {
    z := clamp(view.zoom*math.pow(f32(2),-delta/300),low,high)
    if z == view.zoom { return view }
    offset := anchor-[2]f32{0,view.bar}
    return {view.origin+offset*(1/view.zoom-1/z),z,view.bar}
}

// A program lends these slices for layout or a connection attempt. Socket
// counts are independent of the storage format the program eventually writes.
Sockets :: struct {
    inputs, outputs: []graph.Kind,
}

port :: proc(s: Sockets, node, index: int, output: bool) -> graph.Port {
    ports := s.outputs if output else s.inputs
    if node < 0 || index < 0 || index >= len(ports) { return {} }
    return {node, index, ports[index], output}
}

hit :: proc(p, origin, end: [2]f32) -> bool {
    return p.x >= origin.x && p.y >= origin.y && p.x <= end.x && p.y <= end.y
}
