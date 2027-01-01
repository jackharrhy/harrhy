package sequencer_dsp

import comp "../../../shared/composition"
import score "../../../sdk/odin/pattern"
import tracker "../../../shared/song"

prepare :: proc(state:rawptr,data:[]byte)->bool {
    v:=cast(^State)state
    if len(data)==1 {return data[0]==0}
    if len(data)<73 || string(data[:4])!="FGS1" {return false}
    if len(data)==73 {v.reset_chips=true;return data[72]==0}
    return prepare_score(state,data[72:])
}

prepare_score :: proc(state:rawptr,raw:[]byte)->bool {
    v:=cast(^State)state
    data:=raw
    if comp.is_xm(raw) {
        _,n:=comp.scan(raw,dense=true)
        if n==0 {return false}
        v.compiled=comp.compile(raw)
        if len(v.compiled)==0 {return false}
        data=v.compiled
    }
    if len(data)>=4 && string(data[:4])=="FBS1" {
        if tracker.prepare(&v.track,data)!="" {delete(v.compiled);v.compiled=nil;return false}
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

attach :: proc(state:rawptr,live:^tracker.Live,origin:int,reference:bool) {
    v:=cast(^State)state
    if origin!=0 {_=tracker.seek(&v.track,origin,0)}
    if reference {v.track.reference_mix=true}
    else {v.track.live=live}
}

release :: proc(state:rawptr) {
    v:=cast(^State)state
    if v.track.playing { tracker.destroy(&v.track) }
    if v.compiled!=nil {delete(v.compiled);v.compiled=nil}
}
