// FE program linkage shared by offline validation and native devices.
// Only the driver prelude is specialized. Append the admitted body last.
package graphics

import "core:strings"
import "core:fmt"

Stage :: enum u8 { Surface=1, Mesh, Image, Storage, Grid }
Output_Format :: enum u8 { RGBA8, RGBA16F, RGBA32F }
Binding_Type :: enum u8 {
    Uniform, Draw, Read, Write, Output, Texture, Depth, Filtering, Nearest, Comparison,
}
Binding :: struct {
    kind: Binding_Type,
    view, minimum: u8,
}
Interface :: struct {
    bindings: [16]Binding,
    count, colors: u8,
    stage: Stage,
    scene: bool,
}

INDIRECT :: #load("../../../../core/shaders/gen/indirect.wgsl",string)
@(private)
MESH :: #load("../../../../core/shaders/gen/mesh.wgsl",string)
@(private)
IMAGE :: #load("../../../../core/shaders/gen/compute.wgsl",string)
@(private)
STORAGE :: #load("../../../../core/shaders/gen/storage.wgsl",string)
@(private)
LINEAR :: #load("../../../../core/shaders/gen/linear.wgsl",string)
@(private)
GRID :: #load("../../../../core/shaders/gen/grid.wgsl",string)

interface :: proc(stage: Stage, mask: u32) -> (desc: Interface, ok: bool) {
    desc.stage = stage
    desc.colors = 1+u8(mask>>10&7)
    if stage == .Surface { return desc,true }
    color, depth, sample: [2]Binding
    for i in 0..<2 {
        view := u8(mask>>(4+3*u32(i))&7)
        if view>5 { return {},false }
        color[i] = {kind=.Texture,view=0 if view==5 else view}
        depth[i] = {kind=.Depth,view=u8(view==5)}
        sample[i].kind = .Comparison if mask&(1<<(13+u32(i)))!=0 else .Filtering
    }
    input := Binding{kind=.Read,minimum=4}
    if stage == .Mesh {
        desc.count = 16
        desc.scene = mask&131072 != 0
        desc.bindings = {
            {kind=.Uniform,minimum=96},{kind=.Draw,minimum=16},
            {kind=.Read,minimum=36},{kind=.Read,minimum=48},
            {kind=.Texture},color[0],color[1],{kind=.Filtering},
            input,input,input,depth[0],depth[1],{kind=.Nearest},sample[0],sample[1],
        }
    } else {
        desc.count = 12
        dst := Binding{kind=.Write,minimum=4}
        if stage == .Image { dst = {kind=.Output} }
        desc.bindings = {
            {kind=.Uniform,minimum=32},color[0],color[1],dst,
            input,input,input,depth[0],depth[1],sample[0],sample[1],{kind=.Nearest},
            {},{},{},{},
        }
    }
    return desc,true
}

stage_of :: proc(code: string) -> Stage {
    switch {
    case strings.has_prefix(code,"struct Pixel {"),strings.has_prefix(code,"fn meshVertex("): return .Mesh
    case strings.has_prefix(code,"fn kernel("): return .Image
    case strings.has_prefix(code,"fn compute("): return .Storage
    case strings.has_prefix(code,"const feSize = "): return .Grid
    }
    return .Surface
}

link :: proc(b: ^strings.Builder, code: string, mask: u32, output := Output_Format.RGBA8) -> (Interface,bool) {
    if len(code)==0 { return {},false }
    stage := stage_of(code)
    desc,ok := interface(stage,mask)
    if !ok || (output!=.RGBA8 && stage!=.Image) { return {},false }
    switch stage {
    case .Surface:
    case .Grid, .Storage:
        strings.write_string(b,STORAGE)
        strings.write_string(b,GRID if stage==.Grid else LINEAR)
    case .Image:
        strings.write_string(b,IMAGE)
        if output!=.RGBA8 {
            _,err := strings.builder_replace_all(b,"rgba8unorm","rgba16float" if output==.RGBA16F else "rgba32float")
            if err!=nil { return {},false }
        }
    case .Mesh:
        header := MESH
        if strings.has_prefix(code,"struct Pixel {") { header = header[:strings.index(MESH,"// Legacy mesh interface")] }
        if desc.colors>1 {
            fmt.sbprintf(b,"struct FeColors%d",desc.colors)
            strings.write_string(b," { ")
            for i in 0..<desc.colors { fmt.sbprintf(b,"@location(%d) m%d: vec4f,",i,i) }
            strings.write_string(b," }\n")
            strings.write_string(b,header)
            name: [16]byte
            result := fmt.bprintf(name[:],"-> FeColors%d",desc.colors)
            _,err := strings.builder_replace_all(b,"-> @location(0) vec4f",result)
            if err!=nil { return {},false }
        } else { strings.write_string(b,header) }
        if desc.scene {
            strings.write_string(b,
                "@group(1) @binding(0) var<storage, read> feSceneLights: array<u32>;\n" +
                "@group(1) @binding(1) var feShadowAtlas: texture_depth_2d;\n" +
                "@group(1) @binding(2) var feShadowCompare: sampler_comparison;\n" +
                "@group(1) @binding(3) var feIrradianceVol: texture_3d<f32>;\n" +
                "@group(1) @binding(4) var feReflections: texture_2d_array<f32>;\n" +
                "@group(1) @binding(5) var feSceneLinear: sampler;\n")
        }
    }
    if mask&(1<<13)!=0 {
        _,err := strings.builder_replace_all(b,"var source_filter: sampler;","var source_compare: sampler_comparison;")
        if err!=nil { return {},false }
    }
    if mask&(1<<14)!=0 {
        _,err := strings.builder_replace_all(b,"var detail_filter: sampler;","var detail_compare: sampler_comparison;")
        if err!=nil { return {},false }
    }
    if stage!=.Surface { strings.write_byte(b,'\n') }
    _,err := strings.write_string(b,code)
    return desc,err==nil
}
