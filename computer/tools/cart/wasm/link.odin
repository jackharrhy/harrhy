package wasm

import "core:fmt"
import "core:os"

clang :: proc() -> string {
	llvm :: "/opt/homebrew/opt/llvm/bin/clang"
	return env("CLANG",llvm if ODIN_OS == .Darwin && os.is_file(llvm) else "clang")
}

linker :: proc() -> string {
	return env("COMPUTER_LLD",env("WASM_LD","wasm-ld"))
}

Link :: struct {
	linker, output, imports: string,
	objects, exports: []string,
	initial, maximum, stack: u32,
	strip: bool,
}

link :: proc(work: string, spec: Link) -> string {
	args: [dynamic]string
	append(&args,spec.linker)
	name := os.base(spec.linker)
	if name == "lld" || name == "lld.exe" { append(&args,"-flavor","wasm") }
	append(&args,"--no-entry","--gc-sections","--export-memory","--export-if-defined=fe_cart_pick","--export-if-defined=fe_cart_parameter")
	if spec.strip { append(&args,"--strip-all") }
	if spec.stack != 0 { append(&args,"--stack-first","-z",fmt.aprintf("stack-size=%d",spec.stack)) }
	if spec.initial != 0 { append(&args,fmt.aprintf("--initial-memory=%d",spec.initial)) }
	if spec.maximum != 0 { append(&args,fmt.aprintf("--max-memory=%d",spec.maximum)) }
	if spec.imports != "" { append(&args,fmt.aprintf("--allow-undefined-file=%s",spec.imports)) }
	for symbol in spec.exports { append(&args,fmt.aprintf("--export=%s",symbol)) }
	append(&args,"-o",spec.output)
	append(&args,..spec.objects)
	return run(work,args[:])
}
