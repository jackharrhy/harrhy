package stitch

import kv "computer:kv3"
import "computer:pins"

Template :: struct {
    name: string,
    fields: []Field,
}
library: []Template

// Keep immutable templates in the cart. Each open project gets its own
// editable rows, including the operators inside collapsed groups.
read_library :: proc(finishes:string) {
    memory:=take(byte,len(finishes)*size_of(kv.Value))
    d:=kv.parse(string(finishes),memory)
    list:=kv.get(d,"projects")
    if list==nil || kv.unsigned(kv.get(d,"version"))!=1 { return }
    items:=take(Template,int(list.count))
    if items==nil { return }
    it:=list.items
    for &item in items {
        nodes:=kv.get(it.value,"nodes")
        if nodes==nil || nodes.count<1 { return }
        item.name=kv.text(kv.get(it.value,"name"))
        item.fields=take(Field,int(nodes.count)+1)
        if item.fields==nil { return }
        j:=1
        for row:=nodes.items;row!=nil;row=row.next {
            if row.value.count!=9 { return }
            f:=&item.fields[j]
            p:=row.value.items
            for &v in f.row { v=kv.unsigned(p.value); p=p.next }
            f.path=kv.text(p.value)
            f.label=kv.text(p.next.value)
            f.low=f32(kv.number(p.next.next.value))
            f.high=f32(kv.number(p.next.next.next.value))
            if j>1 && f.path=="" { f.path="Mix" }
            j+=1
        }
        it=it.next
    }
    library=items
}

load_template :: proc(i:int) {
    if i<0 || i>len(library) { return }
    n:=2 if i==0 else len(library[i-1].fields)
    if !reserve_fields(n) { full_notice(); return }
    remember()
    if i==0 {
        doc.nodes[1]=Field{row={u32(pins.Op.Surface),0,0,0,pins.ops[.Surface].initial}}
    } else {
        copy(doc.nodes[:n],library[i-1].fields)
        for j in 2..<n {
            f:=&doc.nodes[j]
            slot:=0
            for other in doc.nodes[2:j] { if other.path==f.path { slot+=1 } }
            f.x,f.y=18+234*f32(slot%3),76+154*f32(slot/3)
        }
    }
    doc.n=n
    doc.controls=0x00582700
    doc.inspect,doc.selected,doc.folder=0,0,""
    revise()
}

parent_path :: proc(path:string) -> string {
    for i:=len(path)-1; i>=0; i-=1 { if path[i]=='/' { return path[:i] } }
    return ""
}

below :: proc(path,folder:string) -> bool {
    return len(path)>len(folder) && (folder=="" || path[:len(folder)]==folder && path[len(folder)]=='/')
}

child_path :: proc(path,folder:string) -> string {
    first:=len(folder)
    if first!=0 { first+=1 }
    for j in first..<len(path) { if path[j]=='/' { return path[:j] } }
    return path
}

leaf :: proc(path:string) -> string {
    if parent:=parent_path(path); parent!="" { return path[len(parent)+1:] }
    return path
}

join_path :: proc(base,name:string) -> string {
    if base=="" { return name }
    buf:=take(byte,len(base)+len(name)+1)
    if buf==nil { return "" }
    copy(buf,base)
    buf[len(base)]='/'
    copy(buf[len(base)+1:],name)
    return string(buf)
}
