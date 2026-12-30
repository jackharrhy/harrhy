package draw

import fe "computer:posix"

// Local FFI records for fe_posix.h. Only the C decoder reads wire bytes.
@(private)
Decoded :: struct {
    tick, time, dt: u32,
    seconds, forward, right, yaw, pitch: f32,
    buttons, pressed, released, mods: u32,
}
@(private)
Writer :: struct {
    bytes: [^]u8,
    capacity, written, count, overflow, instances, pending, pending_update: u32,
    budget: [6]u32,
}

foreign import framing "footbag.o"
@(private, default_calling_convention="c")
foreign framing {
    fe_tick_decode :: proc(rx: [^]u8, n: u32, out: ^Decoded) -> i32 ---
    fe_rx_validate :: proc(rx: [^]u8, n: u32, out: ^Decoded, dropped: ^u32) -> i32 ---
    fe_cmd_ring_init :: proc(writer: ^Writer, tx: [^]u8, capacity: u32) ---
}

// Specialize at compile time. The validated writer lives for one callback.
Frame :: #type proc "contextless" (fe.Host, [^]u8, u32, u32, Ring) -> fe.Error
tick :: proc "contextless" (host: fe.Host, rx: [^]u8, n: u32, tx: [^]u8, capacity: u32, $frame: Frame) -> i32 {
    if rx == nil || tx == nil { return i32(fe.Error.Invalid) }
    input: Decoded
    dropped: u32
    if n == 72 {
        if fe_tick_decode(rx,n,&input) != 0 { return i32(fe.Error.Invalid) }
    } else if fe_rx_validate(rx,n,&input,&dropped) < 0 {
        return i32(fe.Error.Invalid)
    }
    writer: Writer
    fe_cmd_ring_init(&writer,tx,capacity)
    err := frame(host,rx,n,input.dt,Ring(&writer))
    if err != .None { return i32(err) }
    return i32(writer.written)
}

Audio_Block :: #type proc "contextless" (Ring) -> fe.Error

// A device pull borrows the normal command storage between display transactions.
audio_block :: proc "contextless" (tx: [^]u8, capacity: u32, $render: Audio_Block) -> i32 {
    if tx == nil { return i32(fe.Error.Invalid) }
    writer: Writer
    fe_cmd_ring_init(&writer,tx,capacity)
    err := render(Ring(&writer))
    if err != .None { return i32(err) }
    return i32(writer.written)
}
