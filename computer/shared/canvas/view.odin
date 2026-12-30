package canvas_view

import "../graph"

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
