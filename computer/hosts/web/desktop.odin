package web

import "core:encoding/hex"
import "core:encoding/json"
import "core:fmt"
import "core:hash"
import "core:os"
import "../../core/assets"

// The native desktop reads the same ordered set of images, verifying their
// metadata again on load. Only explicitly selected cartridges are published.
desktop :: proc(root,out:string, ids:[]string) -> string {
    if why := host_files(root,out,"",""); why!="" { return why }
    boot,why:=publish_catalog(root,out,ids)
    if why!="" {return why}
    encoded,err:=json.marshal(boot)
    if err!=nil || !assets.write_source(fmt.aprintf("%s/boot.json",out),encoded) { return "cannot publish desktop manifest" }
    return ""
}

CATALOG :: #load("../../carts/catalog.txt",string)
    Entry :: struct {
        id,title,inputs,cart_path,cart_sha256:string,
        cart_crc32,category,default_w,default_h,flags,payload:u32,
        cart_bytes:int,
    }
    Desktop :: struct {
        cart_path,cart_sha256:string,
        cart_crc32:u32,
        cart_bytes:int,
        apps:[]Entry,
    }

publish_catalog :: proc(root,out:string,ids:[]string) -> (Desktop,string) {
    if err := os.make_directory_all(fmt.aprintf("%s/apps",out)); err!=nil && err!=.Exist { return {}, "cannot create apps directory" }
    boot := Desktop{apps=make([]Entry,len(ids))}
    app_dir:=os.get_env("COMPUTER_DESKTOP_APPS",context.temp_allocator)
    seen := make(map[string]bool)
    for i in -1..<len(ids) {
        name := "stitch.wasm"
        if i>=0 {
            if !assets.valid_id(ids[i]) || seen[ids[i]] { return {}, "invalid or duplicate desktop app" }
            seen[ids[i]]=true
            name=fmt.aprintf("apps/%s.wasm",ids[i])
        }
        source:=fmt.aprintf("%s/hosts/web/%s",root,name)
        if i>=0 && app_dir!="" { source=fmt.aprintf("%s/%s.wasm",app_dir,ids[i]) }
        data,err:=os.read_entire_file(source,context.allocator)
        if err!=nil { return {}, fmt.aprintf("cannot load %s",name) }
        if !assets.write_source(fmt.aprintf("%s/%s",out,name),data) { return {}, fmt.aprintf("cannot publish %s",name) }
        digest:=assets.digest(data)
        sha:=string(hex.encode(digest[:]))
        if i<0 {
            boot.cart_path,boot.cart_sha256,boot.cart_crc32,boot.cart_bytes=name,sha,hash.crc32(data),len(data)
            continue
        }
        desc,why:=assets.describe_application(data)
        if why!="" { return {}, fmt.aprintf("%s: %s",name,why) }
        a:=desc.info
        if a.id!=ids[i] { return {}, fmt.aprintf("wrong desktop app in %s",name) }
        boot.apps[i]={a.id,a.title,desc.inputs,name,sha,hash.crc32(data),a.category,a.width,a.height,a.flags,desc.payload,len(data)}
    }
    return boot,""
}
