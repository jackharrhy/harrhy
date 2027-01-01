package stitch_project

import "../../sdk/odin/canvas"
import "../../sdk/odin/pins"

// Resolve a visible leaf back through the root's named boundaries. An edit
// from outside a group must never manufacture access to a hidden child.
@(private)
boundary :: proc(p:^Plan,leaf,port:int,output:bool) -> (u32,Socket,bool) {
    node:=p.nodes[leaf]
    if node.scope==0 {
        layout:=node.layout
        if output {layout=pins.outputs(layout)}
        _,label:=pins.port(layout,u32(port))
        return node.local_id,{name=label},label!=""
    }
    for instance in p.instances[1:p.used] {
        if instance.parent!=0 {continue}
        g:=instance.ports
        if output && len(g.outputs)==0 && g.output==leaf {
            return instance.local_id,{index=u32(port)},true
        }
        for ep in (g.outputs if output else g.inputs) {
            if ep.node==leaf && ep.socket==port {return instance.local_id,{name=ep.name},true}
        }
    }
    return 0,{},false
}

// Convert one assignment into a candidate document. The room still owns
// permission and revision checks. Rejected edits leave the old plan intact.
edit :: proc(p:^Plan,board:u32,c:canvas.Change,flags:u32) -> (Plan,bool) {
    if !canvas.valid(c) || u32(c.board)!=board || (c.kind!=canvas.WIRE && c.kind!=canvas.UNWIRE) {return {},false}
    a,b:=-1,-1
    for node,i in p.nodes[:p.n] {
        if node.id==u32(c.property) {a=i}
        if node.id==u32(c.node) {b=i}
    }
    if a<0 || b<0 {return {},false}
    src,dst:=p.nodes[a],p.nodes[b]
    pin,sink:=u32(c.x),u32(c.y)
    if !pins.matches(flags,dst.layout,pin,sink,src.layout) {return {},false}
    output,input:=int(pin/16),int((sink-1)/16)
    from,out,x:=boundary(p,a,output,true)
    to,inlet,y:=boundary(p,b,input,false)
    if !x || !y {return {},false}
    doc:=p.document
    old:=doc.root.links
    slot:=len(old)
    // Expansion appends the root's assignments after all its children.
    for e,i in p.edges[p.e-len(old):p.e] {
        if e.to!=b || e.socket!=input {continue}
        if c.kind==canvas.UNWIRE && (e.from!=a || int(e.output)!=output) {return {},false}
        slot=i
        break
    }
    count:=max(slot+1,len(old))
    if c.kind==canvas.UNWIRE {
        if slot==len(old) {return {},false}
        count-=1
    }
    links:=take(p,Link,count)
    if len(links)!=count {return {},false}
    if c.kind==canvas.UNWIRE {
        copy(links,old[:slot])
        copy(links[slot:],old[slot+1:])
    } else {
        copy(links,old)
        links[slot]={from,to,out,inlet}
    }
    doc.root.links=links
    return plan(doc,p.catalog,p.memory)
}
