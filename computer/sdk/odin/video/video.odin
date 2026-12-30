// A video cart draws one full-screen triangle pair. Image cables are GPU
// views. Temporal effects get the preceding output through a private pair
// of render targets, never a readback or a cycle in the canvas graph.
package video

import "computer:draw"
import controls "computer:controls"
import cp "computer:checkpoint"
import fe "computer:posix"
import le "core:encoding/endian"

Mode :: enum { Source, Effect, Feedback, Relay, Composite }
View :: struct {
    size:[2]u32,
    uploaded,drag,move,active:bool,
    time:f32,
    anchor,xy:[2]f32,
    layer,input,previous,allocated,serial:u32,
    mode:Mode,
    gesture:u32,
    bindings:[3]controls.Field,
}
init :: proc(v:^View,h:fe.Host,mode:Mode)->fe.Error {
    caps:=fe.display_caps(h) or_return
    v^={size={caps.display_width,caps.display_height},mode=mode,active=mode!=.Source,xy={0.55,0.5}}
    if mode!=.Source {v.input=fe.named_input(h,"image:in") or_return}
    if mode==.Composite {
        v.layer=fe.named_input(h,"image:layer") or_return
        v.xy.x=0.35
    }
    data:[12]byte
    n:=cp.load(h,&fields,&data)
    if n<0 {return .Invalid}
    if n>0 {
        x,_:=le.get_f32(data[:],.Little)
        y,_:=le.get_f32(data[4:],.Little)
        if !(x>=0 && x<=1 && y>=0 && y<=1) {return .Invalid}
        v.xy={x,y}
        v.active=mode!=.Source && data[8]!=0
    }
    if mode==.Composite || mode==.Feedback || mode==.Effect {
        v.bindings[0]=controls.toggle("enabled",v.active)
        v.bindings[1]=controls.unit("opacity" if mode==.Composite else ("feedback" if mode==.Feedback else "separation"),v.xy.x)
        v.bindings[2]=controls.unit("block" if mode==.Feedback else "curvature",v.xy.y)
    }
    return .None
}

bindings :: proc(v:^View)->[]controls.Field {
    if v.mode==.Relay || v.mode==.Source {return nil}
    return v.bindings[:2] if v.mode==.Composite else v.bindings[:]
}
parameter :: proc(v:^View,schema,index:u32)->u32 {
    return controls.parameter(bindings(v),schema,index)
}

// Persist controls only. Reopening a project never requests the camera.
fields:=[?]cp.Field{{1,.U32,3,0}}
save :: proc(v:^View,out:[^]byte,cap:u32)->i32 {
    data:[12]byte
    le.put_f32(data[:],.Little,v.xy.x)
    le.put_f32(data[4:],.Little,v.xy.y)
    data[8]=u8(v.active && v.mode!=.Source)
    return cp.save(out,cap,fields[:],data[:])
}

quad :: proc(r:draw.Ring)->fe.Error {
    verts:=[4]draw.Vertex{
        {{-1,-1,0},{0,0,1},{0,1},0xffffffff},
        {{1,-1,0},{0,0,1},{1,1},0xffffffff},
        {{1,1,0},{0,0,1},{1,0},0xffffffff},
        {{-1,1,0},{0,0,1},{0,0},0xffffffff},
    }
    indices:=[6]u32{0,1,2,0,2,3}
    return draw.mesh(r,1,verts[:],indices[:])
}

pass :: proc(r:draw.Ring,program,tex,previous:u32,args:[4]f32,external:bool,overlay:=false)->fe.Error {
    draw.mesh_program(r,program,{previous,0},args) or_return
    flags:=draw.Options{.Linear}
    if external {flags+={.Input}}
    if overlay {flags+={.Over,.Always}}
    batch,ok:=draw.begin(r,1,1,tex,flags)
    if !ok {return .Overflow}
    draw.push(&batch,draw.instance({}))
    return draw.finish(&batch)
}

frame :: proc(v:^View,h:fe.Host,rx:[]byte,dt:u32,r:draw.Ring)->fe.Error {
    for at:=u32(fe.RX_HEADER_BYTES);at<u32(len(rx)); {
        ev:fe.Event
        fe.next_event(rx,&at,&ev) or_return
        if ev.tag==.Viewport && v.size!=([2]u32{ev.u[0],ev.u[1]}) {
            for id in 0..<v.allocated {draw.release_texture(r,id+1) or_return}
            v.size={ev.u[0],ev.u[1]}
            v.previous,v.allocated=0,0
        }
        if ev.tag==.Intent && ev.u[0]==0 && controls.apply(bindings(v),rx[ev.off:][:ev.len]) {
            v.active=v.bindings[0].value!=0
            v.xy={transmute(f32)v.bindings[1].value,transmute(f32)v.bindings[2].value}
        }
        if ev.tag!=.Pointer || v.mode==.Relay {continue}
        p:=fe.pointer(&ev)
        if p.kind==1 && p.buttons&1!=0 {v.gesture+=1; v.drag,v.move,v.anchor=true,false,{p.x,p.y}}
        if v.drag && p.kind==0 && abs(p.x-v.anchor.x)+abs(p.y-v.anchor.y)>3 {
            v.xy={clamp(p.x/max(1,f32(v.size.x)),0,1),clamp(p.y/max(1,f32(v.size.y)),0,1)}
            controls.edit(&v.bindings[1],v.gesture,transmute(u32)v.xy.x)
            if v.mode!=.Composite {controls.edit(&v.bindings[2],v.gesture,transmute(u32)v.xy.y)}
            v.move=true
        }
        if p.kind==2 || p.kind==4 {
            if v.drag && !v.move && p.kind==2 {v.active=!v.active; controls.edit(&v.bindings[0],v.gesture,u32(v.active))}
            v.drag=false
        }
    }
    if min(v.size.x,v.size.y)==0 {return .None}
    v.time+=f32(dt)/300
    cam:=draw.Camera{fov_deg=70,near_z=0.1,far_z=10}
    draw.camera(r,&cam) or_return
    if !v.uploaded {
        quad(r) or_return
        v.uploaded=true
    }
    args:=[4]f32{v.time,v.xy.x,v.xy.y,f32(int(v.active))}
    if v.mode==.Source {
        args.w=0
        if v.active {
            args.w=-1
            // File IO may not alias the command ring. Stage only one chunk,
            // and reuse the resident texture between camera frames.
            header:[12]byte
            if part,e:=fe.read_at(h,"/mnt/pin/video",0,header[:]); e==.None && len(part)==len(header) {
                w,_:=le.get_u32(part,.Little)
                height,_:=le.get_u32(part[4:],.Little)
                serial,_:=le.get_u32(part[8:],.Little)
                if v.serial!=serial {
                    space,_:=draw.tail(r)
                    packet,pixels:=draw.texture_packet(space,1,w,height)
                    if len(pixels)==0 {return .Overflow}
                    scratch:[16384]byte
                    for at:=0;at<len(pixels); {
                        chunk:=fe.read_at(h,"/mnt/pin/video",u32(len(header)+at),scratch[:min(len(scratch),len(pixels)-at)]) or_return
                        if len(chunk)==0 {return .Invalid}
                        at+=copy(pixels[at:],chunk)
                    }
                    draw.submit(r,.Texture,packet) or_return
                    v.serial=serial
                }
                args.w=1
            }
        } else {v.serial=0}
        return pass(r,1,u32(args.w>0),0,args,false)
    }
    if v.mode==.Composite {
        pass(r,1,v.input,0,{1,0,0,0},true) or_return
        if !v.active || v.xy.x==0 {return .None}
        return pass(r,1,v.layer,0,{v.xy.x,0,0,0},true,true)
    }
    if v.mode==.Feedback {
        next:=u32(2) if v.previous==1 else u32(1)
        draw.mesh_target(r,{next,v.size.x,v.size.y,.RGBA8,1},1) or_return
        if v.previous==0 {args.w=0}
        pass(r,1,v.input,v.previous,args,true) or_return
        pass(r,2,next,0,{},false) or_return
        v.previous=next
        v.allocated=max(v.allocated,next)
        return .None
    }
    return pass(r,1,v.input,0,args,true)
}
