package baker

import "core:fmt"
import "core:os"
import "core:strings"
import "../../core/assets"
import "../../core/kv3"
import "../../sdk/odin/pins"
import "../cartridge"
import scene "../../shared/project"

scene_memory :: proc(n:int)->[]byte {return make([]byte,n)}

// Bake the same catalog and template that the wall compositor will mount.
// Only IDs, type signatures and default assignments go to the simulation.
stitch_contract :: proc(root:string, p:^cartridge.Project) -> string {
    name:=kv3.text(p.game,0,"stitch_project")
    if name=="" {return ""}
    if !assets.valid_id(name) {return "invalid Stitch project"}
    data,err:=os.read_entire_file(fmt.aprintf("%s/carts/stitch/%s.kv3",root,name),context.allocator)
    if err!=nil {return fmt.aprintf("missing Stitch project %s",name)}
    defer delete(data)
    layouts:[dynamic]scene.Schema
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
        append(&layouts,scene.Schema{id,app.inputs})
        fmt.sbprintf(&out,"    {{%d,%d,%q}},\n",pins.identity(id),app.info.flags,app.inputs)
        delete(raw)
    }
    strings.write_string(&out,"}\nstitch_nodes := [?]struct {id,app:u32, terminal:string}{\n")
    plan,ok:=scene.compile(string(data),layouts[:],scene_memory)
    if !ok {return fmt.aprintf("invalid Stitch project %s",name)}
    for node in plan.nodes[:plan.n] {
        if node.app not_in catalog {return fmt.aprintf("unknown wall cart %s",node.app)}
        fmt.sbprintf(&out,"    {{%d,%d,%q}},\n",node.id,pins.identity(node.app),node.terminal)
    }
    strings.write_string(&out,"}\nstitch_links := [?][4]u32{\n")
    for edge in plan.edges[:plan.e] {
        src,dst:=plan.nodes[edge.from],plan.nodes[edge.to]
        input:=u32(edge.socket)
        source,_:=pins.port(dst.layout,input)
        if source==pins.AUDIO {source=pins.send(edge.output)}
        sink:=pins.input(dst.layout,input)
        if !pins.matches(catalog[src.app].info.flags,dst.layout,source,sink,src.layout) {
            return fmt.aprintf("incompatible wall link %s to %s",src.app,dst.app)
        }
        fmt.sbprintf(&out,"    {{%d,%d,%d,%d}},\n",dst.id,src.id,source,sink)
    }
    strings.write_string(&out,"}\n")
    p.stitch=strings.to_string(out)
    return ""
}
