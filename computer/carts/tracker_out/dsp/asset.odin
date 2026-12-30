package tracker_output

import a "../../../sdk/odin/audio"
import "../../../shared/studio"
import "core:mem"

State :: struct {
    program:studio.Program,
    player:studio.Synth,
    live:a.Performance,
    playing:bool,
    reset:u32,
}

allocate :: proc(n:int) -> rawptr {
    ptr,err:=mem.alloc(n)
    if err!=nil {return nil}
    return ptr
}

release :: proc(state:rawptr) {
    v:=cast(^State)state
    for st in v.player.states {free(raw_data(st.delay))}
    free(raw_data(v.player.states))
    free(raw_data(v.program.inputs))
    free(raw_data(v.program.order))
    free(raw_data(v.program.code))
    v^={}
}

// The score is immutable until the chip publishes a replacement. Only
// the audio lane touches the voice state, including its delay lines.
prepare :: proc(state:rawptr, data:[]byte) -> bool {
    v:=cast(^State)state
    if len(data)<a.TRACKER_HEADER+1 {return false}
    body:=data[a.TRACKER_HEADER:]
    if len(body)==1 && body[0]==0 {return true}
    v.live=a.initial()
    if !studio.thaw(body,2,&v.program,&v.live,allocate) ||
       !studio.ready(&v.player,&v.program,true,allocate) {
        release(state)
        return false
    }
    return true
}
