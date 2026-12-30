// In-memory ZIP32 reader for offline assets. Member names never become paths.
package zip

import "core:compress/deflate"
import "core:hash"
import "core:fmt"
import le "core:encoding/endian"

Entry :: struct {
	name: string,
	method: u16,
	size: int,
	checksum: u32,
	data: []byte,
}

@(private)
short :: proc(d: []byte, i: int) -> int {
	v,_ := le.get_u16(d[i:], .Little)
	return int(v)
}

@(private)
word :: proc(d: []byte, i: int) -> int {
	v,_ := le.get_u32(d[i:], .Little)
	return int(v)
}

directory :: proc(data: []byte) -> ([]Entry,string) {
	end := len(data)-22
	for end >= max(0,len(data)-65557) {
		if word(data,end) == 0x06054b50 && end+22+short(data,end+20) == len(data) { break }
		end -= 1
	}
	if end < max(0,len(data)-65557) { return nil,"missing ZIP directory" }
	count, pos := short(data,end+10), word(data,end+16)
	if word(data,end+4) != 0 || count != short(data,end+8) || count > (end-pos)/46 {
		return nil,"invalid ZIP directory"
	}
	entries := make([]Entry,count)
	for &entry in entries {
		if pos+46 > end || word(data,pos) != 0x02014b50 { return nil,"corrupt ZIP directory" }
		header := data[pos:end]
		if short(header,8)&1 != 0 { return nil,"encrypted ZIP entry" }
		n := short(header,28)
		pos += 46+n+short(header,30)+short(header,32)
		if pos > end { return nil,"truncated ZIP entry" }
		entry.name = string(header[46:46+n])
		entry.method = u16(short(header,10))
		entry.size,entry.checksum = word(header,24),u32(word(header,16))
		offset := word(header,42)
		if offset+30 > end || word(data,offset) != 0x04034b50 { return nil,"invalid ZIP local entry" }
		at := offset+30+short(data,offset+26)+short(data,offset+28)
		last := at+word(header,20)
		if last > end { return nil,fmt.aprintf("truncated ZIP entry %s",entry.name) }
		entry.data = data[at:last]
	}
	return entries,""
}

read :: proc(e: Entry) -> ([]byte,bool) {
	body := e.data
	switch e.method {
	case 0:
	case 8:
		out: [dynamic]byte
		when ODIN_VERSION < "dev-2026-12" {
			if deflate.inflate_raw(&out,body,max_output_size=max(1,e.size)) != nil { return nil,false }
		} else {
			if deflate.decompress_raw(&out,body,expected_output_size=e.size,options={max_output_size=max(1,e.size)}) != nil { return nil,false }
		}
		body = out[:]
	case: return nil,false
	}
	return body, len(body) == e.size && hash.crc32(body) == e.checksum
}
