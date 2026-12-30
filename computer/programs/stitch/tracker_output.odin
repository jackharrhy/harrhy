package stitch

import "shared:studio"
import "computer:audio"
import "computer:checkpoint"
import "computer:draw"
import "computer:pins"
import fe "computer:posix"

// The ordinary output pane owns playback. The parent sends a frozen program
// only when the composition changes, never a frame's worth of PCM.
TRACKER_OUT :: "tracker_out"
Output_State :: struct {
    version,reset:u32,
    live:audio.Performance,
    image,packet:[]byte,
    size:int,
    pending:bool,
    source,target,pin,epoch:u32,
    cursors:[]byte,
}
output_state:Output_State

tracker_output :: proc() -> u32 {
    for w in wins {
        if w.used && port_app(w.port)==TRACKER_OUT {return w.port}
    }
    return NO_WINDOW
}

open_output :: proc() -> u32 {
    if p:=tracker_output(); p!=NO_WINDOW {return p}
    app:=find_catalog_by_id(TRACKER_OUT)
    if app>=catalog_count {show_pick("","Tracker out is missing from the catalogue");return NO_WINDOW}
    p:=find_free_port()
    if p>=u32(len(wins)) {full_notice();return NO_WINDOW}
    spawn_window_at(p,app)
    if !wins[p].used {return NO_WINDOW}
    w:=&wins[p]
    w.cx,w.cy=score.pos[7].x+music_size(7).x+86,score.pos[7].y
    focus_window(p)
    music_fit()
    return p
}

tracker_to :: proc(target,pin:u32) {
    if p:=open_output(); p!=NO_WINDOW {
        output_state.source,output_state.target,output_state.pin=p,target,pin
        output_state.epoch=wins[target].epoch
        output_state.pending=true
    }
}

freeze_space :: proc(n:int) -> rawptr {
    if n>len(output_state.image) && !extend(&output_state.image,max(n,2*len(output_state.image))) {return nil}
    return raw_data(output_state.image)
}

publish_output :: proc(r:draw.Ring,recompiled:bool) -> fe.Error {
    state:=&output_state
    if state.pending {
        a,b:=state.source,state.target
        if a>=u32(len(wins)) || b>=u32(len(wins)) || !wins[a].used || !wins[b].used || wins[b].epoch!=state.epoch || port_app(a)!=TRACKER_OUT {state.pending=false}
        else if wins[a].state==STITCH_PORT_LIVE && wins[b].state==STITCH_PORT_LIVE {
            connect_pins(a,b,pins.AUDIO,state.pin)
            state.pending=false
        }
    }
    if state.version==0 || recompiled || state.live!=score.live {
        image:=studio.freeze(&synth,&score.live,2,freeze_space)
        if len(image)==0 {return .Invalid}
        size:=16+audio.TRACKER_HEADER+len(image)
        if size>len(state.packet) && !extend(&state.packet,max(size,2*len(state.packet))) {return .Overflow}
        data:=state.packet[16:size]
        fields:=[1]checkpoint.Field{{1,.Bytes,1,0}}
        n:=checkpoint.begin_array(raw_data(data),u32(len(data)),1,u32(len(image)),fields[:])
        if n!=i32(len(data)) {return .Invalid}
        copy(data[audio.TRACKER_HEADER:],image)
        state.size,state.live=size,score.live
        state.version+=1
    }
    control:=state.reset | u32(score.running)<<24
    for &w in wins {
        if !w.used || w.state!=STITCH_PORT_LIVE || port_app(w.port)!=TRACKER_OUT {continue}
        changed:=w.score_version!=state.version
        if changed {send_asset(r,&w,state.packet[:state.size]) or_return}
        if changed || w.score_transport!=control {send_panel(&w,control)}
        w.score_version,w.score_transport=state.version,control
    }
    return .None
}

// Mounted by the local mixer only. Neither monitor values nor display
// refresh time may drive transport or become shared document edits.
follow_output :: proc(h:fe.Host,w:^Window) {
    size,err:=fe.file_size(h,"mnt/pin/cursors")
    if err!=nil || size==0 || !extend(&output_state.cursors,int(size)) {return}
    data,e:=fe.read_file(h,"mnt/pin/cursors",output_state.cursors[:size])
    if e!=nil {return}
    for i:=0;i+12<=len(data);i+=12 {
        if word(data,i)!=w.port || word(data,i+4)!=w.epoch {continue}
        row,peak:=audio.tracker_position(word(data,i+8))
        if row!=score.player.row || peak!=score.player.peak {
            score.player.row,score.player.peak=row,peak
            dirty=true
        }
        break
    }
}
