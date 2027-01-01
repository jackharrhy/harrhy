package wasm

import "base:runtime"
import le "core:encoding/endian"
import "core:strings"
import a "../assets"
import "../../shared/guest"

INVALID :: -1
NO_MEMORY :: -2
NOT_FOUND :: -3
UNSUPPORTED :: -4
OVERFLOW :: -5

STAT :: 1
READ :: 2
TRY_READ :: 11
CVAR :: 3
ASSET :: 4
CAPS :: 5

file :: proc(s: ^Session, read: bool, req, out: []byte) -> i32 {
	if s.authority & 8 == 0 { return UNSUPPORTED }
	r, valid := a.file_request(read,req)
	if !valid { return INVALID }
	if int(r.count) > len(out) { return OVERFLOW }
	key := string(req[r.name_at:])
	if key[0] == '/' { key = key[1:] }
	if a.virtual_path(key) != "" { return NOT_FOUND }
	data, ok := s.files[key]
	if s.patch != nil && key == "mnt/patch" {
		if !read {
			context = runtime.default_context()
			a.patch_poll(s.patch,s.pack)
		}
		data,ok = s.patch.notice[:],true
	}
	if !ok && strings.has_prefix(key,"mnt/docs/") {
		// Older desktop packs live at the archive root. Explicit mounts win.
		data, ok = s.files[key[len("mnt/docs/"):]]
	}
	size := len(data)
	span: a.File_Span
	pack := s.pack
	// Aliases borrow the same immutable pin. The verified page cache belongs
	// to this session so concurrent workers never share mutable scratch.
	if ok && len(data) != 0 && raw_data(data) == raw_data(s.library_pin) {
		pack = &s.library_pages
		if pack.file == nil {
			context = runtime.default_context()
			m, good := a.media_open(data)
			if !good || a.open_pages(pack,s.library_path,m) != "" { return INVALID }
		}
		span.size = int(pack.media.length)
		size = span.size
	}
	if !ok && s.patch != nil && key in s.patch.media {
		pack = s.patch.media[key]
		span.size = int(pack.media.length)
		size,ok = span.size,true
	}
	if !ok {
		if s.pack == nil { return NOT_FOUND }
		span,ok = s.pack.spans[key]
		if !ok { return NOT_FOUND }
		size = span.size
	}
	if size > int(s.max_file) && (pack != &s.library_pages || r.count > s.max_file) { return OVERFLOW }
	if !read {
		if len(out)==8 { le.put_u64(out,.Little,u64(size)); return 8 }
		if len(out)<4 { return OVERFLOW }
		le.put_u32(out,.Little,u32(size))
		return 4
	}
	if r.offset > u64(size) { return INVALID }
	if span.size != 0 {
		n,good := a.paged_read(pack,span,r.offset,out[:r.count])
		if !good {
			s.error = "paged media read or integrity failure"
			return INVALID
		}
		return i32(n)
	}
	return i32(copy(out[:r.count],data[r.offset:]))
}

syscall :: proc(data: rawptr, mem: []byte, args: [6]u32) -> i32 {
	s := (^Session)(data)
	token, op := args[0], args[1]
	src, dst := Region{args[2],args[3]}, Region{args[4],args[5]}
	if !s.active || token != 0 { return INVALID }
	if len(mem)>int(s.ram) { return NO_MEMORY }
	if src.size==0 || src.size>1024 || dst.size==0 || dst.size>4194304 ||
	   !contains(mem,src.at,src.size) || !contains(mem,dst.at,dst.size) ||
	   overlap(src,dst) || overlap(src,s.rx) || overlap(src,s.tx) ||
	   overlap(dst,s.rx) || overlap(dst,s.tx) { return INVALID }
	return service(s,op,mem[src.at:][:src.size],mem[dst.at:][:dst.size])
}

service :: proc(s: ^Session, op: u32, req, out: []byte) -> i32 {
    if !s.active { return INVALID }
    free := s.bootstrap && op==CAPS && len(req)==4 && len(out)<=144
	s.bootstrap = false
	if !free {
		charge := u64(len(req))+u64(len(out))
		if s.calls_left == 0 || charge > u64(s.bytes_left) { return OVERFLOW }
		s.calls_left -= 1
		s.bytes_left -= u32(charge)
	}
	switch op {
	case 12:
        if s.authority & 8 == 0 {return UNSUPPORTED}
        return guest.dispatch(&s.resources, req, out)
	case 6,7,9,10:
		if s.document==nil || s.authority&8==0 { return UNSUPPORTED }
		return s.document(s,op,req,out)
	case STAT, READ, TRY_READ: return file(s,op!=STAT,req,out)
	case CVAR:
		if len(req)<8 || len(out)<4 || word(req)&0x7f800000==0x7f800000 { return INVALID }
		n := word(req,4)
		if n==0 || n>512 || len(req)!=8+int(n) { return INVALID }
		return i32(copy(out,req[:4]))
	case ASSET: return NOT_FOUND
	case CAPS:
		if len(req)!=4 { return INVALID }
		n := call(s,&s.validator,"encode_host_caps",word(req),s.offer.width,s.offer.height)
		if s.error != "" { return INVALID }
		if i32(n)<0 { return i32(n) }
		if int(n)>len(out) { return OVERFLOW }
		source := arena(s)
		if !contains(source,s.caps,n) { return INVALID }
		return i32(copy(out,source[s.caps:][:n]))
	}
	return UNSUPPORTED
}
