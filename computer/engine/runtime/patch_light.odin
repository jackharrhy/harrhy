package simulation

import "shared:studio"
import "computer:audio"
import "computer:canvas"
import "computer:draw"
import "computer:pins"
import documents "shared:documents"

// Each board owns an independent transport. Only committed document rows
// feed it. Editor previews and display redraws cannot advance the sound.
Performance_Bus :: struct {
    board: u32,
    route: studio.Route,
    live: audio.Performance,
    running: bool,
    network: studio.Network,
    program: studio.Program,
    player: studio.Synth,
    restart: bool,
    block: [800][2]f32le,
    light, emitter: Vec,
}

audio_memory :: proc(bytes:int) -> rawptr { return room_memory(u32(bytes)) }

performance_bus :: proc(board:u32, create:=false) -> ^Performance_Bus {
    for &s in workspace.buses[:workspace.bus_count] {
        if s.board==board { return &s }
    }
    if !create || !grow_index(&workspace.buses,workspace.bus_count+1) { return nil }
    s:=&workspace.buses[workspace.bus_count]
    s^={}
    s.board,s.route,s.live=board,studio.initial(),audio.initial()
    workspace.bus_count+=1
    return s
}

performance_row :: proc(c:canvas.Change) -> bool {
    if c.kind==canvas.TRANSPORT { return c.node==0 }
    if c.kind!=canvas.PROPERTY { return true }
    key:=u32(c.property)
    if studio.unit_key(key) { return studio.valid_unit(u32(c.node),key,u32(c.x),u32(c.y)) }
    if key&0xff000000==studio.PATCH_KEY {
        return c.node==0 && c.y==0 && studio.valid(key,u32(c.x))
    }
    if key&0xff000000!=studio.AUDIO_KEY || key==studio.MODULE_POS { return true }
    p:=audio.initial()
    value:=studio.musical_value(&p,key,u32(c.node))
    if value==nil || c.x>255 || c.y!=0 { return false }
    value^=u8(c.x)
    return audio.valid(p)
}

performance_edit :: proc(s:^Performance_Bus,c:canvas.Change) -> bool {
    if c.kind==canvas.TRANSPORT {
        s.running=c.x!=0
        if !s.running { s.restart=true; s.light={}; spill_dirty=true }
    } else if c.kind==canvas.PROPERTY {
        key:=u32(c.property)
        if studio.unit_key(key) {
            return studio.edit(&s.network,u32(c.node),key,u32(c.x),u32(c.y),audio_memory)
        }
        if key&0xff000000==studio.PATCH_KEY {
            _=studio.set(&s.route,key,u32(c.x))
        } else if v:=studio.musical_value(&s.live,key,u32(c.node)); v!=nil {
            v^=u8(c.x)
            if key>=studio.SOURCE && key<=studio.FEEDBACK { s.network.changed=true }
        }
    }
    return true
}

prepare_performance :: proc(s:^Performance_Bus) -> bool {
    if s.network.changed || s.program.active==0 {
        if !studio.compile(&s.network,s.live.instrument,&s.program,audio_memory) { return false }
    }
    if !studio.ready(&s.player,&s.program,s.restart,audio_memory) { return false }
    s.restart=false
    return true
}

// A race between individually valid cables can still create a cycle.
// Check the proposed topology on scratch copies before touching shared rows.
valid_patch :: proc(board:u32,data:[]byte) -> bool {
    saved:=arena.used
    defer arena.used=saved
    net:studio.Network
    live:=audio.initial()
    if b:=performance_bus(board); b!=nil {
        live=b.live
        src:=&b.network
        if !studio.reserve(&net.units,src.count,audio_memory) || !studio.reserve(&net.cords,src.used,audio_memory) { return false }
        net.count=copy(net.units,src.units[:src.count])
        net.used=copy(net.cords,src.cords[:src.used])
    }
    for at:=0;at<len(data);at+=size_of(canvas.Change) {
        c:=canvas.record(data[at:])
        if c.kind!=canvas.PROPERTY { continue }
        key:=u32(c.property)
        if studio.unit_key(key) {
            if !studio.edit(&net,u32(c.node),key,u32(c.x),u32(c.y),audio_memory) { return false }
        } else if v:=studio.musical_value(&live,key,u32(c.node)); v!=nil { v^=u8(c.x) }
    }
    trial:studio.Program
    return studio.compile(&net,live.instrument,&trial,audio_memory)
}

control_row :: proc(board,node,key:u32) -> u32 {
    if workspace.count==0 { return 0 }
    rows:=workspace.fields[:workspace.count]
    i,_:=documents.lookup(workspace.slots,rows,documents.property(board,node,key,0))
    if i>=len(rows) { return 0 }
    return u32(rows[i].change.x)
}

performance_tick :: proc() {
    for &s in workspace.buses[:workspace.bus_count] {
        if !s.running { continue }
        if (s.network.changed || s.restart || s.program.active==0) && !prepare_performance(&s) {
            s.running=false
            s.light={}
            spill_dirty=true
            continue
        }
        studio.render(&s.player,&s.program,&s.live.song,s.live.gain,s.block[:])
        tint:=Vec{1,0.47,0.16}
        if id:=s.route.tint; id!=0 && control_row(s.board,id,studio.OPERATOR)==u32(pins.Op.Colour) {
            rgb:=control_row(s.board,id,studio.CONTROL)
            tint=Vec{f32(rgb&255),f32((rgb>>8)&255),f32((rgb>>16)&255)}/255
            tint*=tint
        }
        next:=tint*studio.level(s.route,s.player.peak)
        if s.light!=next { s.light=next; spill_dirty=true }
    }
}

WORK_REACH_SQ :: 3.6*3.6

work_flux :: proc(d2:f32) -> f32 {
    falloff:=1-d2/WORK_REACH_SQ
    return falloff*falloff*12/(0.4+d2)
}

lamp_center :: proc(a:^Actor) -> Vec {
    return screen_center(a)+Vec{0,(a.hi.y-a.lo.y)*0.5+0.135,0.14}
}

draw_work_light :: proc(r:draw.Ring,id:u32,options:draw.Options,a:^Actor) -> bool {
    bus:=performance_bus(a.id)
    if bus==nil || bus.route.dimmer==0 { return true }
    p:=lamp_center(a)
    wide:=(a.hi.x-a.lo.x)*0.43
    if !bind_material(r,0,options) { return false }
    batch,ok:=scene_batch(r,id,4,0,options)
    if !ok { return false }
    it:=draw.instance(p)
    it.tint=0xff282526
    it.scale={wide*2+0.08,0.125,0.19}
    draw.push(&batch,it)
    for sign in ([2]f32{-1,1}) {
        it.pos=p+Vec{sign*wide*0.78,-0.065,-0.13}
        it.scale={0.06,0.23,0.12}
        draw.push(&batch,it)
    }
    it.pos=p+Vec{0,-0.033,0.101}
    it.scale={wide*2,0.08,0.04}
    c:=bus.light
    it.tint=0xff000000 | u32(32+223*sqrt(c.x)) | (u32(32+223*sqrt(c.y))<<8) | (u32(32+223*sqrt(c.z))<<16)
    draw.push(&batch,it)
    return draw.finish(&batch)==.None
}
