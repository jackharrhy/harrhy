package silicon

import le "core:encoding/endian"

Operation :: enum u32 { Ignore, Screen, Audio, ROM, Flash, Debug, Receive, External }
Request :: struct {
    operation: Operation,
    return_link: u16,
    reset: bool,
}

// Read-only operations can be skipped without response capacity. Commands
// with side effects still execute even when their acknowledgement is lost.
estimate :: proc(op: Operation, header: []byte, size: int) -> (bytes: int, read: bool) {
    if len(header) == 0 { return 0, true }
    code := header[0]
    #partial switch op {
    case .ROM:
        if code == 0 { return 9, true }
        if code == 1 && len(header) >= 7 {
            return 5+min(32768,int(le.unchecked_get_u16le(header[5:]))), true
        }
    case .Flash:
        switch code {
        case 0x10: return 20, true
        case 0x14: return 14, true
        case 0x11:
            if len(header) >= 10 { return 8+min(Burst,int(le.unchecked_get_u16le(header[8:]))), true }
        case 0x12: if size >= 8 { return 10, false }
        case 0x13: if size >= 8 { return 8, false }
        case 0x15: if size >= 4 { return 12, false }
        }
    case .Debug:
        if code == 0x70 { return 18, true }
        if code == 0x74 && len(header) >= 7 {
            return 7+min(4096,int(le.unchecked_get_u16le(header[5:]))), true
        }
        return 16, false
    }
    return 0, true
}

admit :: proc(b: ^Board, r: Route, bytes: int, source: ^int, commit: bool,
              cpus: rawptr, mailbox: Mailbox) -> bool {
    if bytes < 0 || bytes > 256*1024-b.reply_bytes { return false }
    if source != nil && bytes > 128*1024-source^ { return false }
    if !reply(b,r.dst,r.port,bytes,false,true,cpus,mailbox) { return false }
    if commit {
        if source != nil { source^ += bytes }
        b.reply_bytes += bytes
        reply(b,r.dst,r.port,bytes,true,false,cpus,mailbox)
    }
    return true
}

request :: proc(b: ^Board, r: Route, src, port: u16, header: []byte, size: int,
                source: ^int, cpus: rawptr, mailbox: Mailbox) -> Request {
    c := b.chips[r.dst]
    req := Request{return_link=r.index}
    #partial switch c.kind {
    case .Linux, .Temple, .Nic: req.operation = .External; return req
    case .Crt: req.operation = .Screen
    case .Dac: req.operation = .Audio
    case .Rom: req.operation = .ROM
    case .Flash: req.operation = .Flash
    case .Cpu:
        req.operation = .Receive
        if r.port == b.jtag {
            if r.dst == src { return {} }
            req.operation = .Debug
            req.reset = c.input & (1<<31) != 0
            for back in outgoing(b,r.dst,r.port) {
                if back.dst == src && back.port == port { req.return_link = back.index; break }
            }
        }
    }
    if !powered(c) { return {} }
    bytes, read := estimate(req.operation,header,size)
    if bytes != 0 && !admit(b,r,bytes,source,false,cpus,mailbox) && read { return {} }
    return req
}

// IDENT is a 24-byte wire record. The host supplies only device resources
// that live outside the circuit (dimensions, byte length, revision or TAP state).
identify :: proc(c: Chip, name: []byte, a, b: u32, stream: bool, out: ^[24]byte) -> bool {
    class, flags := u8(0), u8(1)
    x, y := a, b
    part: string
    if !powered(c) { return false }
    #partial switch c.kind {
    case .Crt:
        class = 1
        part = "CRT-320x240 "
        if b == 288 { part = "LCD-320x288 " }
        if a >= 640 { part = "CRT-640x480 " }
    case .Dac: class, x, y, part = 2, 48000, 1, "DAC-48K-MONO"
    case .Rom:
        class, flags = 3, u8(a > 0)
        part = "NOR-64M     " if a > 1048576 else "EPROM-1M    "
    case .Pad:
        if !c.plugged { return false }
        class, x, y, part = 4, 0x3ff, 4, "PAD-10BTN   "
    case .Keyboard:
        if !c.plugged { return false }
        class, x, y, part = 5, 128, 0, "KBD-ASCII   "
    case .Nic:
        class, flags, x, y, part = 6, u8(c.plugged), 1536, 1, string(name)
    case .Cpu: class, flags, part = 7, u8(b), "FTBG-W32    "
    case .Linux: class, x, y, part = 8, 1, 0, "UNKERNEL-7X "
    case .Temple: class, flags, x, y, part = 8, 2, 2, 0, "TEMPLEOS-503"
    case .Flash:
        class, flags = 10, u8(c.input&1) | u8(stream)<<1
        part = "FLASH-NV-MB " if a >= 1048576 else "FLASH-NV-KB "
        if stream { part = "CUSE-STREAM " }
    case: return false
    }
    out^ = {}
    out[0],out[1],out[2],out[3] = 0xfe,class,1,flags
    _ = le.put_u32(out[4:], .Little, x)
    _ = le.put_u32(out[8:], .Little, y)
    copy(out[12:], transmute([]byte)part)
    return true
}

pad_bits :: proc(p: u16, handheld: bool) -> u8 {
    keys := ((p>>4)&3) | ((p>>6)&12)
    if handheld { return u8(keys<<4 | (p&3)<<2 | (p&8)>>3 | (p&4)>>1) }
    return u8((p&15)<<4 | keys)
}
