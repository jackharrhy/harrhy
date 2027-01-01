package simulation

import cfg "direct:cart/config"
import "computer:canvas"
import "computer:pins"
import documents "shared:documents"

WORKSPACE_PROJECT :: cfg.STITCH_PROJECT

Port_Contract :: struct {
    app,flags,scope:u32,
    layout:string,
    room_pin:u32,
}

terminal_pin :: proc(name:string) -> u32 {
    if name=="" {return 0}
    if workspace_rig.stream==name {return pins.IMAGE}
    if workspace_rig.speaker==name {return pins.SPEAKER}
    for lens in workspace_rig.sources {if lens.name==name {return pins.IMAGE}}
    for beam in workspace_rig.sinks {if beam.name==name {return pins.IMAGE+1}}
    return 0
}

// The simulation derives ports from its own catalog, including additional
// physical terminals. Local desktop handles have no meaning here.
contract :: proc(board,node:u32le,edits:[]byte) -> (p:Port_Contract) {
    for n in cfg.stitch_nodes {
        port:=terminal_pin(n.terminal)
        if u32(node)==n.id {
            p.app,p.room_pin=n.app,port
            break
        }
        if port==pins.IMAGE {
            if workspace_rig.stream!="" && pins.terminal_id(workspace_rig.stream,port)==u32(node) {
                p.app,p.room_pin=n.app,port
            }
            for lens in workspace_rig.sources {
                if pins.terminal_id(lens.name,port)==u32(node) {p.app,p.room_pin=n.app,port}
            }
        } else if port==pins.IMAGE+1 {
            for beam in workspace_rig.sinks {
                if pins.terminal_id(beam.name,port)==u32(node) {p.app,p.room_pin=n.app,port}
            }
        }
    }
    key:=canvas.Change{board,canvas.PANE,node,0,0,0}
    if workspace.count!=0 {
        i,_:=documents.lookup(workspace.slots,workspace.fields[:workspace.count],key)
        if i<int(workspace.count) {
            pane:=workspace.fields[i].change
            if pane.y==0 {p={}}
            if pane.y!=0 {p.app,p.scope=u32(pane.x),u32(pane.y)}
        }
    }
    for at:=0;at<len(edits);at+=size_of(canvas.Change) {
        c:=canvas.record(edits[at:])
        if !canvas.same_field(key,c) {continue}
        if c.y==0 || p.app!=0 && p.app!=u32(c.x) {return {}}
        p.app,p.scope=u32(c.x),u32(c.y)
    }
    if p.app!=0 && p.room_pin==0 {
        for lens in workspace_rig.sources {
            if pins.terminal_id(lens.name,pins.IMAGE)==u32(node) {p.room_pin=pins.IMAGE}
        }
        for beam in workspace_rig.sinks {
            if pins.terminal_id(beam.name,pins.IMAGE+1)==u32(node) {p.room_pin=pins.IMAGE+1}
        }
        if workspace_rig.stream!="" && pins.terminal_id(workspace_rig.stream,pins.IMAGE)==u32(node) {p.room_pin=pins.IMAGE}
        if workspace_rig.speaker!="" && pins.terminal_id(workspace_rig.speaker,pins.SPEAKER)==u32(node) {p.room_pin=pins.SPEAKER}
        if p.room_pin!=0 && p.app!=pins.identity(canvas.adapter(p.room_pin)) {return {}}
    }
    for app in cfg.stitch_apps {
        if app.key==p.app {
            p.flags,p.layout=app.flags,app.layout
            return
        }
    }
    return {}
}

declared_edit :: proc(c:canvas.Change,edits:[]byte) -> bool {
    if cfg.STITCH_PROJECT=="" {return true}
    switch c.kind {
    case canvas.FIELD:
        p:=contract(c.board,c.node,edits)
        return p.app==u32(c.x) && p.flags&pins.CONTROLS!=0
    case canvas.PANE:
        p:=contract(c.board,c.node,nil)
        if c.y==0 {
            if p.app!=u32(c.x) {return false}
            if p.scope>1 && p.scope==u32(c.node) {
                // Deleting a project's public boundary must also retire
                // every child, including one added by another editor.
                for entry in workspace.fields[:workspace.count] {
                    member:=entry.change
                    if member.board==c.board && member.kind==canvas.PANE &&
                       member.y==c.node && contract(c.board,member.node,edits).app!=0 {return false}
                }
            }
            return true
        }
        added:=contract(c.board,c.node,edits)
        if c.y>1 {
            owner:=contract(c.board,c.y,edits)
            if owner.scope!=u32(c.y) || owner.flags&pins.AUDIO_OUT==0 ||
               added.room_pin!=0 || added.flags&pins.AUDIO_SINK!=0 {return false}
        }
        return p.app==0 && added.app==u32(c.x)
    case canvas.WIRE:
        a,b:=contract(c.board,c.property,edits),contract(c.board,c.node,edits)
        if a.app==0 || b.app==0 || a.room_pin!=0 && a.room_pin!=u32(c.x) ||
            b.room_pin!=0 && b.room_pin!=u32(c.y) {return false}
        // A child exposes only its public output to its parent.
        if max(a.scope,1)!=max(b.scope,1) &&
           !(b.scope<=1 && a.scope==u32(c.property) && c.x==pins.AUDIO) {return false}
        if c.y==pins.PROBE {return b.room_pin==0 && a.room_pin==0 && pins.accepts_probe(b.layout)}
        return pins.matches(a.flags,b.layout,u32(c.x),u32(c.y),a.layout)
    }
    return true
}

valid_wiring :: proc(bytes:[]byte) -> bool {
    board:=canvas.record(bytes).board
    n:=u32(len(bytes)/size_of(canvas.Change))+u32(len(cfg.stitch_links))
    for entry in workspace.fields[:workspace.count] {
        if entry.change.board==board && (entry.change.kind==canvas.WIRE || entry.change.kind==canvas.UNWIRE) {n+=1}
    }
    if !grow_index(&workspace.links,n) {return false}
    g:=documents.Links{edges=workspace.links}
    for e in cfg.stitch_links {
        initial:=canvas.Change{board,canvas.WIRE,u32le(e[0]),u32le(e[1]),u32le(e[2]),u32le(e[3])}
        if !documents.assign(&g,initial) {return false}
    }
    for entry in workspace.fields[:workspace.count] {
        c:=entry.change
        if c.board==board && !documents.assign(&g,c,true) {return false}
    }
    for at:=0;at<len(bytes);at+=size_of(canvas.Change) {
        if !documents.assign(&g,canvas.record(bytes[at:])) {return false}
    }
    for edge in g.edges[:g.count] {
        if edge.kind!=canvas.WIRE {continue}
        for at:=0;at<len(bytes);at+=size_of(canvas.Change) {
            c:=canvas.record(bytes[at:])
            if c.kind==canvas.PANE && c.y==0 && (c.node==edge.node || c.node==edge.property) {return false}
        }
    }
    return documents.acyclic(&g)
}

// Resolve the same clock input that the graph routes. A user cable can
// replace or unplug a project cable. Neither pane ordinal nor app name is
// part of the transport protocol.
clock_source :: proc(grid:canvas.Change)->u32le {
    input:=canvas.Change{board=grid.board,kind=canvas.WIRE,node=grid.node,y=u32le(pins.key(pins.CLOCK,0))}
    if workspace.count>0 {
        i,_:=documents.lookup(workspace.slots,workspace.fields[:workspace.count],input)
        if i<int(workspace.count) {
            edge:=workspace.fields[i].change
            return edge.property if edge.kind==canvas.WIRE else 0
        }
    }
    for edge in cfg.stitch_links {
        if edge[0]==u32(grid.node) && edge[3]==pins.key(pins.CLOCK,0) {return u32le(edge[1])}
    }
    return 0
}
