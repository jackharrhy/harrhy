package main

import "core:fmt"
import "core:os"
import "core:strings"

vendor :: proc(b: ^Build) -> string {
	return fmt.aprintf("-collection:vendor=%s/vendor", b.work)
}

archive_name :: proc(b: ^Build, name: string) -> string {
	if b.system == "windows" { return fmt.aprintf("%s.lib", name) }
	return fmt.aprintf("lib%s.a", name)
}

// Always start from an empty archive, even when the output directory survives
// a compiler upgrade or removal of a source file.
archive :: proc(b: ^Build, name: string, objects: []string) -> bool {
	file := archive_name(b, name)
	args := make([dynamic]string, 0, len(objects)+3)
	append(&args, b.ar, "rcs", file)
	append(&args, ..objects)
	if !run(b.work, args[:]) { return false }
	check(os.rename(path(b.work, file), path(b.out, file)), file)
	return true
}

object :: proc(b: ^Build, name, pkg: string, flags: ..string) -> bool {
	out := fmt.aprintf("%s/%s.o", b.work, name)
	args: [dynamic]string
	append(&args, b.odin, "build", pkg, "-build-mode:obj", "-no-entry-point",
	       "-reloc-mode:pic", "-o:speed", fmt.aprintf("-out:%s", out))
	if b.triple != "" { append(&args, fmt.aprintf("-target:%s_%s", b.system, b.arch)) }
	append(&args, ..flags)
	return run(b.root, args[:]) && archive(b, name, []string{out})
}

compile :: proc(b: ^Build, name: string, sources, options: []string) -> bool {
	dir := path(b.work, name)
	mkdir(dir)
	args: [dynamic]string
	append(&args, b.cc, "-c", "-ffp-contract=off")
	if b.triple != "" { append(&args, fmt.aprintf("--target=%s", b.triple)) }
	if b.system == "windows" {
		append(&args, "-fms-runtime-lib=dll")
	} else {
		append(&args, "-fPIC")
	}
	append(&args, ..options)
	append(&args, ..sources)
	if !run(dir, args[:]) { return false }
	objects: [dynamic]string
	for f in files(dir) {
		if strings.has_suffix(f.name, ".o") || strings.has_suffix(f.name, ".obj") {
			append(&objects, path(dir, f.name))
		}
	}
	if len(objects) != len(sources) {
		fmt.eprintln(name, "expected one object per input", len(sources), len(objects))
		return false
	}
	return archive(b, name, objects[:])
}

core :: proc(b: ^Build) -> bool {
	units := [?]string{"fb_kv3.c", "fb_std.c", "fb_color.c", "fb_theme.c", "fe_marshal.c",
	                   "fb_vec.c", "fb_diag.c", "fb_part.c", "fb_tex.c"}
	src: [len(units)]string
	for file, i in units { src[i] = path(b.root, "sdk", file) }
	flags: [dynamic]string
	append(&flags, "-O3", fmt.aprintf("-I%s/sdk", b.root))
	if b.system != "windows" {
		append(&flags, "-std=c89", "-pedantic", "-Wall", "-Wextra", "-Werror", "-Wcast-align")
	}
	return compile(b, "computer_core_c89", src[:], flags[:])
}

shaders :: proc(b: ^Build) -> bool {
	root := path(b.root, "core/shaders/bento")
	src: [dynamic]string
	flags: [dynamic]string
	append(&flags, "-std=c11", "-O2", "-DNDEBUG", "-ffunction-sections", "-fdata-sections",
	       "-Wall", "-Wextra", "-pedantic", "-Werror")
	if b.system == "windows" { append(&flags, "-Wno-language-extension-token") }
	for part in ([2]string{"shokado", "bento"}) {
		dir := path(root, "vendor/shokado/src/lib", part)
		append(&flags, fmt.aprintf("-I%s", dir))
		for f in files(dir) {
			if f.type == .Regular && strings.has_suffix(f.name, ".c") { append(&src, path(dir, f.name)) }
		}
	}
	append(&src, path(root,"c/computer_shader.c"), path(root,"c/skd_gen_wgsl.c"))
	return compile(b, "computer_shader", src[:], flags[:])
}

// Vendor bindings refer to platform-specific relative library paths. Stage
// only the bindings we use and compile their matching sources locally.
codec :: proc(b: ^Build, pkg, lib: string, bindings: []string, source: string, flags: []string) -> bool {
	if !compile(b, lib, []string{source}, flags) { return false }
	src := path(ODIN_ROOT, "vendor", pkg)
	dst := path(b.work, "vendor", pkg)
	mkdir(dst)
	for file in bindings {
		to := path(dst, file)
		mkdir(os.dir(to))
		check(os.copy_file(to, path(src, file)), to)
	}
	dir := path(dst, "lib")
	if b.system == "darwin" { dir = path(dir, "darwin") }
	mkdir(dir)
	file := fmt.aprintf("%s.%s", lib, "lib" if b.system == "windows" else "a")
	check(os.copy_file(path(dir,file), path(b.out,archive_name(b,lib))), file)
	return true
}

image :: proc(b: ^Build) -> bool {
	return codec(b, "stb", "stb_image", []string{"image/stb_image.odin"},
	             path(ODIN_ROOT,"vendor/stb/src/stb_image.c"),
	             []string{"-O3", "-DSTBI_ONLY_PNG", "-DSTBI_NO_STDIO", "-DSTBI_NO_LINEAR"})
}

audio :: proc(b: ^Build) -> bool {
	dir := path(ODIN_ROOT, "vendor/miniaudio")
	bindings: [dynamic]string
	for f in files(dir) {
		if f.type == .Regular && strings.has_suffix(f.name, ".odin") { append(&bindings, f.name) }
	}
	unit := path(b.work, "flac.c")
	check(os.write_entire_file(unit, "#define MINIAUDIO_IMPLEMENTATION\n#include \"miniaudio.h\"\n"), unit)
	return codec(b, "miniaudio", "miniaudio", bindings[:], unit,
	             []string{"-O3", fmt.aprintf("-I%s/src", dir), "-DMA_NO_DEVICE_IO", "-DMA_NO_ENGINE",
	                      "-DMA_NO_RESOURCE_MANAGER", "-DMA_NO_NODE_GRAPH", "-DMA_NO_GENERATION",
	                      "-DMA_NO_ENCODING", "-DMA_NO_MP3", "-DMA_NO_WAV"})
}

geometry :: proc(b: ^Build) -> bool {
	cache := path(b.root, "target", "geometry", fmt.aprintf("%s-%s", b.system, b.arch))
	args: [dynamic]string
	append(&args,"cmake")
	// CMake otherwise chooses the newest installed VS even if Odin links
	// against an older developer shell's C++ runtime.
	when ODIN_OS == .Windows {
		if b.triple == "" && env("VCToolsInstallDir","") != "" && env("CMAKE_GENERATOR","") == "" {
			cache = fmt.aprintf("%s-msvc-%s",cache,env("VCToolsVersion","current"))
			append(&args,"-G","NMake Makefiles","-DCMAKE_CXX_COMPILER=cl")
		}
	}
	append(&args, "-S", "tools/build/geometry", "-B", cache, "-DCMAKE_BUILD_TYPE=Release")
	if b.triple != "" {
		toolchain := env("CMAKE_TOOLCHAIN_FILE", "")
		if toolchain != "" { append(&args, fmt.aprintf("-DCMAKE_TOOLCHAIN_FILE=%s", toolchain)) }
		else if b.system == "darwin" {
			append(&args, fmt.aprintf("-DCMAKE_OSX_ARCHITECTURES=%s", "x86_64" if b.arch == "amd64" else b.arch))
		} else {
			fmt.eprintln("Cross-compiling geometry requires CMAKE_TOOLCHAIN_FILE for", b.triple)
			return false
		}
	}
	if !run(b.root, args[:]) || !run(b.root, []string{"cmake", "--build", cache, "--config", "Release", "--parallel", "4"}) { return false }
	file := archive_name(b,"computer_geometry")
	check(os.copy_file(path(b.out,file),path(cache,file)),file)
	return true
}

janet :: proc(b: ^Build) -> bool {
	source := path(b.root, "core/janet/vendor/fbag_shim.c")
	return compile(b, "computer_janet_c", []string{source}, []string{"-std=c99", "-O3", "-w"})
}
