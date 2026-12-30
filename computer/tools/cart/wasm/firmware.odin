package wasm

import "core:fmt"
import "core:os"
import "../../../core/assets"

Recipe :: struct {
	name: string,
	stack: u32,
	sources, exports: []string,
}

@(private)
module :: proc(root, work, cc, ld: string, recipe: Recipe) -> string {
	b := Build{root=root,work=work,clang=cc}
	if recipe.name == "host_validator.wasm" {
        args := []string{env("COMPUTER_ODIN","odin"),"build",join(root,"core/validator/firmware"),
            "-no-entry-point","-source-code-locations:filename","-o:speed","-disable-init-fini",
            "-disable-non-constant-globals","-target:freestanding_wasm32","-target-features:bulk-memory",
            "-build-mode:obj","-out:validator.o"}
        if err := run(work,args); err != "" { return err }
        append(&b.objects,"validator.o")
    }
    for src in recipe.sources {
		if err := unit(&b,src); err != "" { return err }
	}
	if err := link(work,{
		linker=ld,output=recipe.name,objects=b.objects[:],
		stack=recipe.stack,exports=recipe.exports,strip=true,
	}); err != "" { return err }
	image, err := os.read_entire_file(join(work,recipe.name),context.allocator)
	if err != nil { return fmt.aprintf("missing %s",recipe.name) }
	m, issue := assets.scan(image,.Compile)
	if issue != "" { return issue }
	if m.imports != 0 || m.initial > max(u32)/65536 || m.max_present && m.maximum > max(u32)/65536 {
		return fmt.aprintf("%s violates the zero-import firmware profile",recipe.name)
	}
	return ""
}

// Compile both modules privately before publishing either. Each program's
// stack is its own linker layout, independent of the guest memory offer.
firmware :: proc(root, dest, cc, ld: string) -> string {
	if issue := os.make_directory_all(dest); issue != nil && issue != .Exist { return "cannot create firmware output" }
	out, err := os.get_absolute_path(dest,context.allocator)
	if err != nil { return "invalid firmware output" }
	work, e := os.make_directory_temp(out,".firmware-",context.allocator)
	if e != nil { return "cannot create private firmware directory" }
	defer os.remove_all(work)
	recipes := [?]Recipe{
		{"host_bios.wasm",65536,{"hosts/web/host_bios.c","sdk/fb_boot_info.c","sdk/fe_posix.c"},nil},
		{"host_validator.wasm",131072,{
			"sdk/fe_posix.c","sdk/fe_marshal.c","sdk/fb_bom.c",
			"sdk/fb_vec.c","sdk/fb_color.c","sdk/fb_theme.c",
		},{"fb_vec_paper_rgba8","fb_vec_pen_rgba8"}},
	}
	for r in recipes {
		if why := module(root,work,cc,ld,r); why != "" { return why }
	}
	shader :: "surfaces.wgsl"
	src := join(root,"core/shaders/gen",shader)
	if os.is_file(src) {
		data, failure := os.read_entire_file(src,context.allocator)
		if failure != nil || os.write_entire_file(join(work,shader),data) != nil ||
		   os.rename(join(work,shader),join(out,shader)) != nil { return "cannot publish web shader" }
	}
	for r in recipes {
		if os.rename(join(work,r.name),join(out,r.name)) != nil { return fmt.aprintf("cannot publish %s",r.name) }
	}
	return ""
}
