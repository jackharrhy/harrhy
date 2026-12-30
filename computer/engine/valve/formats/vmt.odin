// Valve Material Type (VMT) parser with patch/include/insert/replace support.
// Ported from noclip.website/src/SourceEngine/VMT.ts.
package formats

import "core:strconv"
import "core:strings"

VMT_Material :: struct {
	shader:        string,
	filename:      string,
	params:        map[string]string,
	basetexture:   string,
	bumpmap:       string,
	detail:        string,
	translucent:   bool,
	decal:         bool,
	alphatest:     bool,
	alpharef:      f64,
	selfillum:     bool,
	nocull:        bool,
	color:         [3]f64,
	has_color:     bool,
	surfaceprop:   string,
}

@(private)
VMT_Parser :: struct {
	s:   string,
	pos: int,
}

@(private)
vmt_skip_ws_comments :: proc(p: ^VMT_Parser) {
	for p.pos < len(p.s) {
		c := p.s[p.pos]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == 0 {
			p.pos += 1
			continue
		}
		if c == '/' && p.pos + 1 < len(p.s) && p.s[p.pos+1] == '/' {
			for p.pos < len(p.s) && p.s[p.pos] != '\n' { p.pos += 1 }
			continue
		}
		if c == '/' && p.pos + 1 < len(p.s) && p.s[p.pos+1] == '*' {
			p.pos += 2
			for p.pos + 1 < len(p.s) && !(p.s[p.pos] == '*' && p.s[p.pos+1] == '/') { p.pos += 1 }
			p.pos = min(p.pos + 2, len(p.s))
			continue
		}
		if c == '#' {
			for p.pos < len(p.s) && p.s[p.pos] != '\n' { p.pos += 1 }
			continue
		}
		break
	}
}

@(private)
vmt_read_token :: proc(p: ^VMT_Parser) -> string {
	vmt_skip_ws_comments(p)
	if p.pos >= len(p.s) { return "" }
	c := p.s[p.pos]
	if c == '{' || c == '}' {
		p.pos += 1
		return p.s[p.pos-1:p.pos]
	}
	if c == '"' {
		p.pos += 1
		start := p.pos
		for p.pos < len(p.s) && p.s[p.pos] != '"' { p.pos += 1 }
		val := p.s[start:p.pos]
		if p.pos < len(p.s) { p.pos += 1 }
		return val
	}
	start := p.pos
	for p.pos < len(p.s) {
		ch := p.s[p.pos]
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '{' || ch == '}' || ch == '"' || ch == 0 {
			break
		}
		p.pos += 1
	}
	return p.s[start:p.pos]
}

@(private)
vmt_parse_block :: proc(p: ^VMT_Parser, dst: ^map[string]string, replace_only: bool, allocator := context.allocator) {
	for {
		k := vmt_read_token(p)
		if k == "" || k == "}" { break }
		kl := strings.to_lower(k, context.temp_allocator)
		v := vmt_read_token(p)
		if v == "{" {
			if kl == "replace" {
				vmt_parse_block(p, dst, true, allocator)
			} else if kl == "insert" {
				vmt_parse_block(p, dst, false, allocator)
			} else {
				// Skip nested block (proxies, etc.)
				depth := 1
				for depth > 0 {
					t := vmt_read_token(p)
					if t == "" { break }
					if t == "{" { depth += 1 }
					else if t == "}" { depth -= 1 }
				}
			}
			continue
		}
		if replace_only {
			if kl in dst^ {
				dst^[strings.clone(kl, allocator)] = strings.clone(v, allocator)
			}
		} else if kl not_in dst^ {
			dst^[strings.clone(kl, allocator)] = strings.clone(v, allocator)
		}
	}
}

@(private)
vmt_parse_bool :: proc(s: string) -> bool {
	if s == "" { return false }
	t := strings.trim_space(s)
	return t == "1" || strings.equal_fold(t, "true")
}

@(private)
vmt_parse_vec3 :: proc(s: string) -> (v: [3]f64, ok: bool) {
	if s == "" { return }
	scale := 1.0
	t := strings.trim_space(s)
	if strings.has_prefix(t, "{") { scale = 1.0 / 255.0 }
	t = strings.trim(t, "[]{} \t\r\n")
	parts := strings.fields(t, context.temp_allocator)
	if len(parts) < 3 { return }
	for i in 0..<3 {
		x, parsed := strconv.parse_f64(parts[i])
		if !parsed { return }
		v[i] = x * scale
	}
	return v, true
}

vmt_load :: proc(fs: ^Source_FS, raw_path: string, depth := 0, allocator := context.allocator) -> (mat: VMT_Material, ok: bool) {
	if depth > 8 { return }
	norm := normalize_source_path(raw_path)
	if !strings.has_prefix(norm, "materials/") {
		norm = strings.concatenate({"materials/", norm}, context.temp_allocator)
	}
	if !strings.has_suffix(norm, ".vmt") {
		norm = strings.concatenate({norm, ".vmt"}, context.temp_allocator)
	}
	data, found := fs_read(fs, norm, context.temp_allocator)
	if !found {
		alt := strings.concatenate({"materials/", norm}, context.temp_allocator)
		data, found = fs_read(fs, alt, context.temp_allocator)
		if !found { return }
		norm = alt
	}

	p := VMT_Parser{s = string(data)}
	shader := strings.to_lower(vmt_read_token(&p), allocator)
	if shader == "" { return }
	if vmt_read_token(&p) != "{" { delete(shader, allocator); return }

	if shader == "patch" {
		delete(shader, allocator)
		local := make(map[string]string, 16, context.temp_allocator)
		replaces := make(map[string]string, 16, context.temp_allocator)
		inserts := make(map[string]string, 16, context.temp_allocator)
		for {
			k := vmt_read_token(&p)
			if k == "" || k == "}" { break }
			kl := strings.to_lower(k, context.temp_allocator)
			v := vmt_read_token(&p)
			if v == "{" {
				if kl == "replace" { vmt_parse_block(&p, &replaces, false, context.temp_allocator) }
				else if kl == "insert" { vmt_parse_block(&p, &inserts, false, context.temp_allocator) }
				else {
					d := 1
					for d > 0 {
						tok := vmt_read_token(&p)
						if tok == "" { break }
						if tok == "{" { d += 1 } else if tok == "}" { d -= 1 }
					}
				}
			} else {
				local[kl] = v
			}
		}
		inc, has_inc := local["include"]
		if !has_inc { return }
		base, bok := vmt_load(fs, inc, depth + 1, allocator)
		if !bok { return }
		for k, v in replaces {
			if k in base.params {
				base.params[k] = strings.clone(v, allocator)
			}
		}
		for k, v in inserts {
			if k not_in base.params {
				base.params[strings.clone(k, allocator)] = strings.clone(v, allocator)
			}
		}
		base.filename = strings.clone(norm, allocator)
		vmt_finalize(&base)
		return base, true
	}

	mat.shader = shader
	mat.filename = strings.clone(norm, allocator)
	mat.params = make(map[string]string, 16, allocator)
	vmt_parse_block(&p, &mat.params, false, allocator)
	vmt_finalize(&mat)
	return mat, true
}

@(private)
vmt_finalize :: proc(m: ^VMT_Material) {
	if v, ok := m.params["$basetexture"]; ok { m.basetexture = v }
	if v, ok := m.params["$bumpmap"]; ok { m.bumpmap = v }
	if v, ok := m.params["$detail"]; ok { m.detail = v }
	if v, ok := m.params["$surfaceprop"]; ok { m.surfaceprop = v }
	if v, ok := m.params["$translucent"]; ok { m.translucent = vmt_parse_bool(v) }
	if v, ok := m.params["$decal"]; ok { m.decal = vmt_parse_bool(v) }
	if v, ok := m.params["$alphatest"]; ok { m.alphatest = vmt_parse_bool(v) }
	if v, ok := m.params["$alphatestreference"]; ok {
		if f, fok := strconv.parse_f64(v); fok { m.alpharef = f }
	}
	if m.alphatest && m.alpharef <= 0 { m.alpharef = 0.5 }
	if v, ok := m.params["$selfillum"]; ok { m.selfillum = vmt_parse_bool(v) }
	if v, ok := m.params["$nocull"]; ok { m.nocull = vmt_parse_bool(v) }
	if v, ok := m.params["$color"]; ok {
		if c, cok := vmt_parse_vec3(v); cok { m.color = c; m.has_color = true }
	}
}

vmt_destroy :: proc(m: ^VMT_Material, allocator := context.allocator) {
	delete(m.shader, allocator)
	delete(m.filename, allocator)
	for k, v in m.params {
		delete(k, allocator)
		delete(v, allocator)
	}
	delete(m.params)
	m^ = {}
}
