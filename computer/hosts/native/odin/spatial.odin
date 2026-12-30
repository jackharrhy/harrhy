package host

import "base:runtime"
import "workers"
import "core:dynlib"
import "core:time"
import p "phonon"

Spatial :: struct {
    input,output: [dynamic]f32,
    scene_bytes: int,
    g: Propagation,
    lib: dynlib.Library,
    api: p.API,
    ctx: p.Context,
    hrtf: p.HRTF,
    ears: [dynamic]p.HRTF,
    voices: map[u32]p.Effect,
}

@(export)
fb_spatial_free :: proc "c"(a: ^Spatial) {
    context = runtime.default_context()
    if a == nil { return }
    for _,v in a.voices {
        voice := v
        a.api.iplBinauralEffectRelease(&voice)
    }
    for &ear in a.ears { a.api.iplHRTFRelease(&ear) }
    delete(a.ears)
    delete(a.voices)
    delete(a.input)
    delete(a.output)
    clear_scene(&a.g)
    if a.hrtf != nil { a.api.iplHRTFRelease(&a.hrtf) }
    if a.ctx != nil { a.api.iplContextRelease(&a.ctx) }
    dynlib.unload_library(a.lib)
    free(a)
}

@(export)
fb_spatial_new :: proc "c"(path: cstring) -> (out: ^Spatial) {
    context = runtime.default_context()
    lib,ok := dynlib.load_library(string(path),false,context.allocator)
    if !ok { return nil }
    a := new(Spatial)
    a.lib = lib
    defer { if out == nil { fb_spatial_free(a) } }
    a.api.iplContextCreate = auto_cast dynlib.symbol_address(lib,"iplContextCreate",context.allocator)
    if a.api.iplContextCreate == nil { return nil }
    a.api.iplContextRelease = auto_cast dynlib.symbol_address(lib,"iplContextRelease",context.allocator)
    if a.api.iplContextRelease == nil { return nil }
    a.api.iplHRTFCreate = auto_cast dynlib.symbol_address(lib,"iplHRTFCreate",context.allocator)
    if a.api.iplHRTFCreate == nil { return nil }
    a.api.iplHRTFRelease = auto_cast dynlib.symbol_address(lib,"iplHRTFRelease",context.allocator)
    if a.api.iplHRTFRelease == nil { return nil }
    a.api.iplBinauralEffectCreate = auto_cast dynlib.symbol_address(lib,"iplBinauralEffectCreate",context.allocator)
    if a.api.iplBinauralEffectCreate == nil { return nil }
    a.api.iplBinauralEffectRelease = auto_cast dynlib.symbol_address(lib,"iplBinauralEffectRelease",context.allocator)
    if a.api.iplBinauralEffectRelease == nil { return nil }
    a.api.iplBinauralEffectReset = auto_cast dynlib.symbol_address(lib,"iplBinauralEffectReset",context.allocator)
    if a.api.iplBinauralEffectReset == nil { return nil }
    a.api.iplBinauralEffectApply = auto_cast dynlib.symbol_address(lib,"iplBinauralEffectApply",context.allocator)
    if a.api.iplBinauralEffectApply == nil { return nil }
    a.g.api.iplSceneCreate = auto_cast dynlib.symbol_address(lib,"iplSceneCreate",context.allocator)
    if a.g.api.iplSceneCreate == nil { return nil }
    a.g.api.iplSceneRelease = auto_cast dynlib.symbol_address(lib,"iplSceneRelease",context.allocator)
    if a.g.api.iplSceneRelease == nil { return nil }
    a.g.api.iplSceneCommit = auto_cast dynlib.symbol_address(lib,"iplSceneCommit",context.allocator)
    if a.g.api.iplSceneCommit == nil { return nil }
    a.g.api.iplStaticMeshCreate = auto_cast dynlib.symbol_address(lib,"iplStaticMeshCreate",context.allocator)
    if a.g.api.iplStaticMeshCreate == nil { return nil }
    a.g.api.iplStaticMeshAdd = auto_cast dynlib.symbol_address(lib,"iplStaticMeshAdd",context.allocator)
    if a.g.api.iplStaticMeshAdd == nil { return nil }
    a.g.api.iplStaticMeshRelease = auto_cast dynlib.symbol_address(lib,"iplStaticMeshRelease",context.allocator)
    if a.g.api.iplStaticMeshRelease == nil { return nil }
    a.g.api.iplSimulatorCreate = auto_cast dynlib.symbol_address(lib,"iplSimulatorCreate",context.allocator)
    if a.g.api.iplSimulatorCreate == nil { return nil }
    a.g.api.iplSimulatorRelease = auto_cast dynlib.symbol_address(lib,"iplSimulatorRelease",context.allocator)
    if a.g.api.iplSimulatorRelease == nil { return nil }
    a.g.api.iplSimulatorSetScene = auto_cast dynlib.symbol_address(lib,"iplSimulatorSetScene",context.allocator)
    if a.g.api.iplSimulatorSetScene == nil { return nil }
    a.g.api.iplSimulatorCommit = auto_cast dynlib.symbol_address(lib,"iplSimulatorCommit",context.allocator)
    if a.g.api.iplSimulatorCommit == nil { return nil }
    a.g.api.iplSimulatorSetSharedInputs = auto_cast dynlib.symbol_address(lib,"iplSimulatorSetSharedInputs",context.allocator)
    if a.g.api.iplSimulatorSetSharedInputs == nil { return nil }
    a.g.api.iplSimulatorRunDirect = auto_cast dynlib.symbol_address(lib,"iplSimulatorRunDirect",context.allocator)
    if a.g.api.iplSimulatorRunDirect == nil { return nil }
    a.g.api.iplSimulatorRunReflections = auto_cast dynlib.symbol_address(lib,"iplSimulatorRunReflections",context.allocator)
    if a.g.api.iplSimulatorRunReflections == nil { return nil }
    a.g.api.iplSourceCreate = auto_cast dynlib.symbol_address(lib,"iplSourceCreate",context.allocator)
    if a.g.api.iplSourceCreate == nil { return nil }
    a.g.api.iplSourceRelease = auto_cast dynlib.symbol_address(lib,"iplSourceRelease",context.allocator)
    if a.g.api.iplSourceRelease == nil { return nil }
    a.g.api.iplSourceAdd = auto_cast dynlib.symbol_address(lib,"iplSourceAdd",context.allocator)
    if a.g.api.iplSourceAdd == nil { return nil }
    a.g.api.iplSourceSetInputs = auto_cast dynlib.symbol_address(lib,"iplSourceSetInputs",context.allocator)
    if a.g.api.iplSourceSetInputs == nil { return nil }
    a.g.api.iplSourceGetOutputs = auto_cast dynlib.symbol_address(lib,"iplSourceGetOutputs",context.allocator)
    if a.g.api.iplSourceGetOutputs == nil { return nil }
    a.g.api.iplReflectionEffectCreate = auto_cast dynlib.symbol_address(lib,"iplReflectionEffectCreate",context.allocator)
    if a.g.api.iplReflectionEffectCreate == nil { return nil }
    a.g.api.iplReflectionEffectRelease = auto_cast dynlib.symbol_address(lib,"iplReflectionEffectRelease",context.allocator)
    if a.g.api.iplReflectionEffectRelease == nil { return nil }
    a.g.api.iplReflectionEffectApply = auto_cast dynlib.symbol_address(lib,"iplReflectionEffectApply",context.allocator)
    if a.g.api.iplReflectionEffectApply == nil { return nil }
    settings := p.Context_Settings{version=p.VERSION}
    audio := p.Audio_Settings{48000,160}
    h := p.HRTF_Settings{volume=1}
    if a.api.iplContextCreate(&settings,&a.ctx)!=0 { return nil }
    if a.api.iplHRTFCreate(a.ctx,&audio,&h,&a.hrtf)!=0 { return nil }
    a.voices = make(map[u32]p.Effect)
    return a
}

prepare_voice :: proc(a: ^Spatial,id: u32) -> bool {
    v := a.voices[id]
    if v == nil {
        audio := p.Audio_Settings{48000,160}
        settings := p.Effect_Settings{a.hrtf}
        if a.api.iplBinauralEffectCreate(a.ctx,&audio,&settings,&v)!=0 { return false }
        a.voices[id] = v
    }
    return true
}

@(export)
fb_spatial_apply :: proc "c"(a: ^Spatial,id: u32,src,dst: [^]f32) -> bool {
    context = runtime.default_context()
    if !prepare_voice(a,id) { return false }
    apply_block(a,id,a.hrtf,src,&src[3],dst,nil)
    return true
}

apply_block :: proc(a: ^Spatial,id: u32,ear: p.HRTF,src,samples,dst: [^]f32, ns: ^[2]u64) {
    v := a.voices[id]
    params := p.Parameters{direction={src[0],src[1],src[2]},interpolation=1,blend=1,hrtf=ear}
    mono := [1][^]f32{samples}
    left,right: [160]f32
    pair := [2][^]f32{raw_data(left[:]),raw_data(right[:])}
    input := p.Buffer{1,160,raw_data(mono[:])}
    output := p.Buffer{2,160,raw_data(pair[:])}
    wet: [2][160]f32
    tick: time.Tick
    if ns != nil { tick = time.tick_now() }
    propagate(&a.g,id,&input,&wet)
    if ns != nil { ns[0] = u64(time.tick_lap_time(&tick)) }
    a.api.iplBinauralEffectApply(v,&params,&input,&output)
    if ns != nil { ns[1] = u64(time.tick_since(tick)) }
    for i in 0..<160 { dst[i*2],dst[i*2+1] = left[i]+wet[0][i],right[i]+wet[1][i] }
}

Voice_Batch :: struct {
    a: ^Spatial,
    src,dst: [^]f32,
    frames: int,
    timings: [^][2]u64,
}

render_voice :: proc(ptr: rawptr,i,lane: int) {
    b := cast(^Voice_Batch)ptr
    row := cast([^]f32)&b.src[i*(b.frames+4)]
    id := transmute(u32)row[0]
    ear := b.a.hrtf if lane == 0 else b.a.ears[lane-1]
    for j := 0; j < b.frames; j += 160 {
        offset := i*b.frames+j
        timing: ^[2]u64
        if b.timings != nil { timing = &b.timings[offset/160] }
        apply_block(b.a,id,ear,&row[1],&row[4+j],&b.dst[offset*2],timing)
    }
}

// Validate the entire submission before touching any voice history.
// Each ID owns a distinct effect and each lane owns its HRTF scratch.
@(export)
fb_spatial_batch :: proc "c"(a: ^Spatial,src,dst: [^]f32,count,frames,limit: int,timings: [^][2]u64) -> i32 {
    context = runtime.default_context()
    seen := make(map[u32]bool)
    defer delete(seen)
    for i in 0..<count {
        row := src[i*(frames+4):(i+1)*(frames+4)]
        id := transmute(u32)row[0]
        if int(id) >= limit || seen[id] { return -1 }
        seen[id] = true
        for x in row[1:] { if !(x >= -1.001 && x <= 1.001) { return -1 } }
        norm := row[1]*row[1]+row[2]*row[2]+row[3]*row[3]
        if !(norm >= 0.999 && norm <= 1.001) { return -1 }
    }
    for id in seen { if !prepare_voice(a,id) { return 0 } }
    for len(a.ears)+1 < min(count,workers.lanes()) {
        ear: p.HRTF
        audio := p.Audio_Settings{48000,160}
        settings := p.HRTF_Settings{volume=1}
        if a.api.iplHRTFCreate(a.ctx,&audio,&settings,&ear)!=0 { return 0 }
        append(&a.ears,ear)
    }
    b := Voice_Batch{a,src,dst,frames,timings}
    parallel_for(count,&b,render_voice)
    return 1
}
