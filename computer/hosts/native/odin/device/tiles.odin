package device

import g "../graphics"
import w "vendor:wgpu"

Canvas_Mode :: enum { Tiled, Reuse, Full }

Canvas_Stats :: struct {
    fixed, reused: u64,
    offered, uploaded, writes, uniforms: u64,
    full, partial, skipped, tiles, painted: u64,
}

@(private)
Retained :: struct {
    writes: g.Writes,
    grid: g.Tiles,
    list: w.Buffer,
    group: w.BindGroup,
    depth: Image,
    target: w.TextureView,
    logical, size: [2]u32,
    dpr, paper: u32,
    valid: bool,
}

@(private)
close_retained :: proc(r: ^Retained) {
    g.release_writes(&r.writes)
    g.release_tiles(&r.grid)
    if r.group!=nil { w.BindGroupRelease(r.group) }
    if r.list!=nil { w.BufferRelease(r.list) }
    release(&r.depth)
    r^={}
}

// Only persistent, opaque desktop targets belong here. A swapchain, world
// pass, external effect or local surface can change beneath the same view.
@(private)
plan_tiles :: proc(c: ^Canvas, dst: Image, logical: [2]u32, dpr,paper: u32, imports: []Source) -> (partial: bool) {
    r,l:=&c.retained,&c.layers
    same:=r.valid && r.target==dst.view && r.size==dst.size && r.logical==logical && r.dpr==dpr && r.paper==paper
    r.valid=false
    r.target,r.size,r.logical,r.dpr,r.paper=dst.view,dst.size,logical,dpr,paper
    if same && !g.begin_tiles(&r.grid,dst.size,paper) { same=false }
    for op in l.order[:l.draws] {
        if op.kind!=.Surface { continue }
        i:=op.index
        b:=&l.surfaces[i]
        if b.filter&g.IMPORT==0 || g.fragment(b.filter)!=0 { return false }
        port:=l.ports[i]
        u:=&c.surfaces[i]
        src:Source
        if port>=0 { src=imports[port] }
        changed:=src.changed || src.view!=u.last || src.size!=u.size
        u.last,u.size=src.view,src.size
        if !same || !changed { continue }
        // A removed pane must erase the old rectangle, too.
        x:=g.clip(b.dst_x,b.dst_w,logical.x,dst.size.x)
        y:=g.clip(b.dst_y,b.dst_h,logical.y,dst.size.y)
        // Round-out guard for half-pixel edges of the blit quad.
        left,top:=max(1,x.x)-1,max(1,y.x)-1
        right,bottom:=min(dst.size.x,x.x+x.y+1),min(dst.size.y,y.x+y.y+1)
        if !g.damage(&r.grid,{left,top,right-left,bottom-top}) { same=false }
    }
    r.valid=true
    return same && len(r.grid.words)-4<len(r.grid.marked)
}

@(private)
prepare_tiles :: proc(r: ^Retained, d: ^Device, p: ^Programs) -> bool {
    if !require(d,p,.Tiles) || !require(d,p,.Tile_Slug) || !require(d,p,.Tile_Blit) { return false }
    if r.depth.view==nil || r.depth.size!=r.size {
        release(&r.depth)
        r.depth=image(d,r.size,.Depth32Float,{.RenderAttachment})
        if r.depth.view==nil { return false }
    }
    capacity:=u64(len(r.grid.marked)+4)*4
    if capacity>min(d.limits.maxStorageBufferBindingSize,d.limits.maxBufferSize) { return false }
    if r.list==nil || w.BufferGetSize(r.list)<capacity {
        if r.group!=nil { w.BindGroupRelease(r.group); r.group=nil }
        if r.list!=nil { w.BufferRelease(r.list) }
        r.list=buffer(d,capacity,{.Storage,.CopyDst})
        if r.list==nil { return false }
    }
    if r.group==nil {
        r.group=bind(d,p.tiles,0,{{binding=0,buffer=r.list,size=w.BufferGetSize(r.list)}})
        if r.group==nil { return false }
    }
    w.QueueWriteBuffer(d.queue,r.list,0,raw_data(r.grid.words),uint(len(r.grid.words)*4))
    return true
}
