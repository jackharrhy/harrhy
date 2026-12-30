package compiler

import "../../core/kv3"

Socket_Key :: struct { owner: i64, name: string }

// Preserve original brush order and IDs for wires, board ports and editing.
// Only the placement is supplied by the generator.
mounted :: proc(d,pose: kv3.Document) -> (kv3.Document,string) {
    b: kv3.Builder
    root := kv3.begin(&b,"",.Object)
    for i:=1; i<d[0].next; i=d[i].next {
        key := d[i].key
        if key!="actuator" { kv3.put_tree(&b,key,d,i); continue }
        if d[i].kind!=.Object { return nil,"invalid actuator" }
        a := kv3.begin(&b,key,.Object)
        for j:=i+1; j<d[i].next; j=d[j].next {
            if kv3.get(pose,0,d[j].key)>=0 && (d[j].key=="axis" || d[j].key=="terminal_pos") {
                return nil,"actuator duplicates socket placement"
            }
            kv3.put_tree(&b,d[j].key,d,j)
        }
        for field in ([?]string{"axis","terminal_pos"}) {
            if j:=kv3.get(pose,0,field); j>=0 { kv3.put_tree(&b,field,pose,j) }
        }
        kv3.finish(&b,a)
    }
    for field in ([?]string{"pos","min","max"}) {
        if i:=kv3.get(pose,0,field); i>=0 { kv3.put_tree(&b,field,pose,i) }
    }
    kv3.finish(&b,root)
    return b.nodes[:],""
}
