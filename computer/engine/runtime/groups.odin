// Repeated rigid meshes share a root buffer across all active views.
// Visibility lists are device-only. One slot per possible root keeps
// counter overflow impossible, even when a view contains the whole group.
package simulation

import cfg "direct:cart/config"
import "computer:draw"
import "engine:archive"
import "core:mem"

Group_View :: [16][4]f32
Group_Buffer :: struct {
    views: []Group_View,
    used, input_bytes, output_bytes: u32,
}
Group_Set :: struct {
    mesh, count, bytes, stride: u32,
    radius: f32,
    bounds: Draw_Bounds,
    views: Group_Buffer,
    shadows: Group_Buffer,
}
group_set: Group_Set
GROUP_ROWS :: 1+u32(archive.Resource.Root_Rows)

// The prototype sphere encloses its local geometry after scaling.
// bounds encloses the complete moving group throughout this frame.
group_roots :: proc(r:draw.Ring, mesh:u32, rows:[]draw.Instance, radius:f32, bounds:Draw_Bounds) -> bool {
    g:=&group_set
    if g.count!=0 || len(rows)==0 || len(rows)>int(max_batch) || radius<=0 { return false }
    if u64(len(rows))*INSTANCE_BYTES>u64(scene_storage_limit) {return false}
    g.mesh,g.count,g.radius,g.bounds=mesh,u32(len(rows)),radius,bounds
    g.stride=(g.count+127)&~u32(63)
    bytes:=g.count*INSTANCE_BYTES
    if bytes>g.bytes {
        if g.bytes>0 && draw.storage(r,GROUP_ROWS,0)!=.None {return false}
        g.bytes=bytes
    }
    return draw.storage(r,GROUP_ROWS,g.bytes,data=mem.slice_to_bytes(rows))==.None
}

group_view :: proc(b:^Group_Buffer, planes:[6]Clip_Plane, eye, light:Vec, reach:f32, params:[][4]f32) -> bool {
    old:=b.views
    if !room_reserve(&b.views,b.used+1,scene_storage_limit/size_of(Group_View)) {return false}
    if len(b.views)!=len(old) {copy(b.views,old[:b.used])}
    v:=&b.views[b.used]
    b.used+=1
    v^={}
    v[1]={eye.x,eye.y,eye.z,0}
    if reach>0 {v[2]={light.x,light.y,light.z,reach+group_set.radius}}
    for p,i in planes {
        v[3+i]={p.normal.x,p.normal.y,p.normal.z,p.distance+length(p.normal)*group_set.radius+0.001}
    }
    copy(v[9:],params)
    return true
}

// Indirect counts are at word zero. The 256-byte view header contains
// six planes and up to seven vec4s of pass-specific uniforms.
group_dispatch :: proc(r:draw.Ring,b:^Group_Buffer,bank:u32) -> bool {
    if b.used==0 {return true}
    g:=&group_set
    views:=resource(.Root_Views,bank)
    lists:=resource(.Root_Lists,bank)
    if u64(g.stride)*u64(b.used)*4>u64(scene_storage_limit) || b.used>65535 {return false}
    n,m:=b.used*256,b.used*g.stride*4
    // The atlas has one counter and a dense list of (view, root) indices.
    if bank==1 {m=(64+b.used*g.count)*4}
    if n>b.input_bytes {
        if b.input_bytes!=0 && draw.storage(r,views,0)!=.None {return false}
        b.input_bytes=n
    }
    if m>b.output_bytes {
        if b.output_bytes!=0 && draw.storage(r,lists,0)!=.None {return false}
        if draw.storage(r,lists,m)!=.None {return false}
        b.output_bytes=m
    }
    if draw.storage(r,views,b.input_bytes,data=mem.slice_to_bytes(b.views[:b.used]))!=.None {return false}
    for pass in 0..<2 {
        groups:=u32(1) if pass==0 else (g.count+63)/64
        if draw.dispatch_grid(r,cfg.GROUP_CULL_PROGRAM,lists,{groups,b.used,1},{views,GROUP_ROWS},
            {f32(g.stride),f32(g.count),f32(pass),f32(bank)})!=.None {return false}
    }
    return true
}

group_draw :: proc(r:draw.Ring,bank,index,mesh,program:u32,opts:draw.Options, args:[4]f32={},tex:u32=0,src:u32=0) -> bool {
    g:=&group_set
    block:=draw.GPU_Range{resource(.Root_Lists,bank),index*g.stride*4,g.stride*4}
    if draw.mesh_program(r,program,{src,GROUP_ROWS},args,repeat=g.count|draw.GPU_INDIRECT,block=&block)!=.None {return false}
    identity:=draw.instance({})
    return draw.encoded_instances(r,mesh,mem.ptr_to_bytes(&identity),tex,opts,1)==.None
}

group_shadow :: proc(job:^Shadow_Job,sun:bool) -> bool {
    g:=&group_set
    if g.count==0 {return false}
    b:=g.bounds
    if b.half=={} {return true}
    if !inside_planes(&job.planes,b.centre,b.half) {return false}
    if sun {return true}
    d:=job.light_pos-b.centre
    v:=d
    for &x,i in v {x-=clamp(x,-b.half[i],b.half[i])}
    return dot(v,v)<=job.light_range*job.light_range
}
