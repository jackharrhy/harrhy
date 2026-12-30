package device

import g "../graphics"
import "core:strings"
import "core:time"
import "core:fmt"
import w "vendor:wgpu"

// Programs are admitted before this package sees them. Device objects belong
// to the library. Only requested programs get device objects during install.
Source_Code :: struct { text, label: string, inputs: u32, warm: bool }

@(private)
Variant :: struct {
    state: g.Mesh_State,
    colors: [8]w.TextureFormat,
    depth: w.TextureFormat,
    optics: bool,
}

@(private)
Mesh_Pipeline :: struct { handle: w.RenderPipeline, touched: time.Tick }

@(private)
Program :: struct {
    stage: g.Stage,
    module: w.ShaderModule,
    layout: w.PipelineLayout,
    variants: map[Variant]Mesh_Pipeline,
    kernels: [g.Output_Format]w.ComputePipeline,
    source: Source_Code,
    used, resident, uses_scene: bool,
    touched: time.Tick,
}

// Render-thread only. The last pane releases the pipelines and key bytes.
Shared_Library :: struct {
    owner: ^Programs,
    next: ^Shared_Library,
    users: int,
    programs: []Program,
    fragments: []w.RenderPipeline,
}

Library :: struct {
    shared: ^Shared_Library,
    programs: []Program,
    fragments: []w.RenderPipeline,
}

unload :: proc(lib: ^Library) {
    if entry := lib.shared; entry != nil {
        entry.users -= 1
        if entry.users > 0 { lib^ = {}; return }
        link := &entry.owner.libraries
        for link^ != entry { link = &link^.next }
        link^ = entry.next
        free(entry)
    }
    for &p,i in lib.programs {
        if trace_boot && p.source.warm && !p.used { fmt.println("gpu_hint unused",p.source.label) }
        release_program(&p,&lib.fragments[i])
        delete(p.source.text)
        delete(p.source.label)
    }
    delete(lib.fragments)
    delete(lib.programs)
    lib^ = {}
}

// Only derived objects expire. Guest textures, buffers and the admitted
// sources remain authoritative. WebGPU retains references for queued work.
@(private)
release_program :: proc(p: ^Program, fragment_pipe: ^w.RenderPipeline) {
    if fragment_pipe^!=nil { w.RenderPipelineRelease(fragment_pipe^); fragment_pipe^=nil }
    for _,v in p.variants { w.RenderPipelineRelease(v.handle) }
    delete(p.variants)
    for k in p.kernels { if k!=nil { w.ComputePipelineRelease(k) } }
    if p.layout!=nil { w.PipelineLayoutRelease(p.layout) }
    if p.module!=nil { w.ShaderModuleRelease(p.module) }
    p.variants,p.kernels,p.layout,p.module,p.resident=nil,{},nil,nil,false
}

trim_programs :: proc(programs: ^Programs, now: time.Tick) {
    for entry:=programs.libraries; entry!=nil; entry=entry.next {
        for &p,i in entry.programs {
            if p.resident && time.tick_diff(p.touched,now)>=time.Minute {
                if trace_boot { fmt.println("gpu_idle release",p.source.label) }
                release_program(&p,&entry.fragments[i])
                continue
            }
            expired: [dynamic]Variant
            defer delete(expired)
            for key,v in p.variants {
                if time.tick_diff(v.touched,now)>=time.Minute { append(&expired,key) }
            }
            for key in expired {
                w.RenderPipelineRelease(p.variants[key].handle)
                delete_key(&p.variants,key)
            }
        }
    }
}

@(private)
touch :: proc(p: ^Program) {
    if !p.used && trace_boot {
        fmt.println("gpu_hint", "hit" if p.source.warm else "miss",p.source.label)
    }
    p.used,p.touched=true,time.tick_now()
}

@(private)
device_scene_layout :: proc(d: ^Device) -> w.BindGroupLayout {
    if d.scene_layout != nil { return d.scene_layout }
    scene_entries := [6]w.BindGroupLayoutEntry{
        {binding=0, visibility={.Vertex,.Fragment}, buffer={type=.ReadOnlyStorage,minBindingSize=4}},
        {binding=1, visibility={.Vertex,.Fragment}, texture={sampleType=.Depth,viewDimension=._2D}},
        {binding=2, visibility={.Vertex,.Fragment}, sampler={type=.Comparison}},
        {binding=3, visibility={.Vertex,.Fragment}, texture={sampleType=.Float,viewDimension=._3D}},
        {binding=4, visibility={.Vertex,.Fragment}, texture={sampleType=.Float,viewDimension=._2DArray}},
        {binding=5, visibility={.Vertex,.Fragment}, sampler={type=.Filtering}},
    }
    d.scene_layout = w.DeviceCreateBindGroupLayout(d.handle,&w.BindGroupLayoutDescriptor{
        entryCount=len(scene_entries),entries=raw_data(scene_entries[:]),
    })
    return d.scene_layout
}

@(private)
program_layout :: proc(d: ^Device, desc: ^g.Interface, output: g.Output_Format) -> w.PipelineLayout {
    views := [?]w.TextureViewDimension{._2D,._2DArray,.Cube,._3D,.CubeArray}
    formats := [g.Output_Format]w.TextureFormat{.RGBA8=.RGBA8Unorm,.RGBA16F=.RGBA16Float,.RGBA32F=.RGBA32Float}
    entries: [16]w.BindGroupLayoutEntry
    for spec,i in desc.bindings[:desc.count] {
        e := &entries[i]
        e.binding = u32(i)
        if desc.stage==.Mesh { e.visibility = {.Vertex,.Fragment} } else { e.visibility = {.Compute} }
        switch spec.kind {
        case .Uniform,.Draw,.Read,.Write:
            e.buffer = {type=.Uniform,minBindingSize=u64(spec.minimum),hasDynamicOffset=spec.kind==.Draw}
            if spec.kind==.Read { e.buffer.type = .ReadOnlyStorage }
            if spec.kind==.Write { e.buffer.type = .Storage }
        case .Output: e.storageTexture = {access=.WriteOnly,format=formats[output],viewDimension=._2D}
        case .Texture,.Depth:
            e.texture = {sampleType=.Depth if spec.kind==.Depth else .Float,viewDimension=views[spec.view]}
        case .Filtering: e.sampler.type = .Filtering
        case .Nearest: e.sampler.type = .NonFiltering
        case .Comparison: e.sampler.type = .Comparison
        }
    }
    group := w.DeviceCreateBindGroupLayout(d.handle,&w.BindGroupLayoutDescriptor{
        entryCount=uint(desc.count),entries=raw_data(entries[:]),
    })
    if group==nil { return nil }
    defer w.BindGroupLayoutRelease(group)
    if !desc.scene {
        return w.DeviceCreatePipelineLayout(d.handle,&w.PipelineLayoutDescriptor{
            bindGroupLayoutCount=1,bindGroupLayouts=&group,
        })
    }
    scene_group := device_scene_layout(d)
    if scene_group==nil { return nil }
    groups := [2]w.BindGroupLayout{group,scene_group}
    return w.DeviceCreatePipelineLayout(d.handle,&w.PipelineLayoutDescriptor{
        bindGroupLayoutCount=2,bindGroupLayouts=raw_data(groups[:]),
    })
}

@(private)
stencil :: proc(f: g.Face) -> w.StencilFaceState {
    ops := [?]w.StencilOperation{.Keep,.Zero,.Replace,.IncrementClamp,.DecrementClamp,.Invert,.IncrementWrap,.DecrementWrap}
    return {compare=w.CompareFunction(f.compare+1),failOp=ops[f.fail],depthFailOp=ops[f.depth_fail],passOp=ops[f.pass]}
}

@(private)
variant :: proc(d: ^Device, p: ^Program, key: Variant) -> w.RenderPipeline {
    if pipe := &p.variants[key]; pipe!=nil {
        pipe.touched=p.touched
        return pipe.handle
    }
    s := key.state
    faces := [g.Cull]w.CullMode{.None=.None,.Back=.Back,.Front=.Front}
    topology := [g.Topology]w.PrimitiveTopology{
        .Triangles=.TriangleList,.Strip=.TriangleStrip,.Lines=.LineList,.Line_Strip=.LineStrip,.Points=.PointList,
    }
    desc := w.RenderPipelineDescriptor{
        layout=p.layout,
        vertex={module=p.module,entryPoint="feVertexCenter" if s.center else "feVertex"},
        primitive={topology=topology[s.topology],frontFace=.CW if s.clockwise else .CCW,cullMode=faces[s.cull]},
        multisample={count=u32(s.samples),mask=max(u32),alphaToCoverageEnabled=b32(s.samples>1 && s.alpha_to_coverage)},
    }
    if s.index_width!=0 { desc.primitive.stripIndexFormat = .Uint16 if s.index_width==2 else .Uint32 }
    state := &s.pipeline
    depth := w.DepthStencilState{
        format=key.depth,depthCompare=w.CompareFunction(state.compare+1),
        depthWriteEnabled=.True if state.depth_write!=0 else .False,
        depthBias=i32(state.depth_bias),
        depthBiasSlopeScale=f32(state.depth_bias_slope)*0.125,
    }
    if state.format==2 {
        depth.stencilFront,depth.stencilBack = stencil(state.front),stencil(state.back)
        depth.stencilReadMask,depth.stencilWriteMask = u32(state.read_mask),u32(state.write_mask)
    }
    desc.depthStencil = &depth
    colors: [8]w.ColorTargetState
    blends: [8]w.BlendState
    count := 0
    for format,i in key.colors {
        if format==.Undefined { break }
        item := state.colors[i]
        // Keep the opaque normal under decals and additive light pages.
        if key.optics && !s.explicit && item.color.z!=0 { item.write_mask = 7 }
        colors[i] = {format=format,writeMask=transmute(w.ColorWriteMaskFlags)w.Flags(item.write_mask)}
        if item.color.z!=0 {
            blends[i] = {component(item.color),component(item.alpha)}
            colors[i].blend = &blends[i]
        }
        count += 1
    }
    frag := w.FragmentState{module=p.module,entryPoint="fePixelCenter" if s.center else "fePixel",
                            targetCount=uint(count),targets=raw_data(colors[:])}
    if count!=0 { desc.fragment = &frag }
    validation_begin(d)
    start:=trace_begin()
    pipe := w.DeviceCreateRenderPipeline(d.handle,&desc)
    trace_end(start,"mesh",p.source.label)
    message: [4096]byte
    if valid,why:=validation_end(d,message[:]); !valid {
        if pipe!=nil { w.RenderPipelineRelease(pipe) }
        record_fault(d.fault,fmt.tprintf("%s: %s",p.source.label,why))
        return nil
    }
    if pipe!=nil { p.variants[key] = {pipe,p.touched} }
    return pipe
}

@(private)
link_program :: proc(d: ^Device, p: ^Program, code: Source_Code, format: g.Output_Format,
                     message: []byte) -> (bool,string) {
    b := strings.builder_make(0,len(code.text)+8192)
    defer strings.builder_destroy(&b)
    desc,ok := g.link(&b,code.text,code.inputs,format)
    if !ok || desc.stage==.Surface { return false,"invalid program interface" }
    validation_begin(d)
    module := shader(d,strings.to_string(b))
    defer if module!=nil { w.ShaderModuleRelease(module) }
    if valid,reason := validation_end(d,message); !valid { return false,reason }
    if module==nil { return false,"missing module" }
    validation_begin(d)
    layout := program_layout(d,&desc,format)
    defer if layout!=nil { w.PipelineLayoutRelease(layout) }
    if valid,reason := validation_end(d,message); !valid { return false,reason }
    if layout==nil { return false,"missing program layout" }
    if desc.stage==.Mesh {
        p.module,p.layout,p.uses_scene = module,layout,desc.scene
        w.ShaderModuleAddRef(module)
        w.PipelineLayoutAddRef(layout)
        // A mesh pipeline needs the actual attachment formats, depth,
        // samples and raster state. Guessing here compiled unused variants.
        return true,""
    }
    validation_begin(d)
    p.kernels[format] = compute(d,module,"feKernel",layout)
    if valid,reason := validation_end(d,message); !valid {
        if p.kernels[format]!=nil { w.ComputePipelineRelease(p.kernels[format]); p.kernels[format]=nil }
        return false,reason
    }
    if p.kernels[format]==nil { return false,"program creation failed" }
    return true,""
}

// A warmup hint and a draw take exactly the same path. Surfaces have one
// pipeline, compute kernels depend on format, meshes specialize at draw time.
@(private)
prepare_program :: proc(d: ^Device, builtin: ^Programs, p: ^Program, slot: ^w.RenderPipeline,
                        format: g.Output_Format, message: []byte) -> (bool,string) {
    if p.stage==.Surface {
        if slot^!=nil { return true,"" }
        pipe,reason:=fragment(d,builtin,p.source.text,message)
        if pipe==nil { return false,reason }
        slot^=pipe
    } else {
        if p.module!=nil || p.kernels[format]!=nil { return true,"" }
        if valid,reason:=link_program(d,p,p.source,format,message); !valid { return false,reason }
    }
    p.resident,p.touched=true,time.tick_now()
    return true,""
}

@(private)
use_program :: proc(d:^Device, p:^Program, format:=g.Output_Format.RGBA8,
                    builtin:^Programs=nil, slot:^w.RenderPipeline=nil) -> bool {
    touch(p)
    if p.stage==.Surface {
        if slot^!=nil { return true }
    } else if p.module!=nil || p.kernels[format]!=nil { return true }
    diagnostic:[4096]byte
    if ok,why:=prepare_program(d,builtin,p,slot,format,diagnostic[:]); !ok {
        record_fault(d.fault,fmt.tprintf("%s: %s",p.source.label,why))
        return false
    }
    return true
}

surface_pipeline :: proc(d: ^Device, builtin: ^Programs, lib: ^Library, index: int) -> w.RenderPipeline {
    if index<0 || index>=len(lib.programs) { return nil }
    p:=&lib.programs[index]
    slot:=&lib.fragments[index]
    if p.stage!=.Surface || !use_program(d,p,builtin=builtin,slot=slot) { return nil }
    return slot^
}

install :: proc(lib: ^Library, d: ^Device, builtin: ^Programs, sources: []Source_Code, message: []byte) -> (ok: bool, err: string) {
    // Admission has already checked this pane's grants. Compare complete
    // ordered inputs on this device, never a guest-supplied ID or digest.
    for entry := builtin.libraries; entry != nil; entry = entry.next {
        if len(entry.programs) != len(sources) { continue }
        same := true
        for code,i in sources {
            if entry.programs[i].source != code { same = false; break }
        }
        if same {
            entry.users += 1
            unload(lib)
            lib^ = {shared=entry,programs=entry.programs,fragments=entry.fragments}
            return true,""
        }
    }
    next: Library
    defer if !ok { unload(&next) }
    next.programs = make([]Program,len(sources))
    next.fragments = make([]w.RenderPipeline,len(sources))
    for code,i in sources {
        p := &next.programs[i]
        if len(code.text)==0 { return false,"empty GPU program" }
        p.stage = g.stage_of(code.text)
        if _,valid:=g.interface(p.stage,code.inputs); !valid { return false,"invalid program interface" }
        p.source = {text=strings.clone(code.text),label=strings.clone(code.label),inputs=code.inputs,warm=code.warm}
        if code.warm {
            if valid,reason:=prepare_program(d,builtin,p,&next.fragments[i],.RGBA8,message); !valid { return false,reason }
        }
    }
    if len(sources) > 0 {
        entry := new(Shared_Library)
        entry^ = {owner=builtin,next=builtin.libraries,users=1,programs=next.programs,fragments=next.fragments}
        builtin.libraries = entry
        next.shared = entry
    }
    unload(lib)
    lib^ = next
    return true,""
}
