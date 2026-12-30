package main

import "core:fmt"
import "core:os"
import "../../../core/assets"

main :: proc() {
	if len(os.args) != 4 { fmt.eprintln("split GAME.wasm PACK INDEX"); os.exit(1) }
	index,why := assets.split_archive(os.args[1],os.args[2])
	if why != "" { fmt.eprintln(why); os.exit(1) }
	defer delete(index)
	if os.write_entire_file(os.args[3],index) != nil { fmt.eprintln("cannot write game index"); os.exit(1) }
}
