package source

import "../../core/kv3"
import "../mapdata"

// Only the CLI receives text. Neither replay nor network play needs a guest parser.
launch :: proc(input:string) -> (mapdata.Launch,bool) {
    d,err:=kv3.parse(input)
    if err.line!=0 { return {},false }
    o:=mapdata.DEFAULT_OPTIONS
    if m:=kv3.get(d,0,"mode"); m>=0 {
        o.mode=kv3.text(d,0,"mode")
        if o.mode=="" || len(o.mode)>=32 { return {},false }
    }
    if h:=kv3.get(d,0,"hosted"); h>=0 {
        if d[h].kind!=.Bool { return {},false }
        o.hosted=d[h].value.integer!=0
    }
    if (kv3.get(d,0,"viewer")>=0)!=(kv3.get(d,0,"players")>=0) { return {},false }
    for name in ([?]string{"players","viewer","spawn_seed","start_marker"}) {
        i:=kv3.get(d,0,name)
        if i<0 { continue }
        if d[i].kind!=.Int || d[i].value.integer<0 || d[i].value.integer>i64(max(u32)) { return {},false }
        v:=u32(d[i].value.integer)
        switch name {
        case "players": o.players=v
        case "viewer": o.viewer=v
        case "spawn_seed": o.seed,o.has_seed=v,true
        case "start_marker": o.marker=v
        }
    }
    if o.viewer==0 || o.viewer>o.players { return {},false }
    return mapdata.encode_launch(o),true
}
