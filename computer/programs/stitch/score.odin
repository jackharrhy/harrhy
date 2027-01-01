package stitch

import "programs:tracker"
import cp "computer:checkpoint"
import score "computer:pattern"
import comp "shared:composition"
import samples "../../shared/song"
import "computer:draw"
import fe "computer:posix"
import "computer:canvas"
import "computer:pins"


incoming_score:[]byte
sample_scratch: [samples.SCRATCH_BYTES]byte

decode_drop :: proc(data,raw:[]byte)->(int,string) {
    if len(data)>=16 && string(data[:16])=="-Furnace module-" {return score.parse(data,raw)}
    q:score.Score
    if len(data)>=4 && string(data[:4])=="PAT1" {
        if len(data)>len(raw) || !score.decode(&q,data) {return 0,"Invalid pattern document"}
        return copy(raw,data),""
    }
    clip,ok:=tracker.import_midi(data)
    if !ok || !score.init(&q,raw,"MIDI clip",int(clip.bpm),16,4,1,clip.order[:]) {
        return 0,"Use a module, pattern or single-tempo four-lane MIDI clip (64 steps)"
    }
    for index,order in clip.order {
        for row,r in clip.patterns[index] {
            for key,lane in row {
                c:=score.cell(&q,lane,order,r)
                if key!=0 {c^={key+48,0,12}}
                else {c.note=score.OFF}
            }
        }
    }
    return len(q.data),""
}

import_pattern :: proc(data:[]byte) {
    sampled:=len(data)>=4 && string(data[:4])=="FBS1"
    xm:=comp.is_xm(data)
    bytes:=len(data) if sampled else 2*score.MAX_BYTES
    if xm {
        _,n:=comp.scan(data)
        if n<=0 || n>max(int)-88 {show_pick("","Invalid XM 1.04 document");return}
        bytes=n
    }
    needed:=16+72+bytes
    if needed>len(incoming_score) && !extend(&incoming_score,max(needed,2*len(incoming_score))) {
        show_pick("","Score allocation failed")
        return
    }
    raw:=data
    if xm {
        fields:=[1]cp.Field{{1,.Bytes,1,0}}
        if cp.begin_array(raw_data(incoming_score[16:]),u32(bytes+72),1,u32(bytes),fields[:])!=i32(bytes+72) {show_pick("","Could not encode XM");return}
        doc,n:=comp.scan(data,incoming_score[88:])
        if n!=bytes {show_pick("","Invalid XM pattern");return}
        raw=doc.data
    } else if sampled {
        _,issue:=samples.open_document(data,sample_scratch[:])
        if issue!="" {show_pick("",issue);return}
    } else {
        buf:=incoming_score[16+72+score.MAX_BYTES:][:score.MAX_BYTES]
        count,why:=decode_drop(data,buf)
        if count==0 {show_pick("",why);return}
        raw=buf[:count]
    }
    n:=len(raw)
    at:=i32(n+72)
    if !xm {at=cp.save_bytes(raw_data(incoming_score[16:]),u32(n+72),raw)}
    if at!=i32(n+72) {show_pick("","Could not encode pattern document");return}
    if shared.board!=0 {
        if entered!=0 {show_pick("","Return to the root to drop a song");return}
        if !instantiate_score(incoming_score[16:][:n+72]) {
            show_pick("","Could not create song project")
        }
        return
    }
    path:="/canvas/sampled" if sampled || xm else "/canvas/ensemble"
    if !select_preset(path) || !expand_bank(raw) || !can_open(rack) {show_pick("","Required song components are unavailable");return}
    rack_loaded=false
    open_rack()
    start_rack()
    if !rack_loaded {show_pick("","Could not open the song project");return}
    for &g in rack.groups {g.folded=false}
    fit_canvas_camera()
    if p:=editor_port();p!=NO_WINDOW {focus_window(p)}
    pending_score=n+72
}

pending_score:int
deliver_score :: proc(r:draw.Ring)->fe.Error {
    if pending_score==0 {return .None}
    port:=editor_port()
    if port==NO_WINDOW && shared.board==0 {pending_score=0;show_pick("","Pattern closed");return .None}
    if port!=NO_WINDOW && wins[port].state!=STITCH_PORT_LIVE {return .None}
    for node,i in rack.nodes[:rack.n] {
        if node.app!="instrument" && node.app!="sampler" && node.app!="channel" && node.app!="track_mixer" {continue}
        child:=bound_port(&rack,i)
        if child==NO_WINDOW || wins[child].state!=STITCH_PORT_LIVE {return .None}
    }
    for i in 0..<samples.members(pending_patch) {
        send_panel(&wins[rack.ports[rack.n-samples.members(pending_patch)+i]],1<<24 | samples.member(pending_patch,i).controls)
    }
    send_asset(r,&wins[port],incoming_score[:16+pending_score]) or_return
    pending_score=0
    return .None
}

member :: proc(scope,id:u32,app:string,pos,size:[2]f32)->bool {
    return find_catalog_by_id(app)<catalog_count && pane_at(id)==NO_WINDOW &&
           append_change({u32le(shared.board),canvas.PANE,u32le(id),0,u32le(pins.identity(app)),u32le(scope)}) &&
           place_pane(id,canvas.ORIGIN,pos,{},true) && place_pane(id,canvas.BOUNDS,size,{},true)
}

link_member :: proc(src,pin,dst:u32,input:u32=0)->bool {
    return append_change(canvas.connection(shared.board,src,pin,dst,pins.key(pin%16,input)))
}

// Stage the complete occurrence before emitting a single room proposal.
// No editor, sink or clock is inherited from the previous drop.
instantiate_score :: proc(asset:[]byte)->(ok:bool) {
    start:=shared.used
    defer {if !ok {shared.used=start}}
    scope:=new_pane_id(true)
    player:=pins.node_id(scope,1)
    at:=[2]f32{cam_x,cam_y}+[2]f32{mouse_x,mouse_y-topbar_h()}/cam_zoom-{156,100}
    if mouse_x<=0 || mouse_y<=topbar_h() {at={cam_x+96,cam_y+100}}
    // Resolve collisions in project coordinates, including placed devices.
    for {
        before:=at.y
        for w in wins {
            if !w.used || project_hidden(w.port) {continue}
            if at.x<w.cx+w.cw+16 && at.x+328>w.cx && at.y<w.cy+w.ch+16 && at.y+256>w.cy {
                at.y=w.cy+w.ch+28
            }
        }
        if at.y==before {break}
    }
    raw:=asset[72:]
    tracks:=0
    if comp.is_xm(raw) && len(raw)>68 {tracks=int(raw[68])}
    else if string(raw[:4])=="FBS1" && len(raw)>12 {tracks=int(raw[12])}
    editor:=player
    stream:=pins.node_id(scope,11)
    patch:=score_patch(raw)
    if patch.slots<0 {return false}
    expanded:=patch.tracks>0
    left:=f32(2090 if expanded else 1270)
    engine:=f32(1310 if expanded else 446)
    height:=max(f32(320),162*f32(patch.tracks)-30) if expanded else max(f32(240),24*f32(tracks+2))
    if !member(scope,editor,"pattern",at-{left,0},{654,448}) ||
       !member(scope,stream,"sequencer",at-{engine,0},{260,height}) ||
       !link_member(editor,pins.REGISTERS,stream,1) {return false}
    src,pin:=stream,pins.send(3)
    if tracks>0 {
        for i in 0..<samples.members(patch) {
            item:=samples.member(patch,i)
            id:=pins.node_id(scope,u32(12+i))
            pos:=at+[2]f32{item.box.x,item.box.y}
            if !expanded {pos.x+=820}
            if !member(scope,id,item.app,pos,{item.box.z,item.box.w}) ||
               !append_change({u32le(shared.board),canvas.PANEL,u32le(id),u32le(pins.identity(item.app)),1,u32le(item.controls)}) {return false}
        }
        for i in 0..<samples.connections(patch) {
            e:=samples.connection(patch,i)
            a:=stream if e.src==samples.ENGINE else pins.node_id(scope,u32(12+e.src))
            send:=pins.send(u32(e.pin),pins.REGISTERS if e.registers else pins.AUDIO)
            if e.dst==samples.OUTLET {src,pin=a,send;continue}
            dst:=stream if e.dst==samples.ENGINE else pins.node_id(scope,u32(12+e.dst))
            if !link_member(a,send,dst,u32(e.input)) {return false}
        }
    }
    if string(raw[:4])=="PAT1" {
        q:score.Score
        if !score.decode(&q,raw) {return false}
        drivers:=[3]string{"sn_voice","ay_voice","gb_voice"}
        devices:=[3]string{"sn76489","aypsg","dmgapu"}
        src,pin=0,pins.AUDIO
        for driver,i in drivers {
            needed:=false
            for bus in q.buses[:q.lanes] {if int(bus)==i {needed=true}}
            if !needed {continue}
            voice:=pins.node_id(scope,u32(2+i))
            chip:=pins.node_id(scope,u32(5+i))
            pos:=at+[2]f32{-1110,520+220*f32(i)}
            if !member(scope,voice,driver,pos,{198,158}) || !member(scope,chip,devices[i],pos+{300,0},{212,158}) ||
               !link_member(stream,pins.send(u32(i),pins.EVENTS),voice) || !link_member(voice,pins.REGISTERS,chip) {return false}
            if src==0 {src=chip;continue}
            mix:=pins.node_id(scope,u32(8+i))
            if !member(scope,mix,"sum",pos+{580,0},{212,180}) || !link_member(src,pin,mix) || !link_member(chip,pin,mix,1) {return false}
            src=mix
        }
    }
    return src!=0 && member(scope,scope,"oscilloscope",at,{312,240}) && link_member(src,pin,scope) &&
           publish_asset(player,pins.identity("pattern"),asset)
}

editor_port :: proc()->u32 {
    for node,i in rack.nodes[:rack.n] {if node.app=="pattern" {return bound_port(&rack,i)}}
    return NO_WINDOW
}

pending_patch:samples.Patch
score_patch :: proc(raw:[]byte)->samples.Patch {
    if comp.is_xm(raw) && len(raw)>72 {return {int(raw[72]),int(raw[68])}}
    if len(raw)>=4 && string(raw[:4])=="FBS1" {
        doc,issue:=samples.open_document(raw,sample_scratch[:])
        if issue!="" {return {-1,0}}
        im:=doc.im
        return {im.t[.Instruments].count,im.tracks if im.xm && im.t[.DSP].count==0 else 0}
    }
    return {}
}

expand_bank :: proc(raw:[]byte)->bool {
    patch:=score_patch(raw)
    pending_patch=patch
    if patch.slots<0 {return false}
    if samples.members(patch)==0 {return true}
    seq,outlet,main:=-1,-1,-1
    for node,i in rack.nodes[:rack.n] {if node.app=="sequencer" {seq=i}}
    for edge,i in rack.edges[:rack.e] {
        if edge.from==seq && edge.output==samples.MIX_SEND {outlet,main=edge.to,i;break}
    }
    if seq<0 || main<0 {return false}
    nodes:=take(Node,rack.n+samples.members(patch))
    edges:=take(Edge,rack.e-1+samples.connections(patch))
    ports:=take(u32,len(nodes))
    if nodes==nil || edges==nil || ports==nil {return false}
    copy(nodes,rack.nodes[:rack.n])
    copy(edges,rack.edges[:rack.e])
    edges[main]=edges[rack.e-1]
    nodes[seq].box={-1310,0,260,max(320,162*f32(patch.tracks)-30)}
    nodes[outlet].box={0,0,312,240}
    for &node in nodes[:rack.n] {
        if node.app=="pattern" {node.box={-2090,0,654,448}}
    }
    for i in 0..<samples.members(patch) {
        item:=samples.member(patch,i)
        nodes[rack.n+i]={id=u32(rack.n+i+1),app=item.app,layout=schema(item.app),box={item.box.x,item.box.y,item.box.z,item.box.w}}
    }
    for i in 0..<samples.connections(patch) {
        e:=samples.connection(patch,i)
        a:=seq if e.src==samples.ENGINE else rack.n+e.src
        b:=seq if e.dst==samples.ENGINE else outlet if e.dst==samples.OUTLET else rack.n+e.dst
        edges[rack.e-1+i]={from=a,to=b,output=u32(e.pin),socket=e.input}
    }
    rack.ports,rack.nodes,rack.edges=ports,nodes,edges
    rack.n,rack.e=len(nodes),len(edges)
    return true
}
