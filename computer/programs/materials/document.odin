package materials

import "computer:pins"

Field :: struct {
    row: pins.Row,
    id:u32,
    x,y: f32,
    path,label: string,
    low,high:f32,
    marked:bool,
    member,instance:u32,
}
Document :: struct {
    nodes: []Field,
    face:pins.Face,
    target,surface:u32,
    single_face:bool,
    bound:[2]u32,
    apply_rows:[]pins.Row,
    apply_at,apply_n:int,
    n: int,
    marks: []bool,
    queue: []int,
    lease: [2]u32,
    next, published: int,
    sending: []pins.Row,
    folder:string,
    inspect:int,
    controls:u32,
    on_disk:int,
    changed: bool,
    selected: int,
    undo,redo: []Field,
    before,after: int,
}

remember :: proc(doc:^Document) {
    doc.before=copy(doc.undo,doc.nodes[:doc.n])
    doc.after=0
}

recall :: proc(doc:^Document,redo:bool) -> bool {
    if redo {
        if doc.after==0 { return false }
        doc.before=copy(doc.undo,doc.nodes[:doc.n])
        doc.n=copy(doc.nodes,doc.redo[:doc.after])
        doc.after=0
    } else {
        if doc.before==0 { return false }
        doc.after=copy(doc.redo,doc.nodes[:doc.n])
        doc.n=copy(doc.nodes,doc.undo[:doc.before])
        doc.before=0
    }
    doc.selected,doc.inspect,doc.folder=0,0,""
    return true
}

// Links are one-based document rows. Reordering panes never changes a wire.
depends :: proc(doc:^Document,src,dst:int) -> bool {
    for &v in doc.marks[:doc.n] { v=false }
    doc.queue[0]=src
    doc.marks[src]=true
    n:=1
    for i:=0; i<n; i+=1 {
        p:=doc.queue[i]
        if p==dst { return true }
        for j in 1..<pins.FIELD_WIDTH-1 {
            a:=int(doc.nodes[p].row[j])
            if a<0 || a>=doc.n { return true }
            if a==0 || doc.marks[a] { continue }
            doc.marks[a]=true
            doc.queue[n]=a
            n+=1
        }
    }
    return false
}

