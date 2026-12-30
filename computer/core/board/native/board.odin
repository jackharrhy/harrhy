package native

import "base:runtime"
import s "../silicon"

@(export)
fb_board_new :: proc "c"(n, count: int, ambient, melt: u32, chips: ^^s.Chip, links: ^^s.Link) -> ^s.Board {
    context = runtime.default_context()
    b := s.create(n, count, ambient, melt)
    links^ = raw_data(b.links)
    chips^ = raw_data(b.chips)
    return b
}

@(export)
fb_board_delete :: proc "c"(b: ^s.Board) {
    context = runtime.default_context()
    s.destroy(b)
}

@(export)
fb_board_bake :: proc "c"(b: ^s.Board, wires: []s.Wire, count: int) {
    context = runtime.default_context()
    s.bake(b, wires, count)
}

@(export)
fb_board_routes :: proc "c"(b: ^s.Board, links: []s.Cable, ports: int, jtag: u16,
                             table: ^s.Topology) {
    context = runtime.default_context()
    s.routes(b, links, ports, jtag)
    table^ = b.table
}

@(export)
fb_board_dirty :: proc "c"(b: ^s.Board) {
    b.dirty = true
}

@(export)
fb_board_settle :: proc "c"(b: ^s.Board, host: rawptr, device: s.Device) {
    context = runtime.default_context()
    s.settle_board(b, host, device)
}

@(export)
fb_board_execute :: proc "c"(b: ^s.Board, host: rawptr, device: s.Device, reset, backend: bool, input: ^s.Input) {
    context = runtime.default_context()
    if reset { s.reset_board(b, host, device) }
    else { s.step(b, host, device, backend, input^) }
}

@(export)
fb_board_dispatch :: proc "c"(b: ^s.Board, host: rawptr, count, budget, rounds: int,
                               read: s.Read, deliver: s.Deliver, probe: s.Probe, next: s.Next) {
    context = runtime.default_context()
    s.dispatch(b, host, count, budget, rounds, read, deliver, probe, next)
}

@(export)
fb_device_request :: proc "c"(b: ^s.Board, route: ^s.Route, src, port: u16, header: []byte,
                               size: int, source: ^int, cpus: rawptr, mailbox: s.Mailbox, out: ^s.Request) {
    context = runtime.default_context()
    out^ = s.request(b,route^,src,port,header,size,source,cpus,mailbox)
}

@(export)
fb_device_commit :: proc "c"(b: ^s.Board, route: ^s.Route, size: int, source: ^int,
                              cpus: rawptr, mailbox: s.Mailbox) -> bool {
    context = runtime.default_context()
    return s.admit(b,route^,size,source,true,cpus,mailbox)
}

@(export)
fb_device_ident :: proc "c"(chip: ^s.Chip, id: []byte, a,b: u32, stream: bool, out: ^[24]byte) -> bool {
    context = runtime.default_context()
    return s.identify(chip^,id,a,b,stream,out)
}

@(export)
fb_device_pad :: proc "c"(bits: u16, handheld: bool) -> u8 {
    context = runtime.default_context()
    return s.pad_bits(bits,handheld)
}
