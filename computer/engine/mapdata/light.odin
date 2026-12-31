// Values in a document are authored in sRGB. The lighting bake linearizes them once.
package mapdata

import "core:math"

finite :: proc(x:f64) -> bool {
    return !math.is_nan(x) && !math.is_inf(x)
}

// The adapters borrow source strings only during import. Nil means absent.
Invalid :: struct {}
Atom :: union {Invalid, i64, f64, [4]f64, bool, string}

number :: proc(a: Atom) -> (f64, bool) {
    if i,ok:=a.(i64); ok { return f64(i),true }
    v,ok:=a.(f64)
    return v,ok
}

validate_patch :: proc(p:^Patch) -> string {
    if p.id=="" { return "empty patch id" }
    if p.from_brush<=0 || p.from_brush>i64(max(u32)) { return "invalid from_brush" }
    if p.to_brush<=0 || p.to_brush>i64(max(u32)) { return "invalid to_brush" }
    return ""
}

validate_light :: proc(l: ^Light) -> string {
    if l.light_type == .Rectangle && (l.emitter_width <= 0 || l.emitter_depth <= 0) {
        return "rectangle light needs positive emitter_width and emitter_depth"
    }
    if l.light_type == .Tube && l.emitter_length <= 0 {
        return "tube light needs positive emitter_length"
    }
    if l.range == 0 {
        l.range = 12 if l.light_type == .Spot else 18
    }
    return ""
}
