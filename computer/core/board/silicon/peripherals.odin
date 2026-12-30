package silicon

Input :: struct {
    axes: [4]f32,
    bits: u16,
    changed: bool,
}
Pad_Port :: struct {
    cable: Cable,
    last: [8]byte,
    sync: bool,
}
Flash_Port :: struct { chip: u16, power: bool }
Delivery :: struct { src, dst, port: u16, data: [8]byte }

report_pads :: proc(b: ^Board, input: Input, host: rawptr, device: Device) {
    if len(b.pads) == 0 { return }
    // Unplugged controllers are silent. A connected report carries its own presence bit.
    report := [8]byte{0x30, u8(input.bits), u8(input.bits>>8), 0, 0, 0, 0, 1}
    active := input.bits != 0
    for axis, i in input.axes {
        if axis == axis { report[i+3] = u8(i8(clamp(axis, -1, 1)*127)) }
        active = active || report[i+3] != 0
    }
    for &pad in b.pads {
        l := pad.cable
        c := b.chips[l.src]
        if !c.plugged || !powered(c) || b.links[l.index].cut { continue }
        if !active && !input.changed && !pad.sync && pad.last == report { continue }
        pad.sync, pad.last = false, report
        delivery := Delivery{l.src, l.dst, l.rx, report}
        device(host, .Pad_RX, int(l.index), uintptr(&delivery))
    }
}

// Sampled storage pins change only after the CPU and TX phases.
advance :: proc(b: ^Board, host: rawptr, device: Device) {
    dirty := false
    for id, i in b.roms {
        pins := device(host, .Rom_Pulse, i, 0)
        if b.chips[id].drive != pins {
            b.chips[id].drive = pins
            dirty = true
        }
    }
    for &port, i in b.flash {
        c := &b.chips[port.chip]
        on := powered(c^)
        pins: u32
        if on {
            pins = device(host, .Flash_Pulse, i, 0)
        } else if port.power {
            device(host, .Flash_Off, i, 0)
        }
        port.power = on
        if c.output != pins || c.drive != pins {
            c.drive = pins
            dirty = true
        }
    }
    dark := false
    for id in b.displays {
        if !powered(b.chips[id]) { dark = true; break }
    }
    if dark && !b.dark { device(host, .Dark, 0, 0) }
    b.dark = dark
    if dirty { b.dirty = true }
}
