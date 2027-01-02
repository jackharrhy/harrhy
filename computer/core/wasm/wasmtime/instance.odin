package wasmtime

import "core:time"

Setup :: struct {
    code_bytes: int,
    load, instantiate: time.Duration,
}
Runtime :: struct { modules: ^Modules }
Result :: struct { code: u32 }
Syscall :: #type proc(data: rawptr, memory: []byte, args: [6]u32) -> i32
Instance :: struct {
    vm, data: rawptr,
    sys: Syscall,
    setup: Setup,
    reused, budget_failed: bool,
    owned: ^Modules,
}

// A pool outlives all stores that borrow it. Standalone guests own their pool.
open :: proc(i: ^Instance, code: []byte, rt: Runtime, pages: u32, sys: Syscall = nil, data: rawptr = nil, start_cost: u64 = max(u64)) -> string {
    if i.vm != nil || pages == 0 || len(code) < 8 || len(code) > int(max(u32)) ||
       string(code[:8]) != "\x00asm\x01\x00\x00\x00" { return "invalid instance or module" }
    pool:=rt.modules
    if pool==nil {
        i.owned=new(Modules)
        pool=i.owned
    }
    issue:=wt_open(i,code,pool,pages,sys,data,start_cost)
    if issue!="" {close(i)}
    return issue
}

close :: proc(i: ^Instance) {
    if i.vm!=nil {cj_wt_close(i.vm)}
    if i.owned!=nil {clear_modules(i.owned);free(i.owned)}
    i^={}
}

bytes :: proc(i:^Instance)->[]byte {
    if i.vm==nil {return nil}
    n:int
    ptr:=cj_wt_view(i.vm,&n)
    return ptr[:n]
}

has_function :: proc(i:^Instance,label:string)->bool {
    return cj_wt_has(i.vm,raw_data(label),len(label))!=0
}

grow :: proc(i:^Instance,pages:u32)->bool {
    return cj_wt_grow(i.vm,pages)!=0
}

budget :: proc(i:^Instance,cost:u64) {i.budget_failed=cj_wt_budget(i.vm,cost)==0}
used :: proc(i:^Instance)->u64 {return cj_wt_used(i.vm)}

invoke :: proc(i:^Instance,label:string,args:..u32)->(u32,Result) {
    return invoke_words(i,label,0,args)
}

// Only the validator's pointer and axis inputs mix f32 with i32 arguments.
invoke_words :: proc(i:^Instance,label:string,floats:u32,args:[]u32)->(value:u32,status:Result) {
    if i.budget_failed {return 0,{2}}
    status.code=cj_wt_call(i.vm,raw_data(label),len(label),raw_data(args),len(args),&value,floats)
    return
}

invoke_void :: proc(i:^Instance,label:string,args:..u32)->Result {
    if i.budget_failed {return {2}}
    return {cj_wt_call(i.vm,raw_data(label),len(label),raw_data(args),len(args),nil,0)}
}
