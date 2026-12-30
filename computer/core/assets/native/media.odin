package native

import "base:runtime"
import "core:os"
import a ".."

@(export)
fb_assets_media_pack :: proc "c"(src,dst: string, pin: ^a.Media_Pin, sha: ^a.Digest, err: ^a.Error) {
	context = runtime.default_context()
	pin^,sha^,err.reason = a.media_pack(src,dst)
	err.kind = .Asset
}

@(export)
fb_assets_media_open :: proc "c"(pin: []byte, media: ^a.Media) -> bool {
	context = runtime.default_context()
	ok: bool
	media^,ok = a.media_open(pin)
	return ok
}

@(export)
fb_assets_media_read :: proc "c"(media: ^a.Media, path: string, offset: u64, dst: []byte) -> int {
	context = runtime.default_context()
	n,ok := a.media_read(media^,path,offset,dst)
	return n if ok else -1
}

@(export)
fb_assets_media_range :: proc "c"(media: ^a.Media, path: string, first,last: u64, dst: []byte) -> bool {
	context = runtime.default_context()
	// HTTP transports include the tree. The receiving worker verifies the page.
	if first > last || last >= u64(media.stored) || last-first >= a.MEDIA_PAGE || last-first+1 != u64(len(dst)) { return false }
	file,e := os.open(path)
	if e != nil { return false }
	defer os.close(file)
	if size,why := os.file_size(file); why!=nil || size!=media.stored { return false }
	got,err := os.read_at(file,dst,i64(first))
	return err==nil && got==len(dst)
}

@(export)
fb_assets_media_page_file :: proc "c"(size,available: u64) -> bool {
	context = runtime.default_context()
	return a.page_file(size,available)
}

@(export)
fb_assets_file_request :: proc "c"(read: bool, src: []byte, out: ^a.File_Request) -> bool {
	context = runtime.default_context()
	ok: bool
	out^,ok = a.file_request(read,src)
	return ok
}

@(export)
fb_assets_restore_cart :: proc "c"(raw: []byte, cart,dest: string, mode: a.Restore, err: ^a.Error) {
	context = runtime.default_context()
	err^ = {a.restore_cart(raw,cart,dest,mode),.Asset}
}
