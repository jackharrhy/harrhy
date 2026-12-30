package presenter

import "core:fmt"
import "core:time"
import "core:strings"
import "core:os"
import "core:mem"
import d "../device"
import "../../../../core/shaders/bento"

Live_Source :: struct {
    body,label,original:string,
    program:u32,
    key:[2]u32,
    revision:u32,
    connected:bool,
    report:[1024]byte,
    used:int,
}

when CANVAS_COMPILER {
    patched_bento :: proc(h:^Host,pane:^d.Pane,input:^Input) {
        src:=input.code
        if pane.writer!={} && (src==nil || pane.writer!=src.key || pane.editing_program!=src.program) {
            if ok,why:=d.install(&pane.bank.library,&h.screen.gpu,&h.programs,input.stock,h.error[:]); !ok {
                fmt.eprintln("Bento restore",why)
                return
            }
            pane.writer,pane.revision={},0
        }
        if src==nil || src.revision==0 || pane.revision==src.revision {return}
        if src.program==0 || src.program>u32(len(input.stock)) {return}
        pane.writer,pane.revision,pane.editing_program=src.key,src.revision,src.program
        msg:=reload_program(h,pane,int(src.program-1),src.body)
        src.used=copy(src.report[:],msg)
    }

    // Only a local, explicit authoring grant can open a directory. Match
    // a single cart name and simple filenames, never paths from a map.
    live_dir:string
    checked_dir:bool
    watch_bento :: proc(h:^Host,pane:^d.Pane) {
        if !checked_dir {
            live_dir=os.get_env("COMPUTER_LIVE_BENTO",context.allocator)
            checked_dir=true
        }
        bank:=&pane.bank
        programs:=bank.library.programs
        if live_dir=="" || len(programs)==0 {return}
        now:=time.now()
        if time.diff(pane.checked,now)<150*time.Millisecond {return}
        pane.checked=now
        for program,i in programs {
            id,sep,name:=strings.partition(program.source.label,"/")
            if sep=="" || id=="" || id!=os.base(live_dir) || !strings.has_suffix(name,".mesh.bento") {continue}
            valid:=true
            for c in name {
                if !(c>='0' && c<='9' || c>='a' && c<='z' || c>='A' && c<='Z' || c=='_' || c=='-' || c=='.') {valid=false;break}
            }
            if !valid {continue}
            if len(pane.modified)!=len(programs) {
                delete(pane.modified)
                pane.modified=make([]time.Time,len(programs))
            }
            path:=fmt.tprintf("%s/%s",live_dir,name)
            info,err:=os.stat(path,context.temp_allocator)
            if err!=nil || info.modification_time==pane.modified[i] {continue}
            data,why:=os.read_entire_file(path,context.temp_allocator)
            if why!=nil || len(data)==0 {continue}
            pane.modified[i]=info.modification_time
            reload_program(h,pane,i,string(data))
            return
        }
    }

    reload_program :: proc(h:^Host,pane:^d.Pane,index:int,source:string) -> string {
        lib:=&pane.bank.library
        next:=make([]d.Source_Code,len(lib.programs),context.temp_allocator)
        for pr,i in lib.programs {next[i]=pr.source}
        code:=&next[index]
        arena:mem.Dynamic_Arena
        mem.dynamic_arena_init(&arena)
        defer mem.dynamic_arena_destroy(&arena)
        previous:=context.allocator
        context.allocator=mem.dynamic_arena_allocator(&arena)
        seed:bento.Seed
        _,text,why:=bento.cart(&seed,code.label,source)
        context.allocator=previous
        if why!="" {fmt.eprintln("Keeping last good shader",code.label,why);return strings.clone(why,context.temp_allocator)}
        text=strings.trim_space(text)
        if text==strings.trim_space(code.text) {return "Live"}
        code.text,code.warm=text,true
        label:=code.label
        message:[4096]byte
        if ok,log:=d.install(lib,&h.screen.gpu,&h.programs,next,message[:]); !ok {
            fmt.eprintln("Keeping last good shader",label,log)
            return strings.clone(log,context.temp_allocator)
        }
        fmt.println("Live Bento",lib.programs[index].source.label)
        return "Live"
    }
}
