package cartridge

import "core:fmt"
import "core:math"
import "core:math/bits"
import "core:strconv"
import "core:strings"
import "../../core/kv3"
import "../texture"

@(private)
png :: proc(b: ^Build, path: string, limit: int) -> (texture.Info,[]byte,string) {
	src := load(b,.Game,path)
	if b.err != "" { return {},nil,b.err }
	info,err := texture.inspect(src.data,limit)
	if err != .None { return {},nil,fmt.aprintf("%s: %v PNG",path,err) }
	data := make([]byte,4*int(info.width)*int(info.height))
	info,err = texture.decode(src.data,data)
	if err != .None { return {},nil,fmt.aprintf("%s: %v PNG",path,err) }
	return info,data,""
}

@(private)
sprite :: proc(b: ^Build, key,path: string, id,limit: int) -> string {
	root,_,tail := strings.partition(path,"/")
	game,_,asset_path := strings.partition(tail,"/")
	if root != "games" || game == "" || asset_path == "" { return fmt.aprintf("invalid sprite path %s",path) }
	for part in strings.split(asset_path,"/") {
		if !valid_name(strings.trim_suffix(part,".png")) { return fmt.aprintf("invalid sprite path %s",path) }
	}
	info,data,err := png(b,asset_path,limit)
	if err != "" { return err }
	if info.channels != 4 { return fmt.aprintf("%s needs RGBA within FE_MAX_TEX_UPLOAD_BYTES",path) }
	file := fmt.aprintf("sprite%d.rgba",id)
	asset(b,file,data)
	fmt.sbprintf(&b.profile,"%s :: \"assets/%s\"\n%s_W :: %d\n%s_H :: %d\n",key,file,key,info.width,key,info.height)
	return ""
}

@(private)
Fields :: struct {
	keys: map[string]bool,
	sprites: int,
}

@(private)
field :: proc(b: ^Build, f: ^Fields, d: kv3.Document, i: int, prefix: string, ui: bool, limit: int) -> string {
	s := strings.to_upper(fmt.aprintf("%s_%s",prefix,d[i].key))
	for c in transmute([]byte)s {
		if !(c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_') {
			return fmt.aprintf("invalid or duplicate tuning key %s",s)
		}
	}
	if s in f.keys { return fmt.aprintf("invalid or duplicate tuning key %s",s) }
	f.keys[s] = true
	out := &b.profile
	node := &d[i]
	if n,ok := kv3.as_number(d,i); ok {
		if math.is_nan(f32(n)) || math.is_inf(f32(n)) { return fmt.aprintf("invalid %s",s) }
		constant(out,s,f32(n))
	} else if ui && node.kind == .Vec2 {
		for axis,j in ([2]string{"X","Y"}) {
			value := node.value.vector[j]
			if value < -32768 || value > 32767 || math.trunc(value) != value {
				return fmt.aprintf("expected integral UI coordinates for %s",s)
			}
			fmt.sbprintf(out,"%s_%s :: %d\n",s,axis,i16(value))
		}
	} else if node.kind == .Color {
		fmt.sbprintf(out,"%s :: [4]f32{{",s)
		for c,k in node.value.vector {
			if math.is_nan(f32(c)) || math.is_inf(f32(c)) { return fmt.aprintf("invalid %s",s) }
			if k > 0 { strings.write_string(out,", ") }
			literal(out,f32(c))
		}
		strings.write_string(out,"}\n")
	} else if path,is_text := kv3.as_string(d,i); is_text {
		if ui && strings.has_prefix(path,"#") {
			if len(path) != 9 { return fmt.aprintf("expected RGBA8 for %s",s) }
			value,valid := strconv.parse_uint(path[1:],16)
			if !valid { return fmt.aprintf("invalid colour %s",s) }
			fmt.sbprintf(out,"%s :: u32(0x%08x)\n",s,bits.byte_swap(u32(value)))
		} else if node.kind == .Asset && node.value.text[1] == "res" && strings.has_suffix(path,".png") {
			if err := sprite(b,s,path,f.sprites,limit); err != "" { return err }
			f.sprites += 1
		}
	}
	return ""
}

// The source order fixes both constant order and sprite IDs.
definitions :: proc(b: ^Build, p: ^Project) -> string {
	f: Fields
	for key,k in ([2]string{"tuning","ui"}) {
		ui := k == 1
		for path in list(p.game,key) {
			id,slash,leaf := strings.partition(path,"/")
			if !valid_name(id) || slash != "" && !valid_name(leaf) { return fmt.aprintf("invalid definition name %s",path) }
			if slash != "" { id = leaf }
			file := fmt.aprintf("data/ui/%s.fui" if ui else "data/defs/%s.fdef",path)
			d := document(b,file)
			if b.err != "" { return b.err }
			if len(d) == 0 || d[0].kind != .Object { return "invalid game definition" }
			for i := 1; i < d[0].next; i = d[i].next {
				prefix := fmt.aprintf("CFG_%s",id)
				start := i
				if d[i].kind == .Object {
					start += 1
					prefix = fmt.aprintf("%s_%s",prefix,d[i].key)
				} else if !ui && d[i].kind != .Color && d[i].kind != .Float && d[i].kind != .Int {
					continue
				}
				for j := start; j < d[i].next; j = d[j].next {
					if err := field(b,&f,d,j,prefix,ui,p.limits.texture); err != "" { return err }
				}
			}
		}
	}
	return ""
}

grades :: proc(b: ^Build, p: ^Project) -> string {
	out := &b.profile
	used: map[string]bool
	s := p.limits.sheets
	limit := min(p.limits.texture,s.file,max(s.upload-64,0))
    panorama := kv3.text(p.game,0,"panorama")
    if panorama != "" {
        if !valid_name(panorama) { return "invalid panorama" }
        info,data,err := png(b,fmt.aprintf("data/skies/%s.png",panorama),limit)
        if err != "" { return err }
        if info.width != info.height*2 || info.channels < 3 { return "expected 2:1 panorama" }
        asset(b,"sky.rgba",data)
        fmt.sbprintf(out,"PANORAMA_W :: %d\n",info.width)
    } else { strings.write_string(out,"PANORAMA_W :: 0\n") }
    strings.write_string(out,"grades := [?]Grade{\n    {\"off\", \"\", 0},\n")
	for id in list(p.game,"luts") {
		if !valid_name(id) || id in used || len(used) >= 255 || id == "off" || id == "none" || id == "map" {
			return fmt.aprintf("invalid colour table entry %s",id)
		}
		used[id] = true
		file := fmt.aprintf("data/luts/%s.png",id)
		info,data,err := png(b,file,limit)
		if err != "" { return err }
		n := info.height
		if n < 4 || u64(n)*u64(n) != u64(info.width) || info.channels < 3 {
			return fmt.aprintf("%s: expected an RGB colour cube strip within the file, frame and texture grants",file)
		}
		for i := 3; i < len(data); i += 4 { data[i] = 255 }
		asset(b,fmt.aprintf("%s.lut",id),data)
		fmt.sbprintf(out,"    {{\"%s\", \"assets/%s.lut\", %d}},\n",id,id,n)
	}
	strings.write_string(out,"}\n")
	return ""
}
