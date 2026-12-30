package booth

import fe "computer:posix"
import "computer:draw"
import "computer:checkpoint"
import "core:math"

camera:=draw.Camera{pos={0,1.72,4.28},pitch=-0.065,fov_deg=59,near_z=0.05,far_z=40}
home:draw.Camera
feeds:[2]u32
loaded,drag:bool
held:[4]bool
cursor:[2]f32
elapsed:f32
fields:=[?]checkpoint.Field{{1,.U32,1,0}}

@(export)
fe_cart_init :: proc "c"(h:fe.Host)->fe.Error {
    context=fe.guest_context()
    feeds[0]=fe.named_input(h,"image:stage") or_return
    feeds[1]=fe.named_input(h,"image:preview") or_return
    home=camera
    return .None
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]byte,cap:u32)->i32 {
    context=fe.guest_context()
    // The room has no durable controls. Never save a captured frame.
    blank:[4]byte
    return checkpoint.save(out,cap,fields[:],blank[:])
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]byte,n:u32,tx:[^]byte,cap:u32)->i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]byte,n,dt:u32,r:draw.Ring)->fe.Error {
    context=fe.guest_context()
    for at:=u32(fe.RX_HEADER_BYTES);at<n; {
        ev:fe.Event
        fe.next_event(rx[:n],&at,&ev) or_return
        if ev.tag==.Key {
            for k,i in ([4]u32{26,22,4,7}) {if k==ev.u[0] {held[i]=ev.u[1]!=0}}
            if ev.u[0]==21 && ev.u[1]==1 {camera=home}
        }
        if ev.tag==.Pointer {
            p:=fe.pointer(&ev)
            if p.kind==1 {drag=true}
            if p.kind==4 {held={}}
            if p.kind==2 || p.kind==4 {drag=false}
            if drag && p.kind==0 {
                camera.yaw-=(p.x-cursor.x)*0.005
                camera.pitch=clamp(camera.pitch-(p.y-cursor.y)*0.005,-1.2,1.2)
            }
            cursor={p.x,p.y}
        }
    }
    elapsed+=f32(dt)/300
    speed:=f32(dt)*0.01
    f:=speed*f32(int(held[0])-int(held[1]))
    s:=speed*f32(int(held[3])-int(held[2]))
    sn,cs:=math.sin(camera.yaw),math.cos(camera.yaw)
    camera.pos.x=clamp(camera.pos.x+s*cs-f*sn,-4.55,4.55)
    camera.pos.z=clamp(camera.pos.z-f*cs-s*sn,-1.32,5.6)
    if camera.pos.z>1.55 && camera.pos.z<3.05 && abs(camera.pos.x)<2.35 {
        camera.pos.z=3.05 if camera.pos.z>=2.3 else 1.55
    }
    draw.camera(r,&camera) or_return
    if !loaded {build(r) or_return;loaded=true}
    for i in 0..<3 {
        // The architecture samples the stage too, for specular floor spill.
        draw.mesh_program(r,1,{}, {elapsed,camera.pos.x,camera.pos.z,f32(i)}) or_return
        batch,ok:=draw.begin(r,u32(i+1),1,feeds[max(0,i-1)],{.Input,.Linear})
        if !ok {return .Overflow}
        draw.push(&batch,draw.instance({}))
        draw.finish(&batch) or_return
    }
    return .None
}
