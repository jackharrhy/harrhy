#+build !wasm32
package bento

import "core:crypto/sha2"
import "core:encoding/hex"
import "core:fmt"
import "core:os"
import "core:slice"
import "core:strings"
import "core:unicode/utf8"

Artifact :: struct { name, data: string }

record :: proc(a: Artifact) -> string {
	ctx: sha2.Context_256
	digest: [32]byte
	sha2.init_256(&ctx)
	sha2.update(&ctx, transmute([]byte)a.data)
	sha2.final(&ctx, digest[:])
	return fmt.aprintf("        {{ file = \"%s\" sha256 = \"%s\" }}", a.name, string(hex.encode(digest[:])))
}

layout :: proc(p: Program) -> (string, string) {
	Row :: struct { key: u64, text: string }
	rows: [dynamic]Row
	cursor: uint
	for {
		buf: [256]byte
		f: [5]u32
		status := fb_binding(p, &cursor, raw_data(&buf), len(buf), raw_data(&f))
		if status == 0 { break }
		if status != 1 { return "", "Invalid binding name or slot" }
		name := string(cstring(raw_data(&buf)))
		set, binding, uniform, element, register := f[0], f[1], f[2], f[3], f[4]
		kind := ""
		switch {
		case set == 0 && uniform != 0: kind = "uniform"
		case set == 0 && element != 0: kind = "storage_read"
		case set == 1: kind = "texture"
		case set == 2: kind = "sampler"
		case: return "", fmt.aprintf("Unexpected resource %s", name)
		}
		stride := name == "curves" ? element*3 : element
		text := fmt.aprintf(`            {{ name = "%s" kind = "%s" set = %d binding = %d register = %d uniform_size = %d element_stride = %d stride = %d }}`,
			name, kind, set, binding, register, uniform, element, stride)
		append(&rows, Row{u64(set)<<32 | u64(binding), text})
	}
	slice.sort_by(rows[:], proc(a, b: Row) -> bool { return a.key < b.key })
	lines := make([]string, len(rows))
	for row, i in rows { lines[i] = row.text }
	return strings.join(lines, ",\n"), ""
}

Suite :: struct {
	files: [dynamic]Artifact,
	pipelines: [dynamic]string,
	web: strings.Builder,
}

pipeline :: proc(s: ^Suite, seed: ^Seed, name, source, library: string, entries: []string) -> string {
	p, err := open(seed, source, library)
	if err != "" { return err }
	defer close(p)
	bindings, failure := layout(p)
	if failure != "" { return failure }
	header := fmt.aprintf("    %s = {{\n        entries = [\"%s\"]\n        bindings = [\n%s\n        ]\n    }}",
		name, strings.join(entries, "\", \""), bindings)
	append(&s.pipelines, header)
	web, problem := emit(p, "", "wgsl")
	if problem != "" { return problem }
	strings.write_string(&s.web, web)
	Backend :: struct { target: cstring, ext: string }
	backends := [?]Backend{{"spirv", "spv"}, {"air", "metallib"}, {"dxil", "dxil"}}
	for entry in entries {
		fn := strings.clone_to_cstring(entry)
		for b in backends {
			data, msg := emit(p, fn, b.target)
			if msg != "" { return msg }
			append(&s.files, Artifact{fmt.aprintf("%s.%s", entry, b.ext), data})
		}
	}
	return ""
}

generate :: proc(seed: ^Seed, dir: string) -> ([]Artifact, string) {
	names := [?]string{"slug_math.bento", "oklab.bento", "slug.bento", "fe_host.bento",
		"shadow_host.bento", "shadow_effect.bento", "layers.bento",
		"link.bento", "clip.bento", "indirect.bento", "mipmap.bento", "optics.bento", "probe.bento", "tiles.bento", "normal.bento"}
	src: [len(names)]string
	records: [len(names)]string
	for name, i in names {
		path := fmt.aprintf("%s/%s", dir, name)
		data, err := os.read_entire_file(path, context.allocator)
		if err != nil || !utf8.valid_string(string(data)) { return nil, fmt.aprintf("Cannot read shader %s", path) }
		src[i] = string(data)
		if name == "layers.bento" {
			common, issue := os.read_entire_file(fmt.aprintf("%s/surface.bento",dir),context.allocator)
			if issue != nil || !utf8.valid_string(string(common)) { return nil, "cannot read surface.bento" }
			finish, field_err := os.read_entire_file(fmt.aprintf("%s/finish.bento",dir),context.allocator)
			if field_err != nil { return nil,"cannot read finish.bento" }
			coat, read_err := os.read_entire_file(fmt.aprintf("%s/coat.bento",dir),context.allocator)
			if read_err != nil { return nil,"cannot read coat.bento" }
			src[i] = strings.concatenate({src[i],"\n",string(common),"\n",string(finish),"\n",string(coat)})
		}
		records[i] = record({name, src[i]})
	}
	math, lab, slug, host, material, effect, layers := src[0], src[1], src[2], src[3], src[4], src[5], src[6]
	check, err := open(seed, lab)
	if err != "" { return nil, err }
	close(check)
	shadow, link_error := open(seed, material, effect, .Material)
	if link_error != "" { return nil, link_error }
	input := [4]f32{0.5, 0.5, 0.5, 0.971}
	output: [4]f32
	count := fb_eval(shadow, "shadow::shadow", raw_data(&input), 4, raw_data(&output))
	close(shadow)
	if count != 4 || output != ([4]f32{0.055, 0.071, 0.108, 0.971}) {
		return nil, "Shader Lab hook golden mismatch"
	}
	s: Suite
	if why := pipeline(&s, seed, "slug", slug, math, []string{"slugVS", "slugFS"}); why != "" { return nil, why }
	if why := pipeline(&s, seed, "fe_host", host, lab,
		[]string{"indexedVS", "indexedFS", "rgbaVS", "rgbaFS", "mesh3dVS", "mesh3dFS"}); why != "" { return nil, why }

	normal := src[len(src)-1]
	surface, compile_error := open(seed, fmt.aprintf("%s\n%s", layers, normal), math, .Host_Layers)
	if compile_error != "" { return nil, compile_error }
	defer close(surface)
	raster, failure := emit(surface, "", "host_layers")
	if failure != "" { return nil, failure }
	strings.write_string(&s.web, "\n")
	strings.write_string(&s.web, raster)
	append(&s.files, Artifact{"surfaces.wgsl", strings.to_string(s.web)})
	if issue := link_modules(&s,seed,fmt.aprintf("%s\nexport %s", src[7], normal)); issue != "" { return nil, issue }
	for name,i in names[8:len(names)-1] {
		pass, pass_error := open(seed,src[i+8],"",.Host_Pass)
		if pass_error != "" { return nil, fmt.aprintf("%s: %s",name,pass_error) }
		data, why := emit(pass,"","host_pass")
		close(pass)
		if why != "" { return nil, fmt.aprintf("%s: %s",name,why) }
		append(&s.files,Artifact{fmt.aprintf("%s.wgsl",strings.trim_suffix(name,".bento")),data})
	}
	slice.sort_by(s.files[:], proc(a, b: Artifact) -> bool { return a.name < b.name })
	artifacts := make([]string, len(s.files))
	for a, i in s.files { artifacts[i] = record(a) }
	manifest := fmt.aprintf(`{{
    shokado = "6eceee0"
    opt = "SKD_OPT_ALL & ~SKD_OPT_IFCONV"
    opt_flags = %d
    spirv = "1.3"
    vulkan = "1.1"
    spirv_entry_name = "main"
    air = "macos14"
%s
    raster1 = {{ source = "layers.bento" entries = ["mesh1VS","mesh1FS","projectVS","mesh1ProjectedFS"] target = "wgsl" }}
    sources = [
%s
    ]
    artifacts = [
%s
    ]
}}
`, fb_flags(), strings.join(s.pipelines[:], "\n"), strings.join(records[:], ",\n"), strings.join(artifacts, ",\n"))
	append(&s.files, Artifact{"manifest.kv3", manifest})
	return s.files[:], ""
}
