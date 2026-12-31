package assets

import "core:os"

// The executable embeds the release identity, code digest, FMR1 pin and a
// compact FGS1 of file spans. The external file supplies only verified pages.
Paged_Archive :: struct {
	image, code: Digest,
	media: Media,
	file: ^os.File,
	spans: map[string]File_Span,
	scratch: []byte,
	directory: Directory_Page,
	last: i64,
	reads, bytes: u64,
}

File_Span :: struct { at, size: int }

split_archive :: proc(src, dst: string) -> ([]byte,string) {
	raw,issue := os.read_entire_file(src,context.allocator)
	if issue != nil { return nil,"cannot read cartridge" }
	defer delete(raw)
	return split_image(src,dst,raw)
}

split_image :: proc(src,dst:string, raw:[]byte) -> ([]byte,string) {
	m,why := scan(raw,.Compile)
	if why != "" || m.data_at == 0 { return nil,"expected cartridge with fb_data" }
	payload := raw[m.data_at:]
	items,err := mount(payload)
	if err != "" { return nil,err }
	defer delete(items)
	ranges := make([][8]byte,len(items))
	defer delete(ranges)
	for &item,i in items {
		if len(item.data) != 0 {
			at := uintptr(raw_data(item.data))-uintptr(raw_data(payload))
			put(ranges[i][:],0,int(at))
			put(ranges[i][:],4,len(item.data))
		}
		item.data = ranges[i][:]
	}
	table,problem := pack(items)
	if problem != "" { return nil,problem }
	defer delete(table)
	pin,sha,reason := media_pack(src,dst,i64(m.data_at))
	if reason != "" { return nil,reason }
	if sha != digest(payload) { return nil,"cartridge changed while packaging" }
	image,code := digest(raw),digest(raw[:m.code_end])
	index := make([]byte,64+len(pin)+len(table))
	copy(index,image[:])
	copy(index[32:],code[:])
	copy(index[64:],pin[:])
	copy(index[64+len(pin):],table)
	return index,""
}

paged_close :: proc(p: ^Paged_Archive) {
	if p.file != nil { os.close(p.file) }
	delete(p.spans)
	delete(p.scratch)
	delete(p.directory.data)
	p^ = {}
}

// Name strings borrow the immutable, linked index for the session's lifetime.
paged_open :: proc(p: ^Paged_Archive, path: string, index: []byte) -> (reason: string) {
	if p.file != nil { return "archive already open" }
	header :: 64+size_of(Media_Pin)
	if len(index) < header { return "truncated game index" }
	m,valid := media_open(index[64:header])
	if !valid { return "bad game pack pin" }
	items,err := mount(index[header:])
	if err != "" { return err }
	defer delete(items)
	defer if reason != "" { paged_close(p) }
	for item in items {
		if len(item.data) != 8 { return "bad file span" }
		span := File_Span{get(item.data,0),get(item.data,4)}
		if i64(span.at)+i64(span.size) > m.length { return "file outside game pack" }
		p.spans[item.path] = span
	}
	copy(p.image[:],index[:32])
	copy(p.code[:],index[32:64])
	return open_pages(p,path,m)
}

open_pages :: proc(p: ^Paged_Archive, path: string, m: Media) -> string {
	file,issue := os.open(path)
	if issue != nil { return "cannot open paged media" }
	if size,e := os.file_size(file); e != nil || size != m.stored {
		os.close(file)
		return "paged media length mismatch"
	}
	p.file = file
	p.media,p.last = m,-1
	p.scratch = make([]byte,MEDIA_PAGE)
	if m.length > MEDIA_PAGE { p.directory.data = make([]byte,MEDIA_PAGE) }
	return ""
}

// One verified page per session handles adjacent short reads. Never mark
// scratch resident before its entire authentication path has passed.
paged_read :: proc(p: ^Paged_Archive, span: File_Span, offset: u64, dst: []byte) -> (int,bool) {
	if p.file == nil || span.at < 0 || span.size < 0 || offset > u64(span.size) ||
	   i64(span.at) > p.media.length-i64(span.size) { return 0,false }
	n := min(len(dst),span.size-int(offset))
	for done := 0; done < n; {
		at := i64(span.at)+i64(offset)+i64(done)
		index := at/MEDIA_PAGE
		if index != p.last {
			p.last = -1
			if !media_page(p.file,0,p.media.length,index,p.media.root,p.scratch,&p.directory) {
				for &b in dst[:done] { b = 0 }
				return 0,false
			}
			p.last = index
			p.reads += 1
			p.bytes += u64(min(p.media.length-index*MEDIA_PAGE,MEDIA_PAGE))
		}
		done += copy(dst[done:n],p.scratch[at%MEDIA_PAGE:])
	}
	return n,true
}
