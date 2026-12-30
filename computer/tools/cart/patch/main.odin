package main

import "core:os"
import "core:fmt"
import "../../../core/assets"

run :: proc() -> string {
	if len(os.args) < 3 { return "patch PLAY_DIR PATCH_FILE [assets/NAME=FILE | assets/NAME=- ...]" }
	dir := os.args[1]
	raw,e := os.read_entire_file(fmt.tprintf("%s/game.index",dir),context.allocator)
	if e != nil { return "missing game.index" }
	defer delete(raw)
	base: assets.Paged_Archive
	defer assets.paged_close(&base)
	if err := assets.paged_open(&base,fmt.tprintf("%s/game.pack",dir),raw); err != "" { return err }
	return assets.patch_write(os.args[2],&base,os.args[3:])
}

main :: proc() {
	if why := run(); why != "" { fmt.eprintln(why); os.exit(1) }
}
