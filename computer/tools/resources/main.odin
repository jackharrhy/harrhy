// Compile named immutable files into the same FGS1 directory used by cartridges.
package main

import "core:fmt"
import "core:os"
import "core:strings"
import "../../core/assets"
import "../../core/media/font"
import "computer:vector"

main :: proc() {
    entries: [dynamic]assets.Entry
    pin, _, err := assets.media_pack("sdk/odin/vector/unicode/glyphs.bin", fmt.tprintf("%s.pack", os.args[1]))
    if err != "" { panic(err) }
    append(&entries, assets.Entry{path="lib/bitmap/unifont", data=pin[:]})
    for name, i in ([?]string{"lib/theme/bond.fgs1", "lib/theme/graphite.fgs1"}) {
        data := make([]byte, 320)
        assert(vector.preset(i == 1, data))
        append(&entries, assets.Entry{path=name, data=data})
    }
    for arg in os.args[2:] {
        name, _, path := strings.partition(arg, "=")
        data, err := os.read_entire_file(path, context.allocator)
        if err != nil { fmt.panicf("cannot read %s", path) }
        if strings.has_suffix(name, ".fvec") {
            slab, reason := font.bake(data, make([]byte, 4194304))
            if reason != "" { fmt.panicf("font %s: %s", name, reason) }
            data = slab
        }
        append(&entries, assets.Entry{path=name, data=data})
    }
    blob, why := assets.pack(entries[:])
    if why != "" { panic(why) }
    if os.write_entire_file(os.args[1], blob) != nil { panic("cannot publish system resources") }
}
