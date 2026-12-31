package games

import "core:fmt"
import "core:os"
import "core:strings"
import "../../../core/assets"
import "../../../core/kv3"

// Discover dependencies before any of the portable applications exist.
// The baker still compiles the graph against their actual port schemas.
workspace :: proc(root:string, game:kv3.Document) -> (ids:[]string, source:[]byte, why:string) {
    name:=kv3.text(game,0,"stitch_project")
    if name=="" {
        if kv3.get(game,0,"stitch_available")>=0 {return nil,nil,"stitch_available needs a project"}
        return
    }
    if !assets.valid_id(name) {return nil,nil,"invalid Stitch project"}
    data,err:=os.read_entire_file(fmt.aprintf("%s/carts/stitch/%s.kv3",root,name),context.allocator)
    if err!=nil {return nil,nil,fmt.aprintf("missing Stitch project %s",name)}
    doc,fault:=kv3.parse(string(data))
    if fault.line!=0 {return nil,nil,fmt.aprintf("%s:%d: %s",name,fault.line,fault.message)}
    selected,issue:=dependencies(game,doc)
    return selected,data,issue
}

dependencies :: proc(game,doc:kv3.Document) -> ([]string,string) {
    selected:map[string]bool
    defer delete(selected)
    extras:=kv3.get(game,0,"stitch_available")
    if extras>=0 {
        if game[extras].kind!=.Array {return nil,"expected an array of available Stitch apps"}
        for i:=extras+1; i<game[extras].next; i=game[i].next {
            id,ok:=kv3.as_string(game,i)
            if !ok || !assets.valid_id(id) {return nil,"invalid available Stitch app"}
            selected[id]=true
        }
    }
    // Only follow reachable definitions. Reusing a group adds no new images.
    defs:=kv3.get(doc,0,"projects")
    pending:[dynamic]int
    append(&pending,0)
    defer delete(pending)
    visited:map[int]bool
    defer delete(visited)
    for len(pending)>0 {
        at:=pop(&pending)
        if visited[at] {continue}
        visited[at]=true
        nodes:=kv3.get(doc,at,"nodes")
        if nodes<0 || doc[nodes].kind!=.Array {return nil,"expected Stitch nodes"}
        for i:=nodes+1; i<doc[nodes].next; i=doc[i].next {
            if group:=kv3.text(doc,i,"project"); group!="" {
                child:=kv3.get(doc,defs,group) if defs>=0 else -1
                if child<0 {return nil,fmt.aprintf("missing Stitch group %s",group)}
                append(&pending,child)
            } else if !kv3.flag(doc,i,"optional") {
                id:=kv3.text(doc,i,"app")
                if !assets.valid_id(id) {return nil,"invalid Stitch node app"}
                selected[id]=true
            }
        }
    }
    // Stable order across the server, native player and browser. Private
    // extensions of the desktop never extend the room's admission list.
    ids: [dynamic]string
    for id in strings.fields(#load("../../../carts/catalog.txt",string)) {
        if selected[id] {append(&ids,id); delete_key(&selected,id)}
    }
    for id in selected {delete(ids); return nil,fmt.aprintf("unavailable room app %s",id)}
    return ids[:],""
}
