package stitch

import "shared:studio"
import "programs:tracker"



import "computer:audio"
import "computer:canvas"
import "computer:draw"
import "computer:pins"
import fe "computer:posix"

HIT_MUSIC :: 70
HIT_TRACK :: 71
HIT_NOTE_CELL :: 72
HIT_JACK :: 73
HIT_RETURN :: 74
HIT_FADER :: 75
HIT_DECK :: 76
CAP_TRACK :: 15
CAP_AUDIO :: 16
CAP_FADER :: 17

// Canvas coordinates are saved independently of the removable cards.
Score :: tracker.Score
score: Score

music_cell :: proc(row,col:int,wheel:f32) {
    tracker.cell(&score,row,col,wheel)
    dirty=true
}

init_music :: proc() {
    score={octave=4,selection=-1}
    output_state={}
    network.count,network.used=0,0
    network.changed,synth_reset=true,true
    score.live=audio.initial()
    score.route=studio.initial()
}

music_fit :: proc() {
    lo,hi:=score.pos[0],score.pos[0]
    for p,i in score.pos {
        size:=music_size(i)
        lo={min(lo.x,p.x),min(lo.y,p.y)}
        hi={max(hi.x,p.x+size.x),max(hi.y,p.y+size.y+(i==0 ? 62 : 0))}
    }
    for i in EXTRA..<module_count() {
        u:=extra(i)
        if u.op==0 { continue }
        lo={min(lo.x,u.pos.x),min(lo.y,u.pos.y)}
        hi={max(hi.x,u.pos.x+186),max(hi.y,u.pos.y+118)}
    }
    for &w in wins {
        if !w.used || !has_return(w.port) && port_app(w.port)!=TRACKER_OUT { continue }
        lo={min(lo.x,w.cx),min(lo.y,w.cy)}
        hi={max(hi.x,w.cx+w.cw),max(hi.y,w.cy+w.ch)}
    }
    frame_graph(lo.x,lo.y,hi.x-lo.x,hi.y-lo.y,72,1.5)
}

has_return :: proc(port:u32) -> bool {
    layout:=pin_layout(port)
    for j in u32(0)..<pins.count(layout) {
        src,name:=pins.port(layout,j)
        if src==pins.AUDIO && name=="monitors" { return true }
    }
    return false
}

open_music :: proc() {
    if !score.visible {
        x:=f32(0)
        // Shared notes and modules use one origin, independent of local windows.
        if shared.board!=0 {x=project.origin-1900}
        else {
            for w in wins { if w.used { x=max(x,w.cx+w.cw+500) } }
        }
        score.pos[0]={x,120}
        for i in 0..<4 { score.pos[i+1]={x+438,120+146*f32(i)} }
        score.pos[5]={x+742,120}
        score.pos[6]={x+742,264}
        score.pos[7]={x+1030,386}
        score.pos[8]={x,0}
        place_controls()
        score.visible=true
        right:=x+1400
        for &w in wins {
            if !w.used || !has_return(w.port) { continue }
            w.cx,w.cy=right,120
            right+=w.cw+80
        }
    }
    music_fit()
}

place_controls :: proc() {
    score.pos[studio.FOLLOWER]={score.pos[0].x+1030,0}
    score.pos[studio.LIGHT]={score.pos[0].x+1030,154}
}

music_pos :: proc(i:int) -> (f32,f32) {
    if i>=EXTRA {
        u:=extra(i)
        return node_position(display_node(u.id,studio.LOCATION,u.pos))
    }
    p:=display_node(u32(i),MODULE_POS,score.pos[i])
    return node_position(p)
}

music_size :: proc(i:int) -> [2]f32 {
    switch i {
    case 0: return {338,558}
    case 7: return {186,174}
    case studio.LIGHT: return {186,166}
    case 8: return {922,88}
    }
    return {186,118}
}

track_center :: proc(i:int) -> f32 { return 76+69*f32(i) }

music_pin :: proc(output:bool,i:int) -> (f32,f32) {
    port:=module_port(output,i)
    node:=port.node
    x,y:=music_pos(node)
    if output && node==0 { return x+track_center(i)*cam_zoom,y+music_size(0).y*cam_zoom }
    if output { x+=music_size(node).x*cam_zoom }
    row:=f32(54)
    if !output && (i==7 || i==studio.COLOUR_IN) { row+=37 }
    return x,y+row*cam_zoom
}

music_move :: proc(x,y:f32) -> bool {
    if cap_kind==CAP_FADER {
        value:=u8(clamp((x-drag.dx)/drag.dy,0,1)*100+0.5)
        if drag.i>=EXTRA { adjust_unit(drag.i,u32(value)); dirty=true; return true }
        p:=&score.live
        switch drag.i {
        case 5: p.instrument.cutoff=value
        case 6: p.instrument.feedback=value
        case 7: p.gain=value
        case studio.LIGHT: score.route.trim=u32(value)
        case: p.instrument.level[drag.i-1]=value
        }
        score.changed=true
    } else if cap_kind!=CAP_AUDIO { return false }
    dirty=true
    return true
}

music_down :: proc(h:^Hit,x,y:f32) -> bool {
    i:=int(h.a)
    switch h.kind {
    case HIT_MUSIC:
        if rack_loaded {
            for node,j in rack.nodes[:rack.n] {
                if node.app!="pattern" {continue}
                port:=bound_port(&rack,j)
                if port==NO_WINDOW {continue}
                focus_window(port)
                toggle_solo()
                return true
            }
        }
        open_music()
    case HIT_MATERIALS: open_materials()
    case HIT_NOTE_CELL: music_cell(i,int(h.b),0)
    case HIT_FADER:
        drag.i,drag.dx,drag.dy=i,h.x0,h.x1-h.x0
        cap_kind=CAP_FADER
        music_move(x,y)
    case HIT_DECK: music_command(i)
    case: return false
    }
    dirty=true
    return true
}

music_command :: proc(id:int) {
    p:=&score.live
    s:=&score.shelf[score.card]
    switch id {
    case 0: score.running=!score.running
    case 1: output_state.reset=(output_state.reset+1)%101; synth_reset=true; score.player.row,score.player.peak=0,{}; score.running=false; score.restart=true
    case 2,3: p.song.bpm=u8(clamp(int(p.song.bpm)+(id==2 ? -1 : 1),30,255))
    case 4,5: score.octave=clamp(score.octave+(id==4 ? -1 : 1),1,7)
    case 6,7,8,9: score.pattern=id-6
    case 10,11,12,13: p.song.order[id-10]=(p.song.order[id-10]+1)%4
    case 14,15,16,17: p.instrument.shape[id-14]=(p.instrument.shape[id-14]+1)%4
    case 18,19,20: score.card=id-18; score.status=""; return
    case 21,22:
        if s.count>0 { s.index=(s.index+s.count+(id==21 ? -1 : 1))%s.count }
        score.status=""
        return
    case 25,29,30: score.action=id; return
    case 26:
        if s.count==0 { score.status="Save a card first"; return }
        audio.load_card(p,{score.card,s.items[s.index]})
        synth_reset=true; score.player.row,score.player.peak=0,{}; score.restart=true; score.status="Card loaded"
    case 27:
        switch score.card {
        case 0: p.song=audio.initial().song
        case 1: p.instrument=audio.initial().instrument
        case 2: p^=audio.initial()
        }
        synth_reset=true; score.player.row,score.player.peak=0,{}; score.restart=true; score.status="New card"
    case 31: _=open_output(); return
    case 28: score.old=score.destination; score.destination={}; score.status="Local audition"
    }
    score.changed=true
}

music_live :: proc(d:[3]u32) -> bool {
    if d[0]>=u32(len(wins)) || d[1]==0 { return false }
    w:=&wins[d[0]]
    return w.used && w.handle==d[1] && w.epoch==d[2] && has_return(d[0])
}

send_score :: proc(d:[3]u32,playing,restart:bool) -> bool {
    if !music_live(d) { return true }
    if route_count+audio.PARTS>len(routes) { return false }
    for i in 0..<audio.PARTS {
        msg:=audio.message(score.live,i,playing,restart)
        queue_route(d[1],d[2],STITCH_ROUTE_EV_TEXT,data=string(msg[:]))
    }
    return true
}

play_music :: proc(h:fe.Host,r:draw.Ring,dt:u32) -> fe.Error {
    if !score.visible { return .None }
    if !score.mounted && shared.board==0 { mount_shelf(h) }
    if shared.board!=0 && score.action==29 {
        if !shared.full { score.running=false }
    } else if score.action!=0 { card_action(h,score.action); score.action=0 }
    if !send_score(score.old,false,true) { return .None }
    score.old={}
    linked:=music_live(score.destination)
    if !linked { score.destination={} }
    if score.changed && send_score(score.destination,score.running,score.restart) {
        score.changed,score.restart=false,false
    }
    sync_audio_focus()
    output:=tracker_output()
    routed:=output!=NO_WINDOW
    if !routed && (!score.running || dt==0) {return .None}
    recompile:=network.changed || last_instrument!=score.live.instrument || synth.active==0
    if synth_reset || recompile {
        if !studio.compile(&network,score.live.instrument,&synth,patch_memory) ||
           !studio.ready(&score.player,&synth,synth_reset,patch_memory) {
            score.running=false
            show_pick("","Unable to compile instrument")
            return .None
        }
        last_instrument=score.live.instrument
        synth_reset=false
    }
    if routed {
        publish_output(r,recompile) or_return
        if score.running {follow_output(h,&wins[output])}
        return .None
    }
    if !score.running || dt==0 {return .None}
    dirty=true
    packet:struct { header:[4]u32le, data:[800][2]f32le }
    n:=int(dt)*160
    if n>len(packet.data) { return .Unsupported }
    packet.header={48000,2,u32le(n),0}
    studio.render(&score.player,&synth,&score.live.song,score.live.gain,packet.data[:n])
    if shared.board==0 && !linked && !audio_muted {
        bytes:=transmute([size_of(packet)]u8)packet
        draw.submit(r,.PCM,bytes[:16+8*n]) or_return
    }
    return .None
}

// The optional tail follows the versioned material document. No handle,
// transient play state or delay memory crosses a workspace restore.
SCORE_TAG :: 0x34435346
ROUTE_FIELDS :: [?]u32{studio.FOLLOW,studio.DIMMER,studio.TINT,studio.LEVEL_TRIM}
score_bytes :: proc() -> int {
    return score.visible ? aligned(size_of(audio.Performance))+size_of(score.pos)+size_of(studio.Route)+8 : 0
}

save_score :: proc(data:[]byte) {
    if len(data)==0 { return }
    bytes:=transmute([size_of(audio.Performance)]u8)score.live
    copy(data,bytes[:])
    off:=aligned(len(bytes))
    for p,i in score.pos {
        put(data,off+8*i,transmute(u32)p.x)
        put(data,off+8*i+4,transmute(u32)p.y)
    }
    for key,i in ROUTE_FIELDS { put(data,off+size_of(score.pos)+4*i,studio.read(score.route,key)) }
    put(data,len(data)-8,u32(score.card))
    put(data,len(data)-4,SCORE_TAG)
}

load_score :: proc(data:[]byte) -> bool {
    tag:=word(data,len(data)-4)
    if tag!=SCORE_TAG { return load_fields(data) }
    score.visible=true
    ok:=false
    defer if !ok { init_music() }
    start:=len(data)-score_bytes()
    if start<HEADER+40 { return false }
    bytes:[size_of(audio.Performance)]u8
    copy(bytes[:],data[start:])
    score.live=transmute(audio.Performance)bytes
    if !audio.valid(score.live) { return false }
    off:=start+aligned(len(bytes))
    for &p,i in score.pos {
        p={scalar(data,off+8*i),scalar(data,off+8*i+4)}
        if !(abs(p.x)<=50000 && abs(p.y)<=50000) { return false }
    }
    score.route=studio.initial()
    for key,i in ROUTE_FIELDS {
        if !studio.set(&score.route,key,word(data,off+size_of(score.pos)+4*i)) { return false }
    }
    selection:=word(data,len(data)-8)
    if selection>=3 { return false }
    score.card=int(selection)
    ok=load_fields(data[:start])
    return ok
}

eject_music :: proc(r:draw.Ring) -> fe.Error {
    if shared.full { score.status="Collect the card in the tray"; return .None }
    packet:struct { tag,target,size:u32le, writer:audio.Eject }
    packet.tag,packet.target,packet.size=canvas.WRITE,u32le(shared.board),size_of(audio.Eject)
    packet.writer={packet.target,u32le(score.card)}
    bytes:=transmute([size_of(packet)]byte)packet
    draw.submit(r,.World_Event,bytes[:]) or_return
    score.running=false
    synth_reset=true; score.player.row,score.player.peak=0,{}
    score.status="Eject requested"
    return .None
}
