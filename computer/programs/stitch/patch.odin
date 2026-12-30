package stitch

import "computer:pins"
import kv "computer:kv3"

// Projects describe placement and connections. Resolve their boundaries once
// into ordinary leaf ports. No nested presenter or intermediate canvas copy.
Node :: struct { id:u32, app, terminal: string, box: Rect, labels: []string }
Edge :: struct { from, to, socket: int, output:u32 }
Endpoint :: struct { node, socket: int, name:string }
Group :: struct {
    output: int,
    inputs: []Endpoint,
    count: int,
    omitted:bool,
}
Bundle :: struct { name: string, first, end: int, folded: bool }
Plan :: struct {
    preview:int,
    origin:f32,
    groups: []Bundle,
    active: bool,
    title: string,
    nodes: []Node,
    edges: []Edge,
    n, e: int,
    ports: []u32,
    opening: bool,
}
project: Plan
pending_edges: []Edge
pending_count: int
assignments: []u32

build_scene :: proc(scene:string) {
    project = {}
    pending_count=0
    project_memory:=take(byte,len(scene)*size_of(kv.Value))
    root := kv.parse(string(scene),project_memory[:])
    defs := kv.get(root,"projects")
    if root == nil { return }
    project.preview=-1
    if p:=kv.get(root,"preview"); p!=nil { project.preview=int(kv.unsigned(p)) }
    project.title = kv.text(kv.get(root,"title"))
    _,ok := expand(&project,root,defs,{})
    project.ports=take(u32,project.n)
    assignments=take(u32,project.n)
    sockets:=0
    for node,i in project.nodes[:project.n] {
        sockets+=len(node.labels)
        if node.terminal!="" {
            for prior in project.nodes[:i] { if prior.terminal==node.terminal {ok=false;break} }
        }
    }
    pending_edges=take(Edge,max(1,project.e,sockets))
    if !ok || project.n==0 || project.ports==nil || assignments==nil || pending_edges==nil { project = {} }
}

endpoint :: proc(g:Group,v:^kv.Value) -> u32 {
    if name:=kv.text(v); name!="" {
        for input,i in g.inputs { if input.name==name { return u32(i) } }
        return max(u32)
    }
    return kv.unsigned(v)
}

expand :: proc(p: ^Plan, scene,defs: ^kv.Value, pos: [2]f32, scope:u32=0) -> (Group,bool) {
    group := Group{output=-1}
    nodes := kv.get(scene,"nodes")
    if nodes==nil || nodes.kind!=.Array || nodes.count==0 || int(nodes.count)>STITCH_MAX_PORTS-p.n { return {},false }
    children:=take(Group,int(nodes.count))
    if children==nil { return {},false }
    ids:=take(u32,int(nodes.count))
    if ids==nil {return {},false}
    i := 0
    for it:=nodes.items; it!=nil; it=it.next {
        row := it.value
        // Explicit local ids survive reorder. Legacy documents retain the
        // original flattened ordinal when no ids were supplied.
        id:=kv.unsigned(kv.get(row,"id"),u32(i))
        if id>=0x40000000 {return {},false}
        for other in ids[:i] {if other==id {return {},false}}
        ids[i]=id
        if scope==0 && kv.get(row,"id")==nil {id=u32(p.n)}
        id=pins.node_id(scope,id)
        at := pos+[2]f32{f32(kv.number(kv.get(row,"x"))),f32(kv.number(kv.get(row,"y")))}
        name := kv.text(kv.get(row,"project"))
        if name!="" {
            field := kv.field(defs,name)
            if field==nil || field.value==nil { return {},false }
            first := p.n
            child := field.value
            field.value = nil // A reference back into the active stack is a cycle.
            result,ok := expand(p,child,defs,at,id if scope!=0 || kv.get(row,"id")!=nil else 0)
            field.value = child
            if !ok { return {},false }
            children[i] = result
            if result.output>=0 && result.count==0 && p.n-first>1 {
                p.groups[result.output] = {name=name,first=first,end=p.n}
            }
        } else {
            app := kv.text(kv.get(row,"app"))
            if flag:=kv.get(row,"optional"); flag!=nil && flag.kind==.Bool && flag.boolean && !installed_schema(app) {
                children[i].omitted=true
                children[i].output= -1
                i+=1
                continue
            }
            if app=="" || p.n>=STITCH_MAX_PORTS { return {},false }
            if p.n==len(p.nodes) {
                cap:=max(4,2*p.n)
                if !extend(&p.nodes,cap) || !extend(&p.groups,cap) { return {},false }
            }
            w,h := f32(kv.number(kv.get(row,"w"))),f32(kv.number(kv.get(row,"h")))
            if w<WIN_MIN_W || h<WIN_MIN_H { return {},false }
            for prior in p.nodes[:p.n] { if prior.id==id { return {},false } }
            p.nodes[p.n] = {id=id,app=app,terminal=kv.text(kv.get(row,"terminal")),box={at.x,at.y,w,h}}
            layout:=schema(app)
            n:=int(pins.count(layout))
            p.nodes[p.n].labels=take(string,n)
            children[i] = {output=p.n,count=n,inputs=take(Endpoint,n)}
            if n>0 && (children[i].inputs==nil || p.nodes[p.n].labels==nil) { return {},false }
            for &input,k in children[i].inputs {
                _,label:=pins.port(layout,u32(k))
                input = {p.n,k,label}
            }
            p.n += 1
        }
        i += 1
    }
    if output:=kv.get(scene,"output"); output!=nil {
        k := kv.unsigned(output,nodes.count)
        if k>=nodes.count || children[k].output<0 { return {},false }
        group.output = children[k].output
    }
    if inputs:=kv.get(scene,"inputs"); inputs!=nil {
        if inputs.kind!=.Array { return {},false }
        group.inputs=take(Endpoint,int(inputs.count))
        if inputs.count>0 && group.inputs==nil { return {},false }
        for it:=inputs.items; it!=nil; it=it.next {
            k := kv.unsigned(kv.get(it.value,"node"),nodes.count)
            if k>=nodes.count { return {},false }
            if children[k].omitted {continue}
            s := endpoint(children[k],kv.get(it.value,"socket"))
            if s>=u32(children[k].count) { return {},false }
            input := children[k].inputs[s]
            input.name = kv.text(kv.get(it.value,"name"))
            p.nodes[input.node].labels[input.socket] = input.name
            group.inputs[group.count] = input
            group.count += 1
        }
    }
    if links:=kv.get(scene,"links"); links!=nil {
        if links.kind!=.Array || !extend(&p.edges,p.e+int(links.count)) { return {},false }
        for it:=links.items; it!=nil; it=it.next {
            a,b := kv.unsigned(kv.get(it.value,"from"),nodes.count),kv.unsigned(kv.get(it.value,"to"),nodes.count)
            if b>=nodes.count { return {},false }
            k := endpoint(children[b],kv.get(it.value,"input"))
            if a>=nodes.count || b>=nodes.count || k>=u32(children[b].count) || p.e>=len(p.edges) { return {},false }
            src,dst := children[a].output,children[b].inputs[k]
            if src<0 || src==dst.node { return {},false }
            out:=kv.get(it.value,"output")
            send:=kv.unsigned(out,0)
            if label:=kv.text(out);label!="" {
                index,ok:=pins.lookup(pins.outputs(schema(p.nodes[src].app)),label)
                if !ok {return {},false}
                send=index
            }
            p.edges[p.e] = {src,dst.node,dst.socket,send}
            p.e += 1
        }
    }
    return group,true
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
            if source==pins.AUDIO {source=pins.send(e.output)}
            connect_pins(a,b,source,key)
        }
    }
}

input_label :: proc(port,index,pin: u32) -> string {
    for node,i in project.nodes[:project.n] {
        if project.active && project.ports[i]==port && node.app==port_app(port) && index<u32(len(node.labels)) && node.labels[index]!="" { return node.labels[index] }
    }
    _,name:=pins.port(pin_layout(port),index)
    if name!="" { return name }
    return pin_name(pin)
}

bundle :: proc(port: u32) -> ^Bundle {
    if !project.active { return nil }
    for &g,i in project.groups[:project.n] {
        if g.name!="" && project.ports[i]==port { return &g }
    }
    return nil
}

project_hidden :: proc(port: u32) -> bool {
    if !project.active { return false }
    for &g,i in project.groups[:project.n] {
        if !g.folded || project.ports[i]==port { continue }
        for p in project.ports[g.first:g.end] { if p==port { return true } }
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
