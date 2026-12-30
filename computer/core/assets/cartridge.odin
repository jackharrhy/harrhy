// Cart projects keep their portable source names across build and unpack.
// Media companions are derived solely from the verified descriptor.
package assets

import "core:encoding/hex"
import "core:os"
import "core:strings"

cart_path :: proc(name: string) -> string {
	if why := virtual_path(name); why != "" { return why }
	if len(name) > 200 || strings.count(name,"/") >= 12 { return "cart path too deep or long" }
	it := name
	for part in strings.split_iterator(&it,"/") {
		if len(part)>128 || part[0]=='.' || strings.contains(part,"..") { return "invalid pocket filename" }
		for c in part {
			if !('a'<=c && c<='z' || 'A'<=c && c<='Z' || '0'<=c && c<='9' || c=='_' || c=='-' || c=='.') {
				return "invalid pocket filename"
			}
		}
	}
	return ""
}

media_path :: proc(name: string) -> string {
	if why := cart_path(name); why!="" { return why }
	for prefix in ([]string{"info/","src/","carts/"}) {
		if len(name)>=len(prefix) && strings.equal_fold(name[:len(prefix)],prefix) { return "reserved media path" }
	}
	return ""
}

@(private)
companion :: proc(cart: string, pin: []byte) -> string {
	key := digest(pin)
	key_hex := hex.encode(key[:])
	defer delete(key_hex)
	dir := os.dir(cart)
	return strings.concatenate({dir,"/" if len(dir)>0 else "",string(key_hex),".fbrom"})
}

// Extracts the authenticated bytes. A bundle copy also retains the index.
// Both paths use the same ancestry checks as the live reader.
@(private)
transfer :: proc(m: Media, src,dst: string, bundle: bool, page: []byte) -> (reason: string) {
	info,e := os.stat_do_not_follow_links(src,context.allocator)
	if e != nil { return "missing cartridge media" }
	defer os.file_info_delete(info,context.allocator)
	if info.type != .Regular || info.size != m.stored { return "invalid cartridge media length or type" }
	f,err := os.open(src)
	if err!=nil { return "cannot open cartridge media" }
	defer os.close(f)
	out,why := os.open(dst,{.Write,.Create,.Excl})
	if why!=nil { return "cannot create cartridge file" }
	defer if reason != "" { os.remove(dst) }
	defer os.close(out)
	for pos := i64(0); pos<m.length; {
		if !media_page(f,0,m.length,pos/MEDIA_PAGE,m.root,page) { return "corrupt cartridge media" }
		part := page[:min(m.length-pos,MEDIA_PAGE)]
		if wrote,bad := os.write(out,part); bad!=nil || wrote!=len(part) { return "short media write" }
		pos += i64(len(part))
	}
	if bundle {
		for pos := m.length; pos<m.stored; {
			part := page[:min(m.stored-pos,MEDIA_PAGE)]
			if got,bad := os.read_at(f,part,pos); bad!=nil || got!=len(part) { return "short media index" }
			if wrote,bad := os.write(out,part); bad!=nil || wrote!=len(part) { return "short index write" }
			pos += i64(len(part))
		}
	}
	if os.sync(out)!=nil { return "cannot flush cartridge media" }
	return ""
}

// Create exclusively so an export cannot overwrite an unrelated file.
write_source :: proc(path: string, data: []byte) -> bool {
	f,e := os.open(path,{.Write,.Create,.Excl})
	if e!=nil { return false }
	n,err := os.write(f,data)
	return os.close(f)==nil && err==nil && n==len(data)
}

Restore :: enum u8 {Unpack, Bundle, Preview}

// Unpack into a new directory, or copy only this image's media into a bundle.
// The CLI verifies source provenance before requesting unpack.
restore_cart :: proc(raw: []byte, cart,dest: string, mode: Restore) -> (reason: string) {
	bundle := mode != .Unpack
	items,problem := mount(raw)
	if problem!="" { return problem }
	defer delete(items)
	found := false
	seen: map[string]bool
	defer {
		for key in seen { delete(key) }
		delete(seen)
	}
	paged := make([]bool,len(items))
	defer delete(paged)
	for &item,i in items {
		found ||= item.path=="src/cart.kv3"
		if strings.has_prefix(item.path,"info/media/") {
			item.path = strings.trim_prefix(item.path,"info/media/")
			if why := media_path(item.path); why!="" { return why }
			if _,ok := media_open(item.data); !ok { return "invalid media descriptor" }
			paged[i] = true
		} else if bundle {
			continue
		} else if strings.has_prefix(item.path,"info/") {
			item.path = ""
			continue
		} else {
			item.path = strings.trim_prefix(item.path,"src/")
			if why := cart_path(item.path); why!="" { return why }
		}
		key := strings.to_lower(item.path)
		if key in seen { delete(key); return "duplicate extracted file" }
		seen[key] = true
	}
	if !bundle {
		if !found { return "legacy sources have no cart.kv3" }
		if os.make_directory(dest)!=nil { return "could not create new directory for unpack" }
	}
	defer if !bundle && reason!="" { os.remove_all(dest) }
	page := make([]byte,MEDIA_PAGE)
	defer delete(page)
	for item,i in items {
		if item.path=="" || bundle && !paged[i] { continue }
		path := strings.concatenate({dest,"/",item.path})
		defer delete(path)
		if !bundle {
			if err := os.make_directory_all(os.dir(path)); err!=nil && err!=.Exist { return "cannot create project directories" }
		}
		if !paged[i] {
			if !write_source(path,item.data) { return "cannot write project file" }
			continue
		}
		m,_ := media_open(item.data)
		src := companion(cart,item.data)
		defer delete(src)
		if bundle {
			dst := strings.concatenate({dest,"/",os.base(src)})
			defer delete(dst)
			if os.exists(dst) {
				// A shared volume from an earlier cart must itself verify.
				if !verify_media(m,dst,page) { return "invalid shared media in bundle" }
				continue
			}
			// A private, temporary preview can share disk blocks. The reader
			// checks type, length and each page on demand, as for a normal boot.
			if mode == .Preview && os.link(src,dst) == nil { continue }
			if err := transfer(m,src,dst,true,page); err!="" { return err }
		} else if err := transfer(m,src,path,false,page); err!="" { return err }
	}
	return ""
}

@(private)
verify_media :: proc(m: Media, path: string, page: []byte) -> bool {
	info,e := os.stat_do_not_follow_links(path,context.allocator)
	if e!=nil { return false }
	defer os.file_info_delete(info,context.allocator)
	if info.type!=.Regular || info.size!=m.stored { return false }
	f,err := os.open(path)
	if err!=nil { return false }
	defer os.close(f)
	for pos := i64(0); pos<m.length; pos+=MEDIA_PAGE {
		if !media_page(f,0,m.length,pos/MEDIA_PAGE,m.root,page) { return false }
	}
	return true
}
