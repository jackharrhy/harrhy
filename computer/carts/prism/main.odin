package prism

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import "computer:visualizer"

p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    upload=true
    return panel.init_controls(&p,h,{enabled=true,knobs={50,50,0}})
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32) -> u32 {
    context=fe.guest_context()
    if schema==0x31544e42 && index==1 {return selected_program()}
    if schema==panel.FIELD_SCHEMA {return panel.parameter(&p,index)}
    if schema!=audio.PATCH_SCHEMA { return 0 }
    return audio.instruction(p.controls,index)
}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]u8,cap:u32) -> i32 {
    context=fe.guest_context()
    return panel.save(&p,out,cap)
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32) -> i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring) -> fe.Error {
    context=fe.guest_context()
    for cursor:=u32(fe.RX_HEADER_BYTES);cursor<n; {
        ev:fe.Event
        fe.next_event(rx[:n],&cursor,&ev) or_return
        if ev.tag==.Intent && ev.u[0]==0 {panel.apply_route(&p,rx[ev.off:ev.off+ev.len])}
        if ev.tag==.Viewport {p.size={f32(ev.u[0]),f32(ev.u[1])}}
        if ev.tag!=.Pointer || min(p.size.x,p.size.y)<=0 {continue}
        pos:=fe.pointer(&ev)
        panel.begin_edit(&p,pos.kind==1 && pos.buttons&1!=0)
        if pos.kind==1 && pos.buttons&1!=0 {
            dragging,moved,p.origin=true,false,{pos.x,pos.y}
        }
        if dragging && pos.kind==0 && (moved || abs(pos.x-p.origin.x)+abs(pos.y-p.origin.y)>3) {
            moved=true
            p.controls.knobs.x=u8(clamp(pos.x/p.size.x,0,1)*100)
            p.controls.knobs.y=u8(clamp(pos.y/p.size.y,0,1)*100)
        }
        if dragging && !moved && pos.kind==2 {p.controls.knobs.z=(p.controls.knobs.z+1)%2}
        if pos.kind==2 || pos.kind==4 {dragging=false}
        panel.end_edit(&p)
    }
    elapsed+=f32(dt)/300
    cam:=draw.Camera{fov_deg=70,near_z=0.1,far_z=10}
    draw.camera(r,&cam) or_return
    if upload {
        quad:=[4]draw.Vertex{
            {{-1,-1,0},{0,0,1},{0,1},0xffffffff},
            {{1,-1,0},{0,0,1},{1,1},0xffffffff},
            {{1,1,0},{0,0,1},{1,0},0xffffffff},
            {{-1,1,0},{0,0,1},{0,0},0xffffffff},
        }
        indices:=[6]u32{0,1,2,0,2,3}
        draw.mesh(r,1,quad[:],indices[:]) or_return
        upload=false
    }
    visualizer.upload(&signal,h,r,1,dt) or_return
    args:=[4]f32{elapsed,p.size.x/max(1,p.size.y),f32(p.controls.knobs.x)/100,f32(p.controls.knobs.y)/100}
    draw.mesh_program(r,selected_program(),{},args) or_return
    batch,ok:=draw.begin(r,1,1,1,{.Linear})
    if !ok {return .Overflow}
    draw.push(&batch,draw.instance({}))
    return draw.finish(&batch)
}

selected_program :: proc()->u32 {return 1+u32(p.controls.knobs.z%2)}

signal:visualizer.Signal
elapsed:f32
dragging,moved,upload:bool
