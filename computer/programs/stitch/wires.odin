package stitch

import "computer:pins"
import fe "computer:posix"

schemas: [STITCH_MAX_CATALOG_APPS]struct { app,layout:string }

// Read once before loading projects. A name is scoped to its declaring cart.
read_inputs :: proc(h:fe.Host) {
    schemas={}
    pins_per_window=2 // audio and probe
    n,err:=fe.file_size(h,"sys/inputs")
    if err!=.None || n==0 { return }
    data:=take(byte,int(n))
    if data==nil { return }
    b,e:=fe.read_file(h,"sys/inputs",data)
    if e!=.None { return }
    rest:=string(b)
    i:=0
    for rest!="" {
        row,tail:=pins.split(rest,'\n')
        rest=tail
        if i>=len(schemas) { break }
        id,layout:=pins.split(row,'\t')
        schemas[i]={id,layout}
        pins_per_window=max(pins_per_window,2+int(pins.count(layout)+pins.count(pins.outputs(layout))))
        i+=1
    }
}

installed_schema :: proc(app:string) -> bool {
    for row in schemas {if row.app==app {return true}}
    return false
}

schema :: proc(app:string) -> string {
    for row in schemas { if row.app==app { return row.layout } }
    return ""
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
    if pins.audio_output(pin) {return "AUDIO"}
    switch pin {
    case pins.IMAGE: return "IMAGE"
    case pins.BENTO: return "BENTO"
    case pins.MATERIAL: return "MATERIAL"
    case pins.MASK: return "MASK"
    }
    return "PROBE"
}

pin_y :: proc(w: ^Window, pin: u32) -> f32 {
    layout:=pin_layout(w.port)
    if pins.audio_output(pin) || pin==pins.IMAGE || pin==pins.BENTO {
        flags:=pin_flags(w.port)
        sends:=pins.count(pins.outputs(layout)) if flags&pins.AUDIO_OUT!=0 else 0
        count:=sends+u32(flags&(pins.IMAGE_OUT|pins.BENTO_OUT)!=0)
        index:=pin/16 if pins.audio_output(pin) else sends
        return w.card_y+w.card_h*f32(index+1)/f32(count+1)
    }
    if pin==pins.PROBE || pin==0 { return w.card_y+w.card_h*0.5 }
    index:=(pin-1)/16
    return w.card_y+w.card_h*f32(index+1)/f32(pins.count(layout)+1)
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
    if world_socket(w.to_port)!=nil && pins.count(pin_layout(w.to_port))>1 {
        return input_label(w.to_port,w.dst_socket,w.to_pin)
    }
    return w.to_pin == STITCH_PIN_AUDIO_IN ? "AUDIO" : pin_name(w.from_pin)
}

sync_host_wires_from_vfs :: proc(h: fe.Host) {
    if !stage_b || caps.granted_authority & fe.CAP_FILES == 0 { return }
    buf:=wire_data
    b, err := fe.read_file(h,"/sys/wires.bin",buf[:])
    if err != .None || len(b) < 12 || word(b,0) != 0x31574246 || word(b,4) != 1 { return }
    count := word(b,8)
    if count > u32(len(wires)) || len(b) < 12+int(count)*20 { return }
    for i in 0..<int(count) {
        row:=b[12+i*20:]
        if word(row,0)>=u32(len(wins)) || word(row,8)>=u32(len(wins)) { return }
    }
    next:=wires
    for &w, i in next[:count] {
        row := b[12+i*20:]
        prev:=w
        w = {word(row,0),word(row,4),word(row,8),word(row,12),word(row,16)}
        if prev!=w { dirty=true }
    }
    if count != wire_count { dirty = true }
    wire_count, have_host_wires = count, true
}

wire_handle :: proc(port: u32) -> u32 {
    return wins[port].handle if wins[port].handle != 0 else import_handle(port)
}

wire_del_idx :: proc(i: u32) {
    if i >= wire_count { return }
    w := wires[i]
    if stage_b && !queue_ctl(w.from_port, STITCH_CTL_WIRE_DEL, wire_handle(w.from_port),
                             w.from_pin, w.to_port, w.to_pin) { return }
    copy(wires[i:wire_count],wires[i+1:wire_count])
    wire_count -= 1
    dirty = true
}

wire_add :: proc(src, pin, dst, sink: u32) {
    if src >= u32(len(wins)) || dst >= u32(len(wins)) || src == dst || !wins[src].used || !wins[dst].used ||
       !accept_cable(src,pin,dst,sink) { return }
    socket := u32(0)
    for w in wires[:wire_count] {
        if w.to_port != dst || w.to_pin != sink { continue }
        if w.from_port == src && w.from_pin == pin { return }
    }
    feed,sample := pins.sampler(pin,sink)
    single := sample || sink == STITCH_PIN_PROBE && !port_is_slab(dst)
    if sample { socket = feed }
    if sink == STITCH_PIN_PROBE && !single {
        limit:=pins.count(pin_layout(dst))
        for ; socket<limit; socket+=1 {
            busy:=false
            for w in wires[:wire_count] {
                if w.to_port==dst && w.to_pin==sink && w.dst_socket==socket { busy=true; break }
            }
            if !busy { break }
        }
        if socket==limit { return }
    } else if single && !have_host_wires {
        for i := int(wire_count)-1; i >= 0; i -= 1 {
            if wires[i].to_port == dst && wires[i].to_pin == sink { wire_del_idx(u32(i)) }
        }
    }
    if wire_count >= u32(len(wires)) && !(single && have_host_wires) { return }
    if stage_b && !queue_ctl(src, STITCH_CTL_WIRE_ADD, wire_handle(src), pin, dst, sink) { return }
    // A host publishing /sys/wires.bin decides admission. Wait for the record.
    if have_host_wires { return }
    // A document follows one receiver. Mirror the host's atomic replug
    // on desktops without a published wire table.
    if pin==pins.BENTO {
        for w,i in wires[:wire_count] {
            if w.from_port==src && w.from_pin==pin {
                wires[i]={src,pin,dst,sink,socket}
                dirty=true
                return
            }
        }
    }
    wires[wire_count] = {src,pin,dst,sink,socket}
    wire_count += 1
    dirty = true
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
