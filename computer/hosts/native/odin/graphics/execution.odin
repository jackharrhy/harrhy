// Derived data for the two WebGPU bindings. None of these structures are
// supplied by a guest. The transaction validator checks all source ranges.
package graphics

Dispatch :: struct {
    uniform: [8]u32,
    groups: [3]u32,
}

dispatch :: proc(run: ^Run, size: [2]u32) -> Dispatch {
    x,y := size.x,size.y
    groups := run.groups if run.has_groups else [3]u32{x,y,0}
    data := transmute([4]u32)run.args
    out := Dispatch{uniform={data.x,data.y,data.z,data.w,groups.x,groups.y,u32(run.indirect),groups.z}}
    if run.has_groups {
        out.groups = groups
    } else if y==0 {
        // Spread an entire linear buffer over as few rows as possible.
        total := (u64(x)+63)/64
        rows := max(1,(total+65534)/65535)
        out.groups = {u32((total+rows-1)/rows),u32(rows),1}
    } else {
        out.groups = {u32((u64(x)+7)/8),u32((u64(y)+7)/8),1}
    }
    return out
}

draw_count :: proc(r: ^Run) -> u32 {
    return r.geometry.y if r.primitive&128!=0 else 1
}

Indirect :: struct {
    bytes: u64,
    limits: [8]u32,
    groups: u32,
}

// Bind user arguments only to the clamp kernel. Its private output is the
// sole source of device indirect commands and their dynamic draw uniforms.
indirect :: proc(r: ^Run, limit, indices, vertices: u32) -> Indirect {
    draws := draw_count(r)
    result := Indirect{bytes=12 if vertices==0 else u64(draws)*256,groups=u32((u64(draws)+63)/64)}
    if r.has_groups {
        result.limits = {r.groups.x,r.groups.y,0,1,0,1,0,r.groups.z}
    } else {
        g := r.geometry if r.has_geometry else [4]u32{}
        stride := g.z/4
        if g.z==0 { stride = 4 if r.primitive&8!=0 else 5 }
        result.limits = {limit,indices,vertices,r.primitive,g.x/4,draws,stride,g.w}
    }
    return result
}

Topology :: enum u8 { Triangles, Strip, Lines, Line_Strip, Points }
Mesh_State :: struct {
    pipeline: Pipeline,
    topology: Topology,
    cull: Cull,
    samples, index_width: u8,
    clockwise, center, alpha_to_coverage, explicit: bool,
}

// Exclude addressing, draw count and dynamic state from the pipeline key.
mesh_state :: proc(flags, primitive: u32, short: bool, state: ^Pipeline) -> Mesh_State {
    s := Mesh_State{
        topology=Topology(primitive&7), cull=.Back, clockwise=primitive&64!=0,
        samples=4 if flags&64!=0 else 1, center=flags&128!=0,
        alpha_to_coverage=flags&64!=0 && flags&131072!=0,
    }
    if s.topology==.Strip || s.topology==.Line_Strip { s.index_width = 2 if short else 4 }
    if primitive&48==16 { s.cull = .None }
    if primitive&48==32 { s.cull = .Front }
    if state!=nil {
        s.pipeline,s.explicit = state^,true
    } else {
        p := &s.pipeline
        p.compare = 7 if flags&16!=0 else (3 if flags&12!=0 else 1)
        p.depth_write = u8(flags&12==0 || flags&32!=0)
        color := solid
        if flags&12==4 { color = alpha }
        if flags&12==8 { color = {15,{6,1,1},{1,7,1}} }
        if flags&12==12 { color = {15,{1,7,1},{1,7,1}} }
        for &target in p.colors { target = color }
    }
    return s
}
