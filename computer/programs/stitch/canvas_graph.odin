package stitch

import "shared:graph"
import view_api "shared:canvas"
import "programs:materials"
import "shared:studio"
import documents "shared:documents"
import "computer:pins"
import "programs:tracker"
import v "computer:vector"

// The document owns persistent IDs and values. The canvas builds adjacency
// in scratch storage so an edge never embeds a pointer into a moving array.
diagram:graph.Graph

field_nodes: []int
field_rows: []int
cart_nodes,cart_rows:[]int
cart_edges:[]int
CART_KEY :: 0x43000000

// Keep the complete socket index, including which output of a polyphonic
// cart was selected. The wire protocol owns encoding and capability checks.
cart_ports :: proc(a,pin,b,sink:u32) -> (src,dst:graph.Port,ok:bool) {
    if a>=u32(len(wins)) || b>=u32(len(wins)) || !wins[a].used || !wins[b].used {return}
    if s:=world_socket(a); s!=nil && s.pin!=pins.IMAGE {return}
    if s:=world_socket(b); s!=nil && s.pin==pins.IMAGE {return}
    kind:graph.Kind
    switch pins.kind(pin,sink) {
    case .Audio: kind=.Audio
    case .Clock: kind=.Clock
    case .Notes: kind=.Notes
    case .Events: kind=.Events
    case .Registers: kind=.Registers
    case .Image: kind=.Image
    case .Mask: kind=.Mask
    case .Material: kind=.Surface
    case .Bento: kind=.Bento
    case .Probe: kind=.Probe
    case .Invalid: return
    }
    if kind!=.Probe && !pins.matches(pin_flags(a),pin_layout(b),pin,sink,pin_layout(a)) {return}
    src={cart_nodes[a],int(pin/16),kind,true}
    dst={cart_nodes[b],int((sink-1)/16),kind,false}
    ok=true
    return
}

accept_cable :: proc(a,pin,b,sink:u32) -> bool {
    if !build_diagram() {return false}
    src,dst,ok:=cart_ports(a,pin,b,sink)
    return ok && graph.accepts(&diagram,src,dst)
}

field_port :: proc(i,j:int,output:bool) -> graph.Port {
    if i<1 || i>=doc.n || i>=len(field_nodes) { return {} }
    return materials.port(doc.nodes[i].row,field_nodes[i],j,output)
}

ports_match :: proc(src,dst,j:int) -> bool {
    if src<1 || src>=doc.n || dst<1 || dst>=doc.n { return false }
    return graph.matches(materials.port(doc.nodes[src].row,src,0,true),
                         materials.port(doc.nodes[dst].row,dst,j,false))
}

build_diagram :: proc() -> bool {
    n:=module_count()+doc.n+len(wins)
    g:=&diagram
    graph.reset(g)
    budget:=studio.edge_capacity(score.live.instrument)+network.used+network.count
    for f in doc.nodes[:doc.n] { budget+=materials.input_count(f.row)+1 }
    budget+=int(wire_count)+2+len(wins)
    if !extend(&cart_nodes,len(wins)) || !extend(&cart_rows,n) || !extend(&cart_edges,budget) {return false}
    for &v in cart_rows[:n] {v= -1}
    for &v in cart_edges[:budget] {v= -1}
    if !extend(&g.nodes,n) || !extend(&g.edges,budget) || !extend(&g.queue,n) ||
       !extend(&field_nodes,doc.n) || !extend(&field_rows,n) { return false }
    for &row in field_rows[:n] { row=-1 }
    for _,i in studio.RACK { _=graph.node(g,{AUDIO_KEY,u32(i)}) }
    for i in EXTRA..<module_count() { _=graph.node(g,{studio.MODULE,extra(i).id}) }
    for i in 0..<doc.n {
        index:=graph.node(g,{MATERIAL_KEY,doc.nodes[i].id})
        field_nodes[i],field_rows[index]=index,i
    }
    for w,i in wins {
        if !w.used {continue}
        id:=u32(i)
        if shared.board!=0 && i<len(shared.panes) && shared.panes[i].id!=0 {id=shared.panes[i].id}
        cart_nodes[i]=graph.node(g,{CART_KEY,id})
        cart_rows[cart_nodes[i]]=i
        if score.visible && port_app(u32(i))==TRACKER_OUT {
            if !graph.link(g,studio.output(studio.STEREO),{cart_nodes[i],0,.Audio,false}) {return false}
        }
    }
    for w,i in wires[:wire_count] {
        src,dst,ok:=cart_ports(w.from_port,w.from_pin,w.to_port,w.to_pin)
        if !ok {continue}
        if !graph.link(g,src,dst) {return false}
        cart_edges[g.used-1]=i
    }
    if score.visible && music_live(score.destination) {
        p:=score.destination[0]
        j,found:=pins.lookup(pin_layout(p),"monitors")
        if found && !graph.link(g,studio.output(studio.STEREO),{cart_nodes[p],int(j),.Audio,false}) {return false}
    }
    if p:=preview_port();p!=NO_WINDOW && doc.n>=2 {
        if !graph.link(g,{field_nodes[1],0,.Surface,true},{cart_nodes[p],0,.Surface,false}) {return false}
    }
    if score.visible && (!studio.edges(g,score.live.instrument,score.route) || !module_links(g)) { return false }
    for i in 1..<doc.n {
        f:=&doc.nodes[i]
        for j in 0..<materials.input_count(f.row) {
            a:=int(f.row[j+1])
            if a>=2 && a<doc.n && !graph.link(g,field_port(a,0,true),field_port(i,j,false)) { return false }
        }
        if score.visible && i>=2 && f.id!=0 && f.id==score.route.tint && f.row[0]==u32(pins.Op.Colour) {
            if !graph.link(g,field_port(i,0,true),studio.input(studio.COLOUR_IN)) { return false }
        }
    }
    return true
}

node_position :: proc(p:[2]f32) -> (f32,f32) {
    q:=view_api.screen({{cam_x,cam_y},cam_zoom,topbar_h()},p)
    return q.x,q.y
}

graph_down :: proc(h:^Hit,x,y:f32) -> bool {
    i:=int(h.a)
    switch h.kind {
    case HIT_TRACK,HIT_FIELD_TITLE:
        cx,cy:f32
        if h.kind==HIT_TRACK {
            score.selection,cap_kind=i,CAP_TRACK
            cx,cy=music_pos(i)
        } else {
            if !editing() || i>=doc.n { return false }
            if shared.board==0 { remember() }
            doc.selected,cap_kind=i,CAP_FIELD
            cx,cy=field_pos(i)
        }
        drag.i,drag.dx,drag.dy=i,x-cx,y-cy
    case HIT_JACK,HIT_FIELD_OUT:
        drag.i=i
        if h.kind==HIT_JACK { cap_kind=CAP_AUDIO }
        else { cap_kind=CAP_LINK; doc.selected=i }
    case HIT_RETURN:
        clear_unit(i)
        switch i {
        case studio.ENV_IN: score.route.source=0
        case studio.LEVEL_IN: score.route.dimmer=0
        case studio.COLOUR_IN: score.route.tint=0
        case:
            if i<4 { score.live.instrument.source[i]=0 }
            else if i<8 { score.live.instrument.bus[i-4]=0 }
            score.changed=true
        }
    case: return unit_action(h) || music_down(h,x,y) || field_down(h,x,y)
    }
    dirty=true
    return true
}

graph_move :: proc(x,y:f32) -> bool {
    switch cap_kind {
    case CAP_TRACK,CAP_FIELD:
        p:=view_api.placement({{cam_x,cam_y},cam_zoom,topbar_h()},{x,y},{drag.dx,drag.dy})
        if cap_kind==CAP_TRACK {
            if drag.i>=EXTRA { move_unit(drag.i,p) }
            else { score.pos[drag.i]=p }
        }
        else {
            if !editing() || drag.i>=doc.n { cap_kind=CAP_NONE; return true }
            f:=&doc.nodes[drag.i]
            old:=documents.property(shared.board,f.id,PLACE,transmute(u32)f.x,transmute(u32)f.y)
            f.x,f.y=p.x-project.origin,p.y
            if shared.board!=0 && f.id!=0 && drag.i<shared.material.n {
                if !preview_change(documents.property(shared.board,f.id,PLACE,transmute(u32)f.x,transmute(u32)f.y),old) { full_notice() }
                shared.material.before[drag.i].x,shared.material.before[drag.i].y=f.x,f.y
            }
        }
    case CAP_LINK,CAP_AUDIO:
        _=resolve_pin(x,y)
    case: return music_move(x,y) || field_move(x,y)
    }
    dirty=true
    return true
}

drag_source :: proc() -> graph.Port {
    if cap_kind==CAP_AUDIO { return module_port(true,drag.i) }
    if cap_kind==CAP_LINK { return field_port(drag.i,0,true) }
    return {}
}

can_patch :: proc(src,dst:graph.Port) -> bool {
    if !graph.accepts(&diagram,src,dst) { return false }
    if field_rows[dst.node]>=0 { return field_rows[src.node]>=0 }
    i:=field_rows[src.node]
    uniform:=i>=2 && i<doc.n && doc.nodes[i].id!=0 && doc.nodes[i].row[0]==u32(pins.Op.Colour)
    return tracker.accepts(src,dst,i>=0,uniform)
}

graph_up :: proc(x,y:f32) -> bool {
    if !graph_move(x,y) { return false }
    if cap_kind==CAP_FIELD && shared.board==0 { revise() }
    if cap_kind!=CAP_AUDIO && cap_kind!=CAP_LINK { return true }
    if magnet.hit.kind==0 {return true}
    h:=&magnet.hit
    src:=drag_source()
    if cap_kind==CAP_AUDIO && src.socket==studio.STEREO && h.kind==HIT_PIN_IN && pins.kind(pins.AUDIO,h.b)==.Audio {
        if !has_return(h.a) {
            if pins.kind(pins.AUDIO,h.b)==.Audio && graph.accepts(&diagram,src,{cart_nodes[h.a],int(h.b/16),.Audio,false}) {
                tracker_to(h.a,h.b)
            }
            return true
        }
        index,ok:=pins.lookup(pin_layout(h.a),"monitors")
        if !ok || pins.input(pin_layout(h.a),index)!=h.b || !graph.accepts(&diagram,src,{cart_nodes[h.a],int(index),.Audio,false}) {return true}
        w:=&wins[h.a]
        score.old=score.destination
        score.destination={h.a,w.handle,w.epoch}
        score.changed,score.restart=true,true
        synth_reset=true; score.player.row,score.player.peak=0,{}
        score.status="Monitors patched"
        focus_window(h.a)
        return true
    }
    dst:graph.Port
    switch h.kind {
    case HIT_RETURN: dst=module_port(false,int(h.a))
    case HIT_FIELD_IN: dst=field_port(int(h.a),int(h.b),false)
    case: return true
    }
    if !can_patch(src,dst) {
        show_pick("","Choose a compatible input outside this branch")
        return true
    }
    exhibit_notice_len=0
    if field_rows[dst.node]>=0 { connect_field(drag.i,int(h.a),int(h.b)); return true }
    if dst.node>=EXTRA || src.node>=EXTRA && field_rows[src.node]<0 { toggle_unit(src,dst); return true }
    tracker.patch(&score,src,dst,diagram.nodes[src.node].key.id)
    return true
}

// Offscreen Canvas ports still have meaningful coordinates. A cable
// crossing the viewport remains visible while either end scrolls away.
hidden_endpoint :: proc(p:u32) -> bool {
    return project_hidden(p) if view==VIEW_CANVAS else !wins[p].visible
}

draw_graph :: proc(b:v.Canvas,t:^v.Theme,disc:u32) {
    if !score.visible && !editing() && wire_count==0 { return }
    if !build_diagram() { full_notice(); return }
    if view==VIEW_CANVAS && editing() && doc.n>=2 { layout_groups() }
    for e,i in diagram.edges[:diagram.used] {
        if !routing() { break }
        if cart_rows[e.sink.node]>=0 {
            target:=u32(cart_rows[e.sink.node])
            if hidden_endpoint(target) {continue}
            z:=&wins[target]
            if index:=cart_edges[i];index>=0 {
                wire:=&wires[index]
                if hidden_endpoint(wire.from_port) {continue}
                // Hide only the displaced assignment while the replacement
                // is snapped. Cancel leaves the actual graph untouched.
                if cap_kind==CAP_WIRE_DRAG && magnet.hit.kind!=0 && wire.to_pin!=pins.PROBE {
                    if magnet.hit.kind==HIT_PIN_IN && magnet.hit.a==target && magnet.hit.b==wire.to_pin ||
                       magnet.hit.kind==HIT_PIN_OUT && cap_target==target && wire_drag_pin==wire.to_pin {continue}
                }
                a:=&wins[wire.from_port]
                ink:=SURFACE_COLOUR if wire.from_port==preview_port() else signal_colour(wire.from_pin,0)
                weight:=f32(2)
                switch signal_path(wire.from_port,wire.from_pin) {
                case .Bypass: ink,weight=t.border_idle,1
                case .Routed: ink,weight=t.wire_copper,3
                case .Other:
                }
                draw_wire(b,t,disc,a.card_x+a.card_w,pin_y(a,wire.from_pin),
                          z.card_x,pin_y(z,wire.to_pin),wire_label_str(wire),u32(index),ink,weight)
            } else if view==VIEW_CANVAS && e.source.kind==.Audio {
                x,y:=music_pin(true,e.source.socket)
                adapter:=port_app(target)==TRACKER_OUT
                input:=u32(0) if adapter else pins.key(pins.AUDIO,u32(e.sink.socket))
                draw_wire(b,t,disc,x,y,z.card_x,pin_y(z,input),"" if adapter else "Stereo",max(u32),LINE_INK)
            }
            continue
        }
        if view!=VIEW_CANVAS || field_rows[e.sink.node]>=0 { continue }
        if field_rows[e.source.node]<0 { music_link(b,t,disc,e.source.socket,e.sink.socket) }
        else if editing() {
            x,y:=outlet(field_rows[e.source.node])
            a,d:=music_pin(false,e.sink.socket)
            draw_wire(b,t,disc,x,y,a,d,"",max(u32),field_ink[.Colour])
        }
    }
    if view!=VIEW_CANVAS { return }
    draw_fields(b,t,disc)
    if score.visible { draw_music(b,t,disc) }
}
