// Build dependencies only. Physical connections belong to the running room.
// Like the parsed documents, this index lives in the project arena.
package project

import "core:fmt"
import "core:strings"
import "../../core/kv3"
import "../../core/kv3/schema"
import "../material"

Dependency :: struct {
    consumer, input, field, instance: string,
}

Lineage :: struct {
    edges: [dynamic]Dependency,
    inputs, users: map[string][dynamic]int,
    issues: [dynamic]string,
}

depend :: proc(g: ^Lineage, e: Dependency) {
    i := len(g.edges)
    append(&g.edges,e)
    if e.consumer not_in g.inputs { g.inputs[e.consumer] = {} }
    if e.input not_in g.users { g.users[e.input] = {} }
    append(&g.inputs[e.consumer],i)
    append(&g.users[e.input],i)
}

trace :: proc(g: ^Lineage, root: string, reverse: bool) -> []int {
    seen: map[string]bool
    result: [dynamic]int
    queue := make([dynamic]string)
    append(&queue,root)
    seen[root] = true
    for at := 0; at < len(queue); at += 1 {
        key := queue[at]
        ids := g.users[key] if reverse else g.inputs[key]
        for i in ids {
            append(&result,i)
            e := g.edges[i]
            next := e.consumer if reverse else e.input
            if next not_in seen { seen[next] = true; append(&queue,next) }
        }
    }
    return result[:]
}

@(private)
visit :: proc(g: ^Lineage, key: string, marks: ^map[string]u8, path: ^[dynamic]int) {
    marks^[key] = 1
    for i in g.inputs[key] {
        e := g.edges[i]
        append(path,i)
        switch marks^[e.input] {
        case 0: visit(g,e.input,marks,path)
        case 1:
            b := strings.builder_make()
            for j in path^ {
                item := g.edges[j]
                fmt.sbprintf(&b,"%s.%s -> ",item.consumer,item.field)
            }
            append(&g.issues,fmt.aprintf("cycle %s%s",strings.to_string(b),e.input))
        }
        pop(path)
    }
    marks^[key] = 2
}

check_cycles :: proc(g: ^Lineage) {
    marks: map[string]u8
    path: [dynamic]int
    for e in g.edges {
        if marks[e.consumer] == 0 { visit(g,e.consumer,&marks,&path) }
    }
}

index_document :: proc(g: ^Lineage, file: string, d: kv3.Document, mats: ^material.Catalog) {
    fields: map[string]string
    for link in links(d,strings.has_suffix(file,".fmat")) {
        fields[link.field] = strings.trim_prefix(link.target,"res://")
    }
    brushes := kv3.get(d,0,"brushes")
    brush := brushes+1
    for ref in schema.references(d,true) {
        n := d[ref.node]
        v := n.value.text[0]
        if v == "" { continue }
        input := fields[ref.path]
        switch n.key {
        case "base":
            if !strings.has_suffix(file,".fmat") { continue }
            fallthrough
        case "mat","deck_mat","stock_mat","finish_mat","frame_mat":
            k := material.key(material.normalize(v))
            if j,ok := mats.names[k]; ok {
                input = fmt.aprintf("data/materials/%s.fmat",mats.entries[j].key)
            } else {
                append(&g.issues,fmt.aprintf("%s.%s missing material %s",file,ref.path,v))
                continue
            }
        case "board_preset": input = fmt.aprintf("data/boards/%s.fboard",v)
        case "firmware":
            if strings.has_suffix(file,".fboard") && v != "blank" { input = fmt.aprintf("firmware/%s.wasm",v) }
        case "heightmap": input = strings.trim_prefix(v,"res://")
        case "generator":
            if kv3.get(d,kv3.get(d,0,"generators"),v) < 0 {
                input = fmt.aprintf("data/defs/generators/%s.fdef",v)
            }
        }
        if input == "" { continue }
        instance := ""
        if brushes >= 0 && ref.node > brushes && ref.node < d[brushes].next {
            for brush < d[brushes].next && d[brush].next <= ref.node { brush = d[brush].next }
            j := kv3.get(d,brush,"id")
            if j >= 0 && d[j].kind == .Int { instance = fmt.aprintf("%d",d[j].value.integer) }
        }
        depend(g,{file,input,ref.path,instance})
    }
}
