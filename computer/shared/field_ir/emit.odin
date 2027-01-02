// Both offline finish channels and live surfaces lower to these rows.
// Only validated opcodes and row indices can affect live program source.
package ir

import "core:fmt"
import "core:strings"
import "../../sdk/odin/pins"

Row :: pins.Row
Op :: pins.Op

order :: proc(rows:[]Row, roots:[]int) -> ([]int,bool) {
    state:=make([]byte,len(rows))
    stack:=make([]int,len(rows))
    result:=make([]int,len(rows))
    n:=0
    for root in roots {
        if root<=0 || root>=len(rows) { return nil,false }
        if state[root]==4 { continue }
        stack[0]=root
        depth:=1
        for depth>0 {
            i:=stack[depth-1]
            if state[i]==0 && !pins.valid_row(rows,i) { return nil,false }
            if state[i]<3 {
                child:=int(rows[i][1+state[i]])
                state[i]+=1
                if child==0 || state[child]==4 { continue }
                if state[child]!=0 { return nil,false }
                stack[depth]=child
                depth+=1
            } else {
                state[i]=4
                result[n]=i
                n+=1
                depth-=1
            }
        }
    }
    return result[:n],true
}

// Consumers may bind validated nodes directly to expressions in a shared prelude.
Specialize :: proc(rows: []Row, nodes: []int, refs: []string, prelude: ^strings.Builder)

emit :: proc(rows:[]Row,roots:[]int,live:bool,baked:=false,controls:^[dynamic]int=nil,specialize:Specialize=nil) -> (code:string,outputs:[]string,ok:bool) {
    nodes,valid:=order(rows,roots)
    if !valid { return }
    refs:=make([]string,len(rows))
    ids:=make(map[string]string)
    s:strings.Builder
    if specialize!=nil {
        specialize(rows,nodes,refs,&s)
        // A baked root cuts off its producer chain. Other uses of a shared
        // producer keep it live, regardless of socket traversal order.
        needed:=make([]bool,len(rows))
        for root in roots { needed[root]=true }
        #reverse for i in nodes {
            if !needed[i] || refs[i]!="" { continue }
            for child in rows[i][1:4] { needed[child]=true }
        }
        n:=0
        for i in nodes {
            if needed[i] { nodes[n]=i; n+=1 }
        }
        nodes=nodes[:n]
    }
    for i in nodes {
        if refs[i]!="" { continue }
        r:=rows[i]
        k:=Op(r[0])
        ref:=proc(refs:[]string,j:u32,fallback:string) -> string {
            return refs[j] if j!=0 else fallback
        }
        param:=fmt.aprintf("a%d",i)
        // Baked numbers are already IEEE words. Skip a four-channel unpack
        // and repack for every scalar on each projection plane.
        if live && baked && k==.Number {
            refs[i]=fmt.aprintf("std::uint_bits_to_float(%d as u32)",r[4])
            continue
        }
        // Driven sockets bypass the matching defaults entirely.
        driven:=((k==.Multiply || k==.Add) && r[2]!=0) || (k==.Mix && r[3]!=0) ||
                ((k==.Surface || k==.Falloff) && r[2]!=0 && r[3]!=0)
        if live && !driven && (k==.Number || pins.ops[k].controls[0]!="") {
            if baked {
                fmt.sbprintf(&s,"    let %s = std::unpack_unorm4x8(%d as u32);\n",param,r[4])
            } else if controls!=nil {
                append(controls,i)
            } else {
                fmt.sbprintf(&s,"    let %s = tex[...i32x2 {{4,%d}}];\n",param,i)
            }
        }
        a:=ref(refs,r[1],"0.0")
        b:=ref(refs,r[2],"0.0")
        c:=ref(refs,r[3],"0.0")
        if k==.Add || k==.Multiply || k==.Surface { b=ref(refs,r[2],fmt.aprintf("%s.x",param)) }
        zero:="f32x2 {0,0}"
        u,v:=ref(refs,r[1],zero),ref(refs,r[2],zero)
        expr:string
        switch k {
        case .Invalid: return
        case .Number:
            if live { expr=fmt.aprintf("std::uint_bits_to_float(std::pack_unorm4x8(%s))",param) }
            else { refs[i]=fmt.aprintf("%.9f",transmute(f32)r[4]); continue }
        case .Colour: expr=fmt.aprintf("%s.xyz",param)
        case .Value: expr=fmt.aprintf("%s.x",param)
        case .Position: expr="pos"
        case .UV: expr="uv"
        case .Footprint: expr="footprint"
        case .Noise: expr=fmt.aprintf("fieldNoise(%s,footprint,%s.xyz)",ref(refs,r[1],"pos"),param)
        case .Ramp: expr=fmt.aprintf("fieldRamp(%s,%s.xy)",a,param)
        case .Mix:
            expr=fmt.aprintf("fieldMix(%s,%s,%s)",ref(refs,r[1],"f32x3 {0,0,0}"),ref(refs,r[2],"f32x3 {1,1,1}"),ref(refs,r[3],fmt.aprintf("%s.x",param)))
        case .Add: expr=fmt.aprintf("%s + %s",a,b)
        case .Multiply: expr=fmt.aprintf("%s * %s",a,b)
        case .Subtract: expr=fmt.aprintf("%s - %s",a,b)
        case .Scale: expr=fmt.aprintf("%s * %s",u,b)
        case .Stretch: expr=fmt.aprintf("%s * %s",u,v)
        case .Translate: expr=fmt.aprintf("%s + %s",u,v)
        case .Combine: expr=fmt.aprintf("f32x2 {{%s,%s}}",a,b)
        case .X: expr=fmt.aprintf("%s.x",u)
        case .Y: expr=fmt.aprintf("%s.y",u)
        case .Floor: expr=fmt.aprintf("std::floor(%s)",u)
        case .Grain: expr=fmt.aprintf("grainNoise(%s)",u)
        case .Hash: expr=fmt.aprintf("grainHash(%s)",u)
        case .Smooth: expr=fmt.aprintf("std::smoothstep(%s,%s,%s)",a,b,c)
        case .Lerp: expr=fmt.aprintf("std::mix(%s,%s,%s)",a,b,c)
        case .Clamp: expr=fmt.aprintf("std::saturate(%s)",a)
        case .Warp: expr=fmt.aprintf("%s+f32x3 {{1.0,0.7,0.3}}*((%s-0.5)*%s.x)",ref(refs,r[1],"pos"),ref(refs,r[2],"0.5"),param)
        case .Paint:
            expr=fmt.aprintf("%s*(1.0-stroke.y)+stroke.x",a) if live || r[1]!=0 else "wear"
        case .Coverage: expr="stroke.y"
        case .Edge: expr="features.distance.x"
        case .Contact: expr="std::min(features.distance.y,features.distance.z)"
        case .Foot: expr="features.distance.z"
        case .Across: expr="features.coord.x"
        case .Height: expr="features.coord.y"
        case .Along: expr="features.coord.z"
        case .Falloff:
            radius:=ref(refs,r[2],fmt.aprintf("%s.x",param))
            core:=ref(refs,r[3],fmt.aprintf("%s.y",param))
            expr=fmt.aprintf("finishFalloff(%s,%s,%s)",a,radius,core)
        case .Tint: expr=fmt.aprintf("%s*std::sqrt(std::max(0.0,%s))",ref(refs,r[1],"f32x3 {1,1,1}"),ref(refs,r[2],"1.0"))
        case .Surface: expr=fmt.aprintf("FieldSample {{%s,%s,%s,f32x2 {{0,0}}}}",ref(refs,r[1],"f32x3 {0.55,0.55,0.55}"),b,ref(refs,r[3],fmt.aprintf("%s.y",param)))
        case .Output: expr=ref(refs,r[1],"fieldDefault()")
        case .Relief: expr=fmt.aprintf("fieldRelief(%s,%s)",ref(refs,r[1],"fieldDefault()"),v)
        case .Blend: expr=fmt.aprintf("fieldBlend(%s,%s,%s)",ref(refs,r[1],"fieldDefault()"),ref(refs,r[2],"fieldDefault()"),c)
        }
        if prev,found:=ids[expr]; found { refs[i]=prev; continue }
        refs[i]=fmt.aprintf("v%d",len(ids))
        ids[expr]=refs[i]
        fmt.sbprintf(&s,"        let %s = %s;\n",refs[i],expr)
    }
    outputs=make([]string,len(roots))
    for root,j in roots { outputs[j]=refs[root] }
    return strings.to_string(s),outputs,true
}
