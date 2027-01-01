package stitch

import "computer:pins"
import scene "shared:project"
import comp "shared:composition"
import fe "computer:posix"

schemas: []scene.Schema

// Read the reported checkpoint, including on late join. The room retains
// its other instruments so replacing an XM with a chip score is safe.
audio_routes:[]scene.Route
trace_routes :: proc()->bool {
    if !extend(&audio_routes,len(wins)) {return false}
    for &route in audio_routes {route={}}
    active:=false
    for &w,i in wins {
        if !w.used {continue}
        audio_routes[i].reaches_sink=pin_flags(u32(i))&pins.AUDIO_SINK!=0
        if shared.board==0 || i>=len(shared.panels) {continue}
        report:=&shared.panels[i]
        if report.epoch!=w.epoch || report.length<76 {continue}
        payload:=report.previous[72:report.length]
        if !comp.is_xm(payload) && string(payload[:4])!="FBS1" {continue}
        target:=u32(i)
        for wire in wires[:wire_count] {
            if wire.from_port==u32(i) && wire.from_pin==pins.REGISTERS && wire.to_pin==pins.key(pins.REGISTERS,1) {target=wire.to_port;break}
        }
        outputs:=pins.outputs(pin_layout(target))
        index,ok:=pins.lookup(outputs,"Samples")
        if !ok {continue}
        channels:=u32(0)
        if comp.is_xm(payload) && len(payload)>68 {channels=u32(payload[68])}
        else if len(payload)>12 {channels=u32(payload[12])}
        available:=pins.count(outputs)
        if index>=available {continue}
        audio_routes[target]={selected=true,output=index,channels=min(channels,available-index-1),path=.Routed}
        active=true
    }
    for changed:=active; changed; {
        changed=false
        for wire in wires[:wire_count] {
            if !pins.signal_output(wire.from_pin) {continue}
            if scene.trace_edge(&audio_routes[wire.from_port],&audio_routes[wire.to_port],wire.from_pin/16) {changed=true}
        }
    }
    return true
}

signal_path :: proc(port,pin:u32)->scene.Path {
    if !pins.signal_output(pin) {return .Other}
    return scene.path(audio_routes[port],pin/16)
}

// Read once before loading projects. A name is scoped to its declaring cart.
read_inputs :: proc(h:fe.Host) -> bool {
    schemas, catalog = nil, nil
    pins_per_window=2 // audio and probe
    n,err:=fe.file_size(h,"sys/inputs")
    if err!=.None || n==0 { return true }
    data:=take(byte,int(n))
    if data==nil { return false }
    b,e:=fe.read_file(h,"sys/inputs",data)
    if e!=.None || len(b)!=len(data) { return false }
    count:=0
    for ch in b { if ch=='\n' { count+=1 } }
    if b[len(b)-1]!='\n' {count+=1}
    schemas=take(scene.Schema,count)
    catalog=take(App,count)
    if schemas==nil || catalog==nil {return false}
    rest:=string(b)
    i:=0
    for rest!="" {
        row,tail:=pins.split(rest,'\n')
        rest=tail
        id,layout:=pins.split(row,'\t')
        schemas[i]={id,layout}
        pins_per_window=max(pins_per_window,2+int(pins.count(layout)+pins.count(pins.outputs(layout))))
        i+=1
    }
    return true
}

schema :: proc(app:string) -> string {
    layout,_:=scene.lookup(schemas[:],app)
    return layout
}

pin_layout :: proc(port:u32) -> string {
    if port>=u32(len(wins)) || !wins[port].used || wins[port].app_idx>=u32(len(schemas)) { return "" }
    return schemas[wins[port].app_idx].layout
}

port_app :: proc(p: u32) -> string {
    if stage_b && p < u32(len(wins)) && wins[p].used { return catalog_id(wins[p].app_idx) }
    return ""
}

port_is_probe :: proc(p: u32) -> bool { return port_app(p) == "probe" }
port_is_slab :: proc(p: u32) -> bool { return port_app(p) == "slab" }

pin_flags :: proc(port: u32) -> u32 {
    if !stage_b || port >= u32(len(wins)) || !wins[port].used || wins[port].app_idx >= catalog_count { return 0 }
    return catalog[wins[port].app_idx].flags
}

output_pin :: proc(port: u32) -> u32 {
    key := pins.output(pin_flags(port))
    return key != 0 ? key : pins.TAP
}

is_output :: proc(p,pin:u32) -> bool {
    key:=output_pin(p)
    return key==pin || pins.provides(pin_flags(p),pin)
}

pin_name :: proc(pin: u32) -> string {
    if pin%16==pins.CLOCK {return "CLOCK"}
    if pin%16==pins.EVENTS {return "EVT"}
    if pin%16==pins.REGISTERS {return "REG"}
    if pin%16==pins.NOTES {return "NOTES"}
    if pins.signal_output(pin) {return "AUDIO"}
    switch pin {
    case pins.IMAGE: return "IMAGE"
    case pins.BENTO: return "BENTO"
    case pins.MATERIAL: return "MATERIAL"
    case pins.MASK: return "MASK"
    }
    return "PROBE"
}

// Keep socket positions and hit targets on the same visible port range.
visible_sends :: proc(port:u32,outputs:string)->(first,count:u32) {
    if port<u32(len(audio_routes)) && audio_routes[port].selected {
        return audio_routes[port].output,1+audio_routes[port].channels
    }
    if i,ok:=pins.lookup(outputs,"Samples");ok && pins.count(outputs)>i+1 {
        return 0,i+1
    }
    return 0,pins.count(outputs)
}

visible_inputs :: proc(port:u32,layout:string)->u32 {
    n:=pins.count(layout)
    if port_app(port)!="track_mixer" {return n}
    if shared.board!=0 && port<u32(len(shared.panels)) {
        panel:=&shared.panels[port]
        // The restore request is consumed after one frame. The live
        // report keeps the strip count even with every input unplugged.
        tracks:=u32(panel.target.y if panel.target.kind!=0 else panel.last.y)&255
        if tracks!=0 {return min(tracks,n)}
    }
    if shared.board==0 && pending_patch.tracks>0 {return min(n,u32(pending_patch.tracks))}
    return n
}

pin_y :: proc(w: ^Window, pin: u32) -> f32 {
    layout:=pin_layout(w.port)
    if pins.signal_output(pin) || pin==pins.IMAGE || pin==pins.BENTO {
        flags:=pin_flags(w.port)
        first,sends:=visible_sends(w.port,pins.outputs(layout))
        if flags&pins.AUDIO_OUT==0 {sends=0}
        count:=sends+u32(flags&(pins.IMAGE_OUT|pins.BENTO_OUT)!=0)
        index:=max(first,pin/16)-first if pins.signal_output(pin) else sends
        return w.card_y+w.card_h*f32(index+1)/f32(count+1)
    }
    if pin==pins.PROBE || pin==0 { return w.card_y+w.card_h*0.5 }
    index:=(pin-1)/16
    return w.card_y+w.card_h*f32(index+1)/f32(visible_inputs(w.port,layout)+1)
}

connect_pins :: proc(src,dst,output,input: u32) {
    if output == pins.TAP && (input == 0 || input == pins.PROBE) {
        wire_add(src,pins.TAP,dst,pins.PROBE)
        return
    }
    if input==0 && multiple_inputs(dst,output) { return }
    for i in u32(0)..<pins.count(pin_layout(dst)) {
        key := pins.input(pin_layout(dst),i)
        if (input == 0 || input == key) && pins.matches(pin_flags(src),pin_layout(dst),output,key,pin_layout(src)) {
            wire_add(src,output,dst,key)
            return
        }
    }
}

port_has_wire :: proc(p: u32) -> bool {
    for w in wires[:wire_count] { if w.from_port == p || w.to_port == p { return true } }
    return false
}

wire_label_str :: proc(w: ^Wire) -> string {
    if w.to_pin == STITCH_PIN_PROBE {
        if port_is_slab(w.to_port) {
            _,label:=pins.port(pin_layout(w.to_port),w.dst_socket)
            return label
        }
        return "PROBE"
    }
    if w.from_port==preview_port() { return "Live" }
    if pins.signal_output(w.from_pin) {
        outputs:=pins.outputs(pin_layout(w.from_port))
        if pins.count(outputs)>1 {
            _,name:=pins.port(outputs,w.from_pin/16)
            return name
        }
    }
    if world_socket(w.to_port)!=nil && pins.count(pin_layout(w.to_port))>1 {
        return input_label(w.to_port,w.dst_socket,w.to_pin)
    }
    return w.to_pin == STITCH_PIN_AUDIO_IN ? "AUDIO" : pin_name(w.from_pin)
}

sync_host_wires_from_vfs :: proc(h: fe.Host) {
    if !stage_b || caps.granted_authority & fe.CAP_FILES == 0 { return }
    header:[16]byte
    b,err:=fe.read_at(h,"/sys/graph",0,header[:])
    if err!=.None || len(b)!=16 {return}
    revision:=u64(word(b,0)) | u64(word(b,4))<<32
    if revision==graph_revision {return}
    count:=word(b,8)
    if count>u32((max(i32)-16)/20) {return}
    size:=16+20*int(count)
    if !extend(&wire_data,size) || !extend(&wires,int(count)) {return}
    b,err=fe.read_file(h,"/sys/graph",wire_data[:size])
    if err!=.None || len(b)!=size {return}
    for i in 0..<int(count) {
        row:=b[16+i*20:]
        if word(row,0)>=u32(len(wins)) || word(row,8)>=u32(len(wins)) { return }
    }
    next:=wires
    for &w, i in next[:count] {
        row := b[16+i*20:]
        prev:=w
        w = {word(row,0),word(row,4),word(row,8),word(row,12),word(row,16)}
        if prev!=w { dirty=true }
    }
    if count != wire_count { dirty = true }
    wire_count, graph_revision, namespace_size = count, revision, word(b,12)
}

wire_handle :: proc(port: u32) -> u32 {
    return wins[port].handle if wins[port].handle != 0 else import_handle(port)
}

wire_del_idx :: proc(i: u32) {
    if i >= wire_count { return }
    w := wires[i]
    if propose_wire(w,true) {return}
    if stage_b {queue_ctl(w.from_port, STITCH_CTL_WIRE_DEL, wire_handle(w.from_port),
                          w.from_pin, w.to_port, w.to_pin)}
}

wire_add :: proc(src, pin, dst, sink: u32) {
    if src >= u32(len(wins)) || dst >= u32(len(wins)) || src == dst || !wins[src].used || !wins[dst].used ||
       !accept_cable(src,pin,dst,sink) { return }
    for w in wires[:wire_count] {
        if w.to_port != dst || w.to_pin != sink { continue }
        if w.from_port == src && w.from_pin == pin { return }
    }
    if propose_wire({src,pin,dst,sink,0},false) {return}
    if stage_b {queue_ctl(src, STITCH_CTL_WIRE_ADD, wire_handle(src), pin, dst, sink)}
}

wires_remove_port :: proc(port: u32) {
    for i := int(wire_count)-1; i >= 0; i -= 1 {
        if wires[i].from_port == port || wires[i].to_port == port { wire_del_idx(u32(i)) }
    }
    if plug_from == port { plug_from = NO_WINDOW }
}

connect_pair_smart :: proc(a,b: u32) {
    if (port_is_probe(a) || port_is_slab(a)) && !(port_is_probe(b) || port_is_slab(b)) {
        wire_add(b,STITCH_PIN_TAP,a,STITCH_PIN_PROBE)
    } else {
        wire_add(a,STITCH_PIN_TAP,b,STITCH_PIN_PROBE)
    }
}

begin_plug_mode :: proc(port: u32) {
    if port >= u32(len(wins)) || !wins[port].used { return }
    rio_menu_open, picker, edit_note_idx, solo_active = false, NO_WINDOW, -1, false
    if stage_b && open_win_count() == 1 && !port_is_probe(port) {
        probe, p := find_catalog_by_id("probe"), find_free_port()
        if probe < catalog_count && p < u32(len(wins)) {
            spawn_window_at(p,probe)
            wire_add(port,STITCH_PIN_TAP,p,STITCH_PIN_PROBE)
            return
        }
    }
    plug_from, dirty = port, true
}

// The caller supplies a location, never a predicted material or a screen colour.
Query_Mode :: enum { Idle, Preview, Bind, Inspect }
Target_Query :: struct {
    mode: Query_Mode,
    token,started,port,handle,epoch,pin: u32,
    source,lease,generation,output: u32,
    face: pins.Face,
    step,surface:u32,
}
surface_query: Target_Query
query_serial: u32

multiple_inputs :: proc(dst,output: u32) -> bool {
    count:=0
    for i in u32(0)..<pins.count(pin_layout(dst)) {
        if _,ok:=pins.sampler(output,pins.input(pin_layout(dst),i)); ok { count+=1 }
    }
    return count>1
}

request_target :: proc(port:u32,x,y:f32,mode:Query_Mode) {
    if port>=u32(len(wins)) { return }
    w:=&wins[port]
    r:=content_rect(w)
    if w.paused || w.state!=STITCH_PORT_LIVE || r.w<=0 || r.h<=0 ||
       x<r.x || y<r.y || x>=r.x+r.w || y>=r.y+r.h { return }
    query_serial+=1
    if query_serial==0 { query_serial=1 }
    q:=Target_Query{mode=mode,token=query_serial,started=tick_count,port=port,handle=w.handle,epoch=w.epoch}
    if mode!=.Inspect {
        q.source,q.lease,q.generation,q.output=cap_target,cap_handle,cap_epoch,wire_drag_pin
    }
    surface_query=q
    queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_PICK,{
        q.token,u32(65535*(x-r.x)/r.w),u32(65535*(y-r.y)/r.h),0,0,0,
    })
}

show_pick :: proc(label,message:string) {
    n:=copy(exhibit_notice[:],label)
    n+=copy(exhibit_notice[n:],message)
    exhibit_notice_len,dirty=u32(n),true
}

poll_target :: proc(h:fe.Host) {
    q:=surface_query
    if q.mode==.Idle || (q.pin!=0 && q.mode!=.Bind) { return }
    w:=&wins[q.port]
    if !w.used || w.handle!=q.handle || w.epoch!=q.epoch || w.state!=STITCH_PORT_LIVE {
        surface_query={}
        return
    }
    buf:[16]u8
    b,err:=fe.read_file(h,"/mnt/pin/pick.bin",buf[:])
    if err!=.None || len(b)!=16 || word(b,0)!=q.token || word(b,4)!=q.handle || word(b,8)!=q.epoch {
        if tick_count-q.started>120 {
            if q.mode!=.Preview { show_pick("","No pick response. Use an input socket.") }
            surface_query={}
        }
        return
    }
    surface_query={}
    pin:=word(b,12)
    if q.step!=0 {
        if q.step>len(q.face) { q.surface=pin } else { q.face[q.step-1]=pin }
        pin=q.pin
    }
    for i in u32(0)..<pins.count(pin_layout(q.port)) {
        if pin==0 || pin!=pins.input(pin_layout(q.port),i) { continue }
        label:=input_label(q.port,i,pin)
        if q.mode==.Preview {
            surface_query=q
            surface_query.pin=pin
            dirty=true
        } else if q.mode==.Inspect {
            for wire in wires[:wire_count] {
                if wire.to_port!=q.port || wire.to_pin!=pin || wire.from_port>=u32(len(wins)) { continue }
                p:=wire.from_port
                if !wins[p].used { continue }
                for &g in project.groups { g.folded=false }
                for &g in rack.groups { g.folded=false }
                focus_window(p)
                if !wins[p].visible {
                    cam_x=wins[p].cx+(wins[p].cw-f32(vp_w)/cam_zoom)*0.5
                    cam_y=wins[p].cy+(wins[p].ch-(f32(vp_h)-topbar_h())/cam_zoom)*0.5
                }
                show_pick(label," / Live source selected")
                return
            }
            show_pick(label," / Built-in finish")
        } else if q.source<u32(len(wins)) && wins[q.source].handle==q.lease && wins[q.source].epoch==q.generation &&
                  pins.matches(pin_flags(q.source),pin_layout(q.port),q.output,pin,pin_layout(q.source)) {
            if q.source==preview_port() && q.output==pins.MATERIAL {
                if q.step<=len(q.face) {
                    query_serial+=1
                    q.pin,q.token=pin,query_serial
                    queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_PICK,{q.token,pins.FACE_SCHEMA,q.step,1,0,0})
                    q.step+=1
                    surface_query=q
                    return
                }
                if q.face[0]==0 { show_pick("","No stable face here."); return }
                if !doc.single_face && q.surface==0 { show_pick("","Unknown brush finish. Choose Face."); return }
                doc.face,doc.surface=q.face,q.surface
                doc.target=i+1
                doc.bound={}
            }
            connect_pins(q.source,q.port,q.output,pin)
        }
        return
    }
    if q.mode!=.Preview { show_pick("","No editable finish here. Use an input socket.") }
}
