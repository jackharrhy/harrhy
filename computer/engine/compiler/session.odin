// The saved drag origin, displayed image and proposed image can all differ.
// A cache hit may change what is displayed without moving the compiler's
// retained geometry. Only a complete reply advances the journal.
package compiler

import "base:runtime"
import "core:slice"
import "core:strings"
import "core:unicode/utf8"
import "../archive"

@(private)
Image :: struct {
	text: string,
	key: u64,
	parts: []archive.Region,
	pages: []^Page([]byte),
}

@(private)
Version :: struct { id: u32, image: ^Page(Image) }

Session :: struct {
	storage: runtime.Allocator,
	journal: archive.Journal,
	display: [3]Version,
	recent: [2]^Page(Image),
	serial: u64,
}

Proposal :: struct {
	text: string,
	hit: u64,
	delta: bool,
	edit: archive.Proposal,
	serial: u64,
}

Reply :: struct {
	handle: rawptr,
	resize: proc(handle: rawptr,n: int) -> []byte,
}

@(private)
drop_image :: proc(p: ^Page(Image)) {
	if p != nil && p.refs == 1 {
		for v in p.value.pages { release(v) }
	}
	release(p)
}

close :: proc(s: ^Session) {
	for p in s.recent { drop_image(p) }
	for v in s.display { drop_image(v.image) }
	s^ = {}
}

recent :: proc(s: ^Session) -> (keys: [2]u64) {
	for p,i in s.recent { if p != nil { keys[i] = p.value.key } }
	return
}

stage :: proc(s: ^Session, input: []byte, limit: int) -> (p: Proposal,err: string) {
	p.text,p.serial = string(input),s.serial
	if strings.has_prefix(p.text,"FBE1") {
		versions: [3]archive.Version
		n := 0
		for v in s.display {
			if v.image == nil { break }
			versions[n] = {v.id,transmute([]byte)v.image.value.text}
			n += 1
		}
		edit,parts,fault := archive.stage(&s.journal,versions[:n],input,limit)
		switch fault {
		case .None:
		case .Truncated: return {},"truncated document splice"
		case .Stale_Display: return {},"stale preview revision"
		case .Stale_Source: return {},"stale source revision"
		case .Range: return {},"invalid document splice"
		case .Exhausted: return {},"exhausted preview revisions"
		}
		p.delta,p.edit = true,edit
		p.text = strings.concatenate({string(parts[0]),string(parts[1]),string(parts[2])})
	}
	if !utf8.valid_string(p.text) { return {},"map must be UTF-8" }
	for v in s.recent {
		if v != nil && v.value.text == p.text { p.hit = v.value.key; break }
	}
	return
}

@(private)
capture :: proc(s: ^Session, text: string, parts: []archive.Region) -> ^Page(Image) {
	dst := create(Image,s.storage)
	context.allocator = allocator(dst)
	im := &dst.value
	im.text,im.key = strings.clone(text),s.serial+1
	im.parts = slice.clone(parts)
	im.pages = make([]^Page([]byte),len(parts))
	previous := s.recent[0]
	for &part,i in im.parts {
		if previous != nil && i < len(previous.value.pages) {
			v := previous.value.pages[i]
			if string(v.value) == string(part.data) { im.pages[i] = share(v) }
		}
		if im.pages[i] == nil {
			v := create([]byte,s.storage)
			v.value = slice.clone(part.data,allocator(v))
			im.pages[i] = v
		}
		part.data = im.pages[i].value
	}
	return dst
}

@(private)
encode_reply :: proc(s: ^Session,p: Proposal,parts: []archive.Region,reply: Reply) -> string {
	if !p.delta {
		n := 0
		for r in parts { n += len(r.data) }
		dst := reply.resize(reply.handle,n)
		if len(dst) != n { return "could not allocate room" }
		for r in parts { dst = dst[copy(dst,r.data):] }
		return ""
	}
	old := s.display[p.edit.base].image.value.parts
	journal := s.journal
	buf := reply.resize(reply.handle,4096)
	n := archive.publish(&journal,p.edit,buf,old,parts)
	if n <= 0 { return "invalid room delta" }
	dst := reply.resize(reply.handle,n)
	if len(dst) != n { return "could not allocate room delta" }
	if n > len(buf) && archive.publish(&journal,p.edit,dst,old,parts) != n { return "inconsistent room delta" }
	s.journal = journal
	return ""
}

// A nil result means the caller verified the external inputs of p.hit.
publish :: proc(s: ^Session,p: Proposal,result: ^Output,reply: Reply) -> string {
	if p.serial != s.serial || s.serial == max(u64) { return "stale preview revision" }
	image: ^Page(Image)
	if result == nil {
		for v in s.recent {
			if v != nil && v.value.key == p.hit && v.value.text == p.text { image = share(v); break }
		}
		if image == nil { return "unknown preview revision" }
	} else {
		if result.err != "" || len(result.regions) == 0 { return "incomplete preview" }
		image = capture(s,p.text,result.regions)
	}
	if err := encode_reply(s,p,image.value.parts,reply); err != "" {
		drop_image(image)
		return err
	}
	s.serial += 1
	if result == nil {
		if image == s.recent[1] { s.recent[0],s.recent[1] = s.recent[1],s.recent[0] }
	} else if result.reusable {
		drop_image(s.recent[1])
		s.recent[0],s.recent[1] = share(image),s.recent[0]
	} else {
		for v in s.recent { drop_image(v) }
		s.recent = {}
	}
	next: [3]Version
	n := 0
	if !p.delta { s.journal = {} }
	for v,i in s.display {
		if p.delta && (i == p.edit.origin || i == p.edit.base) {
			next[n] = v
			n += 1
		} else { drop_image(v.image) }
	}
	next[n] = {s.journal.serial,image}
	s.display = next
	return ""
}
