package player
import "core:strconv"
import "core:strings"
import a "../../../../core/assets"
import w "../../../../core/wasm"
AUDIO :: 1
KEYS :: 8
CONTAIN :: 64
THEME :: 128
// These are display hints only. Requesting a system category, nested
// execution or a foreign label never gives a child extra authority.
application :: proc(image: Image) -> (app: App, why: string) {
	m, reason := a.scan(image.cart,.Compile)
	if reason != "" { return {},reason }
	if m.data_at == 0 { return {},"application missing cartridge pack" }
	entries, issue := a.mount(image.cart[m.data_at:])
	if issue != "" { return {},issue }
	defer delete(entries)
	for file in entries {
		if file.path != "info/meta.fgs1" { continue }
		meta, err := a.read_meta(file.data)
		if err != "" { return {},err }
		defer delete(meta.props)
		if meta.code != a.digest(image.cart[:m.code_end]) { return {},"wrong application metadata" }
		layout: strings.Builder
		defer if why!="" { strings.builder_destroy(&layout) }
		names:=make(map[string]bool)
		defer delete(names)
		payload: u32
		info := w.Application{category=4,width=480,height=320}
		for prop in meta.props {
			switch prop.key {
			case "id": info.id = prop.value
			case "title": info.title = prop.value
			case "default_w", "default_h":
				value, ok := strconv.parse_uint(prop.value,10)
				if !ok || value < 64 || value > 16384 { return {},"invalid application size" }
				if prop.key == "default_w" { info.width = u32(value) } else { info.height = u32(value) }
			case "category":
				switch prop.value {
				case "raylib": info.category = 1
				case "sfml": info.category = 2
				case "hardware", "workbench", "dsp": info.category = 3
				}
			case "flags":
				flags := prop.value
				for part in strings.split_iterator(&flags,",") {
					flag := strings.trim_space(part)
					switch strings.trim_space(flag) {
					case "audio": info.flags |= AUDIO
					case "keys": info.flags |= KEYS
					case "contain": info.flags |= CONTAIN
					case "theme": info.flags |= THEME
					case "image_out": info.flags |= 1 << 8
					case "mask_out": info.flags |= 1 << 9
					case:
						tag,sep,name:=strings.partition(flag,":")
						if sep=="" { continue }
						if tag=="material_out" {
							id,ok:=strconv.parse_uint(name,10)
							if !ok || id==0 || id>uint(max(u32)) || payload!=0 { return {},"invalid material output" }
							payload=u32(id)
							info.flags|=1<<18
						} else {
							if name=="" || (tag!="audio" && tag!="image" && tag!="material" && tag!="mask" && tag!="probe") { return {},"invalid input" }
							if names[name] { return {},"duplicate input" }
							for ch in name {
								if !(ch>='a' && ch<='z' || ch>='A' && ch<='Z' || ch>='0' && ch<='9' || ch=='_' || ch=='-') { return {},"invalid input name" }
							}
							names[name]=true
							if len(names)>1 { strings.write_byte(&layout,',') }
							strings.write_string(&layout,flag)
						}
					}
				}
			}
		}
		if !a.valid_id(info.id) || len(info.id)>16 || len(info.title)>32 { return {},"invalid catalog entry" }
		if info.title == "" { info.title = info.id }
		return {info,image,strings.to_string(layout),payload},""
	}
	return {},"application metadata not found"
}
