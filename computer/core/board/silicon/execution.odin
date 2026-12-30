package silicon

// Device operations are synchronous. No host or guest pointer survives a tick.
Device_Op :: enum u32 {
    Reset, Cold_Start, Reset_Backend, Begin, Settled, Backend, Commit, Input,
    Pending, Sleep, Power_Off, Hold_Reset, Run, Drain, Replies, Pad_RX, Changed, Rom_Pulse, Flash_Pulse, Flash_Off, Dark, Silence,
    Publish, CPU_Quota, Flash_Quota, ROM_Pins, Flash_Pins,
}
Device :: proc "c"(host: rawptr, op: Device_Op, slot: int, value: uintptr) -> u32

reset_board :: proc(b: ^Board, host: rawptr, device: Device) {
    b.dirty = true
    b.dark = false
    for &pad in b.pads { pad.sync = true; pad.last = {} }
    for &port in b.flash { port.power = true }
    b.frame = 0
    device(host, .Reset, 0, 0)
    for &c in b.chips {
        c.active, c.sampled, c.ticked = false, false, false
        c.edges, c.previous = 0, 0
    }
    for id, slot in b.cpus {
        b.chips[id].drive = device(host, .Cold_Start, slot, 0)
    }
    for slot in 0..<len(b.flash) { device(host, .Flash_Off, slot, 0) }
    settle_board(b, host, device)
    device(host, .Reset_Backend, 0, 0)
}

step :: proc(b: ^Board, host: rawptr, device: Device, backend: bool, input: Input) {
    b.frame += 1
    b.reply_bytes = 0
    for &n in b.pending { n = 0 }
    busy := device(host, .Begin, 0, uintptr(b.frame))
    for slot in 0..<len(b.cpus) { device(host, .CPU_Quota, slot, 0) }
    for slot in 0..<len(b.flash) { device(host, .Flash_Quota, slot, 0) }
    changes := link_tick(b.links, b.frame, b.ambient, b.melt)
    if changes { device(host, .Changed, 0, 0) }
    settle_board(b, host, device)
    if backend {
        device(host, .Backend, 0, 0)
        return
    }
    for slot in 0..<len(b.cpus) { device(host, .Commit, slot, 0) }
    pad := input
    pad.changed = pad.changed || changes
    report_pads(b, pad, host, device)
    changed := device(host, .Input, 0, 0) != 0
    clock(b.chips, b.cpus[:], changed)

    // Finish all CPUs before routing a single packet. Reordering these
    // loops would let a later CPU observe a neighbour's TX one tick early.
    for id, slot in b.cpus {
        c := &b.chips[id]
        if c.sync_pad {
            for &pad in b.pads {
                if pad.cable.dst == id { pad.sync = true }
            }
        }
        switch c.action {
        case .Off: device(host, .Power_Off, slot, 0)
        case .Reset: device(host, .Hold_Reset, slot, 0)
        case .Idle: device(host, .Sleep, slot, 0)
        case .Run:
            if !c.wake && device(host, .Pending, slot, 0) == 0 {
                device(host, .Sleep, slot, 0)
                continue
            }
            c.ticked = device(host, .Run, slot, uintptr(c.previous)) != 0
        }
    }
    for id, slot in b.cpus {
        if b.chips[id].ticked { device(host, .Drain, slot, 0) }
    }
    device(host, .Replies, 0, 0)
    advance(b, host, device)
    settle_board(b, host, device)
    device(host, .Publish, 0, uintptr(busy))
}

settle_board :: proc(b: ^Board, host: rawptr, device: Device) {
    if !b.dirty { return }
    b.dirty = false
    for id, i in b.roms { b.chips[id].drive = device(host, .ROM_Pins, i, 0) }
    for p, i in b.flash { b.chips[p.chip].drive = device(host, .Flash_Pins, i, 0) }
    settle(b.chips, b.wires, b.faults, b.values, b.gates[:], b.feedback)
    device(host, .Settled, 0, 0)
    for id in b.dacs {
        if !powered(b.chips[id]) {
            device(host, .Silence, 0, 0)
            break
        }
    }
}
