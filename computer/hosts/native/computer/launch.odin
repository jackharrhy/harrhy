package computer

import "../odin/installed"

import "core:fmt"
import "core:time"
import "core:strings"
import "core:dynlib"
import "core:os"
import "core:strconv"
import "core:encoding/hex"
import sdl "vendor:sdl3"
import a "../../../core/assets"
import w "../../../core/wasm"
import e "../../../core/wasm/edge"
import kv "../../../core/kv3"
import "../odin/player"
import "../odin/platform"
import p "../odin/presenter"
import d "../odin/device"

@(private)
check_desktops :: proc(desk:^player.Desktop) -> bool {
    ok:=desk.faults==0
    for &pane,i in desk.panes {
        if nested:=pane.desktop; nested!=nil {
            live:=0
            for slot in nested.slots {if slot.attached {live+=1}}
            fmt.println("workspace",i,"live",live,"wires",len(nested.links),"faults",nested.faults,
                        "native root",nested.root.guest.linked.init!=nil,"native panes",player.native_count(nested))
            if !check_desktops(nested) {ok=false}
        }
    }
    return ok
}

relative :: proc(base,path: string) -> string {
    if path=="" || os.is_absolute_path(path) { return path }
    dir,_ := os.split_path(base)
    if dir=="" { return path }
    result,_ := os.join_path({dir,path},context.temp_allocator)
    return result
}

phase :: proc(stamp: ^time.Tick, label: string) {
    fmt.println("phase",label,time.tick_since(stamp^))
    stamp^=time.tick_now()
}

Unit :: struct {
    app: player.Player,
    guest: w.Session,
    desk: Desktop,
    window: ^platform.Window,
    program: installed.Program,
    remember: string,
    pack,compiled,raw_config: []byte,
    mounts: [dynamic]w.Mount,
    firmware: [2]e.Artifact,
    size: [2]u32,
    adapter: p.Adapter,
    reply: string,
}

release_unit :: proc(u:^Unit, idle: ^^p.Host=nil) {
    if u.window!=nil { u.window.redraw=nil }
    if u.app.message[0]!=0 { fmt.eprintln(string(cstring(&u.app.message[0]))) }
    player.close(&u.app,idle)
    w.close(&u.guest)
    if u.window!=nil {
        save_rect(u.window,u.remember)
        platform.close(u.window)
    }
    installed.release(&u.program)
    for item in u.mounts { delete(item.path) }
    delete(u.mounts)
    delete(u.desk.name)
    delete(u.desk.data)
    delete(u.remember)
    delete(u.pack)
    delete(u.compiled)
    delete(u.program.image)
    delete(u.raw_config)
    delete(u.reply)
    free(u)
}

launch :: proc(u:^Unit,limit:u64,description,input_file:string,idle:^^p.Host,shared:^p.Host=nil, direct:=false, hidden:=false, bench:=false, invitation:="") -> string {
    when player.PROFILE { stamp := time.tick_now() }
    if direct {
        u.raw_config=transmute([]byte)strings.clone("{}")
    } else {
        raw,issue:=os.read_entire_file(description,context.allocator)
        if issue!=nil { return "cannot read boot description" }
        u.raw_config=raw
    }
    raw_config:=u.raw_config
    doc, parse_err := kv.parse(string(raw_config))
    if parse_err.line!=0 { return fmt.tprintf("%s:%d:%d %s",description,parse_err.line,parse_err.col,parse_err.message) }
    defer delete(doc)
    for i:=1; i<len(doc); i=doc[i].next {
        switch doc[i].key {
        case "program","pack","executor","route":
            if doc[i].kind!=.String { return "expected a string in boot description" }
        case: return fmt.tprintf("unknown boot field %s",doc[i].key)
        }
    }
    name := kv.text(doc,0,"program")
    if direct { name=description }
    mode := kv.text(doc,0,"executor","auto")
    if mode!="auto" && mode!="wasm" { return "executor must be auto or wasm" }
    selected, reason := installed.select_program(name,relative(description,name),mode)
    if reason!="" { return reason }
    u.program=selected
    size := [2]u32{1280,800}
    title, prefix, accept := name,"mnt",""
    remember,icon := "",""
    aspect,paste,typing := false,false,false
    pack_path := relative(description,kv.text(doc,0,"pack"))
    if len(selected.manifest)>0 {
        spec, fault := kv.parse(string(selected.manifest))
        if fault.line!=0 { return "invalid cart.kv3" }
        defer delete(spec)
        title = kv.text(spec,0,"title",name)
        for field,i in ([2]string{"default_w","default_h"}) {
            value,ok := kv.as_number(spec,kv.get(spec,0,field))
            if limit==0 && ok && value>0 && value<=f64(max(i32)) { size[i]=u32(value) }
        }
        host := kv.get(spec,0,"host")
        accept = kv.text(spec,host,"accept")
        typing,paste,aspect = kv.flag(spec,host,"text"),kv.flag(spec,host,"paste"),kv.flag(spec,host,"aspect")
        icon=kv.text(spec,host,"icon")
        id:=kv.text(spec,0,"id")
        if !bench && selected.approved && limit==0 && installed.valid_id(id) && kv.flag(spec,host,"remember") {
            dir:=mailbox()
            if dir!="" {
                remember,_=os.join_path({dir,fmt.tprintf("%s.rect",id)},context.allocator)
                u.remember=remember
                delete(dir)
            }
        }
        mount := kv.text(spec,host,"mount")
        if mount!="" {
            if !installed.valid_id(mount) || mount=="open" { return "invalid mount" }
            prefix=fmt.tprintf("mnt/%s",mount)
        }
        pack_name := kv.text(spec,0,"pack")
        if selected.approved && pack_name!="" && pack_path=="" {
            _,base := os.split_path(pack_name)
            if base!=pack_name { return "expected a pack filename" }
            dir := installed.resources()
            path,_ := os.join_path({dir,base},context.temp_allocator)
            if os.exists(path) { pack_path=path }
        }
    }
    u.size=size
    if string(e.VersionGet()) != "0.18.0" { return "review WasmEdge ABI" }
    e.LogOff()
    cart := selected.image
    image := player.Image{cart,selected.digest,nil}
    desk:=&u.desk
    desk.accept=accept
    if pack_path != "" {
        raw, err := os.read_entire_file(pack_path,context.allocator)
        if err != nil { return "cannot read FGS1 pack" }
        u.pack = raw
        entries, why := a.mount(u.pack)
        if why != "" { return why }
        defer delete(entries)
        for file in entries {
            append(&u.mounts,w.Mount{fmt.aprintf("%s/%s",prefix,file.path),file.data})
        }
    }
    if accept!="" { append(&u.mounts,w.Mount{fmt.aprintf("mnt/open/revision.bin"),desk.revision[:]}) }
    if input_file!="" && accept=="" { return "program does not accept files" }
    image.mounts = u.mounts[:]
    DIR :: #config(PLAYER_AOT,"../../../target/migration/wasm/aot") + "/"
    validator := #load(DIR+"validator.input.wasm")
    code,compiled: []byte
    if selected.executor.init==nil { code,compiled=installed.compiled_cart(&selected) }
    u.compiled=compiled
    u.firmware = {
        {validator,#load(DIR+"validator.wasm")},
        {code,compiled},
    }
    sys := player.System{
        runtime={mode=.AOT,builtins=u.firmware[:]},
        validator=validator,
        available=u64(max(0,sdl.GetSystemRAM()))*1024*1024,
    }
    window: ^platform.Window
    if limit == 0 {
        window = platform.open(i32(size.x),i32(size.y),false,true,read_rect(remember))
        if window == nil { return "SDL window" }
    }
    u.window=window
    guest:=&u.guest
    guest.linked=selected.executor
    guest.compile_guest=selected.executor.init==nil && len(compiled)==0
    app:=&u.app
    when player.PROFILE { phase(&stamp,"files") }
    if !player.open(app,guest,window,idle,shared) { return "GPU open" }
    when player.PROFILE { phase(&stamp,"gpu") }
    adapter: p.Adapter
    p.describe(app.host,&adapter)
    u.adapter=adapter
    if selected.approved && name=="stitch" {
        route:=kv.text(doc,0,"route")
        prefs:=""
        profile:=os.get_env("COMPUTER_STITCH_PROFILE",context.temp_allocator)
        cp:player.Checkpoint
        if selected.library!=nil {
            if addr,ok:=dynlib.symbol_address(selected.library,"fe_cart_checkpoint"); ok { cp=player.Checkpoint(addr) }
        }
        if bench {profile=""}
        if window!=nil && !bench {
            base:=mailbox()
            defer delete(base)
            if base!="" {
                if profile!="" { prefs=fmt.tprintf("%s.audio.json",profile) }
                else { prefs=fmt.tprintf("%s/audio.json",base) }
            }
        }
        if why:=player.boot_stitch(app,sys,image,size,adapter,installed.resources(),route,prefs,profile,cp); why!="" { return why }
        guest=app.guest
    } else if why := player.boot_root(app,sys,image,size,adapter,events=selected.events); why != "" { return why }
    when player.PROFILE { phase(&stamp,"boot") }
    desk.app = app
    if input_file!="" {
        before := desk.revision
        drop(desk,input_file)
        if desk.revision==before { return "cannot open file" }
    }
    if window!=nil {
        window.user = desk
        window.paste,window.keys_only=paste && selected.approved,!typing
        if aspect {
            ratio:=f32(size.x)/f32(size.y)
            _=sdl.SetWindowAspectRatio(window.native,ratio,ratio)
        }
        if icon!="" { set_icon(window,guest.files[icon]) }
        _ = sdl.SetWindowTitle(window.native,strings.clone_to_cstring(title,context.temp_allocator))
        if accept!="" { window.drop_file = drop }
    }
    when player.PROFILE { phase(&stamp,"drop") }
    if invitation!="" {
        if u.app.desktop==nil {return "--join requires a Stitch desktop"}
        u.app.desktop.invitation=invitation
        u.app.desktop.invite=&u.app.desktop.invitation
    }
    if window != nil && !hidden && !platform.show(window) { return "show window" }
    return ""
}

run :: proc(limit: u64, description, input_file: string, idle: ^^p.Host, audition:=0, grant:string="", pane:u32=0, invitation:="") -> string {
    u:=new(Unit)
    defer release_unit(u,idle)
    if why:=launch(u,limit,description,input_file,idle,invitation=invitation); why!="" { return why }
    app,desk,guest,window:=&u.app,&u.desk,u.app.guest,u.window
    size,selected,adapter,compiled:=u.size,u.program,u.adapter,u.compiled
    when player.PROFILE { stamp:=time.tick_now() }
    when player.PROFILE { first := true }
    view := platform.Viewport{size,100}
    moved:=false
    for !app.closed && (limit == 0 || u64(guest.tick)<limit || app.stream.dirty) {
        if window!=nil { window.redraw=redraw }
        if why := player.drive(app,window,view); why != "" { return why }
        if window!=nil { window.redraw=nil }
        if grant!="" && !moved && guest.tick>=2 {
            if why:=player.delegate(app.desktop,pane,grant); why!="" {return why}
            moved=true
        }
        when player.PROFILE { if first { phase(&stamp,"first"); first=false } }
        if desk.failure!="" { return desk.failure }
        free_all(context.temp_allocator)
    }
    if grant!="" && !moved {return "pane did not start"}
    when player.PROFILE { phase(&stamp,"ticks") }
    p.poll(app.host,2)
    when player.PROFILE { phase(&stamp,"drain") }
    if selected.executor.init==nil {
        fmt.println("runtime aot")
        if guest.compile_guest { fmt.println("local code cache","hit" if guest.cache_hit else "compiled") }
    }
    fmt.println("native" if selected.executor.init!=nil else "wasm",selected.id,adapter.backend,"ticks",guest.tick,"frames",app.frames,"mounts",len(u.mounts))
    if limit != 0 {
        if desk:=app.desktop; desk!=nil {
            stats:=app.host.screen.gpu.canvas_stats
            fmt.println("Slug immutable bytes uploaded",stats.fixed,"reused",stats.reused)
            fmt.println("desktop nodes",len(desk.rack.nodes),"cables",len(desk.rack.cables),"processors",len(desk.rack.nodes),"faults",desk.faults,"armed",desk.rack.sound.armed,"restored",desk.restored,"authority",guest.authority,"native panes",player.native_count(desk),"native DSP",len(desk.rack.pool.native))
            if !check_desktops(desk) { return "desktop pane faults" }
        }
        if audition>0 {if why:=test_playback(app.desktop,audition); why!="" {return why}}
        if app.frames == 0 || u64(guest.tick)<limit { return "incomplete boot" }
        pixels := make([]byte,int(size.x)*int(size.y)*4)
        defer delete(pixels)
        if !d.read_pixels(&app.host.screen.gpu,app.host.output,pixels) { return "readback" }
        when player.PROFILE { phase(&stamp,"readback") }
    varied := false
        for i:=4; i<len(pixels); i+=4 {
            if string(pixels[i:i+3]) != string(pixels[:3]) { varied=true; break }
        }
        if !varied { return "uniform output" }
        if capture:=os.get_env("COMPUTER_CAPTURE_BGRA",context.temp_allocator); capture!="" {
            if !a.write_source(capture,pixels) { return "cannot create capture" }
        }
        digest := a.digest(pixels)
        when player.PROFILE { phase(&stamp,"hash") }
    fmt.println("BGRA",string(hex.encode(digest[:],context.temp_allocator)))
    }
    return ""
}

start :: proc() {
    if why:=player.open_library(installed.resources()); why!="" {fmt.eprintln(why); os.exit(1)}
    defer player.close_library()
    if len(os.args)>1 && os.args[1]=="--offer" {
        argc,host:=len(os.args),"127.0.0.1"
        if argc>=6 && os.args[argc-2]=="--bind" {
            host=os.args[argc-1]
            argc-=2
        }
        if argc!=4 && argc!=5 {fmt.eprintln("--offer CART PORT [BROWSER_ORIGIN] [--bind PRIVATE_IPV4]");os.exit(2)}
        origin:=""
        // An origin is an additional restriction on a browser grant.
        if argc==5 {
            origin=os.args[4]
            base,_,suffix:=strings.partition(strings.trim_prefix(origin,"http://"),":")
            port,ok:=strconv.parse_uint(suffix,10)
            if !strings.has_prefix(origin,"http://") || (base!="127.0.0.1" && base!="localhost") || !ok || port==0 || port>65535 {
                fmt.eprintln("expected a loopback browser origin");os.exit(2)
            }
        }
        port,ok:=strconv.parse_uint(os.args[3],10)
        if !ok || port<1 || port>65535 {fmt.eprintln("invalid executor port");os.exit(2)}
        DIR :: #config(PLAYER_AOT,"../../../target/migration/wasm/aot") + "/"
        validator:=#load(DIR+"validator.input.wasm")
        firmware:=[?]e.Artifact{{validator,#load(DIR+"validator.wasm")}}
        sys:=player.System{runtime={mode=.AOT,builtins=firmware[:]},validator=validator,available=u64(max(0,sdl.GetSystemRAM()))*1024*1024}
        e.LogOff()
        if why:=player.offer(sys,installed.resources(),os.args[2],i32(port),origin,host);why!="" {fmt.eprintln(why);os.exit(1)}
        return
    }
    d.trace_boot = os.get_env("COMPUTER_BOOT_TRACE",context.temp_allocator)=="1"
    if len(os.args)>1 && (os.args[1]=="open" || os.args[1]=="--serve" || os.args[1]=="--probe-host") {
        dir:=mailbox()
        if dir=="" { fmt.eprintln("no private player directory"); os.exit(1) }
        defer delete(dir)
        why:string
        if os.args[1]=="open" {
            if len(os.args)<3 || len(os.args)>4 { fmt.eprintln("open PROGRAM [FILE]"); os.exit(2) }
            why=request(dir,os.args[2],os.args[3] if len(os.args)==4 else "")
        } else {
            probe:=os.args[1]=="--probe-host"
            if probe && !player.PROFILE { os.exit(2) }
            why=serve(dir,probe)
        }
        if why!="" { fmt.eprintln(why); os.exit(1) }
        return
    }
    limit: u64
    audition,bench:int
    Boot :: struct {path,file: string}
    boots: [dynamic]Boot
    defer delete(boots)
    grant:string
    invitation:string
    pane:u32
    input_file := ""
    for i:=1; i<len(os.args); i+=2 {
        if i+1>=len(os.args) { fmt.eprintln("missing argument"); os.exit(2) }
        switch os.args[i] {
        case "--join": invitation=os.args[i+1]
        case "--delegate":
            port,separator,dir:=strings.partition(os.args[i+1],"=")
            n,ok:=strconv.parse_uint(port,10)
            if !ok || n>uint(max(u32)) || separator=="" || dir=="" {fmt.eprintln("--delegate PANE=GRANT_DIRECTORY"); os.exit(2)}
            grant,pane=dir,u32(n)
        case "--test-playback","--bench-midi":
            n,ok:=strconv.parse_uint(os.args[i+1],10)
            if !ok || (n!=64 && n!=256) {fmt.eprintln("playback fixture expects 64 or 256 notes"); os.exit(2)}
            if os.args[i]=="--bench-midi" {bench=int(n)} else {audition=int(n)}
        case "--headless":
            n,ok := strconv.parse_uint(os.args[i+1],10)
            if !ok || n==0 { fmt.eprintln("expected positive tick count"); os.exit(2) }
            limit=u64(n)
        case "--open":
            if len(boots)>0 { boots[len(boots)-1].file=os.args[i+1] }
            else { input_file=os.args[i+1] }
        case "--boot":
            append(&boots,Boot{os.args[i+1],input_file})
            input_file=""
        case: fmt.eprintln("unknown option",os.args[i]); os.exit(2)
        }
    }
    if audition>0 && limit==0 {fmt.eprintln("--test-playback requires --headless TICKS"); os.exit(2)}
    if len(boots)==0 {
        dir:=installed.resources()
        if dir=="" { fmt.eprintln("cannot locate boot.kv3"); os.exit(1) }
        description,_ := os.join_path({dir,"boot.kv3"},context.temp_allocator)
        append(&boots,Boot{description,input_file})
    }
    if bench>0 {
        if len(boots)!=1 || limit!=0 {fmt.eprintln("expected one interactive starter");os.exit(2)}
        if why:=bench_midi(boots[0].path,bench);why!="" {fmt.eprintln(why);os.exit(1)}
        return
    }
    if grant!="" && (len(boots)!=1 || audition!=0) {fmt.eprintln("delegate one desktop only"); os.exit(2)}
    if invitation!="" && len(boots)!=1 {fmt.eprintln("join from one desktop only");os.exit(2)}
    if len(boots)==1 && limit==0 && grant=="" && invitation=="" {
        dir:=mailbox()
        if dir=="" { fmt.eprintln("no private player directory"); os.exit(1) }
        defer delete(dir)
        if why:=serve(dir,false,boots[0].path,boots[0].file); why!="" { fmt.eprintln(why); os.exit(1) }
        return
    }
    idle: ^p.Host
    for boot,i in boots {
        when player.PROFILE { start:=time.tick_now() }
        slot := &idle if len(boots)>1 else nil
        why := run(limit,boot.path,boot.file,slot,audition,grant,pane,invitation)
        if why!="" { fmt.eprintln(why); if idle!=nil { p.destroy(idle) }; os.exit(1) }
        when player.PROFILE { fmt.println("session_us",i,i64(time.tick_since(start)/time.Microsecond)) }
    }
    if idle!=nil { p.destroy(idle) }
}
