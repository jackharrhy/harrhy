package fe

// The native C decoder validates a record and advances the byte cursor.
// Text offsets borrow the original RX buffer only for this tick.
RX_HEADER_BYTES :: 80
Event_Kind :: enum u32 { Key = 1, Text, Pointer, Midi, Viewport, Intent, GPU_Ready = 11 }
Event :: struct {
    tag: Event_Kind,
    subtick_us, seq: u32,
    u: [6]u32,
    f: [6]f32,
    off, len: u32,
}
#assert(size_of(Event) == 68 && offset_of(Event, off) == 60)

foreign import fe "footbag.o"
@(private)
foreign fe {
    fe_gpu_read :: proc "c" (h: Host, tag, offset: u32, dst: [^]u8, size: u32) -> i32 ---
    fe_rx_next :: proc "c" (rx: [^]u8, n: u32, cursor: ^u32, ev: ^Event) -> Error ---
}

// GPU_Ready carries the tag, packed length and status in u[0..2].
gpu_read :: proc(h: Host, tag, offset: u32, dst: []u8) -> i32 {
    if u64(len(dst)) > u64(max(u32)) { return i32(Error.Invalid) }
    return fe_gpu_read(h,tag,offset,raw_data(dst),u32(len(dst)))
}

next_event :: proc(rx: []u8, cursor: ^u32, ev: ^Event) -> Error {
    if u64(len(rx)) > u64(max(u32)) || cursor^ < RX_HEADER_BYTES { return .Invalid }
    return fe_rx_next(raw_data(rx), u32(len(rx)), cursor, ev)
}

// Visits events in wire order until the first invalid record. The event
// pointer and text ranges in the RX buffer are borrowed during the callback.
each_event :: proc(rx: []u8, handle: proc(e: ^Event, rx: [^]u8)) -> Error {
    if len(rx) < RX_HEADER_BYTES { return .Invalid }
    for cursor := u32(RX_HEADER_BYTES); int(cursor) < len(rx); {
        event: Event
        next_event(rx, &cursor, &event) or_return
        handle(&event, raw_data(rx))
    }
    return .None
}

// The event kind and the current button mask both equal 1 on a primary
// press. Keep them named so a click test cannot hide swapped fields.
Pointer :: struct {
    x, y, dx, dy, wheel_x, wheel_y: f32,
    buttons, kind: u32,
}

pointer :: proc(e: ^Event) -> Pointer {
    return {e.f[0], e.f[1], e.f[2], e.f[3], e.f[4], e.f[5], e.u[0], e.u[1]}
}
