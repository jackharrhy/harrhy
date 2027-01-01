// Build trusted checkout games from the exact files returned by the baker.
// Only this private directory is passed to the guest package compiler.
package cart

import "core:fmt"
import "core:os"
import "core:strings"
import fe "../../core/abi"
import "../../engine/author"

import "wasm"

join :: wasm.join

@(private)
providers :: proc(b: ^wasm.Build, request: Uses, profile: author.Profile) -> string {
	err := wasm.unit(b,"sdk/fe_wasm_rt.c",.SDK,fmt.aprintf("-DFE_WASM_RX_CAP=%d",fe.MAX_RX_BYTES),
	            "-DFE_WASM_NO_LIBC","-DFE_WASM_GROWABLE",fmt.aprintf("-DFE_WASM_TX_CAP=%d",profile.room.tx))
	if err != "" { return err }
	for src in ([]string{"sdk/fe_posix.c","sdk/fe_marshal.c"}) {
		if issue := wasm.unit(b,src); issue != "" { return issue }
	}
	// Both games use the runtime math intrinsics independently of physics.
	if issue := wasm.unit(b,"sdk/libc/src/fb_math.c",.Libc); issue != "" { return issue }
	if request["guest.box3d"] {
		box,issue := author.sources(join(b.root,"sdk/box3d"),".c")
		if issue != "" { return issue }
		for src in box {
			if failure := wasm.unit(b,join("sdk/box3d",src),.Box); failure != "" { return failure }
		}
		for src in ([]string{"fb_malloc.c","fb_mem.c","fb_string.c","fb_stdio.c"}) {
			flags: [dynamic]string
			if src == "fb_mem.c" { append(&flags,"-DFB_RUNTIME_MEM") }
			if failure := wasm.unit(b,join("sdk/libc/src",src),.Libc,..flags[:]); failure != "" { return failure }
		}
	}
	for src in ([]string{"fb_color.c","fb_kv3.c","fb_theme.c","fb_vec.c"}) {
		if src != "fb_kv3.c" && !request["vector"] && !(src == "fb_color.c" && request["ripple"]) { continue }
		if issue := wasm.unit(b,join("sdk",src)); issue != "" { return issue }
	}
	if request["ripple"] { if issue := wasm.unit(b,"sdk/fb_ripple.c"); issue != "" { return issue } }
	if issue := wasm.unit(b,"sdk/cj.c",.C11); issue != "" {return issue}
	if os.is_file(join(b.work,"cart/main.c")) {
		if issue := wasm.unit(b,"cart/main.c",.C11 if request["guest.cj"] else .SDK); issue != "" {return issue}
	}
	if request["vector"] { return wasm.unit(b,"sdk/odin/vector/bridge.c") }
	return ""
}

compile :: proc(root,work: string, request: Uses, sources: []string, profile: author.Profile) -> ([]byte,string) {
	b := wasm.Build{root=root, work=work, clang=wasm.clang()}
	bom,issue := declaration(request,profile)
	if issue != "" { return nil,issue }
	if err := os.write_entire_file(join(work,"bom.s"),bom); err != nil { return nil,"cannot write FBM1" }
	if err := os.write_entire_file(join(work,"imports"),"fe_sys\n"); err != nil { return nil,"cannot write imports" }
	if err := providers(&b,request,profile); err != "" { return nil,err }
	odin := []string{
		wasm.env("COMPUTER_ODIN","odin"),"build",join(work,"cart"),
		fmt.aprintf("-collection:programs=%s/programs",root),
		fmt.aprintf("-collection:direct=%s",work),
		fmt.aprintf("-collection:shared=%s/shared",root),fmt.aprintf("-collection:engine=%s/engine",root),fmt.aprintf("-collection:computer=%s/sdk/odin",root),
		"-no-entry-point","-source-code-locations:filename","-o:speed","-disable-init-fini","-disable-non-constant-globals",
		"-target:freestanding_wasm32","-target-features:bulk-memory","-build-mode:obj",
		fmt.aprintf("-out:%s/odin.o",work),
	}
	for name in sources {
		if !strings.has_suffix(name,".odin") {continue}
		if err := wasm.run(work,odin); err != "" { return nil,err }
		append(&b.objects,"odin.o")
		break
	}
	for name in sources {
		if !strings.has_suffix(name,".c") { continue }
		if err := wasm.unit(&b,join("cart",name),.C11 if request["guest.cj"] else .SDK); err != "" { return nil,err }
	}
	if err := wasm.run(work,[]string{b.clang,"--target=wasm32-unknown-unknown","-c","bom.s","-o","bom.o"}); err != "" { return nil,err }
    if request["guest.lua"] {
        if issue = wasm.lua(&b); issue != "" { return nil,issue }
    }
	append(&b.objects,"bom.o")
	if err := wasm.link(work,{
		linker=wasm.linker(),output="code.wasm",objects=b.objects[:],
		stack=262144,maximum=max(u32)/65536*65536,imports="imports",strip=wasm.env("COMPUTER_WASM_NAMES","")!="1",
	}); err != "" { return nil,err }
	code,err := os.read_entire_file(join(work,"code.wasm"),context.allocator)
	if err != nil { return nil,"missing linker output" }
	return code,""
}
