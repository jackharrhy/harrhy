package processors

import "base:runtime"
import le "core:encoding/endian"
import "core:fmt"
import "core:slice"
import a "../../../../core/assets"
import w "../../../../core/wasm"
import e "../../../../core/wasm/edge"
import "../../../../shared/chip"

// A loader belongs to one desktop and borrows the immutable cart files.
// Workers retain only their own processor and never dereference the catalog.
Source :: struct { epoch,pages:u32, code:[]byte }
Pool :: struct {
    sources: map[u32]Source,
    assets: map[u32][]byte,
    // Admission belongs to the containing cart. An unknown cart cannot
    // opt in by including the exact bytes of a built-in DSP program.
    native: map[u32]bool,
    artifacts: [dynamic]e.Artifact,
    modules: e.Modules,
}

loader :: proc(r:^Pool)->chip.Loader {
    return {uintptr(r),processor_open,processor_run,processor_close,processor_width}
}

destroy :: proc(r:^Pool) {
    e.clear_modules(&r.modules)
    for x in r.artifacts { delete(x.image) }
    delete(r.artifacts)
    delete(r.assets)
    delete(r.sources)
    delete(r.native)
    r^={}
}

Processor :: struct {
    linked: ^Linked,
    vm: e.Instance,
    offset,bytes,output,header: int,
    tile, width: int,
    failed: bool,
}

processor_close :: proc "c"(id:uintptr) {
    context=runtime.default_context()
    v:=(^Processor)(id)
    if v.linked!=nil { linked_close(v.linked) } else { e.close(&v.vm) }
    free(v)
}

// Fuel is a deadline guard for a single untrusted audio block, independent
// of the number of voices, devices and connections in the patch.
DSP_FUEL :: 10_000_000

processor_open :: proc "c"(user:uintptr,port,epoch:u32,shape:[^]u32) -> (id:uintptr) {
    context=runtime.default_context()
    r:=(^Pool)(user)
    source,ok:=r.sources[port]
    if !ok || source.epoch!=epoch { return 0 }
    asset:=r.assets[port]
    if r.native[port] {
        if handle:=linked_open(source.code,shape,asset); handle!=nil {
            v:=new(Processor)
            v.linked=handle
            return uintptr(v)
        }
    }
    code:=source.code
    found:=false
    for item in r.artifacts {
        if string(item.source)==string(code) { found=true; break }
    }
    if !found {
        m,err:=a.scan(code,.Compile)
        if err!="" || m.imports!=0 || m.data_at!=0 || m.initial>source.pages { return 0 }
        image,_,why:=w.compile_local(code)
        if why!="" { fmt.eprintln("DSP compile",why); return 0 }
        append(&r.artifacts,e.Artifact{code,image})
    }
    rt:=e.Runtime{mode=.AOT,builtins=r.artifacts[:],modules=&r.modules}
    v:=new(Processor)
    defer if id==0 { processor_close(uintptr(v)) }
    if why:=e.open(&v.vm,code,rt,source.pages,start_cost=DSP_FUEL); why!="" {
        fmt.eprintln("DSP instance",why)
        return 0
    }
    e.budget(&v.vm,DSP_FUEL)
    at,res:=e.invoke(&v.vm,"setup")
    if res.code!=0 {return 0}
    if len(asset)>0 {
        if u64(len(asset))>u64(max(u32)) {return 0}
        dest,rc:=e.invoke(&v.vm,"reserve_asset",u32(len(asset)))
        bytes:=e.view(v.vm.memory)
        if rc.code!=0 || dest==0 || int(dest)>len(bytes)-len(asset) {return 0}
        copy(bytes[dest:],asset)
        // Setup work scales with the immutable data. Keep each pull's fuel unchanged.
        e.budget(&v.vm,DSP_FUEL+u64(len(asset))*256)
        accepted,loaded:=e.invoke(&v.vm,"bind_asset")
        if loaded.code!=0 || accepted!=1 {return 0}
        e.budget(&v.vm,DSP_FUEL)
    }
    mem:=e.view(v.vm.memory)
    if res.code!=0 || int(at)+20>len(mem) { return 0 }
    h:[5]u32
    for &word,i in h { word,_=le.get_u32(mem[int(at)+4*i:],.Little) }
    magic,inputs,outputs,trace:=h[0],int(h[1]),int(h[2]),int(h[3])
    v.offset=int(h[4])
    v.output=4*(chip.HEADER+2*chip.QUANTUM*inputs)
    v.bytes=v.output+8*chip.QUANTUM*outputs
    v.header=32 if trace==0 else 4*chip.HEADER
    if (magic!=0x32505344 && magic!=0x33505344 && magic!=0x34505344) ||
       v.offset+v.bytes>len(mem) || 4*trace>len(mem) { return 0 }
    ready,warm:=e.invoke(&v.vm,"process",0)
    if warm.code!=0 || ready!=1 || e.interpreted(&v.vm) { return 0 }
    if magic==0x34505344 && trace==0 &&
       e.VMGetFunctionType(v.vm.vm,e.name("process_batch"))!=nil &&
       e.VMGetFunctionType(v.vm.vm,e.name("reserve_batch"))!=nil {
        // Bound scratch per instance, not the number of notes. A wide
        // packet can always run scalar. Keep the same fuel per invocation.
        width:=min(16,128*1024/v.bytes)
        if width>1 {
            e.budget(&v.vm,DSP_FUEL)
            start,rc:=e.invoke(&v.vm,"reserve_batch",u32(width))
            if rc.code!=0 {return 0}
            if start!=0 {
                if int(start)>len(e.view(v.vm.memory))-width*v.bytes {return 0}
                v.tile,v.width=int(start),width
            }
        }
    }
    shape[0],shape[1],shape[2],shape[3]=h[1],h[2],h[3],(magic-0x32505344)>>24
    return uintptr(v)
}

processor_width :: proc "c"(id:uintptr)->int {
    return (^Processor)(id).width
}

processor_run :: proc "c"(id:uintptr,ptr:[^]u32,words,frames:u32) -> u32 {
    context=runtime.default_context()
    v:=(^Processor)(id)
    if v.linked!=nil {return linked_process(v.linked,ptr,words,frames)}
    if v.failed || frames>chip.QUANTUM || words==0 || int(words)*4%v.bytes!=0 {return 0}
    count:=int(words)*4/v.bytes
    if count>1 && count>v.width {return 0}
    end:=v.bytes
    if count==1 && v.header==32 && ptr[0]&0x10000000!=0 && ptr[8]<=words {
        end=clamp(int(ptr[8])*4,v.output,v.bytes)
    }
    block:=slice.reinterpret([]byte,ptr[:words])
    at:=v.tile if count>1 else v.offset
    memory:=e.view(v.vm.memory)[at:][:len(block)]
    for i in 0..<count {
        pos:=i*v.bytes
        copy(memory[pos:][:v.output],block[pos:][:v.output])
    }
    e.budget(&v.vm,DSP_FUEL)
    ok:u32
    res:e.Result
    if count>1 {ok,res=e.invoke(&v.vm,"process_batch",frames,u32(count))}
    else {ok,res=e.invoke(&v.vm,"process",frames)}
    if res.code!=0 || ok!=1 { v.failed=true; return 0 }
    data:=e.view(v.vm.memory)[at:][:len(block)]
    for i in 0..<count {
        pos:=i*v.bytes
        copy(block[pos+20:pos+v.header],data[pos+20:pos+v.header])
        copy(block[pos+v.output:pos+end],data[pos+v.output:pos+end])
    }
    return 1
}
