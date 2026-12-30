package valve

import "core:strings"

@(private)
suffix :: proc(s: string, options: []string) -> bool {
	for part in options { if strings.has_suffix(s,part) { return true } }
	return false
}

texture :: proc(path: string) -> string {
	raw,_ := strings.replace_all(strings.trim(strings.trim_space(path),"\""),"\\","/")
	s := strings.to_lower(raw)
	if s == "" || s == "__tb_empty" { return "concrete" }
	if s == "sky" || suffix(s,{"toolsskybox","toolsskybox2d","/sky","toolshint","toolsareaportal","toolsoccluder","toolsblocklight"}) { return "__discard__" }
	if s == "clip" || suffix(s,{"/clip","playerclip","toolsclip","toolsinvisible","toolsnpcclip"}) { return "clip" }
	if s == "trigger" || suffix(s,{"/trigger","toolstrigger"}) { return "trigger" }
	if s == "skip" || suffix(s,{"/skip","toolsskip","nodraw"}) { return "__skip__" }
	stem := s[strings.last_index(s,"/")+1:]
	if stem == "" { return "concrete" }
	buf := make([]byte,len(stem))
	n := 0
	for c in stem {
		valid := 'a' <= c && c <= 'z' || '0' <= c && c <= '9' || c == '-'
		buf[n] = byte(c) if valid else '_'
		n += 1
	}
	if n >= 32 {
		h := u32(2166136261)
		for i in 0..<n { h = (h ~ u32(buf[i])) * 16777619 }
		hex := "0123456789abcdef"
		buf[22] = '_'
		for k in 0..<8 { buf[23+k] = hex[(h >> uint(28 - 4*k)) & 15] }
		return string(buf[:31])
	}
	return string(buf[:n])
}

@(private)
contains :: proc(s: string, options: []string) -> bool {
	for part in options { if strings.contains(s,part) { return true } }
	return false
}

@(private)
ignored :: proc(s: string) -> bool { return s == "__skip__" || s == "__discard__" }

@(private)
tool :: proc(s: string) -> bool { return s == "trigger" || s == "clip" || ignored(s) }

dev_material :: proc(name: string, ramp: bool) -> string {
	if tool(name) { return name }
	s := strings.to_lower(name)
	if ramp {
		return "dev_purple" if contains(s,{"glass","neon","cyber","blue"}) else "dev_orange"
	}
	if contains(s,{"grass","green","moss","finish"}) { return "dev_green" }
	if contains(s,{"glass","neon","blue","unbreakable","hologram"}) { return "dev_purple" }
	if contains(s,{"red","lava","hazard","fail"}) { return "dev_red" }
	if contains(s,{"orange","measure","ramp","surf"}) { return "dev_orange" }
	if contains(s,{"floor","white","light","tile"}) { return "dev_light" }
	return "dev_dark"
}
