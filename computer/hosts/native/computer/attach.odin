package computer

import "../odin/installed"

import "core:os"
import "core:strings"
import "core:fmt"
import "core:time"
import "core:encoding/hex"
import a "../../../core/assets"

// The owner is the graphical process, not a network listener. Atomic rename
// publishes one request. Only the process holding the OS lock may take it.
mailbox :: proc() -> string {
    when #config(COMPUTER_FRAME_PROFILE,false) {
        temp:=os.get_env("COMPUTER_PROBE_DIR",context.allocator)
        if temp!="" { return temp }
    }
    root,err:=os.user_cache_dir(context.temp_allocator)
    if err!=nil || root=="" { return "" }
    exe,problem:=os.get_executable_path(context.temp_allocator)
    if problem!=nil { return "" }
    hash:=a.digest(transmute([]byte)exe)
    key:=string(hex.encode(hash[:],context.temp_allocator))
    dir,e:=os.join_path({root,"computerjack","windows",key},context.allocator)
    if e!=nil { return "" }
    if why:=os.make_directory_all(dir,{.Read_User,.Write_User,.Execute_User}); why!=nil && why!=.Exist {
        delete(dir)
        return ""
    }
    return dir
}

owner :: proc(dir:string) -> (^os.File,string) {
    path,_:=os.join_path({dir,"owner"},context.temp_allocator)
    f,err:=os.open(path,{.Read,.Write,.Create})
    if err!=nil { return nil,"cannot open player lock" }
    if !claim(f) { os.close(f); return nil,"" }
    return f,""
}

publish :: proc(dir,path:string, bytes:[]byte) -> bool {
    f,err:=os.create_temp_file(dir,"pending-*")
    if err!=nil { return false }
    tmp:=strings.clone(os.name(f),context.temp_allocator)
    n,issue:=os.write(f,bytes)
    os.close(f)
    if issue!=nil || n!=len(bytes) || os.rename(tmp,path)!=nil {
        os.remove(tmp)
        return false
    }
    return true
}

request :: proc(dir,name,file:string) -> string {
    path:=name
    if !installed.valid_id(name) {
        if !strings.has_suffix(name,".wasm") && !strings.has_suffix(name,".kv3") { return "expected installed cart, Wasm or boot description" }
        absolute,err:=os.get_absolute_path(name,context.temp_allocator)
        if err!=nil { return "invalid path" }
        path=absolute
    }
    input:=file
    if file!="" {
        absolute,err:=os.get_absolute_path(file,context.temp_allocator)
        if err!=nil { return "invalid file" }
        input=absolute
    }
    base:=fmt.tprintf("%s/request-%d-%d",dir,os.get_pid(),time.time_to_unix_nano(time.now()))
    req,reply:=fmt.tprintf("%s.open",base),fmt.tprintf("%s.done",base)
    if !publish(dir,req,transmute([]byte)fmt.tprintf("%s\x00%s",path,input)) { return "cannot publish open request" }
    defer os.remove(req)
    defer os.remove(reply)
    start:=time.tick_now()
    launched:=false
    for {
        if os.exists(reply) {
            data,err:=os.read_entire_file(reply,context.temp_allocator)
            if err!=nil { return "cannot read open reply" }
            if !strings.has_prefix(string(data),"OK ") { return string(data) }
            fmt.println(string(data))
            return ""
        }
        if !launched {
            f,why:=owner(dir)
            if why!="" { return why }
            if f!=nil {
                os.close(f)
                exe,_:=os.get_executable_path(context.temp_allocator)
                mode:="--serve"
                when #config(COMPUTER_FRAME_PROFILE,false) {
                    if os.get_env("COMPUTER_PROBE_DIR",context.temp_allocator)!="" { mode="--probe-host" }
                }
                when ODIN_OS==.Windows { detach_stdio() }
                _,err:=os.process_start({command={exe,mode}})
                if err!=nil { return "could not start graphical player" }
                launched=true
            }
        }
        if time.tick_since(start)>60*time.Second { return "timed out waiting for the player" }
        time.sleep(2*time.Millisecond)
    }
}
