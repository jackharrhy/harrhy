package baker

import "base:runtime"
import "core:fmt"
import "core:slice"
import "core:mem/virtual"
import "core:os"
import "core:strings"
import "../../core/assets/mount"
import "../../core/media/wave"
import "../cartridge"
import "../texture"

Library :: struct {
	game, shared: string,
	side: int,
}

// Decode into per-image scratch. Keep native texels for world materials.
tile :: proc(lib: ^Library, name: string, keep: runtime.Allocator) -> (cartridge.Payload,string) {
	scratch: virtual.Arena
	defer virtual.arena_destroy(&scratch)
	context.allocator = virtual.arena_allocator(&scratch)
	context.temp_allocator = context.allocator
	src, status := mount.read(lib.game,name)
	if status == .Missing { src,status = mount.read(lib.shared,name) }
	if status == .Missing { return {},"missing albedo" }
	if status != .Ok { return {},"cannot read albedo" }
	info, err := texture.inspect(src,max(int))
	if err != .None { return {},"invalid albedo header" }
	pixels := make([]byte,int(info.width)*int(info.height)*4)
	info,err = texture.decode(src,pixels)
	if err != .None { return {},"invalid albedo" }
	return {data=slice.clone(pixels,keep),width=int(info.width),height=int(info.height)},""
}

recording :: proc(root, name: string) -> (cartridge.Payload,string) {
	stem,_,ext := strings.partition(name,".")
	if !cartridge.valid_name(stem) || (ext != "wav" && ext != "ogg") { return {},"invalid recording" }
	file := fmt.aprintf("%s/data/sfx/%s",root,name)
	cmd := []string{"ffmpeg","-nostdin","-v","error","-f",ext,"-i",file,
	                "-ac","2","-ar","48000","-f","s16le","pipe:1"}
	state, pcm, msg, err := os.process_exec({command=cmd},context.allocator)
	if err != nil { return {},fmt.aprintf("cannot run ffmpeg: %v",err) }
	if !state.success || state.exit_code != 0 { return {},fmt.aprintf("ffmpeg: %s",string(msg)) }
	tape := wave.room_tape(pcm)
	return {data=tape.data,frames=len(pcm)/4},tape.err
}

read :: proc(user: rawptr, kind: cartridge.File_Kind, name: string) -> (cartridge.Payload,string) {
	lib := cast(^Library)user
	switch kind {
	case .Tile: return tile(lib,name,context.allocator)
	case .Recording: return recording(lib.game,name)
	case .Game,.Shared:
		root := lib.game if kind == .Game else lib.shared
		data,status := mount.read(root,name)
		if status == .Ok { return {data=data},"" }
	}
	return {},"cannot read source"
}
