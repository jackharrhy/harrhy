package wasmtime

import "base:runtime"
import "core:sync"
import "core:time"
import a "../../assets"

foreign {
    cj_wt_engine :: proc "c"()->rawptr ---
    cj_wt_destroy :: proc "c"(engine:rawptr) ---
    cj_wt_interrupt :: proc "c"(engine:rawptr) ---
    cj_wt_compile :: proc "c"(engine:rawptr,code:[^]byte,n:int)->rawptr ---
    cj_wt_drop :: proc "c"(module:rawptr) ---
    cj_wt_open :: proc "c"(engine,module:rawptr,pages:u32,cost:u64,cb:type_of(wt_sys),data:rawptr)->rawptr ---
    cj_wt_close :: proc "c"(guest:rawptr) ---
    cj_wt_view :: proc "c"(guest:rawptr,n:^int)->[^]byte ---
    cj_wt_grow :: proc "c"(guest:rawptr,pages:u32)->i32 ---
    cj_wt_has :: proc "c"(guest:rawptr,name:[^]byte,n:int)->i32 ---
    cj_wt_budget :: proc "c"(guest:rawptr,cost:u64)->i32 ---
    cj_wt_used :: proc "c"(guest:rawptr)->u64 ---
    cj_wt_call :: proc "c"(guest:rawptr,name:[^]byte,len:int,argv:[^]u32,n:int,out:^u32,floats:u32)->u32 ---
}

@(private)
wt_sys :: proc "c"(data:rawptr,ptr:[^]byte,n:int,args:^[6]u32)->i32 {
    context=runtime.default_context()
    i:=(^Instance)(data)
    return i.sys(i.data,ptr[:n],args^)
}

// Only portable bytes are compiled here. No serialized machine code is
// accepted from a document, checkpoint, remote peer or disk cache.
@(private)
wt_open :: proc(i:^Instance,code:[]byte,m:^Modules,pages:u32,sys:Syscall,data:rawptr,cost:u64)->string {
    start:=time.tick_now()
    key:=a.digest(code)
    module,engine:rawptr
    {
        sync.guard(&m.lock)
        if m.engine==nil {m.engine=cj_wt_engine()}
        engine=m.engine
        if engine==nil {return "Wasmtime engine creation failed"}
        module=m.compiled[key]
        if module==nil {
            module=cj_wt_compile(engine,raw_data(code),len(code))
            if module==nil {return "Wasmtime compilation failed"}
            m.compiled[key]=module
            m.compile_time+=time.tick_since(start)
        } else {
            i.reused=true
        }
        m.loads+=1
    }
    i.setup.load=time.tick_since(start)
    i.setup.code_bytes=len(code)
    start=time.tick_now()
    i.sys,i.data=sys,data
    i.vm=cj_wt_open(engine,module,pages,cost,wt_sys if sys!=nil else nil,i)
    if i.vm==nil {return "Wasmtime instantiation failed"}
    i.setup.instantiate=time.tick_since(start)
    return ""
}

// The pool owner closes its instances before destroying the pool.
interrupt_modules :: proc(m:^Modules) {
    sync.guard(&m.lock)
    if m.engine!=nil {cj_wt_interrupt(m.engine)}
}
