package baker

import "core:fmt"
import "core:os"
import "core:strings"
import "../../core/assets"
import "../../core/kv3"
import "../../sdk/odin/pins"
import "../cartridge"

// Bake the same catalog and template that the wall compositor will mount.
// Only IDs, type signatures and default assignments go to the simulation.
stitch_contract :: proc(root:string, p:^cartridge.Project) -> string {
    name:=kv3.text(p.game,0,"stitch_project")
    if name=="" {return ""}
    if !assets.valid_id(name) {return "invalid Stitch project"}
    data,err:=os.read_entire_file(fmt.aprintf("%s/carts/stitch/%s.kv3",root,name),context.allocator)
    if err!=nil {return fmt.aprintf("missing Stitch project %s",name)}
    defer delete(data)
    scene,issue:=kv3.parse(string(data))
    if issue.line!=0 {return fmt.aprintf("invalid Stitch template %s",name)}
    nodes,links:=kv3.get(scene,0,"nodes"),kv3.get(scene,0,"links")
    if nodes<0 || scene[nodes].kind!=.Array || links<0 || scene[links].kind!=.Array {return "missing Stitch graph"}
    dir:=os.get_env("COMPUTER_DESKTOP_APPS",context.temp_allocator)
    if dir=="" {dir=fmt.aprintf("%s/hosts/web/apps",root)}
    catalog:map[string]assets.Description
    out:strings.Builder
    fmt.sbprintf(&out,"STITCH_PROJECT :: %q\nstitch_apps := [?]struct {{key,flags:u32, layout:string}}{{\n",name)
    for id in strings.fields(#load("../../carts/catalog.txt",string)) {
        raw,fault:=os.read_entire_file(fmt.aprintf("%s/%s.wasm",dir,id),context.allocator)
        if fault!=nil {return fmt.aprintf("missing Stitch app %s",id)}
        app,why:=assets.describe_application(raw)
        if why!="" || app.info.id!=id {return fmt.aprintf("invalid Stitch app %s",id)}
        catalog[id]=app
        fmt.sbprintf(&out,"    {{%d,%d,%q}},\n",pins.identity(id),app.info.flags,app.inputs)
        delete(raw)
    }
    strings.write_string(&out,"}\nstitch_nodes := [?]struct {id,app:u32, terminal:string}{\n")
    ids:[dynamic]u32
    apps:[dynamic]assets.Description
    for i:=nodes+1;i<scene[nodes].next;i=scene[i].next {
        app:=kv3.text(scene,i,"app")
        desc,ok:=catalog[app]
        if !ok {return fmt.aprintf("unknown wall cart %s",app)}
        key:=u32(len(ids))
        if j:=kv3.get(scene,i,"id"); j>=0 {
            if scene[j].kind!=.Int || scene[j].value.integer<0 || scene[j].value.integer>=1<<30 {return "invalid wall node id"}
            key=u32(scene[j].value.integer)
        }
        key=pins.node_id(0,key)
        for prior in ids {if prior==key {return "duplicate wall node id"}}
        append(&ids,key)
        append(&apps,desc)
        fmt.sbprintf(&out,"    {{%d,%d,%q}},\n",key,pins.identity(app),kv3.text(scene,i,"terminal"))
    }
    strings.write_string(&out,"}\nstitch_links := [?][4]u32{\n")
    for i:=links+1;i<scene[links].next;i=scene[i].next {
        src,dst:=kv3.get(scene,i,"from"),kv3.get(scene,i,"to")
        for j in ([2]int{src,dst}) {
            if j<0 || scene[j].kind!=.Int || scene[j].value.integer<0 || scene[j].value.integer>=i64(len(ids)) {return "invalid wall link"}
        }
        a,b:=int(scene[src].value.integer),int(scene[dst].value.integer)
        input,ok:=pins.lookup(apps[b].inputs,kv3.text(scene,i,"input"))
        if !ok || a==b {return "invalid wall socket"}
        source,_:=pins.port(apps[b].inputs,input)
        if source==pins.AUDIO {
            output:=u32(0)
            if j:=kv3.get(scene,i,"output");j>=0 {
                if scene[j].kind==.Int {output=u32(scene[j].value.integer)}
                else {
                    output,ok=pins.lookup(pins.outputs(apps[a].inputs),kv3.text(scene,i,"output"))
                    if !ok {return "invalid wall send"}
                }
            }
            source=pins.send(output)
        }
        sink:=pins.input(apps[b].inputs,input)
        if !pins.matches(apps[a].info.flags,apps[b].inputs,source,sink,apps[a].inputs) {return "incompatible wall link"}
        fmt.sbprintf(&out,"    {{%d,%d,%d,%d}},\n",ids[b],ids[a],source,sink)
    }
    strings.write_string(&out,"}\n")
    p.stitch=strings.to_string(out)
    return ""
}
