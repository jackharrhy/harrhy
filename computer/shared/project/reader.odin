package stitch_project

import kv "../../sdk/odin/kv3"

compile :: proc(source:string,catalog:[]Schema,memory:Memory) -> (Plan,bool) {
    doc,ok:=decode(source,memory)
    if !ok {return {},false}
    return plan(doc,catalog,memory)
}

decode :: proc(source:string,memory:Memory) -> (Document,bool) {
    if len(source)==0 || len(source)>max(int)/size_of(kv.Value) {return {},false}
    root:=kv.parse(source,memory(len(source)*size_of(kv.Value)))
    if root==nil || root.kind!=.Object {return {},false}
    a:=Plan{memory=memory}
    doc:=Document{title=kv.text(kv.get(root,"title"))}
    by_id:=false
    if ref:=kv.get(root,"references"); ref!=nil {
        if kv.text(ref)!="id" {return {},false}
        by_id=true
    }
    if !read_definition(&a,&doc.root,root,by_id) {return {},false}
    if v:=kv.get(root,"preview");v!=nil {
        doc.has_preview=true
        doc.preview=read_id(doc.root,v,by_id)
        if index_of(doc.root,doc.preview)<0 {return {},false}
    }
    if defs:=kv.get(root,"projects");defs!=nil {
        if defs.kind!=.Object {return {},false}
        doc.projects=take(&a,Definition,int(defs.count))
        if len(doc.projects)!=int(defs.count) {return {},false}
        i:=0
        for f:=defs.fields;f!=nil;f=f.next {
            d:=&doc.projects[i]
            d.name=kv.view(f.key)
            if !read_definition(&a,d,f.value,by_id) {return {},false}
            i+=1
        }
    }
    return doc,true
}

// Resolve positional references in existing canvas files once, on input.
read_id :: proc(d:Definition,v:^kv.Value,by_id:bool)->u32 {
    id:=kv.unsigned(v,max(u32))
    if by_id {return id}
    if id>=u32(len(d.nodes)) {return max(u32)}
    return d.nodes[id].id
}

read_socket :: proc(v:^kv.Value)->Socket {
    if v==nil {return {}}
    if name:=kv.text(v);name!="" {return {name=name}}
    return {index=kv.unsigned(v,max(u32))}
}

read_definition :: proc(a:^Plan,d:^Definition,row:^kv.Value,by_id:bool)->bool {
    nodes:=kv.get(row,"nodes")
    if nodes==nil || nodes.kind!=.Array || nodes.count>MAX_PORTS {return false}
    d.nodes=take(a,Member,int(nodes.count))
    if len(d.nodes)!=int(nodes.count) {return false}
    item:=nodes.items
    for &n in d.nodes {
        v:=item.value
        n.id=kv.unsigned(kv.get(v,"id"),max(u32))
        n.app=kv.text(kv.get(v,"app"))
        n.project=kv.text(kv.get(v,"project"))
        n.terminal=kv.text(kv.get(v,"terminal"))
        n.box={f32(kv.number(kv.get(v,"x"))),f32(kv.number(kv.get(v,"y"))),
               f32(kv.number(kv.get(v,"w"))),f32(kv.number(kv.get(v,"h")))}
        if flag:=kv.get(v,"optional");flag!=nil {
            if flag.kind!=.Bool {return false}
            n.optional=bool(flag.boolean)
        }
        if flag:=kv.get(v,"exposed");flag!=nil {
            if flag.kind!=.Bool {return false}
            n.exposed=bool(flag.boolean)
        }
        item=item.next
    }
    if v:=kv.get(row,"output");v!=nil {
        d.has_output=true
        d.output=read_id(d^,v,by_id)
    }
    for key,i in ([2]string{"inputs","outputs"}) {
        ports:=kv.get(row,key)
        if ports==nil {continue}
        if ports.kind!=.Array {return false}
        list:=take(a,Boundary,int(ports.count))
        if len(list)!=int(ports.count) {return false}
        item=ports.items
        for &b in list {
            b.name=kv.text(kv.get(item.value,"name"))
            b.node=read_id(d^,kv.get(item.value,"node"),by_id)
            b.socket=read_socket(kv.get(item.value,"socket"))
            item=item.next
        }
        if i==0 {d.inputs=list} else {d.outputs=list}
    }
    if wires:=kv.get(row,"links"); wires!=nil {
        if wires.kind!=.Array {return false}
        d.links=take(a,Link,int(wires.count))
        if len(d.links)!=int(wires.count) {return false}
        item=wires.items
        for &e in d.links {
            e.from=read_id(d^,kv.get(item.value,"from"),by_id)
            e.to=read_id(d^,kv.get(item.value,"to"),by_id)
            e.input=read_socket(kv.get(item.value,"input"))
            e.output=read_socket(kv.get(item.value,"output"))
            item=item.next
        }
    }
    return true
}
