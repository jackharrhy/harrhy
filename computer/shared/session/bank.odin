package stitch_session

import "core:slice"
import le "core:encoding/endian"

Board :: struct {
    port: u32,
    audio: bool,
    state: Panel_State,
}

Board_Event :: struct {
    bytes: []byte,
    epoch: u32,
}

Board_Job :: struct {
    port: u32,
    event, previous: int,
    drive: Panel_Drive,
}

// A row indexes a device in the old snapshot, or -1 on first use.
// The complete next snapshot is sorted before the host mutates any devices.
// A missing event on a retained row means the other clock owns it.
plan_boards :: proc(grants: []Panel_Grant, limit: u32, audio: bool, live: []Board,
                    events: []Board_Event, rows: []Board_Job) -> (int,string) {
    if len(rows) < len(events)+len(live) { return 0,"short board plan" }
    previous := make(map[u32]int,len(live))
    defer delete(previous)
    for b,i in live { previous[b.port] = i }
    for e,i in events {
        if len(e.bytes) < 12 { return 0,"short panel frame" }
        port := le.unchecked_get_u32le(e.bytes[8:])
        if port >= limit { return 0,"ungranted board port" }
        state: Panel_State
        index,found := previous[port]
        if found {
            if index < 0 { return 0,"duplicate panel drive" }
            state = live[index].state
        } else { index = -1 }
        previous[port] = -1
        drive,err := panel_drive(grants,state,e.epoch,e.bytes,port)
        if err != "" { return 0,err }
        rows[i] = {port,i,index,drive}
    }
    n := len(events)
    for b,i in live {
        if b.audio != audio && previous[b.port] >= 0 {
            rows[n] = {b.port,-1,i,{}}
            n += 1
        }
    }
    slice.sort_by(rows[:n],proc(a,b: Board_Job) -> bool { return a.port < b.port })
    return n,""
}
