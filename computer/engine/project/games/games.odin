// Resolve projects from their own metadata, independent of checkout layout.
package games

import "core:fmt"
import "core:os"
import "../../cartridge"
import "../../../core/kv3"

Game :: struct {
    id, root: string,
}

read :: proc(path: string) -> (Game,string) {
    root, err := os.get_absolute_path(path,context.allocator)
    if err != nil { return {}, "cannot resolve project path" }
    file := fmt.aprintf("%s/game.fproj",root)
    bytes, issue := os.read_entire_file(file,context.allocator)
    if issue != nil { return {},fmt.aprintf("%s: %v",file,issue) }
    doc, fault := kv3.parse(string(bytes))
    if fault.line != 0 { return {},fmt.aprintf("%s:%d: %s",file,fault.line,fault.message) }
    id := kv3.text(doc,0,"id")
    if !cartridge.valid_name(id) { return {}, "invalid or missing game.fproj id" }
    return {id,root},""
}
