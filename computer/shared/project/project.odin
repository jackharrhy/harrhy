package stitch_project

import "../../sdk/odin/pins"
import kv "../../sdk/odin/kv3"

Schema :: struct { app,layout:string }
Memory :: proc(n:int)->[]byte
Rect :: struct { x,y,w,h:f32 }
WIN_MIN_W :: 180
WIN_MIN_H :: 130
MAX_PORTS :: (1<<16)-1

// Projects describe placement and connections. Resolve their boundaries once
// into ordinary leaf ports. No nested presenter or intermediate canvas copy.
Node :: struct { id:u32, app, terminal, layout: string, box: Rect, labels: []string, exposed:bool }
Edge :: struct { from, to, socket: int, output:u32 }
Endpoint :: struct { node, socket: int, name:string }
Group :: struct {
    output: int,
    inputs: []Endpoint,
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

// Both the authority and the desktop use this compiler. The caller supplies
// zeroed, aligned storage with the same lifetime as the project.
compile :: proc(scene:string,catalog:[]Schema,memory:Memory) -> (Plan,bool) {
    if len(scene)>max(int)/size_of(kv.Value) {return {},false}
    root:=kv.parse(scene,memory(len(scene)*size_of(kv.Value)))
    if root==nil {return {},false}
    plan:=Plan{preview= -1,title=kv.text(kv.get(root,"title")),memory=memory,catalog=catalog}
    if v:=kv.get(root,"preview");v!=nil {plan.preview=int(kv.unsigned(v))}
    _,ok:=expand(&plan,root,kv.get(root,"projects"),{})
    if !ok || plan.n==0 {return {},false}
    for node,i in plan.nodes[:plan.n] {
        if node.terminal!="" {
            for prior in plan.nodes[:i] {if prior.terminal==node.terminal {return {},false}}
        }
    }
    return plan,true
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
    if nodes==nil || nodes.kind!=.Array || nodes.count==0 || int(nodes.count)>MAX_PORTS-p.n { return {},false }
    children:=take(p,Group,int(nodes.count))
    if children==nil { return {},false }
    ids:=take(p,u32,int(nodes.count))
    if ids==nil {return {},false}
    i := 0
    for it:=nodes.items; it!=nil; it=it.next {
        row := it.value
        local:=kv.unsigned(kv.get(row,"id"),max(u32))
        if local>=0x40000000 {return {},false}
        for other in ids[:i] {if other==local {return {},false}}
        ids[i]=local
        id:=pins.node_id(scope,local)
        at := pos+[2]f32{f32(kv.number(kv.get(row,"x"))),f32(kv.number(kv.get(row,"y")))}
        name := kv.text(kv.get(row,"project"))
        if name!="" {
            if kv.get(row,"app")!=nil {return {},false}
            field := kv.field(defs,name)
            if field==nil || field.value==nil { return {},false }
            first := p.n
            child := field.value
            field.value = nil // A reference back into the active stack is a cycle.
            result,ok := expand(p,child,defs,at,id)
            field.value = child
            if !ok { return {},false }
            children[i] = result
            // A room socket stays visible at its physical mounting point.
            anchored:=false
            for leaf in p.nodes[first:p.n] {if leaf.terminal!="" {anchored=true}}
            if result.output>=0 && p.n-first>1 {
                p.groups[result.output] = {name=name,first=first,end=p.n,foldable=!anchored && result.count==0}
            }
        } else {
            app := kv.text(kv.get(row,"app"))
            layout,installed:=lookup(p.catalog,app)
            if flag:=kv.get(row,"optional"); flag!=nil && flag.kind==.Bool && flag.boolean && !installed {
                children[i].omitted=true
                children[i].output= -1
                i+=1
                continue
            }
            if app=="" || p.n>=MAX_PORTS { return {},false }
            if p.n==len(p.nodes) {
                cap:=max(4,2*p.n)
                if !extend(p,&p.nodes,cap) || !extend(p,&p.groups,cap) { return {},false }
            }
            w,h := f32(kv.number(kv.get(row,"w"))),f32(kv.number(kv.get(row,"h")))
            if w<WIN_MIN_W || h<WIN_MIN_H { return {},false }
            for prior in p.nodes[:p.n] { if prior.id==id { return {},false } }
            p.nodes[p.n] = {id=id,app=app,layout=layout,terminal=kv.text(kv.get(row,"terminal")),box={at.x,at.y,w,h}}
            // Keep a project's designated control panels usable when folded.
            if flag:=kv.get(row,"exposed"); flag!=nil {
                if flag.kind!=.Bool {return {},false}
                p.nodes[p.n].exposed=bool(flag.boolean)
            }
            n:=int(pins.count(layout))
            p.nodes[p.n].labels=take(p,string,n)
            children[i] = {output=p.n,count=n,inputs=take(p,Endpoint,n)}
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
        group.inputs=take(p,Endpoint,int(inputs.count))
        if inputs.count>0 && group.inputs==nil { return {},false }
        for it:=inputs.items; it!=nil; it=it.next {
            k := kv.unsigned(kv.get(it.value,"node"),nodes.count)
            if k>=nodes.count { return {},false }
            if children[k].omitted {continue}
            s := endpoint(children[k],kv.get(it.value,"socket"))
            if s>=u32(children[k].count) { return {},false }
            input := children[k].inputs[s]
            input.name = kv.text(kv.get(it.value,"name"))
            if input.name=="" {return {},false}
            for prior in group.inputs[:group.count] {if prior.name==input.name {return {},false}}
            p.nodes[input.node].labels[input.socket] = input.name
            group.inputs[group.count] = input
            group.count += 1
        }
    }
    if links:=kv.get(scene,"links"); links!=nil {
        if links.kind!=.Array || !extend(p,&p.edges,p.e+int(links.count)) { return {},false }
        for it:=links.items; it!=nil; it=it.next {
            a,b := kv.unsigned(kv.get(it.value,"from"),nodes.count),kv.unsigned(kv.get(it.value,"to"),nodes.count)
            if b>=nodes.count { return {},false }
            k := endpoint(children[b],kv.get(it.value,"input"))
            if a>=nodes.count || b>=nodes.count || k>=u32(children[b].count) || p.e>=len(p.edges) { return {},false }
            src,dst := children[a].output,children[b].inputs[k]
            if src<0 || src==dst.node { return {},false }
            out:=kv.get(it.value,"output")
            send:=u32(0)
            if label:=kv.text(out);label!="" {
                index,ok:=pins.lookup(pins.outputs(p.nodes[src].layout),label)
                if !ok {return {},false}
                send=index
            } else if out!=nil {
                send=kv.unsigned(out,max(u32))
                if send==max(u32) {return {},false}
            }
            // Visual outputs are negotiated separately by the presenter.
            // Resolve audio, event and register cables before creating panes.
            kind,_:=pins.port(p.nodes[dst.node].layout,u32(dst.socket))
            if pins.signal_output(kind) {
                from,_:=pins.port(pins.outputs(p.nodes[src].layout),send)
                if from!=kind {return {},false}
            }
            for prior in p.edges[:p.e] {
                if prior.to==dst.node && prior.socket==dst.socket {return {},false}
            }
            p.edges[p.e] = {src,dst.node,dst.socket,send}
            p.e += 1
        }
    }
    return group,true
}
