package web

import "core:encoding/hex"
import "core:encoding/json"
import "core:fmt"
import "core:hash"
import "core:os"
import "core:strings"
import "../../core/assets"
import "../../sdk/odin/pins"

// The native desktop reads the same ordered set of images, verifying their
// metadata again on load. Only explicitly selected cartridges are published.
desktop :: proc(root,out:string, ids:[]string) -> string {
    if why := host_files(root,out,"",""); why!="" { return why }
    boot,why:=publish_catalog(root,out,ids,personal=true)
    if why!="" {return why}
    // Share the standalone room's ordered catalog, never private desktop additions.
    for &app in boot.apps {
        if app.id!="world" {continue}
        stock:=strings.fields(os.get_env("COMPUTER_WORKSPACE_APPS",context.allocator))
        if len(stock)==0 {return "World requires a baked workspace catalog"}
        app.workspace=make([]Entry,len(stock))
        for id,i in stock {
            if id=="world" || id=="stitch" {return "recursive workspace catalog"}
            for item in boot.apps {
                if item.id==id {app.workspace[i]=item;break}
            }
            if app.workspace[i].id=="" {return "incomplete workstation catalog"}
        }
    }
    for &app in boot.apps {app.flags=pins.desktop_flags(app.flags,app.inputs)}
    encoded,err:=json.marshal(boot)
    if err!=nil || !assets.write_source(fmt.aprintf("%s/boot.json",out),encoded) { return "cannot publish desktop manifest" }
    return ""
}

CATALOG :: #load("../../carts/catalog.txt",string)

// Serve the desktop from the authority's origin. The World entry points
// at the existing paged game image, never a second copy of the game.
room_catalog :: proc(root:string,catalog:Desktop,raw,code:[]byte,sha:string)->(Desktop,string) {
    desc,why:=assets.describe_application(raw)
    if why!="" || desc.info.id!="world" {return {},""}
    data,err:=os.read_entire_file(fmt.tprintf("%s/hosts/web/stitch.wasm",root),context.allocator)
    if err!=nil {return {},"missing compositor"}
    defer delete(data)
    self,issue:=compositor_entry(data,catalog)
    if issue!="" {return {},issue}
    desktop:=catalog
    n:=len(catalog.apps)
    desktop.apps=make([]Entry,n+2)
    copy(desktop.apps,catalog.apps)
    a:=desc.info
    desktop.apps[n]={a.id,a.title,desc.inputs,"game.wasm",sha,hash.crc32(code),a.category,
                     a.width,a.height,a.flags,desc.payload,len(code),catalog.apps}
    desktop.apps[n+1]=self
    for &entry in desktop.apps {entry.flags=pins.desktop_flags(entry.flags,entry.inputs)}
    return desktop,""
}

compositor_entry :: proc(data:[]byte,boot:Desktop)->(Entry,string) {
    desc,reason:=assets.describe_application(data)
    if reason!="" || desc.info.id!="stitch" {return {},"invalid compositor image"}
    a:=desc.info
    return {a.id,a.title,"",boot.cart_path,boot.cart_sha256,boot.cart_crc32,a.category,
            a.width,a.height,a.flags|pins.IMAGE_OUT|assets.KEYS,0,len(data),nil},""
}
    Entry :: struct {
        id,title,inputs,cart_path,cart_sha256:string,
        cart_crc32,category,default_w,default_h,flags,payload:u32,
        cart_bytes:int,
        workspace:[]Entry,
    }
    Desktop :: struct {
        cart_path,cart_sha256:string,
        cart_crc32:u32,
        cart_bytes:int,
        apps:[]Entry,
    }

publish_catalog :: proc(root,out:string,ids:[]string,personal:=false) -> (Desktop,string) {
    if err := os.make_directory_all(fmt.aprintf("%s/apps",out)); err!=nil && err!=.Exist { return {}, "cannot create apps directory" }
    // A personal desktop may launch its own verified image. Keep the
    // manifest finite and the shared room's stock catalog unchanged.
    boot := Desktop{apps=make([]Entry,len(ids)+int(personal))}
    app_dir:=os.get_env("COMPUTER_DESKTOP_APPS",context.temp_allocator)
    seen := make(map[string]bool)
    for i in -1..<len(ids) {
        name := "stitch.wasm"
        if i>=0 {
            if ids[i]=="stitch" || !assets.valid_id(ids[i]) || seen[ids[i]] { return {}, "invalid or duplicate desktop app" }
            seen[ids[i]]=true
            name=fmt.aprintf("apps/%s.wasm",ids[i])
        }
        source:=fmt.aprintf("%s/hosts/web/%s",root,name)
        if personal && i>=0 && app_dir!="" { source=fmt.aprintf("%s/%s.wasm",app_dir,ids[i]) }
        // A private desktop may bake its own canvas presets into Stitch.
        // Validate and hash the selected shell through the normal publisher.
        if personal && i<0 {
            if shell:=os.get_env("COMPUTER_DESKTOP_STITCH",context.temp_allocator);shell!="" {source=shell}
        }
        data,err:=os.read_entire_file(source,context.allocator)
        if err!=nil { return {}, fmt.aprintf("cannot load %s",name) }
        if !assets.write_source(fmt.aprintf("%s/%s",out,name),data) { return {}, fmt.aprintf("cannot publish %s",name) }
        digest:=assets.digest(data)
        sha:=string(hex.encode(digest[:]))
        if i<0 {
            boot.cart_path,boot.cart_sha256,boot.cart_crc32,boot.cart_bytes=name,sha,hash.crc32(data),len(data)
            if personal {
                entry,issue:=compositor_entry(data,boot)
                if issue!="" {return {},issue}
                boot.apps[len(ids)]=entry
            }
            continue
        }
        desc,why:=assets.describe_application(data)
        if why!="" { return {}, fmt.aprintf("%s: %s",name,why) }
        a:=desc.info
        if a.id!=ids[i] { return {}, fmt.aprintf("wrong desktop app in %s",name) }
        boot.apps[i]={a.id,a.title,desc.inputs,name,sha,hash.crc32(data),a.category,a.width,a.height,a.flags,desc.payload,len(data),nil}
    }
    // The gallery is a host page even when the room grants no Displays cart.
    if !seen["displays"] {
        data,err:=os.read_entire_file(fmt.aprintf("%s/hosts/web/apps/displays.wasm",root),context.allocator)
        if err!=nil || !assets.write_source(fmt.aprintf("%s/apps/displays.wasm",out),data) {
            return {}, "cannot publish display gallery cartridge"
        }
    }
    return boot,""
}
