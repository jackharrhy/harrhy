// Run from the repository root. All intermediates belong to this invocation.
package main

import "core:fmt"
import "core:mem/virtual"
import "core:os"
import "core:slice"
import "core:strings"
import "../../hosts/web"
import "../../engine/project/games"
import "../../core/kv3"
import "../cart/wasm"

Build :: struct {
	root, out, work, project: string,
	odin, cc, ar: string,
	system, arch, triple: string,
}

env :: proc(key, fallback: string) -> string {
	value := os.get_env(key, context.allocator)
	return value if value != "" else fallback
}

path :: proc(parts: ..string) -> string {
	return strings.join(parts, "/")
}

check :: proc(err: os.Error, name: string) {
	if err != nil { fmt.eprintln(name, err); os.exit(1) }
}

mkdir :: proc(name: string) {
	if err := os.make_directory_all(name); err != .Exist { check(err, name) }
}

read :: proc(name: string) -> []byte {
	data, err := os.read_entire_file(name, context.allocator)
	check(err, name)
	return data
}

files :: proc(dir: string) -> []os.File_Info {
	items, err := os.read_directory_by_path(dir, -1, context.allocator)
	check(err, dir)
	slice.sort_by(items, proc(a, b: os.File_Info) -> bool { return a.name < b.name })
	return items
}

run :: proc(dir: string, args: []string) -> bool {
	trace := env("COMPUTER_BUILD_TRACE", "") == "1"
	if trace { fmt.eprintln(args) }
	child, err := os.process_start({working_dir = dir, command = args, stdout = os.stdout, stderr = os.stderr})
	check(err, args[0])
	state, issue := os.process_wait(child)
	check(issue, args[0])
	ok := state.success && state.exit_code == 0
	if !ok && !trace { fmt.eprintln("Command failed in", dir, args) }
	return ok
}

target :: proc(b: ^Build, job: string) -> bool {
	switch job {

	case "assemble":
        // The release builder stages only the outputs of its own clean web bake.
        bundle := path(b.work,"play")
        source := path(b.work,"cart")
        check(os.rename(path(b.root,"target/release/play"),bundle),bundle)
        check(os.rename(path(b.root,"target/release/cart"),source),source)
        if !run(b.root,[]string{"node","tools/verify/release.ts",bundle,env("COMPUTER_PLAY_SHA256",""),"--check-stage",source}) { return false }
        return native(b,bundle)
    case "firmware","web","native":
		dest := b.out if job == "firmware" else b.work
		if why := wasm.firmware(b.root,dest,wasm.clang(),wasm.linker()); why != "" { fmt.eprintln(why); return false }
		if job == "firmware" { return true }
		out := path(b.out,"play")
		if job == "native" { out = path(b.work,"play") }
		game, failure := games.read(b.project)
        if failure != "" { fmt.eprintln(failure); return false }
        bake := "bake.exe" if ODIN_OS == .Windows else "bake"
        source := path(b.work,"cart")
        if !run(b.root,[]string{path(b.root,"target/tools",bake),game.root,source,"--wasm"}) { return false }
        catalog,err:=os.read_entire_file(path(source,"workspace.txt"),context.allocator)
        if err!=nil {fmt.eprintln("missing baked workspace catalog");return false}
        id, why := web.publish(b.root,out,game.id,path(source,"target",fmt.aprintf("%s.wasm",game.id)),strings.fields(string(catalog)),dest)
		if why != "" { fmt.eprintln(why); return false }
		if job == "native" { return native(b,out) }
		if env("COMPUTER_KEEP_STAGE","") == "1" {
            check(os.rename(source,path(b.out,"cart")),source)
        }
        fmt.println("Exported",id,"to",out)
		return true
	case "desktop":
		if why := web.desktop(b.root,b.out,os.args[3:]); why!="" { fmt.eprintln(why); return false }
		return true
	case "sdk": pack_sdk(b); return true
	case "abi": return wire_constants(true)
	case "shaders": return shaders(b)
	case "bake","libraries":
		if !wire_constants(false) { return false }
		if !geometry(b) || !janet(b) || !core(b) || !image(b) || !shaders(b) { return false }
		if !compile(b,"computer_program",[]string{path(b.root,"sdk/fe_posix.c"),path(b.root,"sdk/cj.c")},[]string{"-O2"}) { return false }
		if job == "libraries" { return true }
		// The Windows archives use the dynamic MSVC and Universal CRT.
		search := "/NODEFAULTLIB:libucrt.lib /NODEFAULTLIB:libvcruntime.lib /NODEFAULTLIB:libcmt.lib ucrt.lib vcruntime.lib msvcrt.lib msvcprt.lib /LIBPATH:" if b.system == "windows" else "-fuse-ld=/usr/bin/ld -L" if b.system == "darwin" else "-L"
		exe := "bake.exe" if b.system == "windows" else "bake"
		return run(b.root,[]string{b.odin,"build","tools/bake","-define:ODIN_MATH_PURE=true",env("COMPUTER_OPT","-o:speed"),vendor(b),
			fmt.aprintf("-out:%s",path(b.out,exe)),fmt.aprintf("-extra-linker-flags:%s\"%s\"",search,b.out)})
    case "programs":
        compiler := "bake.exe" if b.system == "windows" else "bake"
        desktop := len(os.args)==4 && os.args[3]=="--desktop"
        STANDARD :: "stitch\n"+web.CATALOG
        DESKTOP :: STANDARD+"\n"+#load("../../carts/desktop.txt",string)
        allowed:=strings.fields(DESKTOP if desktop else STANDARD)
        apps:=os.args[3:] if !desktop && len(os.args)>3 else allowed
        for app in apps {
            if !slice.contains(allowed,app) {fmt.eprintln("unknown application",app);return false}
            if _,err:=os.lstat(path(b.root,"carts",app,"dsp"),context.temp_allocator); err==nil {continue}
            if !run(b.root,[]string{path(b.root,"target/tools",compiler),"--program",path("carts",app),b.work}) { return false }
            dir := b.out if app=="stitch" else path(b.out,"apps")
            mkdir(dir)
            name := fmt.aprintf("%s.wasm",app)
            check(os.rename(path(b.work,"target",name),path(dir,name)),name)
        }
        return true
	}
	fmt.eprintln("Unknown build target", job)
	return false
}

build :: proc() -> bool {
    if len(os.args)==3 && os.args[1]=="catalog" {
        data,fault:=os.read_entire_file(path(os.args[2],"program/game.kv3"),context.allocator)
        if fault!=nil {fmt.eprintln("missing program/game.kv3");return false}
        doc,issue:=kv3.parse(string(data))
        if issue.line!=0 {fmt.eprintln(issue.message);return false}
        ids,_,why:=games.workspace(".",doc)
        if why!="" {fmt.eprintln(why);return false}
        for id in ids {fmt.println(id)}
        return true
    }
	is_game := len(os.args) > 1 && (os.args[1] == "native" || os.args[1] == "web" || os.args[1] == "assemble")
    if (is_game && len(os.args) != 4) || (!is_game && len(os.args) != 3 && !(len(os.args)>3 && (os.args[1]=="desktop" || os.args[1]=="programs"))) {
		fmt.eprintln("usage: odin run tools/build -- sdk|bake|shaders|desktop|programs|firmware|web|native|abi OUTPUT [PROJECT]")
		return false
	}
	if !os.is_dir("sdk/odin") || !os.is_dir("core/assets") || os.args[2] == "" {
		fmt.eprintln("Run from the Computer checkout root with a build directory")
		return false
	}
	root, err := os.get_absolute_path(".", context.allocator)
	check(err, ".")
	mkdir(os.args[2])
	out, issue := os.get_absolute_path(os.args[2], context.allocator)
	check(issue, os.args[2])
	dir, failure := os.make_directory_temp(out, ".build-", context.allocator)
	check(failure, out)
	defer check(os.remove_all(dir), dir)
	b := Build{root = root, out = out, work = dir, odin = env("COMPUTER_ODIN","odin"),
	           system = fmt.aprintf("%s", ODIN_OS), arch = fmt.aprintf("%s", ODIN_ARCH)}
	b.system = strings.to_lower(b.system)
	if is_game { b.project = os.args[3] }
	if os.args[1] == "libraries" || os.args[1] == "assemble" {
        if name := env("COMPUTER_ODIN_TARGET",""); name != "" {
            parts := strings.split(name,"_")
            if len(parts) != 2 {return false}
            system, arch := parts[0], parts[1]
            if system != b.system || arch != b.arch {
                b.triple = env("COMPUTER_TRIPLE","")
                if b.triple == "" {return false}
                b.system, b.arch = system, arch
            }
        }
    }
    b.cc = env("CC", "clang" if b.system == "windows" || b.triple != "" else "cc")
	b.ar = env("AR", "llvm-ar" if b.system == "windows" else "ar")
	return target(&b, os.args[1])
}

main :: proc() {
	arena: virtual.Arena
	defer virtual.arena_destroy(&arena)
	context.allocator = virtual.arena_allocator(&arena)
	if !build() { os.exit(1) }
}
