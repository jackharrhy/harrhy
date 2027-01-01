package stitch_project

// IDs are local to one definition. Only the expanded plan uses array indices.
// A document and all its strings borrow the caller's arena.
Document :: struct {
    title:string,
    root:Definition,
    projects:[]Definition,
    preview:u32,
    has_preview:bool,
}
Definition :: struct {
    name:string,
    nodes:[]Member,
    links:[]Link,
    inputs,outputs:[]Boundary,
    output:u32,
    has_output:bool,
}
Member :: struct {
    id:u32,
    app,project,terminal:string,
    box:Rect,
    exposed,optional:bool,
}
Socket :: struct { name:string, index:u32 }
Boundary :: struct { name:string, node:u32, socket:Socket }
Link :: struct { from,to:u32, output,input:Socket }

index_of :: proc(d:Definition,id:u32) -> int {
    for n,i in d.nodes {if n.id==id {return i}}
    return -1
}

definition :: proc(doc:Document,name:string) -> int {
    for d,i in doc.projects {if d.name==name {return i}}
    return -1
}
