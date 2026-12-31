package mapedit

import kv "computer:kv3"
import "engine:mapdata"

Change :: struct { name, value: string }

// Serialize just the edited property. Unrelated spelling and comments survive.
light_change :: proc(l: mapdata.Light, field: mapdata.Light_Field, dst: []byte) -> (Change, bool) {
    key,a := mapdata.light_field(l,field)
    buf := kv.buffer(dst)
    write_atom(&buf,a)
    return {key,kv.written(&buf)}, !bool(buf.overflow)
}

write_atom :: proc(buf:^kv.Buffer,a:mapdata.Atom) {
    switch v in a {
    case f64: kv.coordinate(buf,v)
    case bool: kv.append(buf,"true" if v else "false")
    case string: kv.quote(buf,v)
    case [4]f64:
        kv.append(buf,"color(")
        for x,i in v {
            if i>0 { kv.append(buf,",") }
            kv.coordinate(buf,x)
        }
        kv.append(buf,")")
    case i64:
        if v<0 || v>i64(max(u32)) { buf.overflow=true; return }
        kv.integer(buf,u32(v))
    case mapdata.Invalid,nil: buf.overflow=true
    }
}
