package sweep_dsp

import a "../../../sdk/odin/audio"
import "core:math"
import "core:slice"
import le "core:encoding/endian"

Note :: struct {
    when_at:int,
    pan,frequency:f32,
}
Voice :: struct {
    phase:f32,
    age:int,
    index:int,
}
State :: struct {
    notes:[]Note,
    voices:[]Voice,
    count,next,clock,advance,tail:int,
    playing:bool,
}

prepare :: proc(state:rawptr,data:[]byte)->bool {
    v:=cast(^State)state
    if len(data)<a.DOT_HEADER+8 || len(data)%8!=0 {return false}
    body:=data[a.DOT_HEADER:]
    tag,_:=le.get_u32(body,.Little)
    if tag!=a.DOT_TAG {return false}
    v.notes=make([]Note,len(body)/8-1)
    for &note,i in v.notes {
        x,_:=le.get_f32(body[8+i*8:],.Little)
        y,_:=le.get_f32(body[12+i*8:],.Little)
        if !(x*x+y*y<=1.001) {delete(v.notes);return false}
        turns:=math.atan2(x,-y)/(2*math.PI)
        if turns<0 {turns+=1}
        note.when_at=int(turns*a.SWEEP_PERIOD)%a.SWEEP_PERIOD
        note.pan=x*0.65
        note.frequency=110*math.pow(f32(2),math.sqrt(x*x+y*y)*3)/48000
    }
    slice.sort_by(v.notes,proc(l,r:Note)->bool{return l.when_at<r.when_at})
    v.voices=make([]Voice,len(v.notes))
    return true
}

release :: proc(state:rawptr) {
    v:=cast(^State)state
    delete(v.notes)
    delete(v.voices)
}
