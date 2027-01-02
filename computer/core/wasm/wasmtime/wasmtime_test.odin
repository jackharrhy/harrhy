package wasmtime

import "core:testing"
import "core:fmt"
import "core:os"
import "core:time"
import assets "../../assets"

@(test)
measure_fresh_stores :: proc(t:^testing.T) {
    dir:=os.get_env("COMPUTER_MODULE_BENCH",context.temp_allocator)
    if dir=="" {return}
    deny :: proc(_:rawptr,_:[]byte,_:[6]u32)->i32 {return -1}
    for path in ([?]string{"game.input.wasm","stitch.input.wasm","apps/pattern.wasm"}) {
        raw,err:=os.read_entire_file(fmt.tprintf("%s/%s",dir,path),context.allocator)
        testing.expect(t,err==nil)
        defer delete(raw)
        info,why:=assets.scan(raw,.Compile)
        testing.expect_value(t,why,"")
        pool:Modules
        defer clear_modules(&pool)
        for n in 0..<6 {
            i:Instance
            defer close(&i)
            start:=time.tick_now()
            issue:=open(&i,raw[:info.code_end],{modules=&pool},65535,deny,start_cost=2_000_000_000)
            elapsed:=time.tick_since(start)
            testing.expect_value(t,issue,"")
            testing.expect_value(t,i.reused,n>0)
            fmt.println("module",path,n,"open_us",i64(elapsed/time.Microsecond),"compile_us",i64(pool.compile_time/time.Microsecond))
        }
        testing.expect_value(t,module_count(&pool),1)
    }
}

@(test)
undeclared_import :: proc(t:^testing.T) {
    // A valid module importing env.x, outside the cartridge ABI.
    code:=[]byte{
        0,97,115,109,1,0,0,0, 1,4,1,96,0,0, 2,9,1,3,101,110,118,1,120,0,0,
        5,3,1,0,1, 7,10,1,6,109,101,109,111,114,121,2,0,
    }
    pool:Modules
    defer clear_modules(&pool)
    v:Instance
    defer close(&v)
    issue:=open(&v,code,{modules=&pool},2)
    testing.expect_value(t,issue,"Wasmtime instantiation failed")
}

@(test)
shared_code_private_stores :: proc(t: ^testing.T) {
    // Export memory and f(), which grows memory by one page.
    code := []byte{
        0,97,115,109,1,0,0,0, 1,5,1,96,0,1,127, 3,2,1,0,
        5,4,1,1,1,8, 7,14,2,6,109,101,109,111,114,121,2,0,1,102,0,0,
        10,8,1,6,0,65,1,64,0,11,
    }
    pool: Modules
    defer clear_modules(&pool)
    a,b: Instance
    rt := Runtime{modules=&pool}
    defer close(&a)
    defer close(&b)
    testing.expect_value(t,open(&a,code,rt,2,start_cost=1000),"")
    testing.expect_value(t,open(&b,code,rt,2,start_cost=1000),"")
    testing.expect(t,a.vm!=nil && b.vm!=nil)
    testing.expect(t,module_count(&pool)==1 && module_loads(&pool)==2)
    bytes(&a)[0]=99
    testing.expect_value(t,bytes(&b)[0],0)
    budget(&a,0)
    _,trap:=invoke(&a,"f")
    testing.expect(t,trap.code!=0)
    prev,status:=invoke(&b,"f")
    testing.expect(t,status.code==0 && prev==1 && used(&b)>0)
    prev,status=invoke(&b,"f")
    testing.expect(t,status.code==0 && prev==max(u32))
    interrupt_modules(&pool)
    _,trap=invoke(&b,"f")
    testing.expect(t,trap.code!=0)
    budget(&b,100)
    _,status=invoke(&b,"f")
    testing.expect_value(t,status.code,0)
}
