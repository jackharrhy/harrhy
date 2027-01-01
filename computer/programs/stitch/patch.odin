package stitch

import "computer:pins"
import scene "shared:project"

Plan :: scene.Plan
Bundle :: scene.Bundle
Node :: scene.Node
Edge :: scene.Edge

project: Plan
pending_edges: []Edge
pending_count: int
assignments: []u32

project_memory :: proc(n:int)->[]byte {return take(byte,n)}

build_scene :: proc(source:string) {
    doc,ok:=scene.decode(source,project_memory)
    if !ok {project={};pending_count=0;return}
    build_document(doc)
}

build_document :: proc(doc:scene.Document) {
    pending_count=0
    plan,ok:=scene.plan(doc,schemas[:],project_memory)
    project=plan
    if !ok {return}
    project.ports=take(u32,project.n)
    assignments=take(u32,project.n)
    sockets:=0
    for node in project.nodes[:project.n] {sockets+=len(node.labels)}
    pending_edges=take(Edge,max(1,project.e,sockets))
    if project.ports==nil || assignments==nil || pending_edges==nil {project={}}
}

// Each occurrence needs its own pane, including repeated instances of a subgraph.
assign_ports :: proc(nodes: []Node, ports: []u32) -> bool {
    if len(nodes)>len(ports) { return false }
    used:=order_check
    for &v in used { v=0 }
    for node,i in nodes {
        app := find_catalog_by_id(node.app)
        if app >= catalog_count { return false }
        p := u32(NO_WINDOW)
        for &w,k in wins {
            if used[k]!=0 { continue }
            if w.used && w.app_idx==app { p=u32(k);break }
            if !w.used && p==NO_WINDOW { p=u32(k) }
        }
        if p==NO_WINDOW {
            p=u32(len(wins))
            if !reserve_windows(int(p)+1) { return false }
            used=order_check
        }
        used[p],ports[i] = 1,p
    }
    return true
}

available :: proc(nodes: []Node) -> bool {
    ports:=assignments
    return assign_ports(nodes,ports)
}

open_patch :: proc(nodes: []Node) {
    ports:=assignments
    if project.active {
        copy(ports,project.ports)
        for node,i in nodes {
            if port_app(ports[i])!=node.app { project.active=false;break }
        }
    }
    if !project.active {
        if !assign_ports(nodes,ports) { return }
        pending_count=copy(pending_edges[:],project.edges[:project.e])
    }
    for node,i in nodes {
        port := ports[i]
        if wins[port].state==STITCH_PORT_DORMANT { wake_dormant_window(port) }
        if !wins[port].used {
            spawn_window_at(port,find_catalog_by_id(node.app))
            if !wins[port].used { return }
        }
    }
    for e in pending_edges[:pending_count] {
        if e.from<project.n { continue }
        p:=u32(e.from-project.n)
        if port_app(p)=="coating" { wake_dormant_window(p) }
    }
    origin := f32(0)
    for w in wins {
        if !w.used { continue }
        inside := false
        for p in ports[:len(nodes)] { if w.port == p { inside = true } }
        if !inside && port_app(w.port)!="coating" { origin = max(origin,w.cx+w.cw+600) }
    }
    project.origin=origin
    width,height := f32(0),f32(650)
    for node,i in nodes {
        w := &wins[ports[i]]
        b := node.box
        if !project.active { w.cx,w.cy,w.cw,w.ch = origin+b.x,b.y,b.w,b.h }
        width,height = max(width,b.x+b.w),max(height,b.y+b.h)
    }
    copy(project.ports,ports)
    project.opening,project.active = project.opening || !project.active,true
    for &g in project.groups { g.folded = false }
    view,solo_active = VIEW_CANVAS,false
    focus_window(ports[0])
    frame_graph(origin,0,width,height,72,1.6)
}

link_project :: proc() {
    for node,i in project.nodes[:project.n] {
        port := project.ports[i]
        if !wins[port].used { return }
        if port_app(port)!=node.app { project.opening,project.active=false,false; return }
        if wins[port].handle==0 || wins[port].state!=STITCH_PORT_LIVE { return }
    }
    for e in pending_edges[:pending_count] {
        if e.from<project.n { continue }
        p:=u32(e.from-project.n)
        if port_app(p)=="coating" && wins[p].state==STITCH_PORT_BOOTING { return }
    }
    project.opening = false
    for e in pending_edges[:pending_count] {
        b:=project.ports[e.to]
        a:u32
        if e.from<project.n {
            a=project.ports[e.from]
        } else {
            a=u32(e.from-project.n)
            if port_app(a)!="coating" || wins[a].state!=STITCH_PORT_LIVE { continue }
        }
        key := pins.input(pin_layout(b),u32(e.socket))
        occupied := false
        for w in wires[:wire_count] { if w.to_port==b && w.to_pin==key { occupied = true } }
        if !occupied && key!=0 {
            source,_:=pins.port(pin_layout(b),u32(e.socket))
            if pins.signal_output(source) {source=pins.send(e.output,source)}
            connect_pins(a,b,source,key)
        }
    }
}

input_label :: proc(port,index,pin: u32) -> string {
    for plan in ([2]^Plan{&project,&rack}) {
        if !(plan==&rack ? rack_loaded : plan.active) || len(plan.ports)<plan.n {continue}
        for node,i in plan.nodes[:plan.n] {
            if plan.ports[i]==port && node.app==port_app(port) && index<u32(len(node.labels)) && node.labels[index]!="" { return node.labels[index] }
        }
    }
    _,name:=pins.port(pin_layout(port),index)
    if name!="" { return name }
    return pin_name(pin)
}

bundle :: proc(port: u32) -> ^Bundle {
    for plan in ([2]^Plan{&project,&rack}) {
        if !(plan==&rack ? rack_loaded : plan.active) || len(plan.ports)<plan.n {continue}
        for &g,i in plan.groups[:plan.n] {
            if g.name!="" && plan.ports[i]==port { return &g }
        }
    }
    return nil
}

project_hidden :: proc(port: u32) -> bool {
    for plan in ([2]^Plan{&project,&rack}) {
        if !(plan==&rack ? rack_loaded : plan.active) || len(plan.ports)<plan.n {continue}
        for &g,i in plan.groups[:plan.n] {
            if !g.folded || plan.ports[i]==port { continue }
            for p,j in plan.ports[g.first:g.end] {
                if p==port && !plan.nodes[g.first+j].exposed {return true}
            }
        }
    }
    return false
}

forget_member :: proc(port: u32) {
    if !project.active { return }
    for p in project.ports[:project.n] {
        if p==port {
            project.active,project.opening=false,false
            for &g in project.groups { g.folded=false }
            return
        }
    }
}
