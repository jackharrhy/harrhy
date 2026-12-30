package draw

import fe "computer:posix"

Intent :: enum u32 { Clipboard, Route, Board, Print }
foreign import host "footbag.o"
@(private)
foreign host {
    fe_cmd_push_host_intent :: proc "c" (r: Ring, kind: Intent, data: [^]u8, n: u32) -> fe.Error ---
}

// The caller checks authority and owns the payload. Leave a partial
// frame publishable when a large print must wait until the next tick.
intent :: proc(r: Ring, kind: Intent, payload: []u8) -> fe.Error {
    if len(payload) > 2097152 { return .Invalid }
    room, _ := tail(r)
    if len(payload)+8 > len(room) { return .Overflow }
    return fe_cmd_push_host_intent(r, kind, raw_data(payload), u32(len(payload)))
}
