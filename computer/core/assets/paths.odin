// Portable names for local mounts and transferable packs. No filesystem IO.
package assets

import "core:strings"
import "core:unicode"
import "core:unicode/utf8"

MAX_FILE :: 64<<20
// The FGS1 header encodes total_bytes in one u32.
MAX_SLAB :: 0xffff_ffff

Entry :: struct { path: string, data: []byte, deleted: bool }

@(private)
reserved :: proc(segment: string) -> bool {
	stem := segment
	if dot := strings.index_byte(stem,'.'); dot >= 0 { stem = stem[:dot] }
	if len(stem) < 3 || len(stem) > 7 { return false }
	buf: [7]byte
	for i in 0..<len(stem) {
		c := stem[i]
		buf[i] = c-32 if c >= 'a' && c <= 'z' else c
	}
	name := string(buf[:len(stem)])
	switch name {
	case "CON","NUL","AUX","PRN","CONIN$","CONOUT$": return true
	}
	return len(name) == 4 && (name[:3]=="COM" || name[:3]=="LPT") && name[3]>='0' && name[3]<='9'
}

virtual_path :: proc(path: string) -> string {
	if path == "" { return "path is empty" }
	if len(path) > 256 { return "path exceeds 256 bytes" }
	if !utf8.valid_string(path) { return "path is not UTF-8" }
	if path[0]=='/' || path[0]=='\\' { return "absolute path not allowed" }
	start := 0
	for i in 0..=len(path) {
		if i < len(path) && path[i] != '/' {
			switch path[i] {
			case 0: return "path contains NUL byte"
			case '\\': return "backslash not allowed"
			case ':': return "':' not allowed in relative path"
			}
			continue
		}
		part := path[start:i]
		if part == "" || part[len(part)-1]=='.' || reserved(part) { return "invalid path segment" }
		for ch,j in part {
			if unicode.is_control(ch) || (j==0 || j+utf8.rune_size(ch)==len(part)) && unicode.is_space(ch) {
				return "invalid path segment"
			}
		}
		start = i+1
	}
	return ""
}

@(private)
extension :: proc(path: string) -> string {
	at := strings.last_index_byte(path,'.')
	return path[at:] if at >= 0 else ""
}

relative_path :: proc(path: string) -> string {
	if err := virtual_path(path); err != "" { return err }
	if path != "game.fproj" && !strings.has_prefix(path,"data/") && !strings.has_prefix(path,"schemas/") {
		return "path must start with data/ or schemas/ (or be game.fproj)"
	}
	switch extension(path) {
	case ".fmap",".fmat",".fsfx",".fui",".fdef",".fcfg",".fschema",".ftest",".fhm",".fpart",
	     ".fdevice",".fcart",".fproj",".fnet",".fboard",".frack",".fstd",".fprint",".fplot",
	     ".fdiag",".fvec",".fgs1",".bento",".fnav",".wgsl",".janet",".gdshader",".gdshaderinc",
	     ".png",".ogg",".opus",".wav",".mp3",".glb",".wasm":
		return ""
	}
	return "disallowed file extension"
}

// Check signatures separately from path policy. This never executes a decoder.
signature :: proc(path: string, data: []byte) -> string {
	n := len(data)
	s := string(data)
	if strings.has_prefix(s,"MZ") { return "native binary prohibited" }
	if n >= 4 {
		switch s[:4] {
		case "\x7fELF","\xfe\xed\xfa\xce","\xfe\xed\xfa\xcf","\xce\xfa\xed\xfe","\xcf\xfa\xed\xfe","\xca\xfe\xba\xbe":
			return "native binary prohibited"
		}
	}
	if n > 16<<20 { return "binary asset exceeds 16 MB" }
	switch extension(path) {
	case ".png":
		if !strings.has_prefix(s,"\x89PNG\r\n\x1a\n") { return "invalid PNG magic header" }
	case ".ogg",".opus":
		if !strings.has_prefix(s,"OggS") { return "invalid OGG magic header" }
	case ".fhm":
		if n < 56 || s[:4] != "FHM1" { return "invalid FHM1 magic header" }
	case ".wav":
		if n < 12 || s[:4] != "RIFF" || s[8:12] != "WAVE" { return "invalid WAV RIFF/WAVE header" }
	case ".mp3":
		if n < 4 || !(n >= 10 && s[:3] == "ID3" || data[0]==255 && data[1]&0xe6==0xe2 && data[2]&0xf0!=0xf0) {
			return "invalid MP3 header"
		}
	case ".glb":
		if n < 12 || s[:4] != "glTF" { return "invalid GLB glTF magic header" }
	case ".wasm":
		if n < 8 || s[:4] != "\x00asm" { return "invalid WASM magic header" }
	case ".fplot",".fvec",".fgs1":
		if n < 24 || s[:4] != "FGS1" { return "invalid FGS1 magic header" }
	case ".fnav":
		if !strings.has_prefix(s,"FNAV") { return "invalid FNAV header" }
	case:
		if n > 2<<20 { return "text asset exceeds 2 MB" }
		if !utf8.valid_string(s) || strings.index_byte(s,0) >= 0 { return "text asset is not valid UTF-8" }
	}
	return ""
}
