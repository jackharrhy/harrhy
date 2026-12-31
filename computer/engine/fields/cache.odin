package fields

import "core:strings"
import "core:fmt"
import "../../sdk/odin/pins"

// Only UV-scaled value noise is invariant under geometry, paint and
// footprint changes. Pack four octaves per fetch, grouped by bandwidth.
bands :: [?]struct { period: f32, frequencies: [4]f32 }{
    {32, {2.5, 5, 10, 20}},
    {4, {32, 83, 218, 9}},
}

bake_source :: proc(kernel: string) -> string {
    grain, _, _ := strings.partition(finish, "fn grainNoise(")
    pre, stage, body := strings.partition(kernel, "[[stage")
    s: strings.Builder
    strings.write_string(&s,grain)
    strings.write_string(&s,pre)
    strings.write_string(&s,"fn bakeBands(uv: f32x2, layer: u32) -> f32x4 {\n")
    for band, i in bands {
        if i+1<len(bands) { fmt.sbprintf(&s,"    thread if layer==%d {{ ",i) }
        strings.write_string(&s,"return f32x4 {")
        for hz, j in band.frequencies {
            if j!=0 { strings.write_string(&s,",") }
            fmt.sbprintf(&s,"bandNoise(uv,%.1f)",band.period*hz)
        }
        strings.write_string(&s,"};")
        if i+1<len(bands) { strings.write_string(&s," }") }
        strings.write_byte(&s,'\n')
    }
    strings.write_string(&s,"}\n")
    strings.write_string(&s,stage)
    strings.write_string(&s,body)
    return strings.to_string(s)
}

// Follow actual edges. A scaled UV can feed other nodes before its Grain.
bind_grain :: proc(rows: []Row, nodes: []int, refs: []string, prelude: ^strings.Builder) {
    components := "xyzw"
    used: [len(bands)]bool
    for i in nodes {
        if rows[i][0] != u32(pins.Op.Grain) || rows[i][1] == 0 { continue }
        scale := rows[rows[i][1]]
        if scale[0] != u32(pins.Op.Scale) || scale[1] == 0 || scale[2] == 0 { continue }
        if rows[scale[1]][0] != u32(pins.Op.UV) || rows[scale[2]][0] != u32(pins.Op.Number) { continue }
        for band, b in bands {
            for hz, channel in band.frequencies {
                if rows[scale[2]][4] == transmute(u32)hz {
                    refs[i] = fmt.aprintf("band%d.%c", b, components[channel])
                    used[b] = true
                }
            }
        }
    }
    emit_bands(prelude, used)
}

// The pre-generated stock Bento has no typed rows at runtime.
lower_stock_grain :: proc(code:string) -> string {
    components := "xyzw"
    scale: map[string]string
    defer delete(scale)
    for band,i in bands {
        for hz,j in band.frequencies {
            ref := fmt.aprintf("band%d.%c",i,components[j])
            scale[fmt.aprintf("%.9f;",hz)] = ref
        }
    }
    s: strings.Builder
    uv := ""
    pending: [2]string
    used: [len(bands)]bool
    remaining := code
    for line in strings.split_iterator(&remaining,"\n") {
        name, _, expr := strings.partition(strings.trim_prefix(strings.trim_space(line),"let ")," = ")
        if pending[0]!="" && expr==pending[0] {
            fmt.sbprintf(&s,"        let %s = %s;\n",name,pending[1])
            for _,i in bands {
                if strings.has_prefix(pending[1],fmt.aprintf("band%d.",i)) { used[i]=true }
            }
        } else {
            strings.write_string(&s,line)
            strings.write_byte(&s,'\n')
        }
        pending = {}
        if expr=="uv;" { uv=name }
        if strings.has_prefix(expr,"uv * ") { uv="uv" }
        if uv=="" { continue }
        base, op, factor := strings.partition(expr," * ")
        if op!="" && base==uv {
            if ref,ok := scale[factor]; ok { pending = {fmt.aprintf("grainNoise(%s);",name),ref} }
        }
    }
    out: strings.Builder
    emit_bands(&out, used)
    strings.write_string(&out,strings.to_string(s))
    strings.builder_destroy(&s)
    return strings.to_string(out)
}

emit_bands :: proc(out: ^strings.Builder, used: [len(bands)]bool) {
    for band,i in bands {
        if !used[i] { continue }
        hz := band.frequencies
        fmt.sbprintf(out,"    let band%d = cachedBands(tex,uv,extent,%.1f,%.1f,f32x4 {{%.1f,%.1f,%.1f,%.1f}});\n",i,f32(i),band.period,hz[0],hz[1],hz[2],hz[3])
    }
}

receiver_stock :: proc() -> string {
    cache :: #load("cache.bento", string)
    prelude, _, body := strings.partition(finish, "fn finishField(")
    params, _, code := strings.partition(body, "-> FinishField {")
    assert(code != "")
    s: strings.Builder
    strings.write_string(&s,prelude)
    strings.write_string(&s,cache)
    fmt.sbprintf(&s,"fn finishField(tex: [sampled; 2]f32, extent: f32x2, %s-> FinishField {{\n",params)
    strings.write_string(&s,lower_stock_grain(code))
    stock, _ := strings.replace(coat, "fn stockField(", "fn stockField(tex: [sampled; 2]f32, extent: f32x2, ", 1)
    stock, _ = strings.replace(stock, "finishField(uv,", "finishField(tex,extent,uv,", 1)
    stock, _ = strings.replace(stock, "stockField(puv,", "stockField(t,extent,puv,", 1)
    strings.write_string(&s,stock)
    return strings.to_string(s)
}
