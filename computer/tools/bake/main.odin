package main

import "core:fmt"
import "core:mem/virtual"
import "core:os"
import "../../engine/baker"
import "../../engine/author"
import "../cart"

main :: proc() {
	args := os.args
	if len(args)==4 && args[1]=="--program" {
        root, issue := os.get_absolute_path(".",context.allocator)
        if issue!=nil { fmt.eprintln(issue); os.exit(1) }
        if why := cart.program(root,args[2],args[3],author.game_profile()); why!="" { fmt.eprintln(why); os.exit(1) }
        return
    }
    extra := ""
	if len(args) >= 5 && args[len(args)-2] == "--extra-rooms" {
		extra = args[len(args)-1]
		args = args[:len(args)-2]
	}
	link := len(args) == 4 && args[3] == "--wasm"
	partial := len(os.args) == 6 && (os.args[3] == "--room" || os.args[3] == "--finish")
	if !partial && !link && len(args) != 3 {
		fmt.eprintln("usage: bake GAME OUTPUT [--wasm [--extra-rooms PROJECT]] (from the Computer checkout root)")
		fmt.eprintln("       bake GAME PLAY_DIR --room ID|--finish INDEX PATCH_FILE")
		os.exit(2)
	}
	arena: virtual.Arena
	defer virtual.arena_destroy(&arena)
	context.allocator = virtual.arena_allocator(&arena)
	context.temp_allocator = context.allocator
	root, err := os.get_absolute_path(".",context.allocator)
	if err != nil { fmt.eprintln(err); os.exit(1) }
	profile := author.game_profile()
	if partial {
		if issue := baker.recook(root,os.args[1],profile,os.args[2],os.args[3],os.args[4],os.args[5]); issue != "" {
			fmt.eprintln(issue)
			os.exit(1)
		}
		return
	}
	files, issue := baker.bake(root,args[1],profile,extra)
	if issue == "" { issue = baker.write_files(files,os.args[2]) }
	if issue == "" && link { issue = cart.build(root,os.args[2],files,profile) }
	if issue != "" {
		fmt.eprintln(issue)
		os.exit(1)
	}
}

// The SDK shader validator shares an object with guest device calls.
// This offline compiler has no device authority.
@(export)
fe_sys :: proc "c"(host: rawptr, op: u32, src: rawptr, n: u32, dst: rawptr, cap: u32) -> i32 {
	return -4 // FE_ERR_UNSUPPORTED
}
