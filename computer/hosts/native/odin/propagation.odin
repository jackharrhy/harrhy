package host

import "base:runtime"
import "core:thread"
import "core:sync"
import p "phonon"

// Steam Audio 4.8.1, 64-bit C ABI. Only direct and reflected paths are requested.
V3 :: [3]f32
Pose :: struct { right,up,ahead,origin: V3 }
pose :: proc(o:V3) -> Pose { return {{1,0,0},{0,1,0},{0,0,-1},o} }
Settings :: struct {
    flags,scene,method,occlusion,rays,diffuse:i32,
    duration:f32,
    order,sources,threads,batch,visibility,rate,frames:i32,
    devices:[3]rawptr,
}
Inputs :: struct {
    flags,direct:i32, source:Pose,
    defaults:[96]u8,
    occlusion:i32,radius:f32,samples:i32,scale:V3,
    unused:[72]u8, transmission:i32, deviation:rawptr,
}
Shared :: struct {
    listener:Pose, rays,bounces:i32, duration:f32, order:i32, near:f32,
    callback,user:rawptr,
}
Reflection :: struct {
    method:i32, ir:rawptr, times,eq:V3, delay,channels,size:i32, device:rawptr, slot:i32,
}
Outputs :: struct {
    flags,kind:i32, distance:f32, air:V3, directivity,visibility:f32, transmission:V3,
    reflected:Reflection, unused:[96]u8,
}
#assert(size_of(Settings)==80 && size_of(Inputs)==264 && size_of(Shared)==88)
#assert(size_of(Outputs)==216 && offset_of(Outputs,reflected)==48 && offset_of(Inputs,transmission)==248)

Material :: struct { absorption:V3, scatter:f32, transmission:V3 }
Mesh :: struct { vertices,triangles,materials:i32, points,indices,ids,palette:rawptr }
Acoustic_API :: struct {
    iplSceneCreate: proc "c"(ctx:p.Context,settings:rawptr,out:^rawptr)->i32,
    iplSceneRelease: proc "c"(s:^rawptr),
    iplSceneCommit: proc "c"(s:rawptr),
    iplStaticMeshCreate: proc "c"(s:rawptr,m:^Mesh,out:^rawptr)->i32,
    iplStaticMeshAdd: proc "c"(m,s:rawptr),
    iplStaticMeshRelease: proc "c"(m:^rawptr),
    iplSimulatorCreate: proc "c"(ctx:p.Context,settings:^Settings,out:^rawptr)->i32,
    iplSimulatorRelease: proc "c"(s:^rawptr),
    iplSimulatorSetScene: proc "c"(sim,s:rawptr),
    iplSimulatorCommit: proc "c"(sim:rawptr),
    iplSimulatorSetSharedInputs: proc "c"(sim:rawptr,flags:i32,s:^Shared),
    iplSimulatorRunDirect: proc "c"(sim:rawptr),
    iplSimulatorRunReflections: proc "c"(sim:rawptr),
    iplSourceCreate: proc "c"(sim:rawptr,flags:^i32,out:^rawptr)->i32,
    iplSourceRelease: proc "c"(s:^rawptr),
    iplSourceAdd: proc "c"(s,sim:rawptr),
    iplSourceSetInputs: proc "c"(s:rawptr,flags:i32,input:^Inputs),
    iplSourceGetOutputs: proc "c"(s:rawptr,flags:i32,out:^Outputs),
    iplReflectionEffectCreate: proc "c"(ctx:p.Context,audio:^p.Audio_Settings,settings:^[3]i32,out:^rawptr)->i32,
    iplReflectionEffectRelease: proc "c"(e:^rawptr),
    iplReflectionEffectApply: proc "c"(e:rawptr,params:^Reflection,input,output:^p.Buffer,mixer:rawptr)->i32,
}
Emitter :: struct { source,effect:rawptr, output:Outputs, gain:f32 }
Propagation :: struct {
    api:Acoustic_API,
    scene,sim:rawptr,
    sources:map[u32]^Emitter,
    points:[dynamic]V3,
    materials:[dynamic]i32,

    poses: []f32,
    reflection_pending: bool,
    worker: ^thread.Thread,
    wake: sync.Atomic_Sema,
    busy, stopping: bool,
    right: V3,
    palette: [dynamic]Material,
}
// Only one simulation in flight. Audio uses the last published IR.
// Publish through GetOutputs only after Steam has finished writing.
simulate :: proc(t:^thread.Thread) {
    g := cast(^Propagation)t.data
    for {
        sync.atomic_sema_wait(&g.wake)
        if sync.atomic_load(&g.stopping) { return }
        g.api.iplSimulatorRunDirect(g.sim)
        g.api.iplSimulatorRunReflections(g.sim)
        sync.atomic_store(&g.busy,false)
    }
}

clear_scene :: proc(g:^Propagation) {
    if g.worker != nil {
        sync.atomic_store(&g.stopping,true)
        sync.atomic_sema_post(&g.wake)
        thread.join(g.worker)
        thread.destroy(g.worker)
        g.worker=nil
        g.busy,g.stopping=false,false
        g.wake={}
    }
    delete(g.palette)
    g.palette=nil
    for _,e in g.sources {
        if e.effect != nil { g.api.iplReflectionEffectRelease(&e.effect) }
        if e.source != nil { g.api.iplSourceRelease(&e.source) }
        free(e)
    }
    delete(g.sources)
    g.sources = nil
    if g.sim != nil { g.api.iplSimulatorRelease(&g.sim) }
    if g.scene != nil { g.api.iplSceneRelease(&g.scene) }
    delete(g.points)
    delete(g.materials)
    g.points,g.materials = nil,nil
    delete(g.poses)
    g.poses = nil
    g.reflection_pending = false
    g.right={1,0,0}
}

DURATION :: 0.4
IR_SIZE :: 19200
commit_scene :: proc(a:^Spatial,count:i32) -> bool {
    g := &a.g
    api := &g.api
    scene_settings:[8]u64
    if api.iplSceneCreate(a.ctx,&scene_settings,&g.scene)!=0 { return false }
    if len(g.points)>0 {
        indices := make([]i32,len(g.points))
        defer delete(indices)
        for &v,i in indices { v = i32(i) }
        mesh := Mesh{i32(len(indices)),i32(len(g.materials)),i32(len(g.palette)),raw_data(g.points),raw_data(indices),raw_data(g.materials),raw_data(g.palette[:])}
        handle:rawptr
        if api.iplStaticMeshCreate(g.scene,&mesh,&handle)!=0 { return false }
        api.iplStaticMeshAdd(handle,g.scene)
        api.iplStaticMeshRelease(&handle)
    }
    api.iplSceneCommit(g.scene)
    config := Settings{order=1,flags=3,occlusion=8,rays=1024,diffuse=32,duration=DURATION,sources=count,threads=1,batch=1,rate=48000,frames=160}
    if api.iplSimulatorCreate(a.ctx,&config,&g.sim)!=0 { return false }
    api.iplSimulatorSetScene(g.sim,g.scene)
    g.sources = make(map[u32]^Emitter)
    return true
}

// Blocks are copied by the host. A scene is published before its first listener update.
@(export)
fb_scene :: proc "c"(a:^Spatial, data:[^]f32, n:int) -> bool {
    context = runtime.default_context()
    g := &a.g
    api := &g.api
    if n<1 { return false }
    switch data[0] {
    case 0:
        clear_scene(g)
        return true
    case 3:
        if n!=4 { return false }
        g.right={data[1],data[2],data[3]}
        return true
    case 4:
        if g.scene!=nil || n!=8 { return false }
        for v in data[1:n] { if !(v>=0 && v<=1) { return false } }
        append(&g.palette,Material{{data[1],data[2],data[3]},data[4],{data[5],data[6],data[7]}})
        return true
    case 1:
        if g.scene!=nil || (n-1)%10!=0 { return false }
        for i:=1; i<n; i+=10 {
            if data[i+9]<0 || data[i+9]>=f32(len(g.palette)) || data[i+9]!=f32(i32(data[i+9])) { return false }
            for j:=i;j<i+9;j+=3 { append(&g.points,V3{data[j],data[j+1],data[j+2]}) }
            append(&g.materials,i32(data[i+9]))
        }
        return true
    case 2:
        if n<8 || (n-4)%4!=0 { return false }
        count := (n-4)/4
        if g.scene==nil && !commit_scene(a,i32(count)) { return false }
        if g.sim==nil || len(g.sources)>0 && len(g.sources)!=count { return false }
        if sync.atomic_load(&g.busy) { return true }
        if g.reflection_pending {
            for _,e in g.sources { api.iplSourceGetOutputs(e.source,3,&e.output) }
            g.reflection_pending=false
        }
        moved := len(g.poses) != n
        if !moved {
            for value,i in g.poses {
                if value != data[i] { moved = true; break }
            }
        }
        if !moved { return true }
        first := len(g.sources)==0
        for i:=4;i<n;i+=4 {
            if data[i]<0 { return false }
            id := u32(data[i])
            e := g.sources[id]
            if e==nil {
                if !first { return false }
                e = new(Emitter)
                g.sources[id] = e
                flags:i32 = 3
                if api.iplSourceCreate(g.sim,&flags,&e.source)!=0 { clear_scene(g); return false }
                api.iplSourceAdd(e.source,g.sim)
                audio := p.Audio_Settings{48000,160}
                settings := [3]i32{0,IR_SIZE,4}
                if api.iplReflectionEffectCreate(a.ctx,&audio,&settings,&e.effect)!=0 { clear_scene(g); return false }
            }
            input := Inputs{flags=3,direct=24,source=pose({data[i+1],data[i+2],data[i+3]}),occlusion=1,radius=0.18,samples=8,scale={1,1,1},transmission=4}
            api.iplSourceSetInputs(e.source,3,&input)
        }
        if first { api.iplSimulatorCommit(g.sim) }
        shared := Shared{order=1,listener=pose({data[1],data[2],data[3]}),rays=1024,bounces=4,duration=DURATION,near=1}
        api.iplSimulatorSetSharedInputs(g.sim,3,&shared)
        if g.worker==nil {
            g.worker=thread.create(simulate)
            if g.worker==nil { return false }
            g.worker.data=g
            thread.start(g.worker)
        }
        if len(g.poses) != n {
            delete(g.poses)
            g.poses = make([]f32,n)
        }
        copy(g.poses,data[:n])
        g.reflection_pending=true
        sync.atomic_store(&g.busy,true)
        sync.atomic_sema_post(&g.wake)
        return true
    }
    return false
}

propagate :: proc(g:^Propagation,id:u32,input:^p.Buffer,wet:^[2][160]f32) {
    e := g.sources[id]
    if e==nil || e.output.reflected.ir==nil { return }
    o := &e.output
    if o.reflected.ir!=nil {
        field:[4][160]f32
        channels:[4][^]f32
        for &c,j in channels { c=raw_data(field[j][:]) }
        out := p.Buffer{4,160,raw_data(channels[:])}
        o.reflected.channels,o.reflected.size = 4,IR_SIZE
        g.api.iplReflectionEffectApply(e.effect,&o.reflected,input,&out,nil)
        // ACN/N3D W,Y,Z,X. Steam's +Y harmonic points left, +X ahead.
        for w,i in field[0] {
            side:=(field[1][i]*g.right.x+field[3][i]*g.right.z)*0.57735027
            wet[0][i],wet[1][i]=w+side,w-side
        }
    }
    // Compress the simulated shadow for gameplay. Keep a low-frequency
    // bleed (-18 dB) when the terrain blocks every transmission ray.
    through := max(f32(0.125),0.5*o.transmission[0]+0.35*o.transmission[1]+0.15*o.transmission[2])
    target := o.visibility+(1-o.visibility)*through
    for i in 0..<160 {
        e.gain += (target-e.gain)*0.012
        input.data[0][i] *= e.gain
    }
}
