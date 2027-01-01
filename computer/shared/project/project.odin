package stitch_project

import "../../sdk/odin/pins"
import "../graph"

Schema :: struct { app,layout:string }
Memory :: proc(n:int)->[]byte
Rect :: struct { x,y,w,h:f32 }
WIN_MIN_W :: 180
WIN_MIN_H :: 130
MAX_PORTS :: (1<<16)-1

// Projects describe placement and connections. Resolve their boundaries once
// into ordinary leaf ports. No nested presenter or intermediate canvas copy.
Node :: struct { id,scope,local_id:u32, app, terminal, layout: string, box: Rect, labels: []string, exposed:bool }
Edge :: struct { from, to, socket: int, output:u32 }
Endpoint :: struct { node, socket: int, name:string }
Group :: struct {
    output: int,
    inputs,outputs: []Endpoint,
    count: int,
    omitted:bool,
}
Bundle :: struct { name: string, first, end: int, foldable, folded: bool }
Plan :: struct {
    memory:Memory,
    catalog:[]Schema,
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
    document:Document,
    instances:[]Instance,
    used:int,
    active_defs:[]bool,
}

lookup :: proc(catalog:[]Schema,app:string) -> (string,bool) {
    for row in catalog {if row.app==app {return row.layout,true}}
    return "",false
}

take :: proc(p:^Plan,$T:typeid,n:int) -> []T {
    if n<=0 || n>max(int)/size_of(T) {return nil}
    data:=p.memory(n*size_of(T))
    if len(data)<n*size_of(T) {return nil}
    return (cast([^]T)raw_data(data))[:n]
}

extend :: proc(p:^Plan,s:^[]$T,n:int)->bool {
    if len(s^)>=n {return true}
    block:=take(p,T,max(n,2*len(s^)))
    if block==nil {return false}
    copy(block,s^)
    s^=block
    return true
}

// One entry per occurrence, even when the project is folded into its parent.
Instance :: struct { id,parent,local_id:u32, name:string, ports:Group }

// Symbolic expansion borrows document and catalog strings. It needs no
// executable, device or grant. The memory callback supplies zeroed storage.
plan :: proc(doc:Document,catalog:[]Schema,memory:Memory) -> (Plan,bool) {
    p:=Plan{document=doc,preview= -1,title=doc.title,memory=memory,catalog=catalog}
    p.active_defs=take(&p,bool,len(doc.projects))
    if len(p.active_defs)!=len(doc.projects) {return {},false}
    for d,i in doc.projects {
        if d.name=="" || definition(doc,d.name)!=i {return {},false}
    }
    if doc.has_preview && index_of(doc.root,doc.preview)<0 {return {},false}
    _,ok:=expand(&p,doc.root,{},0,0)
    if !ok || (p.n==0 && len(doc.root.nodes)!=0) || !check_edges(&p) {return {},false}
    for node,i in p.nodes[:p.n] {
        if node.terminal!="" {
            for prior in p.nodes[:i] {if prior.terminal==node.terminal {return {},false}}
        }
    }
    return p,true
}

port_index :: proc(ports:[]Endpoint,s:Socket) -> int {
    if s.name!="" {
        for port,i in ports {if port.name==s.name {return i}}
    } else if s.index<u32(len(ports)) {return int(s.index)}
    return -1
}

source :: proc(p:^Plan,g:Group,s:Socket) -> (Endpoint,bool) {
    if len(g.outputs)>0 {
        i:=port_index(g.outputs,s)
        if i<0 {return {},false}
        return g.outputs[i],true
    }
    if g.output<0 {return {},false}
    index:=s.index
    if s.name!="" {
        found,ok:=pins.lookup(pins.outputs(p.nodes[g.output].layout),s.name)
        if !ok {return {},false}
        index=found
    }
    if index>=pins.count(pins.outputs(p.nodes[g.output].layout)) {return {},false}
    return {node=g.output,socket=int(index)},true
}

expand :: proc(p:^Plan,d:Definition,pos:[2]f32,scope,local:u32) -> (Group,bool) {
    group:=Group{output= -1}
    if len(d.nodes)>MAX_PORTS || !extend(p,&p.instances,p.used+1) {return {},false}
    current:=p.used
    p.used+=1
    p.instances[current]={id=scope,local_id=local,name=d.name if current!=0 else p.title}
    if len(d.nodes)==0 {
        p.instances[current].ports=group
        return group,current==0 && !d.has_output && len(d.links)==0 && len(d.inputs)==0 && len(d.outputs)==0
    }
    children:=take(p,Group,len(d.nodes))
    if children==nil {return {},false}
    for row,i in d.nodes {
        if row.id>=0x40000000 || index_of(d,row.id)!=i || (row.project=="")==(row.app=="") {return {},false}
        id:=pins.node_id(scope,row.id)
        for prior in p.instances[:p.used] {if prior.id==id {return {},false}}
        for prior in p.nodes[:p.n] {if prior.id==id {return {},false}}
        at:=pos+[2]f32{row.box.x,row.box.y}
        if row.project!="" {
            k:=definition(p.document,row.project)
            if k<0 || p.active_defs[k] {return {},false}
            first,child:=p.n,p.used
            p.active_defs[k]=true
            result,ok:=expand(p,p.document.projects[k],at,id,row.id)
            if !ok {return {},false}
            p.active_defs[k]=false
            p.instances[child].parent=scope
            children[i]=result
            anchored:=false
            for leaf in p.nodes[first:p.n] {if leaf.terminal!="" {anchored=true}}
            if result.output>=0 && p.n-first>1 {
                p.groups[result.output]={row.project,first,p.n,!anchored && result.count==0,false}
            }
        } else {
            layout,installed:=lookup(p.catalog,row.app)
            if row.optional && !installed {
                children[i]={output= -1,omitted=true}
                continue
            }
            if !installed || p.n>=MAX_PORTS || !(row.box.w>=WIN_MIN_W && row.box.h>=WIN_MIN_H) {return {},false}
            if !extend(p,&p.nodes,p.n+1) || !extend(p,&p.groups,p.n+1) {return {},false}
            n:=int(pins.count(layout))
            p.nodes[p.n]={id=id,scope=scope,local_id=row.id,app=row.app,layout=layout,terminal=row.terminal,
                box={at.x,at.y,row.box.w,row.box.h},exposed=row.exposed,labels=take(p,string,n)}
            children[i]={output=p.n,count=n,inputs=take(p,Endpoint,n)}
            if n>0 && (children[i].inputs==nil || p.nodes[p.n].labels==nil) {return {},false}
            for &input,k in children[i].inputs {
                _,label:=pins.port(layout,u32(k))
                input={p.n,k,label}
            }
            p.n+=1
        }
        if scope==0 && p.document.has_preview && p.document.preview==row.id {p.preview=children[i].output}
    }
    if d.has_output {
        k:=index_of(d,d.output)
        if k<0 || children[k].output<0 || len(d.outputs)>0 {return {},false}
        group.output=children[k].output
        group.outputs=children[k].outputs
    }
    if len(d.outputs)>0 {
        group.outputs=take(p,Endpoint,len(d.outputs))
        if group.outputs==nil {return {},false}
        for b,i in d.outputs {
            k:=index_of(d,b.node)
            if k<0 || b.name=="" || port_index(group.outputs[:i],{name=b.name})>=0 {return {},false}
            ep,ok:=source(p,children[k],b.socket)
            if !ok {return {},false}
            ep.name=b.name
            group.outputs[i]=ep
        }
        group.output=group.outputs[0].node
    }
    group.inputs=take(p,Endpoint,len(d.inputs))
    if len(group.inputs)!=len(d.inputs) {return {},false}
    for b,i in d.inputs {
        for previous in d.inputs[:i] {if previous.name==b.name {return {},false}}
        k:=index_of(d,b.node)
        if k<0 || b.name=="" {return {},false}
        if children[k].omitted {continue}
        j:=port_index(children[k].inputs,b.socket)
        if j<0 {return {},false}
        input:=children[k].inputs[j]
        input.name=b.name
        p.nodes[input.node].labels[input.socket]=input.name
        group.inputs[group.count]=input
        group.count+=1
    }
    group.inputs=group.inputs[:group.count]
    if !extend(p,&p.edges,p.e+len(d.links)) {return {},false}
    for link in d.links {
        a,b:=index_of(d,link.from),index_of(d,link.to)
        if a<0 || b<0 {return {},false}
        k:=port_index(children[b].inputs,link.input)
        src,ok:=source(p,children[a],link.output)
        if k<0 || !ok {return {},false}
        dst:=children[b].inputs[k]
        p.edges[p.e]={src.node,dst.node,dst.socket,u32(src.socket)}
        p.e+=1
    }
    p.instances[current].ports=group
    return group,true
}

// The canvas and the compiler use the same typed adjacency and cycle test.
check_edges :: proc(p:^Plan)->bool {
    if p.e==0 {return true}
    g:=graph.Graph{nodes=take(p,graph.Node,p.n),edges=take(p,graph.Edge,p.e),queue=take(p,int,p.n)}
    if g.nodes==nil || g.edges==nil || g.queue==nil {return false}
    for node in p.nodes[:p.n] {graph.node(&g,{id=node.id})}
    for e,i in p.edges[:p.e] {
        a,b:=p.nodes[e.from],p.nodes[e.to]
        kind,_:=pins.port(b.layout,u32(e.socket))
        pin:=kind
        if pins.signal_output(kind) {
            from,_:=pins.port(pins.outputs(a.layout),e.output)
            if from!=kind {return false}
            pin=pins.send(e.output,kind)
        } else if e.output!=0 {return false}
        for prior in p.edges[:i] {
            if prior.to==e.to && prior.socket==e.socket {return false}
            if pins.exclusive(pin) && prior.from==e.from {
                old,_:=pins.port(p.nodes[prior.to].layout,u32(prior.socket))
                if old==kind {return false}
            }
        }
        src,dst,ok:=cable(e.from,pin,e.to,pins.input(b.layout,u32(e.socket)))
        if !ok || !graph.accepts(&g,src,dst) || !graph.link(&g,src,dst) {return false}
    }
    return true
}

// Layouts describe the socket types. Confirm the producer actually exports
// the requested pin when its manifest is available, before mounting a route.
route :: proc(a,b:Node,e:Edge,flags:u32) -> (pin,sink:u32,ok:bool) {
    pin,_=pins.port(b.layout,u32(e.socket))
    if pins.signal_output(pin) {pin=pins.send(e.output,pin)}
    sink=pins.input(b.layout,u32(e.socket))
    ok=pins.matches(flags,b.layout,pin,sink,a.layout)
    return
}

cable :: proc(a:int,pin:u32,b:int,sink:u32) -> (src,dst:graph.Port,ok:bool) {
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
    src={a,int(pin/16),kind,true}
    dst={b,int((sink-1)/16),kind,false}
    ok=true
    return
}
