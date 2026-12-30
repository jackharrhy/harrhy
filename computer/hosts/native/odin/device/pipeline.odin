package device

import w "vendor:wgpu"
import g "../graphics"

Modules :: [g.Module]w.ShaderModule

sampler :: proc(d: ^Device, code: u16) -> w.Sampler {
    f := g.filter(code)
    address := [3]w.AddressMode{.ClampToEdge,.Repeat,.MirrorRepeat}
    return w.DeviceCreateSampler(d.handle,&w.SamplerDescriptor{
        addressModeU=address[f.address[0]], addressModeV=address[f.address[1]], addressModeW=address[f.address[2]],
        minFilter=.Linear if f.min_linear else .Nearest,
        magFilter=.Linear if f.mag_linear else .Nearest,
        mipmapFilter=.Linear if f.mip_linear else .Nearest,
        compare=w.CompareFunction(f.compare), maxAnisotropy=u16(f.anisotropy), lodMaxClamp=32,
    })
}

@(private)
component :: proc(c: [3]u8) -> w.BlendComponent {
    factors := [?]w.BlendFactor{
        .Zero,.One,.Src,.OneMinusSrc,.Dst,.OneMinusDst,.SrcAlpha,.OneMinusSrcAlpha,
        .DstAlpha,.OneMinusDstAlpha,.Constant,.OneMinusConstant,.SrcAlphaSaturated,
    }
    return {w.BlendOperation(c[2]),factors[c[0]],factors[c[1]]}
}

raster :: proc(d: ^Device, m: ^Modules, p: g.Raster, layout: w.PipelineLayout = nil,
               format: w.TextureFormat = .BGRA8Unorm, depth: w.TextureFormat = .Depth32Float,
               samples: u32 = 1, custom: w.ShaderModule = nil) -> w.RenderPipeline {
    cull := [g.Cull]w.CullMode{.None=.None,.Back=.Back,.Front=.Front}
    desc := w.RenderPipelineDescriptor{
        label=p.vertex,layout=layout,
        vertex={module=m[p.vertex_module],entryPoint=p.vertex},
        primitive={
            topology=.TriangleStrip if p.strip else .TriangleList,
            frontFace=.CCW,cullMode=cull[p.cull],
        },
        multisample={count=samples,mask=max(u32)},
    }
    attrs := [?]w.VertexAttribute{
        {format=.Float32x4}, {format=.Float32x4,offset=16,shaderLocation=1},
        {format=.Unorm8x4,offset=32,shaderLocation=2},
    }
    vertices := w.VertexBufferLayout{stepMode=.Vertex,arrayStride=36,attributeCount=len(attrs),attributes=raw_data(attrs[:])}
    if p.vertex_module == .Clip { desc.vertex.bufferCount, desc.vertex.buffers = 1, &vertices }
    target := w.ColorTargetState{
        format=.RGBA16Float if p.linear else format, writeMask=transmute(w.ColorWriteMaskFlags)w.Flags(p.color.write_mask),
    }
    blend: w.BlendState
    if p.color.color[2] != 0 {
        blend = {component(p.color.color),component(p.color.alpha)}
        target.blend = &blend
    }
    fragment := w.FragmentState{module=m[p.fragment_module],entryPoint=p.fragment,targetCount=1,targets=&target}
    if format == .Undefined { fragment.targetCount,fragment.targets = 0,nil }
    if custom != nil { fragment.module = custom }
    if len(p.fragment) != 0 { desc.fragment = &fragment }
    test := w.DepthStencilState{
        format=depth,depthWriteEnabled=.True if p.write_depth else .False,
        depthCompare=w.CompareFunction(p.compare),
    }
    if depth != .Undefined && p.compare != 0 { desc.depthStencil = &test }
    start:=trace_begin()
    defer trace_end(start,"raster",p.vertex)
    return w.DeviceCreateRenderPipeline(d.handle,&desc)
}

compute :: proc(d: ^Device, m: w.ShaderModule, entry: string, layout: w.PipelineLayout = nil) -> w.ComputePipeline {
    start:=trace_begin()
    defer trace_end(start,"compute",entry)
    return w.DeviceCreateComputePipeline(d.handle,&w.ComputePipelineDescriptor{
        label=entry,layout=layout,compute={module=m,entryPoint=entry},
    })
}

// Image, sampler and draw data stay compatible across independently supplied
// fragments. Inferred layouts would be private to their originating pipeline.
surface_layout :: proc(d: ^Device) -> w.PipelineLayout {
    entries := [?]w.BindGroupLayoutEntry{
        {binding=1, visibility={.Vertex,.Fragment},buffer={type=.Uniform,minBindingSize=64}},
        {binding=1, visibility={.Fragment},texture={sampleType=.Float,viewDimension=._2D}},
        {binding=0, visibility={.Fragment},sampler={type=.Filtering}},
    }
    groups: [len(entries)]w.BindGroupLayout
    defer for group in groups { if group != nil { w.BindGroupLayoutRelease(group) } }
    for &entry,i in entries {
        groups[i] = w.DeviceCreateBindGroupLayout(d.handle,&w.BindGroupLayoutDescriptor{entryCount=1,entries=&entry})
        if groups[i] == nil { return nil }
    }
    return w.DeviceCreatePipelineLayout(d.handle,&w.PipelineLayoutDescriptor{
        bindGroupLayoutCount=len(groups),bindGroupLayouts=raw_data(groups[:]),
    })
}
