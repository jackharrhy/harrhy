package main

import "core:fmt"
import "core:os"
import "../../core/board"
import "../../engine/cartridge"
import "../../core/kv3"

// The development player and website read one published game image. The
// native code cache stays private to the build machine.
native :: proc(b: ^Build, bundle: string) -> bool {
	dest := path(b.out,"native")
	if _, err := os.lstat(dest,context.allocator); err != .Not_Exist {
		fmt.eprintln("Choose a new output directory for the native build")
		return false
	}
	stage := path(b.work,"native")
	exe := "player.exe" if b.system == "windows" else "player"
	if !native_player(b,bundle,stage,exe) { return false }
	// Keep the compiler inputs for offline analysis outside the player bundle.
	if env("COMPUTER_KEEP_STAGE","") == "1" {
		inputs := path(b.out,"analysis")
		mkdir(inputs)
		for name in ([?]string{"cart","registry","aot"}) {
			check(os.rename(path(b.work,name),path(inputs,name)),name)
		}
	}
	check(os.rename(bundle,path(stage,"play")),bundle)
	check(os.rename(stage,dest),dest)
	fmt.println("Run",path(dest,exe))
	return true
}

// Use the same authority, linked game and AOT pins in a standalone bundle
// and in the private site runtime. The projected desktop uses the same native catalog.
// Keep production firmware in this build's workspace. A separate full
// diagnostics bake can coexist without expanding the player's code bank.
player_firmware :: proc(b: ^Build, project: string, args: ^[dynamic]string) -> bool {
	doc, fault := kv3.parse(string(read(path(project,"program/game.kv3"))))
	if fault.message != "" { fmt.eprintln(fault.message); return false }
	boards := kv3.get(doc,0,"boards")
	if boards >= 0 && doc[boards].kind != .Array {
		fmt.eprintln("Invalid boards array in",project)
		return false
	}
	seen: map[string]bool
	append(args,fmt.aprintf("--board-stage=%s",b.work))
	if boards < 0 || doc[boards].count == 0 { return true }
	mkdir(path(b.work,"presets"))
	for i := boards+1; i < doc[boards].next; i = doc[i].next {
		name,valid := kv3.as_string(doc,i)
		if !valid || !cartridge.valid_name(name) { fmt.eprintln("Invalid board name"); return false }
		preset: kv3.Document
		file := fmt.aprintf("%s.fboard",name)
		src := path(project,"data/boards",file)
		check(os.copy_file(path(b.work,"presets",file),src),src)
		_, why := board.parse_preset(name,string(read(src)),&preset)
		if why != "" { fmt.eprintln(name,why); return false }
		chips := kv3.get(preset,0,"chips")
		for at := chips+1; at < preset[chips].next; at = preset[at].next {
			image := kv3.text(preset,at,"firmware")
			if image == "" || image == "blank" || seen[image] { continue }
			seen[image] = true
			append(args,fmt.aprintf("--firmware=%s",image))
		}
	}
	return true
}

native_player :: proc(b: ^Build, bundle, stage, exe: string) -> bool {
	prepare := make([dynamic]string,0,5)
	append(&prepare,"node","tools/verify/wasm/prepare.mjs","--player",fmt.aprintf("--bundle=%s",bundle))
	if !player_firmware(b,b.project,&prepare) { return false }
	if !run(b.root,prepare[:]) || !run(b.root,[]string{"node","tools/verify/dawn/prepare.mjs"}) { return false }
	if !run(b.root,[]string{"node","core/network/socket/prepare.mjs"}) ||
       !run(b.root,[]string{"node","core/network/quic/prepare.mjs"}) { return false }
	mkdir(stage)
    if !run(b.root,[]string{"node","hosts/native/computer/catalog.ts",bundle,stage}) { return false }
	if b.system == "windows" {
		sdk := env("WindowsSdkVerBinPath","")
		if sdk == "" {
			fmt.eprintln("Build from an x64 Visual Studio Developer shell with the Windows SDK")
			return false
		}
		for file in ([2]string{"dxcompiler.dll","dxil.dll"}) {
			check(os.copy_file(path(stage,file),path(sdk,"x64",file)),file)
		}
		check(os.copy_file(path(stage,"wasmedge.dll"),path(b.root,"target/migration/wasm/bin/wasmedge.dll")),"WasmEdge")
		check(os.copy_file(path(stage,"SDL3.dll"),path(env("COMPUTER_SDL_DIR",path(ODIN_ROOT,"vendor/sdl3")),"SDL3.dll")),"SDL3")
	} else if b.system == "linux" {
		check(os.copy_file(path(stage,"libwasmedge.so.0"),path(b.root,"target/migration/wasm/lib64/libwasmedge.so.0")),"WasmEdge")
	}
	if !run(b.root,[]string{"node","hosts/native/play/build.mjs","--player",b.work,path(stage,exe),fmt.aprintf("--bundle=%s",bundle)}) { return false }
	return true
}
