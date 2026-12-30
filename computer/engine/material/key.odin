package material

import "core:strings"

normalize :: proc(raw: string) -> string {
	path,_ := strings.replace_all(strings.trim_space(raw),"\\","/")
	path = strings.trim_prefix(path,"res://")
	for strings.has_prefix(path,"./") { path = path[2:] }
	return strings.to_lower(strings.trim_left(path,"/"))
}

key :: proc(path: string) -> string {
	s := path
	if strings.has_prefix(s,"games/") {
        _, sep, rest := strings.partition(s[6:],"/")
        if sep != "" { s = rest }
    }
    s = strings.trim_prefix(s,"engine/")
	for prefix in ([2]string{"data/materials/","materials/"}) {
		if strings.has_prefix(s,prefix) { s = s[len(prefix):]; break }
	}
	return strings.trim_suffix(s,".fmat")
}
