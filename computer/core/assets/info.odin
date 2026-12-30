package assets

import "core:slice"
import "core:unicode"
import "core:unicode/utf8"

@(private, rodata)
META := Schema{4096,80,{
	{96,{{2,1,0,0},{2,1,4,0},{2,2,8,0},{1,32,16,0},{1,32,48,0},{5,1,80,2},{5,1,84,3},{2,2,88,0}}},
	{16,{{2,1,0,0},{2,1,4,0},{2,1,8,0},{2,1,12,0}}},
	{1,{{1,1,0,0}}},
}}

@(private, rodata)
DEFS := Schema{32<<20,4,{
	{16,{{2,1,0,0},{5,1,4,2},{5,1,8,3},{5,1,12,4}}},
	{64,{{1,32,0,0},{2,1,32,0},{2,1,36,0},{2,1,40,0},{2,1,44,0},{2,1,48,0},{2,1,52,0},{2,1,56,0},{2,1,60,0}}},
	{16,{{2,1,0,0},{2,1,4,0},{2,1,8,0},{2,1,12,0}}},
	{1,{{1,1,0,0}}},
}}

Property :: struct { key, value: string }
Meta :: struct { flags: u32, epoch: u64, code, source: [32]byte, props: []Property }
Definition :: struct { hash: [32]byte, kind, index: u32, name, doc: string, line: u32 }
Trap :: struct { index, pc, definition, code: u32 }
Definitions :: struct { defs: []Definition, traps: []Trap }

@(private)
clean :: proc(s: string) -> bool {
	if !utf8.valid_string(s) { return false }
	for c in s { if unicode.is_control(c) { return false } }
	return true
}

@(private)
str :: proc(names,d: []byte, pos: int) -> (string,bool) {
	i,n := get(d,pos),get(d,pos+4)
	if n > len(names)-i { return "",false }
	v := string(names[i:i+n])
	return v,clean(v)
}

pack_meta :: proc(meta: Meta, dest := Destination{}) -> ([]byte,string) {
	if len(meta.props) > META.max_size/16 { return nil,"too many properties" }
	props := slice.clone(meta.props)
	defer delete(props)
	slice.sort_by(props,proc(a,b: Property) -> bool { return a.key < b.key })
	total := 0
	for p,i in props {
		if p.key == "" || i > 0 && p.key == props[i-1].key || !clean(p.key) || !clean(p.value) {
			return nil,"invalid or duplicate metadata property"
		}
		total += len(p.key)+len(p.value)
		if total > META.max_size { return nil,"info/meta.fgs1 exceeds 4 KiB" }
	}
	s,err := create(META,{1,len(props),total,0},dest)
	if err != "" { return nil,err }
	root,rows,names := part(s,0),part(s,1),part(s,2)
	put(root,4,int(meta.flags))
	put(root,8,int(u32(meta.epoch)))
	put(root,12,int(meta.epoch>>32))
	for i in 0..<32 { root[16+i],root[48+i] = meta.code[i],meta.source[i] }
	put(root,88,0)
	put(root,92,0)
	pos := 0
	for p,i in props {
		row(rows,16*i,pos,len(p.key),pos+len(p.key),len(p.value))
		pos += copy(names[pos:],p.key)
		pos += copy(names[pos:],p.value)
	}
	return s.bytes,""
}

read_meta :: proc(data: []byte) -> (Meta,string) {
	s,err := open(data,META)
	if err != "" { return {},err }
	root,rows,names := part(s,0),part(s,1),part(s,2)
	if get(root,88) != 0 || get(root,92) != 0 || (len(rows)==0) != (len(names)==0) {
		return {},"invalid MetaRoot"
	}
	m := Meta{flags=u32(get(root,4)),epoch=u64(get(root,8))|u64(get(root,12))<<32}
	copy(m.code[:],root[16:48])
	copy(m.source[:],root[48:80])
	m.props = make([]Property,s.slots[1].count)
	for &p,i in m.props {
		key,k := str(names,rows,16*i)
		value,v := str(names,rows,16*i+8)
		if !k || !v || key == "" || i > 0 && m.props[i-1].key >= key { return {},"invalid MetaProp" }
		p = {key,value}
	}
	return m,""
}

@(private)
before :: proc(a,b: Definition) -> bool {
	for i in 0..<32 {
		if a.hash[i] != b.hash[i] { return a.hash[i] < b.hash[i] }
	}
	return false
}
@(private)
earlier :: proc(a,b: Trap) -> bool { return a.index < b.index || a.index == b.index && a.pc < b.pc }

@(private)
verify :: proc(d: Definitions) -> (int,string) {
	total := 0
	for def,i in d.defs {
		if def.kind == 0 || def.kind > 5 || def.name == "" || !clean(def.name) ||
		   i > 0 && !before(d.defs[i-1],def) { return 0,"invalid DefRecord or hash order" }
		if def.doc != "" && virtual_path(def.doc) != "" { return 0,"invalid definition path" }
		total += len(def.name)+len(def.doc)
		if total > DEFS.max_size { return 0,"definition strings too long" }
	}
	for t,i in d.traps {
		if int(t.definition) >= len(d.defs) || i > 0 && !earlier(d.traps[i-1],t) {
			return 0,"invalid TrapMap index or order"
		}
	}
	return total,""
}

// Trap rows refer to the canonical hash order.
pack_defs :: proc(d: Definitions, dest := Destination{}) -> ([]byte,string) {
	if len(d.defs) > DEFS.max_size/64 || len(d.traps) > DEFS.max_size/16 { return nil,"definition table too large" }
	defs,traps := slice.clone(d.defs),slice.clone(d.traps)
	defer delete(defs)
	defer delete(traps)
	slice.sort_by(defs,before)
	slice.sort_by(traps,earlier)
	total,why := verify({defs,traps})
	if why != "" { return nil,why }
	s,err := create(DEFS,{1,len(defs),len(traps),total},dest)
	if err != "" { return nil,err }
	rows,locations,names := part(s,1),part(s,2),part(s,3)
	at := 0
	for &def,i in defs {
		dst := rows[64*i:]
		copy(dst,def.hash[:])
		row(dst,32,int(def.kind),int(def.index),at,len(def.name))
		at += copy(names[at:],def.name)
		row(dst,48,0 if def.doc=="" else at,len(def.doc),int(def.line),0)
		at += copy(names[at:],def.doc)
	}
	for t,i in traps { row(locations,16*i,int(t.index),int(t.pc),int(t.definition),int(t.code)) }
	return s.bytes,""
}

read_defs :: proc(data: []byte) -> (Definitions,string) {
	s,err := open(data,DEFS)
	if err != "" { return {},err }
	rows,locations,names := part(s,1),part(s,2),part(s,3)
	if (len(names)==0) != (len(rows)==0) { return {},"invalid DefsRoot" }
	d := Definitions{make([]Definition,s.slots[1].count),make([]Trap,s.slots[2].count)}
	for &def,i in d.defs {
		src := rows[64*i:]
		name,n := str(names,src,40)
		doc,ok := str(names,src,48)
		if !n || !ok || doc == "" && get(src,48) != 0 || get(src,60) != 0 { return {},"invalid DefRecord" }
		copy(def.hash[:],src[:32])
		def.kind,def.index = u32(get(src,32)),u32(get(src,36))
		def.name,def.doc,def.line = name,doc,u32(get(src,56))
	}
	for &t,i in d.traps {
		src := locations[16*i:]
		t = {u32(get(src,0)),u32(get(src,4)),u32(get(src,8)),u32(get(src,12))}
	}
	_,why := verify(d)
	return d,why
}
