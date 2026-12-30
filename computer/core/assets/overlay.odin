package assets

import le "core:encoding/endian"

Error :: struct { reason: string, kind: enum u32 { Bundle, Path, Asset } }

@(private)
validate :: proc(entry: Entry, seen: ^map[string]bool) -> Error {
	if why := relative_path(entry.path); why != "" { return {why,.Path} }
	if entry.path in seen^ { return {"duplicate path",.Bundle} }
	seen^[entry.path] = true
	if entry.deleted {
		if len(entry.data) != 0 { return {"nonempty delete record",.Bundle} }
	} else if err := signature(entry.path,entry.data); err != "" {
		return {err,.Asset}
	}
	return {}
}

// FBOV keeps author order. The storage adapter may compress the body.
encode_changes :: proc(entries: []Entry, dest := Destination{}) -> ([]byte,Error) {
	if len(entries) > (MAX_FILE-4)/7 { return nil,{"oversized bundle",.Bundle} }
	seen: map[string]bool
	defer delete(seen)
	size := 4
	for e in entries {
		if err := validate(e,&seen); err.reason != "" { return nil,err }
		size += 7+len(e.path)+len(e.data)
		if size > MAX_FILE { return nil,{"oversized bundle",.Bundle} }
	}
	dst := reserve(dest,size)
	if dst == nil { return nil,{"cannot allocate bundle",.Bundle} }
	put(dst,0,len(entries))
	pos := 4
	for e in entries {
		le.put_u16(dst[pos:],.Little,u16(len(e.path)))
		pos += 2
		pos += copy(dst[pos:],e.path)
		dst[pos] = u8(e.deleted)
		put(dst,pos+1,len(e.data))
		pos += 5
		pos += copy(dst[pos:],e.data)
	}
	return dst,{}
}

decode_changes :: proc(src: []byte) -> (items: []Entry, why: Error) {
	if len(src) < 4 || len(src) > MAX_FILE { return nil,{"invalid overlay length",.Bundle} }
	count := get(src,0)
	if count > (len(src)-4)/7 { return nil,{"invalid entry count",.Bundle} }
	seen: map[string]bool
	defer delete(seen)
	entries := make([]Entry,count)
	defer if why.reason != "" { delete(entries) }
	pos := 4
	for &e in entries {
		if len(src)-pos < 7 { return nil,{"unexpected EOF",.Bundle} }
		plen,_ := le.get_u16(src[pos:],.Little)
		if int(plen) > len(src)-pos-7 { return nil,{"truncated overlay path",.Bundle} }
		e.path = string(src[pos+2:pos+2+int(plen)])
		pos += 2+int(plen)
		if src[pos] > 1 { return nil,{"unknown entry flag",.Bundle} }
		e.deleted = src[pos]==1
		n := get(src,pos+1)
		pos += 5
		if n > len(src)-pos { return nil,{"truncated overlay entry",.Bundle} }
		e.data = src[pos:pos+n]
		pos += n
		if err := validate(e,&seen); err.reason != "" { return nil,err }
	}
	if pos != len(src) { return nil,{"unexpected trailing bytes in FBOV payload",.Bundle} }
	return entries,{}
}
