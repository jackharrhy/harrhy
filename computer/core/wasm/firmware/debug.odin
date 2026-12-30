package firmware

import "core:hash"
import le "core:encoding/endian"
import e "../edge"
import s "../../board/silicon"

// Code and the trusted artifact registry live as long as the board.
// Reinstantiate to reset globals, tables and grown memory as well as RAM.
reset :: proc(g: ^Guest) -> string {
    context.allocator = g.allocator
    next: Guest
    if why := open(&next, g.code, g.runtime, g.pages, g.allowance); why != "" { return why }
    next.approved = g.approved
    close(g)
    g^ = next
    return ""
}

status :: proc(g: ^Guest) -> u8 {
    if g.vm.vm == nil { return 0 }
    if g.cycle.faulted { return 4 }
    if g.halted || g.held { return 2 }
    return 1
}

// Debug operations run between ticks. Never return borrowed guest memory.
debug :: proc(g: ^Guest, packet, reply: []byte) -> int {
    if len(packet) == 0 || len(reply) < 2 { return 0 }
    reply[0] = packet[0]
    switch packet[0] {
    case 0x70:
        if len(reply) < 18 { return 0 }
        copy(reply[1:5], transmute([]byte)string("FB32"))
        reply[5], reply[6], reply[7] = 1, 0, status(g)
        s.write(reply[8:], u32(len(g.code)))
        _ = le.put_u16(reply[12:], .Little, u16(min(len(e.view(g.vm.memory))>>16, 65535)))
        s.write(reply[14:], hash.crc32(g.code))
        return 18
    case 0x71, 0x72, 0x73: return flash(g, packet, reply)
    case 0x74:
        if len(reply) < 7 { return 0 }
        for &v in reply[1:7] { v = 0 }
        if len(packet) < 7 { return 7 }
        mem := e.view(g.vm.memory)
        at := int(s.word(packet[1:]))
        n := min(4096, int(le.unchecked_get_u16le(packet[5:])), max(0,len(mem)-at))
        if n > len(reply)-7 { return 0 }
        copy(reply[1:5], packet[1:5])
        _ = le.put_u16(reply[5:], .Little, u16(n))
        if n > 0 { copy(reply[7:], mem[at:][:n]) }
        return 7+n
    case 0x75:
        if len(reply) < 6 { return 0 }
        for &v in reply[1:6] { v = 0 }
        if len(packet) <= 5 { return 6 }
        mem := e.view(g.vm.memory)
        at := int(s.word(packet[1:]))
        copy(reply[2:6], packet[1:5])
        if len(packet)-5 <= len(mem)-at {
            copy(mem[at:], packet[5:])
            reply[1] = 1
        }
        return 6
    case 0x76:
        if len(packet) >= 2 {
            switch packet[1] {
            case 0: g.halted, g.single = false, false
            case 1: g.halted, g.single = true, false
            case 2: g.halted, g.single = true, true
            }
        }
        reply[1] = status(g)
        return 2
    }
    return 0
}

// A checksum detects transfer errors. Only an exact registry match authorizes execution.
@(private)
flash :: proc(g: ^Guest, p, out: []byte) -> int {
    n := 2 if p[0] == 0x71 else 6 if p[0] == 0x72 else 10
    if len(out) < n { return 0 }
    for &v in out[1:n] { v = 0 }
    if !(g.held || g.halted) || g.pending != nil { return n }
    context.allocator = g.allocator
    switch p[0] {
    case 0x71:
        if len(p) < 9 { return n }
        size := int(s.word(p[1:]))
        for image in g.approved {
            if size == 0 || len(image.code) != size { continue }
            written,err := make([]byte,(size+7)/8)
            if err != nil { return n }
            staging,alloc_err := make([]byte,size)
            if alloc_err != nil { delete(written); return n }
            delete(g.staging)
            delete(g.written)
            g.written,g.staging = written,staging
            g.checksum, g.received = s.word(p[5:]), 0
            out[1] = 1
            break
        }
    case 0x72:
        if len(p) <= 5 { return n }
        offset := int(s.word(p[1:]))
        copy(out[2:6],p[1:5])
        if len(p)-5 <= len(g.staging)-offset {
            copy(g.staging[offset:],p[5:])
            for i in offset..<offset+len(p)-5 {
                bit := u8(1) << u32(i&7)
                if g.written[i>>3]&bit == 0 { g.received += 1 }
                g.written[i>>3] |= bit
            }
            out[1] = 1
        }
    case 0x73:
        if g.staging == nil || g.received != len(g.staging) { return n }
        crc := hash.crc32(g.staging)
        s.write(out[2:],crc)
        if crc != g.checksum { return n }
        if stage_flash(g,g.staging) == "" {
            out[1] = 1
            s.write(out[6:],u32(len(g.pending.guest.code)))
        }
    }
    return n
}
