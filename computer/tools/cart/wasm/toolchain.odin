// Shared compiler and linker for zero-import firmware and FE programs.
package wasm

import "core:fmt"
import "core:os"
import "core:strings"

env :: proc(key, fallback: string) -> string {
	value := os.get_env(key,context.allocator)
	return value if value != "" else fallback
}

run :: proc(dir: string, args: []string) -> string {
	state,out,diagnostics,err := os.process_exec({working_dir=dir, command=args},context.allocator)
    defer delete(out)
    defer delete(diagnostics)
    if err != nil { return fmt.aprintf("cannot run %s: %v",args[0],err) }
    if !state.success || state.exit_code != 0 {
        return fmt.aprintf("%s exited %d\n%s\n%s\ncommand failed: %v",args[0],state.exit_code,
            strings.trim_space(string(diagnostics)),strings.trim_space(string(out)),args)
    }
    return ""
}

Build :: struct {
	root, work, clang: string,
	objects: [dynamic]string,
}
Dialect :: enum { SDK, Libc, Box, C11 }
join :: proc(paths: ..string) -> string { return strings.join(paths,"/") }

unit :: proc(b: ^Build, file: string, dialect := Dialect.SDK, flags: ..string) -> string {
	src := join(b.root,file)
	if strings.has_prefix(file,"cart/") { src = join(b.work,file) }
	obj := fmt.aprintf("unit-%d.o",len(b.objects))
	args: [dynamic]string
	append(&args,b.clang,"--target=wasm32-unknown-unknown","-ffreestanding","-ffp-contract=off","-fno-math-errno",
	       "-mbulk-memory","-mno-simd128","-ffunction-sections","-fdata-sections","-O2","-I",join(b.root,"sdk"))
	switch dialect {
	case .C11:
		append(&args,"-std=c11","-nostdlib","-fno-builtin","-Wall","-Werror")
	case .SDK,.Libc:
		append(&args,"-fno-builtin","-nostdlib","-pedantic","-Wall","-Wextra","-Werror")
		if dialect == .SDK { append(&args,"-std=c89","-Wcast-align","-nostdinc") }
		else { append(&args,"-std=c99","-I",join(b.root,"sdk/libc/include")) }
	case .Box:
		append(&args,"-fno-stack-protector","-std=c17","-DNDEBUG","-DBOX3D_DISABLE_SIMD","-DB3_MAX_WORLDS=1",
		       "-U__SIZEOF_INT128__","-I",join(b.root,"sdk/libc/include"),"-I",join(b.root,"sdk/box3d/include"))
	}
	append(&args,..flags)
	append(&args,fmt.aprintf("-ffile-prefix-map=%s=.",b.root),fmt.aprintf("-ffile-prefix-map=%s=.",b.work),"-c",src,"-o",obj)
	if err := run(b.work,args[:]); err != "" { return err }
	append(&b.objects,obj)
	return ""
}

