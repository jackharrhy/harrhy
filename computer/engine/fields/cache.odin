package fields

import "core:strings"
import "core:fmt"
import "../../sdk/odin/pins"
import ir "../../shared/field_ir"

components := "xyzw"

total :: proc(weights:[4]f32) -> f32 {
    return weights.x+weights.y+weights.z+weights.w
}

combination :: proc(weights:[4]f32) -> string {
    sum:=total(weights)
    assert(sum>0)
    for w,c in weights {
        if w==sum { return fmt.aprintf("values.%c",components[c]) }
    }
    v:=weights/sum
    return fmt.aprintf("std::dot(values,f32x4 {{%.9f,%.9f,%.9f,%.9f}})",v.x,v.y,v.z,v.w)
}

bake_source :: proc(kernel: string) -> string {
    grain, _, _ := strings.partition(finish, "fn grainNoise(")
    pre, stage, body := strings.partition(kernel, "[[stage")
    plan:=stock_plan()
    s: strings.Builder
    strings.write_string(&s,grain)
    strings.write_string(&s,pre)
    strings.write_string(&s,"fn bakeBands(uv: f32x2, layer: u32) -> f32x4 {\n")
    for band,i in plan {
        if i+1<len(plan) { fmt.sbprintf(&s,"    thread if layer==%d {{\n",i) }
        strings.write_string(&s,"    let values = f32x4 {")
        for hz,j in band.hz {
            if j!=0 { strings.write_string(&s,",") }
            fmt.sbprintf(&s,"bandNoise(uv,%.1f)",max(f32(2),period_values[i]*hz))
        }
        strings.write_string(&s,"};\n    return f32x4 {")
        for ch,j in band.mix {
            if j!=0 { strings.write_string(&s,",") }
            strings.write_string(&s,combination(ch))
        }
        strings.write_string(&s,"};\n")
        if i+1<len(plan) { strings.write_string(&s,"    }\n") }
    }
    strings.write_string(&s,"}\n")
    strings.write_string(&s,stage)
    strings.write_string(&s,body)
    return strings.to_string(s)
}

// Compute the identical combination analytically when the material has
// no cache sheet. Each page is sampled only by branches that consume it.
emit_band :: proc(s:^strings.Builder,band:Band,b:int) {
    h:=band.hz
    fmt.sbprintf(s,"    let band%d = cachedBands(tex,uv,extent,%.1f,%.1f,f32x4 {{%.9f,%.9f,%.9f,%.9f}});\n",b,f32(b),period_values[b],h.x,h.y,h.z,h.w)
    for ch,c in band.mix {
        if ch[c]==1 && total(ch)==1 { continue }
        fmt.sbprintf(s,"    thread if !hasBands(extent) {{ let values = band%d; band%d.%c = %s; }}\n",b,b,components[c],combination(ch))
    }
}

bind_grain :: proc(rows:Graph,nodes:[]int,refs:[]string,prelude:^strings.Builder) {
    plan:=stock_plan()
    terms:=analyze(rows,nodes,&plan,false)
    used:[len(periods)]bool
    for i in nodes {
        t:=terms[i]
        if t.kind==.Linear {
            for channel,c in plan[t.page].mix {
                if channel!=t.weight { continue }
                used[t.page]=true
                name:=fmt.aprintf("band%d.%c",t.page,components[c])
                if total(channel)==1 && t.value==0 { refs[i]=name }
                else { refs[i]=fmt.aprintf("(%s * %.9f + %.9f)",name,total(channel),t.value) }
                break
            }
        }
        if refs[i]!="" || rows[i][0]!=u32(pins.Op.Grain) { continue }
        // An applied custom scale can reuse a pure octave. Rescale its
        // coordinates, never the warped, painted or footprint-dependent DAG.
        coord:=terms[rows[i][1]]
        if coord.kind!=.Coordinates || !(coord.value>=0.5 && coord.value<=256) { continue }
        best:=f32(0)
        for band,j in plan {
            for hz,c in band.hz {
                if band.mix[c][c]!=1 || total(band.mix[c])!=1 { continue }
                cells:=period_values[j]*hz
                if cells<=best || cells>256 || cells<coord.value { continue }
                best=cells
                refs[i]=fmt.aprintf("scaledGrain(tex,extent,uv*%.9f,%.1f,%.1f).%c",coord.value,f32(j),cells,components[c])
            }
        }
    }
    for band,b in plan { if used[b] { emit_band(prelude,band,b) } }
}

receiver_stock :: proc() -> string {
    cache :: #load("cache.bento", string)
    prelude, _, _ := strings.partition(finish, "fn finishField(")
    s:strings.Builder
    strings.write_string(&s,prelude)
    strings.write_string(&s,cache)
    strings.write_string(&s,"fn finishField(tex: [sampled; 2]f32, extent: f32x2, table: b32, uv: f32x2, footprint: f32, stock: f32, wear: f32, stroke: f32x2, features: FinishGeometry) -> FinishField {\n")
    rows:=stock_rows
    roots:=stock_roots
    #reverse for r,i in roots {
        if i>0 { fmt.sbprintf(&s,"    thread if stock > %.1f {{\n",f32(i)+0.5) }
        channels:=r
        body,output,ok:=ir.emit(rows[:],channels[:],false,false,nil,bind_grain)
        assert(ok)
        lowered,_:=strings.replace(body,"grainNoise(","latticeNoise(tex,extent,table,",-1)
        strings.write_string(&s,lowered)
        fmt.sbprintf(&s,"        return {{%s,%s,%s,%s}};\n",output[0],output[1],output[2],output[3])
        if i>0 { strings.write_string(&s,"    }\n") }
    }
    strings.write_string(&s,"}\n")
    stock, _ := strings.replace(coat, "fn stockField(", "fn stockField(tex: [sampled; 2]f32, extent: f32x2, table: b32, ", 1)
    stock, _ = strings.replace(stock, "finishField(uv,", "finishField(tex,extent,table,uv,", 1)
    stock, _ = strings.replace(stock, "stockField(puv,", "stockField(t,extent,f.sun.x==1.0,puv,", 1)
    strings.write_string(&s,stock)
    return strings.to_string(s)
}
