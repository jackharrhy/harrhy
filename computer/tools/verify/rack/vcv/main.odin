// Offline load test. Read VCV's actual patch.json and route its ports through
// the production chip. These are small signal surrogates, not Rack plugins.
package main

import "core:encoding/json"
import "core:fmt"
import "core:math"
import "core:os"
import "core:slice"
import "core:time"
import chip "../../../../shared/chip"
import "voices"
import s "../../../../sdk/odin/signal"

Param :: struct { id:int, value:f32 }
Module :: struct { id:u64, plugin,model:string, params:[]Param, bypass:bool }
Wire :: struct { outputModuleId,inputModuleId:u64, outputId,inputId:u32 }
Project :: struct { version:string, modules:[]Module, cables:[]Wire }
Kind :: voices.Kind
State :: voices.State
bind :: voices.bind

model :: proc(m:Module) -> (Kind,bool) {
    switch m.plugin {
    case "Core":
        switch m.model {
        case "MIDIToCVInterface": return .MIDI,true
        case "AudioInterface2": return .Out,true
        }
    case "Fundamental":
        switch m.model {
        case "Octave": return .Octave,true
        case "LFO": return .LFO,true
        case "VCA-1": return .Gain,true
        case "VCO": return .Osc,true
        case "VCO2": return .Wave,true
        case "ADSR": return .ADSR,true
        case "Noise": return .Noise,true
        case "VCMixer": return .Mix,true
        case "VCF": return .Filter,true
        case "Scope": return .Scope,true
        }
    }
    return {},false
}

bench :: proc(project:Project,copies:int) {
    nodes:=[dynamic]chip.Node{}
    links:=[dynamic]chip.Cable{}
    modules:=[dynamic]Module{}
    defer {delete(nodes); delete(links); delete(modules)}
    ids:=make(map[u64]u32)
    defer delete(ids)
    for _ in 0..<copies {
        clear(&ids)
        for m in project.modules {
            if m.plugin=="Core" && m.model=="Notes" {continue}
            kind,ok:=model(m)
            if !ok || m.bypass {fmt.eprintln("Unsupported",m.plugin,m.model); os.exit(1)}
            if _,seen:=ids[m.id];seen {panic("duplicate module")}
            port:=u32(len(nodes))
            ids[m.id]=port
            append(&modules,m)
            append(&nodes,chip.Node{port=port,epoch=1,key=u32(kind),sink=u32(kind==.Out)})
        }
        for w in project.cables {
            src,a:=ids[w.outputModuleId]
            dst,b:=ids[w.inputModuleId]
            if !a || !b {panic("missing module")}
            append(&links,chip.Cable{src,w.outputId,dst,w.inputId})
        }
    }
    c:chip.Chip
    defer chip.destroy(&c)
    start:=time.tick_now()
    if !chip.compile(&c,nodes[:],links[:],bind) {panic("invalid or cyclic patch")}
    defer {
        for step in c.latest.steps {delete((cast(^State)step.state.frame.state).p)}
    }
    for step in c.latest.steps {
        v:=cast(^State)step.state.frame.state
        step.state.frame.note=60 | 127<<8 | 1<<15 // held reference key for the offline workload
        v.kind=Kind(step.node.key)
        v.rng=step.node.port+1
        v.attack=true
        params:=modules[step.node.port].params
        v.p=make([]f32,len(params))
        for param in params {
            if param.id<0 || param.id>=len(v.p) {panic("unknown parameter")}
            v.p[param.id]=param.value
        }
        if v.kind==.ADSR {
            // Time parameters only need translation when a knob moves.
            for &a,i in v.coefficient {a=(1000.0/s.RATE)*math.pow(f32(10000),-v.p[i])}
        }
        if v.kind==.Out {v.p[0]/=f32(copies)}
    }
    elapsed:=time.tick_since(start)
    durations:[750]time.Duration
    over:=0
    peak:f32
    for &duration in durations {
        pcm:[256]f32
        before:=time.tick_now()
        chip.render(&c,pcm[:])
        duration=time.tick_since(before)
        if duration>128*time.Second/s.RATE {over+=1}
        for x in pcm {
            if math.is_nan(x) || math.is_inf(x) {panic("bad output")}
            peak=max(peak,abs(x))
        }
    }
    if peak<0.001 || peak>=1 {panic("silent or clipped output")}
    slice.sort(durations[:])
    fmt.printf("%dx: %d nodes %d cables, bake %v, 128 frames p50 %v p99 %v max %v, >2.67ms %d/%d, peak %.3f\n",
        copies,len(nodes),len(links),elapsed,durations[375],durations[742],durations[749],over,len(durations),peak)
}

main :: proc() {
    if len(os.args)!=2 {fmt.eprintln("Expected extracted patch.json");os.exit(1)}
    bytes,err:=os.read_entire_file(os.args[1],context.allocator)
    if err!=nil {fmt.eprintln(err);os.exit(1)}
    defer delete(bytes)
    project:Project
    if failure:=json.unmarshal(bytes,&project); failure!=nil {fmt.eprintln(failure);os.exit(1)}
    fmt.println("VCV",project.version,len(project.modules),"modules including notes,",len(project.cables),"cables")
    for n in ([7]int{1,8,32,64,128,256,512}) {bench(project,n)}
}
