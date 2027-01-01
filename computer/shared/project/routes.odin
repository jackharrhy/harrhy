package stitch_project

// Describe connectivity, independent of volume. Rests and muted mixers
// should not change the route. Ports are local to this graph.
Path :: enum { Other, Bypass, Routed }
Route :: struct {
    selected:bool,
    output:u32,
    path:Path,
    reaches_sink:bool,
}

path :: proc(r:Route,output:u32)->Path {
    if r.selected {return .Routed if r.output==output else .Bypass}
    return r.path
}

// Iterate to a fixed point. A mixer fed by both branches is on the route.
trace_edge :: proc(src,dst:^Route,output:u32)->bool {
    changed:=false
    next:=path(src^,output)
    if !dst.selected && next>dst.path {
        dst.path=next
        changed=true
    }
    if dst.reaches_sink && !src.reaches_sink && (!src.selected || src.output==output) {
        src.reaches_sink=true
        changed=true
    }
    return changed
}
