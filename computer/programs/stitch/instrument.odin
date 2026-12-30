package stitch

import "shared:studio"
import "computer:audio"
import "shared:graph"
import documents "shared:documents"
import v "computer:vector"

network:studio.Network
synth:studio.Program
synth_reset:bool
last_instrument:audio.Instrument

EXTRA :: len(studio.RACK)
EXTRA_JACK :: studio.ENV_OUT+1
HIT_UNIT_ADD :: 81
HIT_UNIT_WAVE :: 82
HIT_UNIT_REMOVE :: 83
HIT_UNIT_DOWN :: 84
HIT_UNIT_UP :: 85

patch_memory :: proc(bytes:int) -> rawptr {
    block:=take(u64,(bytes+7)/8)
    return raw_data(block)
}

module_count :: proc() -> int { return EXTRA+max(0,network.count-studio.STARTER) }

extra :: proc(node:int) -> ^studio.Unit {
    return &network.units[node-EXTRA+studio.STARTER]
}

module_port :: proc(output:bool,i:int) -> graph.Port {
    if i<EXTRA_JACK { return studio.output(i) if output else studio.input(i) }
    node:=EXTRA+i-EXTRA_JACK
    if node>=module_count() || extra(node).op==0 { return {} }
    kind:=graph.Kind.Notes if !output && extra(node).op==studio.VOICE else graph.Kind.Audio
    return {node,i,kind,output}
}

signal_id :: proc(port:graph.Port) -> u32 {
    if port.node>=EXTRA { return extra(port.node).id }
    if port.output { return u32(port.socket-3) }
    return u32(port.socket+1)
}

signal_jack :: proc(id:u32,output:bool) -> int {
    if id>studio.STARTER {
        i:=studio.unit_index(&network,id)
        if i<0 || network.units[i].op==0 { return -1 }
        return EXTRA_JACK+i-studio.STARTER
    }
    return int(id)+3 if output else int(id)-1
}

module_links :: proc(g:^graph.Graph) -> bool {
    for i in EXTRA..<module_count() {
        u:=extra(i)
        if u.op==studio.VOICE && u.lane!=0 {
            if !graph.link(g,studio.output(int(u.lane)-1),module_port(false,i-EXTRA+EXTRA_JACK)) { return false }
        }
    }
    for c in network.cords[:network.used] {
        if !c.enabled { continue }
        x,y:=signal_jack(c.src,true),signal_jack(c.dst,false)
        if x<0 || y<0 { continue }
        if !graph.link(g,module_port(true,x),module_port(false,y)) { return false }
    }
    return true
}

set_unit :: proc(id,key,x:u32,y:u32=0) {
    if !studio.edit(&network,id,key,x,y,patch_memory) { full_notice(); return }
    if shared.board!=0 && !property(id,key,x,y) { full_notice() }
    dirty=true
}

add_unit :: proc(op:u32) {
    id:=new_pane_id()&0x7fffffff
    for id<16 || studio.unit_index(&network,id)>=0 { id=new_pane_id()&0x7fffffff }
    slot:=0
    pos:[2]f32
    for {
        pos={score.pos[0].x+742,412+146*f32(slot)}
        if slot>=2 { pos={score.pos[0].x+1290+240*f32((slot-2)/5),146*f32((slot-2)%5)} }
        free:=true
        for i in EXTRA..<module_count() {
            u:=extra(i)
            if u.op!=0 && abs(u.pos.x-pos.x)<195 && abs(u.pos.y-pos.y)<132 { free=false; break }
        }
        if free { break }
        slot+=1
    }
    set_unit(id,studio.MODULE,op)
    set_unit(id,studio.LOCATION,transmute(u32)pos.x,transmute(u32)pos.y)
    score.selection=module_count()-1
    music_fit()
}

unit_action :: proc(h:^Hit) -> bool {
    if h.kind==HIT_UNIT_ADD { add_unit(h.a); return true }
    if h.kind<HIT_UNIT_WAVE || h.kind>HIT_UNIT_UP { return false }
    u:=extra(int(h.a))
    switch h.kind {
    case HIT_UNIT_WAVE: set_unit(u.id,studio.WAVE,(u.wave+1)%4)
    case HIT_UNIT_REMOVE: set_unit(u.id,studio.MODULE,0)
    case HIT_UNIT_DOWN: if u.pitch>0 { set_unit(u.id,studio.PITCH,u.pitch-1) }
    case HIT_UNIT_UP: if u.pitch<24 { set_unit(u.id,studio.PITCH,u.pitch+1) }
    }
    return true
}

toggle_unit :: proc(src,dst:graph.Port) {
    if src.kind==.Notes {
        u:=extra(dst.node)
        lane:=u32(src.socket+1)
        set_unit(u.id,studio.LANE,0 if lane==u.lane else lane)
        return
    }
    a,b:=signal_id(src),signal_id(dst)
    enabled:=true
    for c in network.cords[:network.used] {
        if c.src==a && c.dst==b { enabled=!c.enabled; break }
    }
    set_unit(a,studio.WIRE|b,u32(enabled))
}

clear_unit :: proc(i:int) {
    dst:=module_port(false,i)
    if dst.kind==.Notes {
        if dst.node>=EXTRA { set_unit(extra(dst.node).id,studio.LANE,0) }
        return
    }
    if dst.kind!=.Audio || i==studio.ENV_IN { return }
    id:=signal_id(dst)
    for c in network.cords[:network.used] {
        if c.enabled && c.dst==id { set_unit(c.src,studio.WIRE|id,0) }
    }
}

move_unit :: proc(i:int,p:[2]f32) {
    u:=extra(i)
    before:=documents.property(shared.board,u.id,studio.LOCATION,transmute(u32)u.pos.x,transmute(u32)u.pos.y)
    u.pos=p
    if shared.board!=0 && !preview_change(documents.property(shared.board,u.id,studio.LOCATION,transmute(u32)p.x,transmute(u32)p.y),before) { full_notice() }
}

adjust_unit :: proc(i:int,value:u32) {
    u:=extra(i)
    if value==u.amount { return }
    old:=documents.property(shared.board,u.id,studio.AMOUNT,u.amount)
    u.amount=value
    network.changed=true
    if shared.board!=0 && !preview_change(documents.property(shared.board,u.id,studio.AMOUNT,value),old) { full_notice() }
}

draw_units :: proc(b:v.Canvas,t:^v.Theme,disc:u32) {
    z:=cam_zoom
    for i in EXTRA..<module_count() {
        u:=extra(i)
        if u.op==0 { continue }
        x,y:=music_pos(i)
        label:="Oscillator" if u.op==studio.VOICE else ("Low pass" if u.op==studio.FILTER else "Echo")
        ink:=NOTE_INK if u.op==studio.VOICE else LINE_INK
        node_card(b,t,x,y,186*z,118*z,ink,label,i==score.selection,HIT_TRACK,u32(i))
        button(b,x+158*z,y+4*z,22*z,20*z,t.bg_control,0,t.ink_secondary,.UI,"x",12*z,HIT_UNIT_REMOVE,u32(i))
        if u.op==studio.VOICE {
            button(b,x+12*z,y+42*z,71*z,23*z,t.bg_control,0,t.ink_primary,.UI,waveforms[u.wave],11*z,HIT_UNIT_WAVE,u32(i))
            button(b,x+88*z,y+42*z,19*z,23*z,t.bg_control,0,t.ink_primary,.UI,"-",12*z,HIT_UNIT_DOWN,u32(i))
            text_run(b,.Mono,11*z,x+111*z,y+58*z,"-" if u.pitch<12 else "+",ink)
            digits(b,x+120*z,y+58*z,abs(int(u.pitch)-12),ink)
            button(b,x+149*z,y+42*z,19*z,23*z,t.bg_control,0,t.ink_primary,.UI,"+",12*z,HIT_UNIT_UP,u32(i))
        } else { text_run(b,.UI,13*z,x+18*z,y+58*z,"Cutoff" if u.op==studio.FILTER else "Feedback",t.ink_primary) }
        v.rect(b,x+18*z,y+89*z,112*z,6*z,t.bg_control)
        v.rect(b,x+18*z,y+89*z,1.12*f32(u.amount)*z,6*z,ink)
        digits(b,x+140*z,y+96*z,int(u.amount),t.ink_secondary,3)
        push_hit(HIT_FADER,x+18*z,y+81*z,x+130*z,y+103*z,u32(i))
        slot:=studio.STARTER+i-EXTRA
        if score.running && slot<len(score.player.states) {
            v.rect(b,x,y+116*z,min(186,score.player.states[slot].peak*660)*z,2*z,LINE_INK)
        }
    }
}
