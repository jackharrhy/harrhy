package pattern_dsp

import score "../../../sdk/odin/pattern"

prepare :: proc(state:rawptr,data:[]byte)->bool {
    v:=cast(^State)state
    if len(data)<73 || string(data[:4])!="FGS1" {return false}
    if len(data)==73 {return data[72]==0}
    raw:=data[72:]
    if len(raw)>len(v.storage) {return false}
    copy(v.storage[:],raw)
    return score.decode(&v.song,v.storage[:len(raw)])
}

release :: proc(state:rawptr) {}
