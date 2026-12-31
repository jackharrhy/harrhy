package computer

import "base:runtime"
import "core:fmt"
import "core:os"
import "core:strings"
import le "core:encoding/endian"
import "../odin/player"
import w "../../../core/wasm"
import "../odin/platform"
import sdl "vendor:sdl3"

Desktop :: struct {
    app: ^player.Player,
    revision: [4]byte,
    data: []byte,
    name, accept: string,
    failure: string,
}

// SDL's modal resize loop can block the outer pump until mouse-up.
redraw :: proc "c"(user: rawptr) {
    context = runtime.default_context()
    desk := (^Desktop)(user)
    if desk.failure!="" || desk.app.closed { return }
    desk.failure = player.advance(desk.app,{},true,max(u64))
}

drop :: proc(user: rawptr, path: string) {
    desk := (^Desktop)(user)
    _, title := os.split_path(path)
    allowed := false
    lower := strings.to_lower(title,context.temp_allocator)
    for suffix in strings.split(desk.accept," ",context.temp_allocator) {
        if suffix!="" && (suffix=="*" || strings.has_suffix(lower,suffix)) { allowed=true }
    }
    info, issue := os.stat(path,context.temp_allocator)
    if !allowed || issue!=nil || info.type!=.Regular {
        fmt.eprintln("Expected a regular file matching",desk.accept)
        return
    }
    guest := desk.app.guest
    if info.size>i64(guest.max_file) { fmt.eprintln("File exceeds guest grant",guest.max_file); return }
    data:[]byte
    if strings.has_suffix(lower,".fur") {
        decoded,why:=player.read_pattern_drop(path)
        if why!="" {fmt.eprintln(why);return}
        if len(decoded)>int(guest.max_file) {delete(decoded);fmt.eprintln("Score exceeds guest file grant");return}
        data=decoded
    } else {
        bytes,err:=os.read_entire_file(path,context.allocator)
        if err!=nil {fmt.eprintln("Cannot read",title);return}
        data=bytes
    }
    delete(desk.data)
    delete(desk.name)
    desk.name,desk.data = strings.clone(title),data
    if desk.app.desktop!=nil && desk.app.desktop.standalone {
        guest.files["mnt/pin/drop.bin"]=data
        append(&desk.app.controls.events,w.Event(w.Open_Route("/canvas/drop")))
    }
    guest.files["mnt/open/name"] = transmute([]byte)desk.name
    guest.files["mnt/open/data"] = data
    rev,_ := le.get_u32(desk.revision[:],.Little)
    le.put_u32(desk.revision[:],.Little,rev+1)
}

read_rect :: proc(path: string) -> platform.Rect {
    if path=="" { return {} }
    buf,err := os.read_entire_file(path,context.temp_allocator)
    if err!=nil || len(buf)!=16 { return {} }
    r: platform.Rect
    for field,i in ([4]^i32{&r.x,&r.y,&r.w,&r.h}) {
        value,_ := le.get_u32(buf[4*i:],.Little)
        field^=i32(value)
    }
    if r.w<=0 || r.h<=0 { return {} }
    return r
}

save_rect :: proc(window: ^platform.Window, path: string) {
    if window==nil || path=="" { return }
    r := platform.rect(window)
    if r.w<=0 || r.h<=0 { return }
    buf: [16]byte
    for value,i in ([4]i32{r.x,r.y,r.w,r.h}) { le.put_u32(buf[4*i:],.Little,u32(value)) }
    if os.write_entire_file(path,buf[:])!=nil { fmt.eprintln("Cannot save window geometry") }
}

set_icon :: proc(window: ^platform.Window, data: []byte) {
    if len(data)==0 { return }
    stream := sdl.IOFromConstMem(raw_data(data),uint(len(data)))
    if stream==nil { return }
    surface := sdl.LoadBMP_IO(stream,true)
    if surface==nil { return }
    defer sdl.DestroySurface(surface)
    _=sdl.SetWindowIcon(window.native,surface)
}
