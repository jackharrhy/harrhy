package player

import "core:encoding/json"
import "core:encoding/hex"
import "core:os"
import "core:fmt"
import "core:strings"
import a "../../../../core/assets"
import "../../../../sdk/odin/pins"
import w "../../../../core/wasm"
import "../instruments"
import sdl "vendor:sdl3"
import "../platform"
import p "../presenter"

discard_display :: proc(display:^Display) {
    for app in display.apps {
        delete(app.projection)
        delete(app.inputs)
        delete(app.image.cart)
    }
    delete(display.apps)
    free(display)
}

boot_stitch :: proc(app:^Player,sys:System,image:Image,size:[2]u32,gpu:p.Adapter,dir,route,preferences,profile:string,cp:Checkpoint) -> (reason:string) {
    display:=new(Display)
    display^={system=sys,compositor=image,size=size}
    defer if reason!="" && app.desktop==nil { discard_display(display) }
    if why:=load_catalog(display,dir); why!="" {return why}
    tmp:=context.temp_allocator
    saved:Saved_Rack
    if profile!="" && os.exists(profile) {
        raw,issue:=os.read_entire_file(profile,tmp)
        if issue!=nil || json.unmarshal(raw,&saved,.JSON,allocator=tmp)!=nil || len(saved.layout)==0 {
            return "invalid saved patch"
        }
        mounts:=make([]w.Mount,len(image.mounts)+1,tmp)
        copy(mounts,image.mounts)
        mounts[len(image.mounts)]={"mnt/resume/state.fgs1",saved.layout}
        display.compositor.mounts=mounts
    }
    d,why:=start(display,gpu,app.guest.linked,true,app.host.screen.window!=nil)
    if why!="" { return why }
    app.guest,app.desktop=d.root.guest,d
    display.compositor.mounts=image.mounts
    if len(saved.layout)>0 {
        delete_key(&d.root.guest.files,"mnt/resume/state.fgs1")
        if err:=restore_panels(d,saved); err!="" { return err }
        d.restored=true
    }
    if profile!="" { d.profile=strings.clone(profile); d.checkpoint=cp }
    when ODIN_OS==.Darwin && #config(COMPUTER_PRESENTER,false) {
        if preferences!="" && d.audible { instruments.preferences(d.rack.sound,preferences) }
    }
    if route!="" && !d.restored { append(&d.root.controls.events,w.Event(w.Open_Route(route))) }
    return ""
}

tick_stitch :: proc(app:^Player,d:^Desktop,view:platform.Viewport,cost:u64) -> string {
    c:=&d.root.controls
    sz:=p.logical(view)
    viewport(c,{sz.x,sz.y,view.dpr})
    c.modifiers=app.controls.modifiers
    editor:=d.rack.focus<u32(len(d.slots)) && d.slots[d.rack.focus].pins&a.KEYS!=0
    for ev in app.controls.events {
        if k,ok:=ev.(w.Key); ok && (!editor || k.state==0) {
            if instruments.key(d.rack.sound,k.code,k.state,k.mods) && !editor {continue}
        }
        if k,ok:=ev.(w.Key); ok && editor && d.audible && k.state==1 && k.mods&10!=0 && (k.code==6 || k.code==27) {
            d.panes[d.rack.focus].copy_until=sdl.GetTicks()+1000
        }
        append(&c.events,ev)
    }
    clear(&app.controls.events)
    if why:=step_desktop(d,f64(app.guest.dt)*1000/300,cost); why!="" { return why }
    d.frame.pixels,d.frame.dpr=view.pixels,view.dpr
    app.stream.ready,app.stream.dirty=d.root.stream.ready,d.frame.dirty!=0
    out:=&d.root.stream.submission
    if out.has_text { app.controls.has_text,app.controls.typing=true,out.typing }
    app.closed=out.close
    return ""
}

load_catalog :: proc(display:^Display,dir:string) -> string {
    Ref :: struct { id,cart_sha256:string }
    Entry :: struct { id,cart_sha256:string, workspace:[]Ref }
    Manifest :: struct { apps:[]Entry }
    tmp:=context.temp_allocator
    manifest,err:=os.read_entire_file(fmt.tprintf("%s/play/boot.json",dir),tmp)
    if err!=nil { return "cannot load desktop manifest" }
    index:Manifest
    if json.unmarshal(manifest,&index,.JSON,allocator=tmp)!=nil { return "invalid desktop manifest" }
    display.apps=make([]App,len(index.apps))
    for row,i in index.apps {
        if !a.valid_id(row.id) { return "invalid desktop app id" }
        if row.id=="stitch" {
            digest:=display.compositor.expected
            if row.cart_sha256!=string(hex.encode(digest[:],tmp)) {return "wrong desktop compositor"}
            child,why:=application(display.compositor)
            if why!="" {return why}
            child.image={}
            child.info.flags|=pins.IMAGE_OUT|a.KEYS
            display.apps[i]=child
            continue
        }
        data,issue:=os.read_entire_file(fmt.tprintf("%s/play/apps/%s.wasm",dir,row.id),context.allocator)
        if issue!=nil { return "missing desktop app" }
        digest:=a.digest(data)
        display.apps[i].image.cart=data
        if row.cart_sha256!=string(hex.encode(digest[:],tmp)) { return "desktop app changed" }
        child,why:=application({data,digest,nil})
        if why!="" { return why }
        display.apps[i]=child
        if child.info.id!=row.id { return "desktop app identity" }
    }
    // Children borrow verified images, never the outer profile or its grants.
    for row,i in index.apps {
        if len(row.workspace)==0 {continue}
        sub:=make([]App,len(row.workspace))
        display.apps[i].projection=sub
        for ref,j in row.workspace {
            for candidate,k in index.apps {
                if candidate.id!="stitch" && candidate.id==ref.id && candidate.cart_sha256==ref.cart_sha256 && len(candidate.workspace)==0 {
                    sub[j]=display.apps[k]
                    break
                }
            }
            if sub[j].info.id=="" {return "invalid projected desktop app"}
        }
    }
    for &app in display.apps {app.info.flags=pins.desktop_flags(app.info.flags,app.inputs)}
    return ""
}
