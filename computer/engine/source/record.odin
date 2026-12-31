package source

import "../../core/kv3"
import "../mapdata"

// An array element borrows the flat host document. Child indices remain absolute.
Record :: struct {
    data: kv3.Document,
    at: int,
}

field :: proc(r: Record, key: string) -> mapdata.Atom {
    d := r.data
    i := kv3.get(d,r.at,key)
    if i < 0 { return nil }
    n := &d[i]
    #partial switch n.kind {
    case .Bool: return n.value.integer != 0
    case .Float: return n.value.vector[0]
    case .Int: return n.value.integer
    case .Color: return n.value.vector
    case .String:
        if key == "color" {
            if c, ok := kv3.hex_color(n.value.text[0]); ok { return c }
        }
        return n.value.text[0]
    }
    return mapdata.Invalid{}
}
