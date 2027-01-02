package assets
import "core:strconv"
import "core:strings"

Application :: struct {
	index, count, category, width, height, flags: u32,
	title, id: string,
}
Description :: struct { info: Application, inputs: string, payload: u32 }
AUDIO :: 1
KEYS :: 8
CONTAIN :: 64
THEME :: 128
// These are display hints only. Requesting a system category, nested
// execution or a foreign label never gives a child extra authority.
describe_application :: proc(cart: []byte) -> (app: Description, why: string) {
	m, reason := scan(cart,.Compile)
	if reason != "" { return {},reason }
	if m.data_at == 0 { return {},"application missing cartridge pack" }
	entries, issue := mount(cart[m.data_at:])
	if issue != "" { return {},issue }
	defer delete(entries)
	for file in entries {
		if file.path != "info/meta.fgs1" { continue }
		meta, err := read_meta(file.data)
		if err != "" { return {},err }
		defer delete(meta.props)
		if meta.code != digest(cart[:m.code_end]) { return {},"wrong application metadata" }
		return describe_properties(meta.props)
	}
	return {},"application metadata not found"
}

// Inspection can use authored port declarations without building a cartridge.
// Only describe_application verifies a packed module against its metadata.
describe_properties :: proc(props:[]Property) -> (app:Description, why:string) {
	layout, sends: strings.Builder
	defer strings.builder_destroy(&sends)
	defer if why!="" { strings.builder_destroy(&layout) }
	Socket_Name :: struct { name:string, output:bool }
	names:=make(map[Socket_Name]bool)
	defer delete(names)
	payload: u32
	info := Application{category=4,width=480,height=320}
	for prop in props {
		switch prop.key {
		case "id": info.id = prop.value
		case "title": info.title = prop.value
		case "default_w", "default_h":
			value, ok := strconv.parse_uint(prop.value,10)
			if !ok || value < 64 || value > 16384 { return {},"invalid application size" }
			if prop.key == "default_w" { info.width = u32(value) } else { info.height = u32(value) }
		case "category":
			switch prop.value {
			case "hardware", "workbench", "dsp": info.category = 3
			}
		case "flags":
			flags := prop.value
			for part in strings.split_iterator(&flags,",") {
				flag := strings.trim_space(part)
				switch strings.trim_space(flag) {
				case "controls": info.flags |= 1 << 23
				case "parkable": info.flags |= 1 << 24
				case "movable": info.flags |= 16
				case "audio_out": info.flags |= 1 << 19
				case "audio_sink": info.flags |= 1 << 20
				case "midi_in": info.flags |= 1 << 21
				case "audio": info.flags |= AUDIO
				case "keys": info.flags |= KEYS
				case "contain": info.flags |= CONTAIN
				case "theme": info.flags |= THEME
				case "bento_out": info.flags |= 1 << 22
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
						send := tag=="send" || tag=="clock_out" || tag=="notes_out" || tag=="registers_out" || tag=="events_out"
						if name=="" || (!send && tag!="clock" && tag!="notes" && tag!="registers" && tag!="events" && tag!="bento" && tag!="audio" && tag!="image" && tag!="material" && tag!="mask" && tag!="probe") { return {},"invalid input" }
						key := Socket_Name{name,send}
						if names[key] { return {},"duplicate input" }
						for ch in name {
							if !(ch>='a' && ch<='z' || ch>='A' && ch<='Z' || ch>='0' && ch<='9' || ch=='_' || ch=='-') { return {},"invalid input name" }
						}
						names[key]=true
						if send {
							info.flags |= 1<<19
							strings.write_byte(&sends, ';' if strings.builder_len(sends)==0 else ',')
							strings.write_string(&sends,"audio:" if tag=="send" else "clock:" if tag=="clock_out" else "events:" if tag=="events_out" else "registers:" if tag=="registers_out" else "notes:")
							strings.write_string(&sends,name)
							continue
						}
						if strings.builder_len(layout)>0 { strings.write_byte(&layout,',') }
						strings.write_string(&layout,flag)
					}
				}
			}
		}
	}
	if !valid_id(info.id) || len(info.id)>16 || len(info.title)>32 { return {},"invalid catalog entry" }
	if info.title == "" { info.title = info.id }
	strings.write_string(&layout,strings.to_string(sends))
	return {info,strings.to_string(layout),payload},""
}
