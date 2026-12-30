package generator

import "core:fmt"
import "../../core/kv3"
import "../source"

// Bind after generation, before the result enters the revision cache.
// A member's name survives insertions and changes in generation order.
apply_overrides :: proc(frame: Frame, parent: kv3.Document, rows: []kv3.Document) -> string {
    root := kv3.get(parent,0,"overrides")
    if root<0 { return "" }
    if parent[root].kind!=.Object { return "expected overrides object" }
    members: map[string]int
    defer delete(members)
    for row,i in rows {
        if kv3.text(row,0,"kind")=="socket" { continue }
        name := kv3.text(row,0,"name")
        if name=="" { continue }
        members[name] = -1 if name in members else i
    }
    for i:=root+1; i<parent[root].next; i=parent[i].next {
        key := parent[i].key
        slot,found := members[key]
        if !found || slot<0 || key=="" {
            return fmt.aprintf("generator %d has missing or ambiguous member %s",frame.owner,key)
        }
        result,issue := override_member(frame,rows[slot],parent,i)
        if issue!="" { return fmt.aprintf("generator %d member %s: %s",frame.owner,key,issue) }
        rows[slot]=result
        delete_key(&members,key)
    }
    return ""
}

@(private)
override_member :: proc(frame: Frame,row,d: kv3.Document,at: int) -> (kv3.Document,string) {
    if d[at].kind!=.Object { return nil,"expected override object" }
    delta: Point
    for i:=at+1; i<d[at].next; i=d[i].next {
        switch d[i].key {
        case "offset":
            v,ok := source.point(d,i)
            if !ok || !finite(v) { return nil,"invalid local offset" }
            delta = rotate(v,frame.angles)
        case "mat":
            if kv3.text(d,at,"mat")=="" { return nil,"expected material name" }
        case "emission":
            if d[i].kind!=.Float && d[i].kind!=.Int { return nil,"expected numeric emission" }
        case "color":
            if d[i].kind!=.Color { return nil,"expected color" }
        case: return nil,"unsupported override field"
        }
    }
    b: kv3.Builder
    root := kv3.begin(&b,"",.Object)
    for i:=1; i<row[0].next; i=row[i].next {
        key := row[i].key
        if key=="min" || key=="max" {
            p,_ := source.point(row,i)
            kv3.put_point(&b,key,p+delta)
        } else if kv3.get(d,at,key)<0 {
            kv3.put_tree(&b,key,row,i)
        }
    }
    for i:=at+1; i<d[at].next; i=d[i].next {
        if d[i].key!="offset" { kv3.put_tree(&b,d[i].key,d,i) }
    }
    kv3.finish(&b,root)
    return b.nodes[:],""
}
