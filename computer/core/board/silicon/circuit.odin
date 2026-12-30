package silicon

import board ".."

Chip :: struct {
    input, output, drive: u32,
    kind: board.Chip_Kind,
    flags: u8,
    switched, pressed, plugged: bool,
    previous, edges: u32,
    sampled, active, wake, sync_pad, ticked: bool,
    action: Action,
}

Wire :: struct {
    index: int,
    source: u16,
    bit_in: u8,
    target: u16,
    bit_out: u8,
}

Fault :: enum u8 { Intact, Cut, Short_High }

powered :: #force_inline proc(c: Chip) -> bool {
    return c.flags & 1 == 0 || c.input & (1<<29) != 0
}

gate :: proc(kind: board.Chip_Kind, word: u32) -> u32 {
    a,b := word&1, (word>>1)&1
    #partial switch kind {
    case .Nand: return 1 ~ (a&b)
    case .And:  return a&b
    case .Or:   return a|b
    case .Xor:  return a~b
    case .Not:  return 1~a
    case .Quad_And, .Quad_Or, .Quad_Xor:
        bits := word ~ (word>>1)
        if kind == .Quad_Or { bits = word | (word>>1) }
        if kind == .Quad_And { bits = word & (word>>1) }
        bits &= 0x55
        bits = (bits | bits>>1)&0x33
        return (bits | bits>>2)&0xf
    }
    return 0
}

// Firmware and storage drive latches only change between settles.
// Combinational logic may need several passes before receivers see the result.
settle :: proc(chips: []Chip, wires: []Wire, faults: []Fault, values: []bool,
               gates: []u16, feedback: bool) {
    regulators := false
    for &c in chips {
        #partial switch c.kind {
        case .Switch: c.output = u32(c.switched)
        case .Button: c.output = u32(c.pressed)
        case .Clock: c.output = 1
        case .Power_Reg: regulators = true
        case .Cpu, .Rom, .Flash: c.output = c.drive if powered(c) else 0
        }
    }
    // Preserve the existing board clock's feedback and propagation windows.
    passes := 6 if regulators else 2
    if len(gates) > 0 { passes = clamp(len(gates)*4+2,4,32) }
    if feedback { passes = 16 }
    for _ in 0..<passes {
        for &c in chips { c.input = 0 }
        for w in wires {
            signal := chips[w.source].output >> w.bit_in & 1 != 0
            switch faults[w.index] {
            case .Intact:
            case .Cut: signal = false
            case .Short_High: signal = true
            }
            values[w.index] = signal
            if signal { chips[w.target].input |= 1 << w.bit_out }
        }
        changed := false
        for &c in chips {
            next: u32
            #partial switch c.kind {
            case .Power_Reg: next = 14 if c.input & 1 != 0 else 0
            case .Cpu, .Rom, .Flash: next = c.drive if powered(c) else 0
            case: continue
            }
            if c.output != next { c.output = next; changed = true }
        }
        for i in gates {
            c := &chips[i]
            next := gate(c.kind,c.input)
            if c.output != next { c.output = next; changed = true }
        }
        if !changed { break }
    }
}
