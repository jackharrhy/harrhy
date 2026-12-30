package author

import "core:fmt"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../compiler"
import "../source"

// Return the same ordered replacements as a solid edit. The guest stages
// the entire result and only commits it after a successful preview.
unpack :: proc(text: string, owner: i64, roots: Roots, settings: Settings) -> ([]byte,string) {
    d,issue := kv3.parse(text)
    if issue.line!=0 { return nil,issue.message }
    if problem:=source.check(d,true); problem.fault!=.None {
        buf: [192]byte
        return nil,strings.clone(source.message(problem,buf[:]))
    }
    docs := source.elements(d,"brushes")
    highest: i64
    parent: kv3.Document
    for doc in docs {
        id := source.integer(doc,"id",0)
        highest=max(highest,id)
        if id==owner { parent=doc }
    }
    if len(parent)==0 || kv3.text(parent,0,"kind")!="gen" { return nil,"select a generator to unpack" }
    defs := kv3.get(d,0,"generators")
    inline: kv3.Document
    if k:=kv3.get(d,defs,kv3.text(parent,0,"generator")); k>=0 {
        b: kv3.Builder
        kv3.put_tree(&b,"",d,k)
        inline=b.nodes[:]
    }
    rows,err := expand_one(roots,settings,parent,inline)
    if err!="" { return nil,err }
    poses: map[string]kv3.Document
    parts: [dynamic]string
    for row in rows {
        if kv3.text(row,0,"kind")=="socket" {
            key := kv3.text(row,0,"name")
            if key in poses { return nil,fmt.aprintf("duplicate socket %s",key) }
            poses[key]=row
            continue
        }
        id := owner
        if len(parts)>0 {
            highest+=1
            if highest>i64(max(u32)) { return nil,"no free brush ID" }
            id=highest
        }
        append(&parts,standalone(row,id))
    }
    if len(parts)==0 { return nil,"generator has no editable solids" }
    out: [dynamic]byte
    for doc in docs {
        id := source.integer(doc,"id",0)
        replacement: string
        if id==owner {
            replacement=strings.join(parts[:],"\n")
        } else if source.integer(doc,"move_with",0)==owner {
            row := doc
            if key:=kv3.text(doc,0,"socket"); key!="" {
                pose,ok := poses[key]
                if !ok { return nil,fmt.aprintf("missing or occupied socket %s",key) }
                row,err=compiler.mounted(doc,pose)
                if err!="" { return nil,err }
                delete_key(&poses,key)
            }
            replacement=standalone(row,id)
        } else { continue }
        if u64(len(replacement))>u64(max(u32)) { return nil,"replacement too large" }
        header := [2]u32le{u32le(id),u32le(len(replacement))}
        append(&out,..slice.reinterpret([]byte,header[:]))
        append(&out,..transmute([]byte)replacement)
    }
    return out[:],""
}

@(private)
standalone :: proc(row: kv3.Document,id:i64) -> string {
    b: kv3.Builder
    root := kv3.begin(&b,"",.Object)
    kv3.put(&b,"id",.Int,{integer=id})
    for i:=1; i<row[0].next; i=row[i].next {
        key := row[i].key
        if key=="id" || key=="socket" || key=="move_with" { continue }
        kv3.put_tree(&b,key,row,i)
    }
    kv3.finish(&b,root)
    return strings.trim_space(kv3.format(b.nodes[:]))
}
