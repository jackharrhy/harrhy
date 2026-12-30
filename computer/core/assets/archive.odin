package assets

import "core:slice"

@(private)
@(rodata)
ARCHIVE := Schema{MAX_SLAB,4,{
		{16,{{2,1,0,0},{5,1,4,2},{5,1,8,3},{5,1,12,4}}},
		{16,{{2,1,0,0},{2,1,4,0},{2,1,8,0},{2,1,12,0}}},
		{1,{{1,1,0,0}}},
		{1,{{1,1,0,0}}},
}}

@(private)
align16 :: proc(n: int) -> int { return (n+15)&~15 }

// Sort descriptors, never payloads. The final slab is the only copy of the
// assets. All gaps and unused bytes are canonical zeros.
pack :: proc(entries: []Entry, dest := Destination{}) -> ([]byte,string) {
	if len(entries) > MAX_SLAB/16 { return nil,"FGS1 directory offset overflow" }
	sorted := slice.clone(entries)
	defer delete(sorted)
	slice.sort_by(sorted,proc(a,b: Entry) -> bool { return a.path < b.path })
	paths,size := 0,0
	for e,i in sorted {
		if err := virtual_path(e.path); err != "" { return nil,err }
		if i != 0 && e.path == sorted[i-1].path { return nil,"duplicate path in FGS1 archive" }
		if e.deleted { return nil,"deleted entry in immutable archive" }
		paths += len(e.path)
		if len(e.data) != 0 { size = align16(size)+len(e.data) }
		if size > MAX_SLAB { return nil,"FGS1 data offset overflow" }
	}
	if size != 0 { paths = align16(paths+8)-8 }
	s,err := create(ARCHIVE,{1,len(sorted),paths,size},dest)
	if err != "" { return nil,err }
	table,names,data := part(s,1),part(s,2),part(s,3)
	name_at,pos := 0,0
	for e,i in sorted {
		at := 0
		if len(e.data) != 0 {
			at = align16(pos)
			for &b in data[pos:at] { b = 0 }
			pos = at+copy(data[at:],e.data)
		}
		row(table,16*i,name_at,len(e.path),at,len(e.data))
		name_at += copy(names[name_at:],e.path)
	}
	for &b in names[name_at:] { b = 0 }
	return s.bytes,""
}

@(private)
padding :: proc(data: []byte) -> bool {
	if len(data) >= 16 { return false }
	for b in data { if b != 0 { return false } }
	return true
}

// The returned names and payloads borrow the validated image.
mount :: proc(raw: []byte) -> (items: []Entry, reason: string) {
	s,err := open(raw,ARCHIVE)
	if err != "" { return nil,err }
	table,names,data := part(s,1),part(s,2),part(s,3)
	n := s.slots[1].count
	if n > len(table)/16 || n > len(names) || (n == 0) != (len(names) == 0) || n == 0 && len(data) > 0 {
		return nil,"invalid FGS1 archive slots"
	}
	if len(data) != 0 && (len(names)%16 != 8 || s.slots[3].at%16 != 0) {
		return nil,"misaligned FGS1 data"
	}
	entries := make([]Entry,n)
	defer if reason != "" { delete(entries) }
	name_at,pos := 0,0
	for &e,i in entries {
		d := table[i*16:]
		p,plen,off,size := get(d,0),get(d,4),get(d,8),get(d,12)
		if p != name_at || plen == 0 || plen > len(names)-p { return nil,"invalid FGS1 path range" }
		name_at = p+plen
		e.path = string(names[p:name_at])
		if why := virtual_path(e.path); why != "" { return nil,why }
		if i > 0 && e.path <= entries[i-1].path { return nil,"FGS1 archive paths must be strictly ascending" }
		if size == 0 {
			if off != 0 { return nil,"nonzero offset for empty FGS1 entry" }
			continue
		}
		if off != align16(pos) || size > len(data)-off || !padding(data[pos:off]) {
			return nil,"invalid FGS1 data range or alignment padding"
		}
		pos = off+size
		e.data = data[off:pos]
	}
	if len(data) == 0 {
		if name_at != len(names) { return nil,"trailing FGS1 paths" }
	} else if pos == 0 || !padding(names[name_at:]) || !padding(data[pos:]) {
		return nil,"invalid FGS1 tail padding"
	}
	return entries,""
}
