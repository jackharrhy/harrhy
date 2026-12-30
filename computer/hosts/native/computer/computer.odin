package computer

import "core:fmt"
import "core:os"
import "core:time"
import "core:strings"
import sdl "vendor:sdl3"
import "../odin/player"
import "../odin/platform"
import audio "../odin/audio"
import p "../odin/presenter"

Computer :: struct {
    gpu: ^p.Host,
    windows: [dynamic]^Unit,
    dir: string,
    test: bool,
    quit: bool,
}

answer :: proc(c:^Computer,u:^Unit,result:string) {
    if u.reply=="" { fmt.eprintln(result); return }
    if !publish(c.dir,u.reply,transmute([]byte)result) { fmt.eprintln("player reply failed") }
    delete(u.reply)
    u.reply=""
}

accept_request :: proc(c:^Computer,request,reply:string) {
    u:=new(Unit)
    u.reply=strings.clone(reply)
    ok:=false
    defer if !ok { release_unit(u) }
    at:=strings.index(request,"\x00")
    if at<=0 { answer(c,u,"bad open request"); return }
    name,file:=request[:at],request[at+1:]
    if c.gpu==nil {
        message:[4096]byte
        c.gpu=p.create(nil,message[:])
        if c.gpu==nil { answer(c,u,"cannot start GPU"); return }
    }
    why:=launch(u,1 if c.test else 0,name,file,nil,c.gpu,c.windows[:],!strings.has_suffix(name,".kv3"))
    if why!="" { answer(c,u,why); return }
    if u.window!=nil {
        u.window.managed=true
        u.window.redraw=redraw
    }
    when player.PROFILE {
        if c.test {
            // Exercise the real pull callbacks with silent data on SDL's dummy driver.
            samples:[2048]f32
            audio.begin(&u.app.audio)
            _=audio.stage(&u.app.audio,samples[:],2,true)
            audio.publish(&u.app.audio)
            if !platform.update(&u.app.playback,&u.app.audio) || u.app.playback.output==nil || (u.app.playback.output.stream!=nil && sdl.GetAudioStreamDevice(u.app.playback.output.stream)!=platform.playback_device) {
                answer(c,u,"audio open failed")
                return
            }
        }
    }
    append(&c.windows,u)
    ok=true
}

inbox :: proc(c:^Computer) {
    entries,err:=os.read_directory_by_path(c.dir,-1,context.temp_allocator)
    if err!=nil { return }
    for item in entries {
        if item.type!=.Regular || !strings.has_prefix(item.name,"request-") || !strings.has_suffix(item.name,".open") { continue }
        path,_:=os.join_path({c.dir,item.name},context.temp_allocator)
        raw,issue:=os.read_entire_file(path,context.temp_allocator)
        if issue!=nil || os.remove(path)!=nil { continue }
        reply:=fmt.tprintf("%s.done",path[:len(path)-5])
        accept_request(c,string(raw),reply)
    }
}

events :: proc(c:^Computer) {
    event:sdl.Event
    for sdl.PollEvent(&event) {
        if event.type==.QUIT { c.quit=true; return }
        target:=sdl.GetWindowFromEvent(event)
        if target==nil && event.type==.USER { target=sdl.GetKeyboardFocus() }
        for u in c.windows {
            if u.window.native!=target || u.app.closed { continue }
            translated:=platform.dispatch(u.window,&event)
            if translated.kind!=.Skip {
                if why:=player.handle(&u.app,translated,max(u64)); why!="" { u.desk.failure=why }
            }
            break
        }
    }
}

serve :: proc(dir:string,test:bool, initial:string="", file:string="") -> string {
    lock,problem:=owner(dir)
    if lock==nil {
        if initial!="" && problem=="" { return request(dir,initial,file) }
        return problem
    }
    defer if test { _=publish(dir,fmt.tprintf("%s/stopped",dir),nil) }
    defer os.close(lock)
    c:=Computer{dir=dir,test=test}
    defer {
        for u in c.windows { answer(&c,u,"player stopped"); release_unit(u) }
        delete(c.windows)
        if c.gpu!=nil { p.destroy(c.gpu) }
    }
    if initial!="" {
        accept_request(&c,fmt.tprintf("%s\x00%s",initial,file),"")
        if len(c.windows)==0 { return "failed initial boot" }
    }
    last:=time.tick_now()
    trim:=last
    scan:=true
    for !c.quit {
        defer free_all(context.temp_allocator)
        if scan || time.tick_since(last)>8*time.Millisecond {
            inbox(&c)
            last=time.tick_now()
            scan=false
        }
        if test && os.exists(fmt.tprintf("%s/stop",dir)) { break }
        if len(c.windows)==0 { break }
        if time.tick_since(trim)>=time.Second {
            trim=time.tick_now()
            for u in c.windows { p.trim_idle(u.app.host,trim) }
        }
        if test {
            close:=fmt.tprintf("%s/close-first",dir)
            if os.exists(close) && os.remove(close)==nil { c.windows[0].app.closed=true }
        } else { events(&c) }
        for i:=len(c.windows)-1;i>=0;i-=1 {
            u:=c.windows[i]
            if !u.app.closed && u.desk.failure=="" && (!test || u.app.frames==0) {
                u.desk.failure=player.drive(&u.app,u.window,{u.size,100})
            }
            if u.app.closed || u.desk.failure!="" {
                reason:=u.desk.failure if u.desk.failure!="" else "closed before first frame"
                if u.desk.failure!="" { fmt.eprintln(reason) }
                answer(&c,u,reason)
                release_unit(u)
                unordered_remove(&c.windows,i)
                continue
            }
            if u.reply!="" && u.app.frames>0 {
                if test { p.poll(u.app.host,2) }
                runtime:="native" if u.program.executor.init!=nil else "aot"
                answer(&c,u,fmt.tprintf("OK pid=%d windows=%d executor=%s audio=%d",os.get_pid(),len(c.windows),runtime,platform.playback_device))
            }
        }
        time.sleep(time.Millisecond)
    }
    return ""
}
