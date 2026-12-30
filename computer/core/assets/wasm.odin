// Structural scanner for packing, inspecting, and booting a cartridge.
// The runtime and validator still verify code and entitlements.
package assets

import "core:strings"
import "core:unicode/utf8"

Profile :: enum u32 { Inspect, Compile, Native, Desktop, Portable }
Module :: struct {
	code_end, data_at, bom_start, bom_at, bom_end: int,
	tables, elements, imports: int,
	initial, maximum, exports: u32,
	max_present, bad_import, start, vector_local: bool,
}

@(private)
leb :: proc(cursor: ^[]byte) -> int {
	n := 0
	for i in 0..<5 {
		if len(cursor^) == 0 { return -1 }
		b := cursor^[0]
		cursor^ = cursor^[1:]
		if i == 4 && b > 15 { return -1 }
		n |= int(b&127)<<uint(7*i)
		if b < 128 { return n }
	}
	return -1
}

@(private)
block :: proc(cursor: ^[]byte) -> ([]byte,bool) {
	size := leb(cursor)
	if size < 0 || size > len(cursor^) { return nil,false }
	head := cursor^[:size]
	cursor^ = cursor^[size:]
	return head,true
}

@(private)
locals :: proc(body: []byte, m: ^Module) -> string {
	p := body
	count := leb(&p)
	if count < 0 || count > len(p)/2 { return "truncated locals" }
	n := 0
	for _ in 0..<count {
		run := leb(&p)
		if run < 0 || len(p) == 0 { return "truncated locals" }
		n += run
		if n > 0xffff_ffff { return "Wasm local index overflow" }
		switch p[0] {
		case 0x7b: m.vector_local = true
		case 0x69,0x70,0x7c,0x7d,0x7e,0x7f: // exnref, funcref and scalar values
		case: return "unsupported local"
		}
		p = p[1:]
	}
	return ""
}

@(private)
tables :: proc(m: ^Module, count: int, bytes: []byte) -> string {
	if count > len(bytes)/3 { return "truncated Wasm tables" }
	m.tables = count
	p := bytes
	for _ in 0..<count {
		if len(p)==0 || p[0]!=0x70 { return "expected a funcref table" }
		p = p[1:]
		flags := leb(&p)
		n := leb(&p)
		if flags < 0 || flags > 1 || n < 0 || flags == 1 && leb(&p) < n { return "unsupported table limits" }
		m.elements += n
	}
	if len(p) != 0 { return "trailing table bytes" }
	return ""
}

@(private)
has_asyncify :: proc(name: string) -> bool {
	for i := 0; i+8 <= len(name); i += 1 {
		if (name[i]=='a' || name[i]=='A') && strings.equal_fold(name[i:i+8],"asyncify") { return true }
	}
	return false
}

@(private)
exports :: proc(m: ^Module, count: int, data: []byte) -> string {
	p := data
	for _ in 0..<count {
		name,ok := block(&p)
		if !ok || !utf8.valid_string(string(name)) || len(p)==0 { return "invalid Wasm export" }
		p = p[1:]
		if leb(&p)<0 { return "invalid Wasm export index" }
		if has_asyncify(string(name)) { return "forbidden asyncify export" }
		switch string(name) {
		case "memory": m.exports |= 1
		case "fe_wasm_configure": m.exports |= 2
		case "fe_wasm_init": m.exports |= 4
		case "fe_wasm_tick": m.exports |= 8
		case "fe_wasm_tick_in_ptr": m.exports |= 16
		case "fe_wasm_tick_in_cap": m.exports |= 32
		case "fe_wasm_cmd_buf_ptr": m.exports |= 64
		case "fe_wasm_cmd_buf_cap": m.exports |= 128
		}
	}
	return ""
}

scan :: proc(data: []byte, profile: Profile) -> (Module,string) {
	sandbox := profile == .Portable || profile == .Desktop
	// FBB1 image_bytes describes the complete cartridge, including its archive.
	if len(data) > 0xffff_ffff { return {},"FBB1 image length overflow" }
	if len(data)<8 || string(data[:8])!="\x00asm\x01\x00\x00\x00" { return {},"invalid Wasm magic/version" }
	m := Module{code_end=len(data)}
	p := data[8:]
	memory := false
	for len(p)>0 {
		if m.data_at != 0 { return {},"FE_ERR_INVALID: fb_data must be the final Wasm section" }
		at := len(data)-len(p)
		id := p[0]
		p = p[1:]
		body,ok := block(&p)
		if !ok { return {},"truncated Wasm section" }
		if id == 0 {
			name,valid := block(&body)
			if !valid || !utf8.valid_string(string(name)) { return {},"invalid Wasm custom section name" }
			end := len(data)-len(p)
			if profile == .Compile && has_asyncify(string(name)) { return {},"forbidden asyncify custom section" }
			switch string(name) {
			case "wasmedge":
				if profile != .Inspect { return {},"embedded native code is not portable Wasm" }
			case "footbag.bom":
				if m.bom_at != 0 { return {},"FE_ERR_INVALID: duplicate footbag.bom" }
				m.bom_start,m.bom_at,m.bom_end = at,end-len(body),end
			case "fb_data":
				m.code_end,m.data_at = at,end-len(body)
			}
			continue
		}
		if id == 8 {
			m.start = true
			if profile != .Inspect { return {},"Wasm start section forbidden" }
			continue
		}
		if profile == .Inspect && id != 2 { continue }
		if !sandbox && id != 2 && id != 5 && !(id==4 && profile==.Native) && !(id==7 && profile==.Compile) { continue }
		count := leb(&body)
		if count < 0 { return {},"truncated Wasm section count" }
		switch id {
		case 2:
			m.imports += count
			if count == 1 && m.imports == 1 {
				mod,has_module := block(&body)
				field,has_field := block(&body)
				if !has_module || !has_field { return {},"invalid Wasm import" }
				m.bad_import = string(mod)!="env" || string(field)!="fe_sys" || len(body)==0 || body[0]!=0
				if !m.bad_import {
					body = body[1:]
					if leb(&body)<0 || len(body)!=0 { return {},"invalid Wasm function import" }
				}
			} else if count != 0 { m.bad_import = true }
			if sandbox && m.bad_import { return {},"unexpected Wasm import" }
		case 3:
			if count > len(body) || count+m.imports > 0xffff_ffff { return {},"invalid Wasm function count" }
		case 4:
			if why := tables(&m,count,body); why!="" { return {},why }
		case 5:
			flags := leb(&body)
			if memory || count != 1 || flags < 0 || flags > 1 { return {},"unsupported or shared Wasm memory" }
			initial := leb(&body)
			if initial<0 { return {},"invalid Wasm memory minimum" }
			memory,m.initial,m.max_present = true,u32(initial),flags==1
			if m.max_present {
				limit := leb(&body)
				if limit<initial { return {},"invalid Wasm memory maximum" }
				m.maximum = u32(limit)
			}
			if len(body)!=0 { return {},"trailing Wasm memory bytes" }
		case 7:
			if profile == .Compile {
				if why := exports(&m,count,body); why!="" { return {},why }
			}
		case 10:
			for _ in 0..<count {
				f,valid := block(&body)
				if !valid { return {},"invalid Wasm body" }
				if why := locals(f,&m); why!="" { return {},why }
			}
		}
	}
	if !memory && profile != .Inspect { return {},"missing Wasm memory" }
	if (sandbox || profile == .Native) && m.data_at != 0 && m.data_at == len(data) {
		return {},"FE_ERR_OVERFLOW: invalid fb_data archive length"
	}
	return m,""
}

// Wasm and FBM1 use different units. A grant must satisfy the module,
// cartridge, host and runtime together and round-trip through a byte count.
grant_pages :: proc "contextless"(min_kib,pref_kib,initial,maximum,policy,runtime: u32) -> (u32,bool) {
	pages :: proc "contextless"(kib: u32) -> u32 { return u32((u64(kib)+63)/64) }
	lower := max(initial,pages(min_kib))
	upper := min(maximum,policy,runtime,max(u32)/65536)
	if lower>upper { return 0,false }
	return clamp(pages(pref_kib),lower,upper),true
}
