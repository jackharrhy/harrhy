package stitch_project

import kv "../../sdk/odin/kv3"

// Save authored boundaries and stable IDs. Port assignments, leases and the
// expanded plan are local to one run and never enter the document.
encode :: proc(doc:Document,storage:[]byte)->(string,bool) {
    b:=kv.buffer(storage)
    kv.append(&b,"{\n references = \"id\"\n title = ")
    quoted(&b,doc.title)
    if doc.has_preview {number(&b," preview",doc.preview)}
    if len(doc.projects)!=0 {
        kv.append(&b,"\n projects = {\n")
        for d in doc.projects {
            quoted(&b,d.name)
            kv.append(&b," = {\n")
            write_body(&b,d)
            kv.append(&b," }\n")
        }
        kv.append(&b," }")
    }
    write_body(&b,doc.root)
    kv.append(&b,"}\n")
    return kv.written(&b),!bool(b.overflow)
}

@(private)
quoted :: proc(b:^kv.Buffer,s:string) {
    kv.append(b,"\"")
    for c in transmute([]byte)s {
        switch c {
        case '"': kv.append(b,"\\\"")
        case '\\': kv.append(b,"\\\\")
        case '\n': kv.append(b,"\\n")
        case '\t': kv.append(b,"\\t")
        case '\r': kv.append(b,"\\r")
        case:
            if c<32 || b.used>=b.capacity {b.overflow=true;return}
            b.data[b.used]=c
            b.used+=1
        }
    }
    kv.append(b,"\"")
}

@(private)
number :: proc(b:^kv.Buffer,key:string,x:u32) {
    kv.append(b,key)
    kv.append(b," = ")
    kv.integer(b,x)
}

@(private)
write_socket :: proc(b:^kv.Buffer,s:Socket) {
    if s.name!="" {quoted(b,s.name)} else {kv.integer(b,s.index)}
}

@(private)
write_body :: proc(b:^kv.Buffer,d:Definition) {
    kv.append(b,"\n nodes = [\n")
    for n in d.nodes {
        number(b,"  { id",n.id)
        if n.project!="" {
            kv.append(b," project = ")
            quoted(b,n.project)
        } else {
            kv.append(b," app = ")
            quoted(b,n.app)
        }
        if n.terminal!="" {kv.append(b," terminal = ");quoted(b,n.terminal)}
        if n.exposed {kv.append(b," exposed = true")}
        if n.optional {kv.append(b," optional = true")}
        for key,i in ([4]string{" x = "," y = "," w = "," h = "}) {
            kv.append(b,key)
            kv.coordinate(b,f64(([4]f32{n.box.x,n.box.y,n.box.w,n.box.h})[i]))
        }
        kv.append(b," }\n")
    }
    kv.append(b," ]\n")
    if d.has_output {number(b," output",d.output);kv.append(b,"\n")}
    for ports,i in ([2][]Boundary{d.inputs,d.outputs}) {
        if len(ports)==0 {continue}
        kv.append(b," inputs = [\n" if i==0 else " outputs = [\n")
        for port in ports {
            kv.append(b,"  { name = ")
            quoted(b,port.name)
            number(b," node",port.node)
            kv.append(b," socket = ")
            write_socket(b,port.socket)
            kv.append(b," }\n")
        }
        kv.append(b," ]\n")
    }
    kv.append(b," links = [\n")
    for e in d.links {
        number(b,"  { from",e.from)
        number(b," to",e.to)
        kv.append(b," input = ")
        write_socket(b,e.input)
        kv.append(b," output = ")
        write_socket(b,e.output)
        kv.append(b," }\n")
    }
    kv.append(b," ]\n")
}
