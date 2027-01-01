package cart

import "core:fmt"
import "core:os"
import "core:strings"

import "../../core/assets/mount"
import "../../core/kv3"
import "../../engine/author"
import "../../engine/cartridge"

// Only trusted developer sources enter the compiler. Installed programs
// enter via the cartridge validator, never by invoking this build path.
program :: proc(root, dir, output: string, profile: author.Profile) -> string {
    manifest, status := mount.read(dir,"cart.kv3")
    if status != .Ok { return "missing cart.kv3" }
    doc, issue := kv3.parse(string(manifest))
    if issue.line != 0 { return issue.message }
    id := kv3.text(doc,0,"id")
    if !cartridge.valid_name(id) { return "invalid program id" }
    sources := cartridge.list(doc,"sources")
    files := make([dynamic]cartridge.File)
    append(&files,cartridge.File{"cart.kv3",manifest})
    main, c := mount.read(dir,"main.c")
    if c == .Ok { append(&files,cartridge.File{"main.c",main}) }
    else if c != .Missing { return "cannot read main.c" }
    if c!=.Ok && len(sources)==0 { return "expected program sources" }
    if err := os.make_directory_all(output); err != nil && err != .Exist { return "cannot create program directory" }
    for name in sources {
        from := root if strings.has_prefix(name,"engine/scene/") && strings.has_suffix(name,".bento") else dir
        data, src := mount.read(from,name)
        if src != .Ok { return fmt.aprintf("cannot read source %s",name) }
        append(&files,cartridge.File{name,data})
    }
    if list := kv3.get(doc,0,"files"); list >= 0 {
        for i := list+1; i < doc[list].next; i = doc[i].next {
            name := kv3.text(doc,i,"path")
            data, asset_status := mount.read(dir,name)
            if asset_status != .Ok { return fmt.aprintf("cannot read asset %s", name) }
            append(&files,cartridge.File{name,data})
        }
    }
    if why := build(root,output,files[:],profile); why != "" { return why }
    return ""
}
