package main

import "core:crypto/sha2"
import "core:encoding/hex"
import "core:fmt"
import "core:os"
import "core:strings"
import "../../core/assets"

pins :: proc(b: ^Build) {
	for file in ([3]string{"host_bios.wasm", "host_validator.wasm", "stitch.wasm"}) {
		h: sha2.Context_256
		d: [32]byte
		sha2.init_256(&h)
		sha2.update(&h, read(path("hosts/web", file)))
		sha2.final(&h, d[:])
		dest := fmt.aprintf("%s/%s.sha256", b.out, file)
		check(os.write_entire_file(dest, hex.encode(d[:])), dest)
	}
}

// The compiler exports a closed set of SDK and engine sources. Neither
// game manifests nor symlinks can widen that set.
collect :: proc(dir: string, entries: ^[dynamic]assets.Entry, recursive := true) {
	for item in files(dir) {
		rel := path(dir, item.name)
		if item.type == .Directory {
			if !recursive { continue }
			if dir == "sdk" {
				switch item.name {
				case "efi", "board", "box3d", "libc", "gl", "cores":
				case: continue
				}
			}
			switch item.name {
			case "tests", "build", "tools", "cuse", "resources": continue
			}
			collect(rel, entries)
			continue
		}
		if item.type != .Regular || strings.has_suffix(item.name, "_test.odin") { continue }
		switch rel {
		case "sdk/gl/check.c": continue
		}
		dot := strings.last_index_byte(item.name, '.')
		ext := item.name[dot+1:] if dot >= 0 else ""
		switch ext {
		case "h", "c", "cpp", "hpp", "inl", "inc", "odin":
		case "bento": if !strings.has_prefix(rel, "engine/scene/") { continue }
		case: if !strings.has_suffix(item.name, "LICENSE") { continue }
		}
		append(entries, assets.Entry{path = rel, data = read(rel)})
	}
}

pack_sdk :: proc(b: ^Build) {
	entries: [dynamic]assets.Entry
	collect("sdk", &entries)
	public, watch: strings.Builder
	// vector.add_ui_face loads the shared menu face relative to the SDK.
	for rel in ([2]string{"data/fonts/inter/Inter-Regular.fvec", "data/fonts/inter/OFL.txt"}) {
		append(&entries, assets.Entry{path=rel, data=read(rel)})
		fmt.sbprintf(&watch,"%s\n",rel)
	}
	seen: map[string]bool
	for line in strings.split_lines(string(read("sdk/odin/exports.tsv"))) {
		if line == "" { continue }
		fields := strings.split(line, "\t")
		if len(fields) != 3 || fields[0] != "public" && fields[0] != "private" && fields[0] != "adapter" || fields[1] in seen {
			fmt.eprintln("invalid or duplicate SDK export", line)
			os.exit(1)
		}
		name, dir := fields[1], fields[2]
		seen[name] = true
        if fields[0] == "adapter" {
            if !strings.has_prefix(dir, "carts/") || strings.contains(dir, "..") { os.exit(1) }
            append(&entries, assets.Entry{path=path("adapters",name), data=read(dir)})
            fmt.sbprintf(&watch,"%s\n",dir)
            continue
        }
		if fields[0] == "public" { fmt.sbprintf(&public, "%s\n", name) }
		if dir == "-" { continue }
		prefix, sep, leaf := strings.partition(name, ":")
		base := ""
		switch prefix {
		case "engine": base = "engine"
		case "computer": base = "sdk/odin"
		case "shared": base = "shared"
		case "programs": base = "programs"
		}
		if sep == "" || base == "" || dir != path(base, leaf) || strings.contains(leaf, "..") {
			fmt.eprintln("invalid SDK directory", line)
			os.exit(1)
		}
		first := len(entries)
		collect(dir, &entries, false)
		if len(entries) == first { fmt.eprintln("empty SDK package", dir); os.exit(1) }
		fmt.sbprintf(&watch, "%s\n", dir)
	}
	for item in ([2][2]string{{"odin-public.txt",strings.to_string(public)},{"odin-watch.txt",strings.to_string(watch)}}) {
		dest := path(b.out,item[0])
		check(os.write_entire_file(dest,transmute([]byte)item[1]),dest)
	}
	raw, why := assets.pack(entries[:])
	if why != "" { fmt.eprintln("SDK", why); os.exit(1) }
	file := path(b.out, "sdk.fgs1")
	check(os.write_entire_file(file, raw), file)
	fmt.eprintln("SDK", len(entries), "files", len(raw), "bytes")
}
