package main

import "core:fmt"
import "core:os"
import "core:strings"
import e "../../../../core/wasm/edge"
import "../../../../hosts/native/odin/processors"

// Benchmark-only images live for one process. Never use the production cache
// for CPU-specific code or the metering control experiment.
prepare_images :: proc(pool:^processors.Pool,level:i32,generic,metered:bool) {
    assert(level>=1 && level<=3)
    tmp:=context.temp_allocator
    dir,issue:=os.make_directory_temp("target/rack","bench-",tmp)
    assert(issue==nil)
    defer os.remove_all(dir)
    cfg:=e.ConfigureCreate()
    assert(cfg!=nil)
    defer e.ConfigureDelete(cfg)
    e.ConfigureAddProposal(cfg,e.EXCEPTIONS)
    e.ConfigureCompilerSetOutputFormat(cfg,1)
    e.ConfigureCompilerSetGenericBinary(cfg,generic)
    e.ConfigureCompilerSetOptimizationLevel(cfg,level)
    e.ConfigureCompilerSetInterruptible(cfg,true)
    e.ConfigureStatisticsSetCostMeasuring(cfg,metered)
    compiler:=e.CompilerCreate(cfg)
    assert(compiler!=nil)
    defer e.CompilerDelete(compiler)
    for port,s in pool.sources {
        path:=fmt.tprintf("%s/%d.wasm",dir,port)
        code:=s.code
        r:=e.CompilerCompileFromBytes(compiler,{u32(len(code)),raw_data(code)},strings.clone_to_cstring(path,tmp))
        assert(r.code==0)
        image:=read(path)
        assert(len(image)>len(code) && string(image[:len(code)])==string(code))
        append(&pool.artifacts,e.Artifact{code,image})
    }
}
