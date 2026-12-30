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
    n:=module_count()+doc.n
    g:=&diagram
    graph.reset(g)
    budget:=studio.edge_capacity(score.live.instrument)+network.used+network.count
    for f in doc.nodes[:doc.n] { budget+=materials.input_count(f.row)+1 }
    if !extend(&g.nodes,n) || !extend(&g.edges,budget) || !extend(&g.queue,n) ||
       !extend(&field_nodes,doc.n) || !extend(&field_rows,n) { return false }
    for &row in field_rows[:n] { row=-1 }
    for _,i in studio.RACK { _=graph.node(g,{AUDIO_KEY,u32(i)}) }
    for i in EXTRA..<module_count() { _=graph.node(g,{studio.MODULE,extra(i).id}) }
    for i in 0..<doc.n {
        index:=graph.node(g,{MATERIAL_KEY,doc.nodes[i].id})
        field_nodes[i],field_rows[index]=index,i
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
    h:=find_top_hit(x,y)
    if h==nil { return true }
    if !build_diagram() { full_notice(); return true }
    src:=drag_source()
    if cap_kind==CAP_AUDIO && src.socket==studio.STEREO && h.kind==HIT_PIN_IN && has_return(h.a) && pins.kind(pins.AUDIO,h.b)==.Audio {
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

draw_canvas_graph :: proc(b:v.Canvas,t:^v.Theme,disc:u32) {
    if !score.visible && !editing() { return }
    if !build_diagram() { full_notice(); return }
    if editing() && doc.n>=2 { layout_groups() }
    for e in diagram.edges[:diagram.used] {
        if field_rows[e.sink.node]>=0 { continue }
        if field_rows[e.source.node]<0 { music_link(b,t,disc,e.source.socket,e.sink.socket) }
        else if editing() {
            x,y:=outlet(field_rows[e.source.node])
            a,d:=music_pin(false,e.sink.socket)
            draw_wire(b,t,disc,x,y,a,d,"",max(u32),field_ink[.Colour])
        }
    }
    draw_fields(b,t,disc)
    if score.visible { draw_music(b,t,disc) }
}
