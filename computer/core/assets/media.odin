// Immutable, seekable cartridge media. The boot image carries the length
// and root. Payload bytes stay on the device. Each following level holds
// one SHA-256 per page of the previous level, without terminal padding.
package assets

import "core:crypto/sha2"
import le "core:encoding/endian"
import "core:os"

MEDIA_PAGE :: 65536
Media_Pin :: [48]byte
Digest :: [32]byte

Media :: struct {
	length, stored: i64,
	root: Digest,
}

digest :: proc(src: []byte) -> (result: Digest) {
	h: sha2.Context_256
	sha2.init_256(&h)
	sha2.update(&h,src)
	sha2.final(&h,result[:])
	return
}

@(private)
parent_size :: proc(size: i64) -> i64 {
	return ((size-1)/MEDIA_PAGE+1)*size_of(Digest)
}

media_layout :: proc(length: i64) -> (Media,bool) {
	if length <= 0 { return {},false }
	m := Media{length=length,stored=length}
	for n := length; n > MEDIA_PAGE; {
		n = parent_size(n)
		if n > max(i64)-m.stored { return {},false }
		m.stored += n
	}
	return m,true
}

media_open :: proc(pin: []byte) -> (Media,bool) {
	if len(pin) != size_of(Media_Pin) || string(pin[:4]) != "FMR1" || get(pin,4) != MEDIA_PAGE {
		return {},false
	}
	n,_ := le.get_u64(pin[8:],.Little)
	m,ok := media_layout(i64(n))
	if !ok { return {},false }
	copy(m.root[:],pin[16:])
	return m,true
}

// Pack using one page of scratch regardless of input size. Intermediate
// levels are read back from the output, never held as a resident tree.
media_pack :: proc(src, dst: string, skip: i64 = 0) -> (pin: Media_Pin, sha: Digest, reason: string) {
	input,e := os.open(src)
	if e != nil { return {},{},"cannot open media input" }
	defer os.close(input)
	size,err := os.file_size(input)
	if skip < 0 || skip >= size { return {},{},"invalid media range" }
	size -= skip
	m,ok := media_layout(size)
	if err != nil || !ok { return {},{},"invalid media length" }
	output,create_err := os.open(dst,{.Read,.Write,.Create,.Excl})
	if create_err != nil { return {},{},"cannot create media output" }
	defer os.close(output)
	page := make([]byte,MEDIA_PAGE)
	defer delete(page)
	h: sha2.Context_256
	sha2.init_256(&h)
	start,n := i64(0),size
	for {
		for pos := i64(0); pos < n; {
			span := page[:min(n-pos,MEDIA_PAGE)]
			file := input if start == 0 else output
			if got,why := os.read_at(file,span,skip+pos if start == 0 else start+pos); why != nil || got != len(span) { return {},{},"short media input" }
			if start == 0 {
				sha2.update(&h,span)
				if got,why := os.write_at(output,span,pos); why != nil || got != len(span) { return {},{},"cannot write media page" }
			}
			m.root = digest(span)
			if n > MEDIA_PAGE {
				at := start+n+(pos/MEDIA_PAGE)*size_of(Digest)
				if got,why := os.write_at(output,m.root[:],at); why != nil || got != len(m.root[:]) { return {},{},"cannot write media directory" }
			}
			pos += i64(len(span))
		}
		if n <= MEDIA_PAGE { break }
		start,n = start+n,parent_size(n)
	}
	if actual,why := os.file_size(input); why != nil || actual != size+skip { return {},{},"media length changed during build" }
	if actual,why := os.file_size(output); why != nil || actual != m.stored { return {},{},"short media output" }
	sha2.final(&h,sha[:])
	copy(pin[:],"FMR1")
	put(pin[:],4,MEDIA_PAGE)
	le.put_u64(pin[8:],.Little,u64(size))
	copy(pin[16:],m.root[:])
	return
}

// Adjacent reads usually share one digest page. A mount can retain it
// privately without retaining or trusting the underlying file's contents.
@(private)
Directory_Page :: struct {
	data: []byte,
	number: i64, // one-based, zero while empty
}

// Read the ancestry before the leaf. At each level the child digest is
// copied out before the same scratch page is reused for the next read.
@(private)
media_page :: proc(file: ^os.File, start,n,index: i64, root: Digest, page: []byte, directory: ^Directory_Page = nil) -> bool {
	want := root
	if n > MEDIA_PAGE {
		at := index*size_of(Digest)
		parent := page
		block := at/MEDIA_PAGE
		if directory != nil { parent = directory.data }
		if directory == nil || directory.number != block+1 {
			if directory != nil { directory.number = 0 }
			if !media_page(file,start+n,parent_size(n),block,root,parent) { return false }
			if directory != nil { directory.number = block+1 }
		}
		copy(want[:],parent[at%MEDIA_PAGE:])
	}
	offset := index*MEDIA_PAGE
	span := page[:min(n-offset,MEDIA_PAGE)]
	got,err := os.read_at(file,span,start+offset)
	return err == nil && got == len(span) && digest(span) == want
}

media_read :: proc(m: Media, path: string, offset: u64, dst: []byte) -> (int,bool) {
	if offset > u64(m.length) { return 0,false }
	file,err := os.open(path)
	if err != nil { return 0,false }
	defer os.close(file)
	if size,why := os.file_size(file); why != nil || size != m.stored { return 0,false }
	n := int(min(u64(len(dst)),u64(m.length)-offset))
	if n == 0 { return 0,true }
	page := make([]byte,MEDIA_PAGE)
	defer delete(page)
	for done := 0; done < n; {
		at := i64(offset)+i64(done)
		if !media_page(file,0,m.length,at/MEDIA_PAGE,m.root,page) {
			for &v in dst[:done] { v = 0 }
			return 0,false
		}
		done += copy(dst[done:n],page[at%MEDIA_PAGE:])
	}
	return n,true
}

// The low word, count and path length retain their existing positions.
// Bit 31 of the path length adds a high offset word before the name.
File_Request :: struct {
	offset: u64,
	count, name_at, name_len: u32,
}

file_request :: proc(read: bool, src: []byte) -> (File_Request,bool) {
	at := 12 if read else 4
	if len(src)<at { return {},false }
	n := u32(get(src,at-4))
	r: File_Request
	if read {
		r.count = u32(get(src,4))
		r.offset = u64(get(src,0))
		if n&0x80000000 != 0 {
			if len(src)<16 { return {},false }
			n &= 0x7fffffff
			r.offset |= u64(get(src,12))<<32
			at += 4
		} else if r.offset+u64(r.count)>u64(max(u32)) {
			return {},false
		}
		if r.count>4<<20 || r.offset>max(u64)-u64(r.count) { return {},false }
	}
	if n==0 || n>512 || len(src)-at!=int(n) { return {},false }
	r.name_at,r.name_len = u32(at),n
	return r,true
}

page_file :: proc(size,available: u64) -> bool {
	// Leave room for the archive directory. Crossing this threshold changes
	// the placement of ordinary files, never the size accepted by the cart.
	return size > MAX_FILE || size > available-min(available,MAX_FILE)
}
