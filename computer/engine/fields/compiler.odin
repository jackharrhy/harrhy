// Specialise a typed field at a consumer. Inputs are indices and RGBA8
// constants only. Guest strings never become shader source.
package fields

import "core:fmt"
import ir "../../shared/field_ir"
import "core:strings"
import "../../sdk/odin/pins"
import "../../core/shaders/bento"

Row :: pins.Row
Graph :: []Row

order :: proc(rows:Graph) -> ([]int,bool) {
    if len(rows)<2 || rows[0][0]!=pins.FIELD_TAG || int(rows[0][1])!=len(rows) { return nil,false }
    sink:=int(rows[0][2])
    if sink<=0 || sink>=len(rows) || (rows[sink][0]!=u32(pins.Op.Surface) && rows[sink][0]!=u32(pins.Op.Output)) { return nil,false }
    return ir.order(rows,[]int{sink})
}

expression :: proc(rows:Graph,name:string,inspect:=false,baked:=false,controls:^[dynamic]int=nil) -> (string,bool) {
    if _,ok:=order(rows); !ok { return "",false }
    sink:=int(rows[0][2])
    if inspect && rows[0][3]!=0 { sink=int(rows[0][3]) }
    specialize: ir.Specialize
    if baked { specialize = bind_grain }
    code,outputs,ok:=ir.emit(rows,[]int{sink},true,baked,controls,specialize)
    if !ok { return "",false }
    result:=outputs[0]
    switch pins.ops[pins.Op(rows[sink][0])].output {
    case .None: return "",false
    case .Surface:
    case .Value: result=fmt.aprintf("FieldSample {{f32x3 {{%s,%s,%s}},1,0,f32x2 {{0,0}}}}",result,result,result)
    case .Pair: result=fmt.aprintf("FieldSample {{f32x3 {{%s*0.5+0.5,0.5}},1,0,%s}}",result,result)
    case .Vector,.Colour: result=fmt.aprintf("FieldSample {{%s,1,0,f32x2 {{0,0}}}}",result)
    }
    parameters:strings.Builder
    if baked {
        strings.write_string(&parameters,"tex: [sampled; 2]f32, extent: f32x2, ")
    } else if controls==nil {
        strings.write_string(&parameters,"tex: [texture; 2]f32, ")
    } else if controls!=nil {
        for i in controls^ { fmt.sbprintf(&parameters,"a%d: f32x4, ",i) }
    }
    return fmt.aprintf(`fn %s(%spos: f32x3, uv: f32x2, footprint: f32, stroke: f32x2, features: FinishGeometry) -> FieldSample {{
%s    return %s;
}}
`,name,strings.to_string(parameters),code,result),true
}

// Match coat's ZY, XZ and XY planes. Lift relief into world space before
// blending so rotating a surface through 45 degrees never swaps its axes.
// Keep each projection's temporaries in its own call frame. Only one
// finish is evaluated per pixel even when several graphs share a room.
bind_surface :: proc(s,bindings:^strings.Builder,name:string,tex:="",controls:[]int=nil,inspect:=false) {
    source,parameter:="image,io.albedo.dimensions() as f32x2,","tex: [sampled; 2]f32, extent: f32x2, "
    if tex!="" { source,parameter=fmt.aprintf("%s,",tex),"tex: [texture; 2]f32, " }
    fmt.sbprintf(s,"fn project_%s(%spos: f32x3, n: f32x3, width: f32, stroke: f32x2, features: FinishGeometry) -> ProjectedField {{\n",name,parameter)
    strings.write_string(s,"        let weights = projectionWeights(n);\n")
    // Fetch each live control once, before projecting the same graph on each plane.
    arguments:strings.Builder
    if tex=="" { strings.write_string(&arguments,"tex,extent,") }
    for i in controls {
        fmt.sbprintf(s,"        let a%d = tex[...i32x2 {{4,%d}}];\n",i,i)
        fmt.sbprintf(&arguments,"a%d,",i)
    }
    strings.write_string(s,`        let pigment = grey(0);
        let params = f32x2 {0,0};
        let slope = grey(0);
`)
    for plane in ([3]struct { axis, uv, slope: string }{
        {"x","zy","0,sample.slope.y,sample.slope.x"},
        {"y","xz","sample.slope.x,0,sample.slope.y"},
        {"z","xy","sample.slope,0"},
    }) {
        fmt.sbprintf(s,`        thread if weights.%s > 0.0 {{
            let weight = weights.%s;
            let sample = %s(%spos,pos.%s,width,stroke,features);
            pigment += weight*sample.colour;
            params += weight*f32x2 {{sample.rough,sample.metal}};
            slope += weight*f32x3 {{%s}};
        }}
`,plane.axis,plane.axis,name,strings.to_string(arguments),plane.uv,plane.slope)
    }
    strings.write_string(s,`        return {FinishBinding {pigment,4.0,params.x,params.y},std::normalize(n+slope-n*std::dot(n,slope))};
}
`)
    fmt.sbprintf(bindings,"        let projected = project_%s(%sio.world,n,width,stroke,features);\n",name,source)
    if inspect {
        strings.write_string(bindings,"        thread if page != 0 { kill; }\n        return {f32x4 {std::saturate(projected.finish.pigment),1}};\n")
    } else {
        strings.write_string(bindings,"        liveNormal = projected.normal;\n        liveFinish = projected.finish;\n")
    }
    strings.write_string(bindings,"    }\n")
}

Target :: enum { Preview, Receiver }
Sources :: [2]Graph

// The entry modules are the same ones used by the offline cart builder.
// Compare the admitted program before linking a variant. Labels alone
// never grant the right to replace a module.
preview :: #load("../../carts/finish/field.mesh.bento",string)
receiver :: #load("../receiver.mesh.bento",string)
fog :: #load("../fog.bento",string)
surface :: #load("../../core/shaders/surface.bento",string)
normals :: #load("../../core/shaders/normals.bento",string)
lighting :: #load("../../core/shaders/lighting.bento",string)
finish :: #load("../../core/shaders/finish.bento",string)
coat :: #load("../../core/shaders/coat.bento",string)
library :: #load("field.bento",string)

compile :: proc(target:Target, inputs:Sources,saved:[]Graph=nil) -> (code,error:string) {
    seed:bento.Seed
    graph:strings.Builder
    bindings:strings.Builder
    live:=false
    textures:=[2]string{"io.source","io.detail"}
    if target==.Receiver && (len(saved)>0 || len(inputs[0])+len(inputs[1])>0) {
        strings.write_string(&graph,"struct ProjectedField { finish: FinishBinding, normal: f32x3, }\n")
        // A target can outlive its preview wire. Keep its saved layer visible.
        strings.write_string(&bindings,"    let activeFeed = 0 as u32;\n")
        for rows,i in inputs {
            if len(rows)==0 { continue }
            fmt.sbprintf(&bindings,"    thread if faceFeed==%d && %s.dimensions().x == %d {{ activeFeed = faceFeed; }}\n",i+1,textures[i],pins.FIELD_WIDTH)
        }
    }
    for rows,i in saved {
        name:=fmt.aprintf("applied%d",i)
        body,ok:=expression(rows,name,false,true)
        if !ok || target!=.Receiver { return "","invalid saved material graph" }
        if !live { strings.write_string(&graph,library) }
        live=true
        strings.write_string(&graph,body)
        fmt.sbprintf(&bindings,"    thread if appliedField==%d && activeFeed==0 {{\n",i+1)
        bind_surface(&graph,&bindings,name)
    }
    for rows,i in inputs {
        if len(rows)==0 { continue }
        name:=fmt.aprintf("evaluate%d",i)
        controls:[dynamic]int
        defer delete(controls)
        body,ok:=expression(rows,name,true,false,&controls if target==.Receiver else nil)
        if !ok { return "","invalid material graph" }
        if !live { strings.write_string(&graph,library) }
        live=true
        strings.write_string(&graph,body)
        if target==.Receiver {
            fmt.sbprintf(&bindings,"    thread if activeFeed==%d {{\n",i+1)
            bind_surface(&graph,&bindings,name,textures[i],controls[:],rows[0][3]!=0)
        }
    }
    source:string
    if target==.Preview {
        source=preview
        if live {
            body,_:=strings.replace(preview,"// field preview",`let edgeWidth = std::fwidth(io.color.xyz);
    thread if io.albedo.dimensions().x == 5 {
    let controls = io.albedo[...i32x2 {4,0}];
    let p = (uv-f32x2 {1.2,0.8})*(1.0-0.9*controls.z)+f32x2 {1.2,0.8};
    let field = evaluate0(io.albedo,f32x3 {p.x,-p.y,0.0},p,width*(1.0-0.9*controls.z),f32x2 {0,0},swatchGeometry(io.uv));
    let ink = inspectField(field,controls);
    let edges = io.color.xyz/std::max(edgeWidth,f32x3 {0.00001,0.00001,0.00001});
    thread if ((std::pack_unorm4x8(controls)>>24)&1) != 0 {
        let coverage = std::smoothstep(0.1,1.0,std::min(edges.x,std::min(edges.y,edges.z)));
        ink = fieldMix(f32x3 {0.94,0.72,0.28},ink,coverage);
    }
    return {f32x4 {ink,1.0}};
    }`,1)
            source=strings.concatenate({"// import finish.bento\n",strings.to_string(graph),body})
        }
    } else {
        main:=receiver
        if live { main,_=strings.replace(main,"// field inputs",strings.to_string(bindings),1) }
        source=strings.concatenate({fog,"\n",surface,"\n",normals,"\n",lighting,"\n",receiver_stock(),"\n",strings.to_string(graph),main})
    }
    _,code,error=bento.cart(&seed,"program.mesh.bento",source)
    code=strings.trim_space(code)
    return
}
