package adder

import le "core:encoding/endian"
import fe "computer:posix"
import cp "computer:checkpoint"
import "computer:draw"
import "computer:ripple"

// Persist the switches. Pixel storage and derived outputs are rebuilt locally.
fields := [?]cp.Field{{1,.Bytes,5,0}}
@(export)
fe_cart_checkpoint :: proc "c" (out: [^]byte, capacity: u32) -> i32 {
    payload := [5]byte{board.a_bits, board.b_bits, board.cin, u8(board.cut_c2), u8(board.dark)}
    return cp.save(out,capacity,fields[:],payload[:])
}

board: ripple.Adder
width, height: u32

@(export)
fe_cart_init :: proc "c" (h: fe.Host) -> fe.Error {
    context = fe.guest_context()
    payload: [5]byte
    n := cp.load(h, &fields, &payload)
    if n < 0 || payload[0] > 15 || payload[1] > 15 || max(payload[2],payload[3],payload[4]) > 1 {
        return .Invalid
    }
    ripple.init(&board, n == 0 || payload[4] != 0)
    if n > 0 {
        board.a_bits, board.b_bits, board.cin = payload[0], payload[1], payload[2]
        board.cut_c2 = payload[3] != 0
        board.dirty = true
    }
    width, height = board.w, board.h
    if caps, err := fe.display_caps(h); err == .None && caps.display_width > 0 && caps.display_height > 0 {
        width, height = caps.display_width, caps.display_height
    }
    return .None
}

@(export)
fe_cart_destroy :: proc "c" () {
    board = {}
    width, height = 0, 0
}

handle :: proc(e: ^fe.Event) {
    switch e.tag {
    case .Viewport:
        if e.u[0] >= 16 && e.u[1] >= 16 { width, height = e.u[0], e.u[1] }
    case .Pointer:
        p := fe.pointer(e)
        x := p.x * f32(board.w) / f32(width)
        y := p.y * f32(board.h) / f32(height)
        if 0 <= x && x < f32(board.w) && 0 <= y && y < f32(board.h) {
            ripple.pointer(&board, u32(x), u32(y), p.buttons, p.kind)
        }
    case .Key:
        if e.u[1] != 1 { return }
        switch e.u[0] {
        case 23: ripple.set_theme(&board, !board.dark) // T
        case 21: ripple.init(&board, bool(board.dark)) // R
        case 44: board.cut_c2, board.dirty = !board.cut_c2, true // Space
        }
    case .Text, .Midi, .Intent, .GPU_Ready:
    }
}

@(export)
fe_cart_tick :: proc "c" (h: fe.Host, rx: [^]u8, n: u32, tx: [^]u8, capacity: u32) -> i32 {
    return draw.tick(h,rx,n,tx,capacity,frame)
}

frame :: proc "contextless" (h: fe.Host, rx: [^]u8, n, dt: u32, ring: draw.Ring) -> fe.Error {
    if width == 0 { return .Invalid }
    context = fe.guest_context()
    for cursor := u32(fe.RX_HEADER_BYTES); cursor < n; {
        e: fe.Event
        if fe.next_event(rx[:n], &cursor, &e) != .None { return .Invalid }
        handle(&e)
    }
    tick, _ := le.get_u32(rx[:n], .Little)
    if !board.dirty && tick != 0 { return .None }

    space, _ := draw.tail(ring)
    packet, pixels := draw.texture_packet(space, 1, board.w, board.h)
    if len(pixels) != len(board.pixels) { return .Overflow }
    ripple.render(&board)
    copy(pixels, board.pixels[:])
    err := draw.submit(ring, .Texture, packet)
    board.dirty = err != .None
    return err
}
