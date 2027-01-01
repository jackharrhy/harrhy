package game

import "core:fmt"
import "core:strings"
import "../../sdk/odin/canvas"
import control "../../sdk/odin/controls"
import "../../sdk/odin/pins"

Editor_App :: struct {name, layout:string}

// Projection of the pinned World contract and accepted journal. No processor
// is started by an inspector. Its only mutable state is the last assignment
// per input and the current pane identities.
Editor_Graph :: struct {
    catalog:map[u32]Editor_App,
    panes:map[u32]u32,
    projects:map[u32]u32,
    controls:map[u32]canvas.Change,
    fields:[dynamic]canvas.Change,
    defaults:[][4]u32,
    links:[dynamic]canvas.Change,
    pending:[dynamic]canvas.Change,
    ready:bool,
}

release_graph :: proc(g:^Editor_Graph) {
    delete(g.catalog)
    delete(g.panes)
    delete(g.projects)
    delete(g.controls)
    delete(g.fields)
    delete(g.links)
    delete(g.pending)
}

project_routes :: proc(g:^Editor_Graph,board,node:u32le,sampled:bool)->string {
    if g.ready && len(g.pending)==0 {return ""}
    if !g.ready {
        for e in g.defaults {
            append(&g.links,canvas.connection(u32(board),e[1],e[2],e[0],e[3]))
        }
        g.ready=true
    }
    for c in g.pending {
        if c.board!=board {continue}
        if c.kind==canvas.PANE {
            p:=u32(c.node)
            if c.y==0 {
                delete_key(&g.panes,p)
                delete_key(&g.projects,p)
                delete_key(&g.controls,p)
                for j:=len(g.fields)-1;j>=0;j-=1 {
                    if g.fields[j].node==c.node {ordered_remove(&g.fields,j)}
                }
            } else {
                g.panes[p]=u32(c.x)
                if c.y>1 {g.projects[p]=u32(c.y)}
            }
            continue
        }
        if c.kind==canvas.FIELD {
            if g.panes[u32(c.node)]!=u32(c.x) {continue}
            replaced:=false
            for &prior in g.fields {
                if canvas.same_field(prior,c) {prior=c;replaced=true;break}
            }
            if !replaced {append(&g.fields,c)}
            continue
        }
        if c.kind==canvas.PANEL {
            if g.panes[u32(c.node)]==u32(c.property) {g.controls[u32(c.node)]=c}
            continue
        }
        replaced:=false
        for &edge in g.links {
            if canvas.same_field(edge,c) {edge=c;replaced=true;break}
        }
        if !replaced {append(&g.links,c)}
    }
    clear(&g.pending)
    // Follow this occurrence downstream. Leave unrelated projects private
    // to their own views, including a second instance of the same score.
    seen:=make(map[u32le]bool,context.temp_allocator)
    seen[node]=true
    // Include the incoming instrument branches belonging to this song.
    // An identical score in a different occurrence has a separate patch.
    if scope:=g.projects[u32(node)];scope!=0 {
        for member,project in g.projects {if project==scope {seen[u32le(member)]=true}}
    }
    text:=strings.builder_make(context.temp_allocator)
    if project:=g.projects[u32(node)];project!=0 {
        fmt.sbprintf(&text,"Run → Reveal   Song #%d   /   ",project)
    }
    fmt.sbprintf(&text,"Pattern #%d",node)
    for {
        advanced:=false
        for edge in g.links {
            if !seen[edge.property] || seen[edge.node] || edge.kind!=canvas.WIRE {continue}
            if sampled && edge.property==node && edge.x%16!=pins.AUDIO && edge.x%16!=pins.REGISTERS {continue}
            if u32(edge.property) not_in g.panes || u32(edge.node) not_in g.panes {continue}
            seen[edge.node]=true
            advanced=true
        }
        if !advanced {break}
    }
    connected:=false
    for edge in g.links {
        if !seen[edge.property] || !pins.signal_output(u32(edge.x)) {continue}
        if sampled && edge.property==node && edge.x%16!=pins.AUDIO && edge.x%16!=pins.REGISTERS {continue}
        src:=g.catalog[g.panes[u32(edge.property)]]
        dst:=g.catalog[g.panes[u32(edge.node)]]
        if src.name=="" || dst.name=="" {continue}
        _,send:=pins.port(pins.outputs(src.layout),u32(edge.x)/16)
        _,input:=pins.port(dst.layout,u32(edge.y)/16)
        state:="→" if edge.kind==canvas.WIRE else "×"
        if edge.property==node && edge.kind==canvas.WIRE {connected=true}
        fmt.sbprintf(&text,"\n%s #%d.%s %s %s #%d.%s",src.name,edge.property,send,state,dst.name,edge.node,input)
    }
    for edge in g.links {
        if edge.kind!=canvas.WIRE || !seen[edge.property] || !seen[edge.node] {continue}
        if panel,ok:=g.controls[u32(edge.node)];ok && edge.y==pins.SPEAKER {
            fmt.sbprintf(&text,"\n%s #%d   %s   %d / %d / %d",g.catalog[u32(panel.property)].name,
                edge.node,"On" if panel.x!=0 else "Bypass",panel.y&255,(panel.y>>8)&255,(panel.y>>16)&255)
        }
    }
    for field in g.fields {
        if !seen[field.node] {continue}
        fmt.sbprintf(&text,"\n%s #%d",g.catalog[u32(field.x)].name,field.node)
        k,v:=u32(field.property),u32(field.y)
        if k==control.key("enabled",control.BOOLEAN) {
            fmt.sbprintf(&text,"   %s","On" if v!=0 else "Bypass")
            continue
        }
        channel:=0
        for knob,i in ([3]string{"knob1","knob2","knob3"}) {
            if k==control.key(knob,control.UNIT) {channel=i+1}
        }
        if channel!=0 {fmt.sbprintf(&text,"   Control %d   %d%%",channel,int(transmute(f32)v*100+0.5))}
        else {fmt.sbprintf(&text,"   Field %d   %d",k,v)}
    }
    if sampled && !connected {fmt.sbprintf(&text,"\nSamples disconnected")}
    return strings.to_string(text)
}

// The host's empty publication reply is the cut between the snapshot
// and the next cursor. Never send an editor a half-replayed topology.
write_view :: proc(a:^Attachment,payload:[]byte)->bool {
    text:=project_routes(a.graph,a.board,a.node,a.score.count!=0)
    header:=[6]u32le{u32le(20+len(text)+len(payload)),a.board,a.node,a.generation,a.tick,u32le(len(text))}
    return write_pipe((cast(^[size_of(header)]byte)&header)[:]) &&
           write_pipe(transmute([]byte)text) && write_pipe(payload)
}
