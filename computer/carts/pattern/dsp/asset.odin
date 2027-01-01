package pattern_dsp

import score "../../../sdk/odin/pattern"
import tracker "../../../shared/song"

prepare :: proc(state:rawptr,data:[]byte)->bool {
    v:=cast(^State)state
    if len(data)<73 || string(data[:4])!="FGS1" {return false}
    if len(data)==73 {v.reset_chips=true;return data[72]==0}
    return prepare_score(state,data[72:])
}

prepare_score :: proc(state:rawptr,raw:[]byte)->bool {
    v:=cast(^State)state
    if len(raw)>=4 && string(raw[:4])=="FBS1" {
        if tracker.prepare(&v.track,raw)!="" { return false }
        v.track.looping=true
        // Downstream chip instances can survive a bank replacement.
        v.reset_chips=true
        tracker.play(&v.track)
        return true
    }
    if len(raw)>len(v.storage) {return false}
    copy(v.storage[:],raw)
    return score.decode(&v.song,v.storage[:len(raw)])
}

release :: proc(state:rawptr) {
    v:=cast(^State)state
    if v.track.playing { tracker.destroy(&v.track) }
}
