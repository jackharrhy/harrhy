// A room and a procedural scene both receive ordered input on the FE clock.
package scene

import fe "computer:posix"

// Text ranges and the event pointer are borrowed for this callback only.
input :: proc(rx: []u8, handle: proc(e: ^fe.Event, rx: [^]u8)) -> fe.Error {
    if len(rx) < fe.RX_HEADER_BYTES { return .Invalid }
    for cursor := u32(fe.RX_HEADER_BYTES); int(cursor) < len(rx); {
        event: fe.Event
        fe.next_event(rx, &cursor, &event) or_return
        handle(&event, raw_data(rx))
    }
    return .None
}
