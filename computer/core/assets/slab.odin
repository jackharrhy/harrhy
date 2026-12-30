// The archive, provenance and definition slabs use the same four-slot
// directory mechanics. The schema supplies strides and the root link offset.
package assets

import le "core:encoding/endian"

@(private)
Field :: struct { tag, arity, offset, target: int }
@(private)
Type :: struct { stride: int, fields: []Field }
@(private)
Schema :: struct { max_size, links: int, types: []Type }
@(private)
Slot :: struct { handle: u32, count, at, end: int }
@(private)
Slab :: struct {
	bytes: []byte,
	slots: [4]Slot,
}

// Optional caller storage. Reserve once after validating the complete plan.
Destination :: struct {
	handle: rawptr,
	resize: proc "c"(handle: rawptr, size: int) -> [^]byte,
}

@(private)
reserve :: proc(dest: Destination, n: int) -> []byte {
	if dest.resize == nil { return make([]byte,n) }
	ptr := dest.resize(dest.handle,n)
	if ptr == nil { return nil }
	return ptr[:n]
}

@(private)
get :: proc(src: []byte, at: int) -> int {
	v,_ := le.get_u32(src[at:],.Little)
	return int(v)
}

@(private)
put :: proc(dst: []byte, at, v: int) { le.put_u32(dst[at:],.Little,u32(v)) }

@(private)
row :: proc(d: []byte, i,a,b,c,e: int) {
	put(d,i,a)
	put(d,i+4,b)
	put(d,i+8,c)
	put(d,i+12,e)
}

@(private)
part :: proc(s: Slab, idx: int) -> []byte {
	t := s.slots[idx]
	return s.bytes[t.at:t.end]
}

@(private)
schema_bytes :: proc(schema: Schema) -> int {
	n := 24
	for t in schema.types { n += 16*(1+len(t.fields)) }
	return n
}

@(private)
descriptors :: proc(dst: []byte, schema: Schema) {
	pos := 24
	for t,i in schema.types {
		row(dst,pos,i+1,1,t.stride,len(t.fields))
		pos += 16
		for f,j in t.fields {
			row(dst,pos,j+1,f.tag | f.arity<<16,f.offset,f.target)
			pos += 16
		}
	}
}

@(private)
create :: proc(schema: Schema, counts: [4]int, dest: Destination) -> (Slab,string) {
	s: Slab
	ns := 0
	for n in counts { if n > 0 { ns += 1 } }
	start := schema_bytes(schema)
	size := start+16*ns
	id := 0
	for t,i in schema.types {
		n := counts[i]
		if n == 0 { continue }
		if n < 0 || n > (schema.max_size-size)/t.stride { return {},"FGS1 image exceeds size limit" }
		id += 1
		s.slots[i] = {0x10000|u32(id),n,size,size+n*t.stride}
		size = s.slots[i].end
	}

	s.bytes = reserve(dest,size)
	if s.bytes == nil { return {},"cannot allocate FGS1 slab" }
	copy(s.bytes,"FGS1")
	put(s.bytes,4,1)
	row(s.bytes,8,len(schema.types),ns,size,int(s.slots[0].handle))
	descriptors(s.bytes,schema)
	root := part(s,0)
	put(root,0,1)
	cur := start
	for slot,i in s.slots[:len(schema.types)] {
		if i != 0 { put(root,schema.links+(i-1)*4,int(slot.handle)) }
		if slot.count == 0 { continue }
		row(s.bytes,cur,int(slot.handle),i+1,slot.count,slot.at)
		cur += 16
	}
	return s,""
}

@(private)
open :: proc(data: []byte, schema: Schema) -> (Slab,string) {
	base := schema_bytes(schema)
	if len(data) < base+32 || len(data) > schema.max_size ||
	   string(data[:4]) != "FGS1" || get(data,4) != 1 || get(data,8) != len(schema.types) ||
	   get(data,16) != len(data) { return {},"invalid FGS1 header" }
	count := get(data,12)
	at := base+count*16
	if count < 1 || count > len(schema.types) || at > len(data) { return {},"invalid FGS1 slot count" }
	expected: [512]byte
	if base > len(expected) { return {},"invalid FGS1 schema" }
	descriptors(expected[:],schema)
	if string(expected[24:base]) != string(data[24:base]) { return {},"FGS1 type or field schema mismatch" }

	s := Slab{bytes=data}
	for i in 0..<count {
		pos := base+16*i
		h,kind,n,off := get(data,pos),get(data,pos+4),get(data,pos+8),get(data,pos+12)
		if kind < 1 || kind > len(schema.types) || h>>16 == 0 || h&0xffff != i+1 ||
		   n == 0 || off != at || s.slots[kind-1].count != 0 { return {},"invalid FGS1 slot descriptor" }
		stride := schema.types[kind-1].stride
		if n > (len(data)-at)/stride { return {},"FGS1 slot overflow" }
		at += n*stride
		s.slots[kind-1] = {u32(h),n,off,at}
	}
	if at != len(data) || s.slots[0].count != 1 || get(data,20) != int(s.slots[0].handle) {
		return {},"invalid FGS1 root or length"
	}
	root := part(s,0)
	if get(root,0) != 1 { return {},"invalid FGS1 root version" }
	for i in 1..<len(schema.types) {
		if get(root,schema.links+4*(i-1)) != int(s.slots[i].handle) {
			return {},"unreferenced or mistyped FGS1 slot"
		}
	}
	return s,""
}
