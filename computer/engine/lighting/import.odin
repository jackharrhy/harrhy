package lighting

import "../../core/kv3"
import "../mapdata"
import "../source"

Emitter :: struct {
    using spec: mapdata.Light,
    pos, rot: Point,
}

read_emitter :: proc(d: kv3.Document) -> (Emitter, string) {
    spec, err := mapdata.read_light(source.Record{d,0},source.field)
    if err != "" { return {},err }
    e := Emitter{spec=spec}
    if spec.light_type != .Directional {
        ok: bool
        e.pos,ok = point(d,"pos")
        if !ok {
            lo,hi,valid := bounds(d)
            if !valid { return {},"light needs a position or bounds" }
            e.pos = lo+(hi-lo)*0.5
        }
    }
    e.rot,_ = source.vector(d,"rot")
    return e,""
}
