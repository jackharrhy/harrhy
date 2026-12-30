package firmware

import "base:runtime"
import "core:fmt"
import "core:mem/virtual"
import board "../../board"
import s "../../board/silicon"
import kv "../../kv3"
import e "../edge"
import f "../../board/firmware_runtime"

Image :: struct { name: string, code: []byte }
Machine :: struct {
    circuit: ^s.Board,
    cpus: []Guest,
    names: [][12]byte,
    crt: s.CRT,
    dac: s.DAC,
    palette: s.Palette,
    spans: []s.Span,
    source: int,
    messages, draws, audio: int,
    external: int,
    rom: []byte, // Borrowed until the next mount or shutdown.
    media: [][]byte, // Immutable preset images in silicon ROM slot order.
    tx: [dynamic]byte, // Length-prefixed local jack frames for this tick.
    reads: int,
    failed: bool,
    ceiling: u64,
}

shutdown :: proc(m: ^Machine) {
    for &g in m.cpus { close(&g) }
    delete(m.cpus)
    delete(m.names)
    delete(m.media)
    delete(m.crt.pixels)
    delete(m.dac.samples)
    delete(m.spans)
    delete(m.tx)
    if m.circuit != nil { s.destroy(m.circuit) }
    m^ = {}
}

@(private)
number :: proc(doc: kv.Document, i: int, key: string, limit: int) -> int {
    at := kv.get(doc,i,key)
    if at < 0 || doc[at].kind != .Int { return -1 }
    x := doc[at].value.integer
    if x < 0 || x >= i64(limit) { return -1 }
    return int(x)
}

// The source and the named firmware collection must be trusted built-ins.
// The caller keeps Machine at a stable address until shutdown.
boot :: proc(m: ^Machine, id: string, images: []Image, rt: e.Runtime,
             pages: u32, ceiling: u64, media: []Image = nil) -> (error: string) {
    if m.circuit != nil || ceiling < 1000 { return "invalid machine offer" }
    allocator := context.allocator
    arena: virtual.Arena
    defer virtual.arena_destroy(&arena)
    context.allocator = virtual.arena_allocator(&arena)
    d: kv.Document
    layout, problem := board.preset(id, &d)
    if problem != "" { return "unknown board preset" }
    nodes, wires, links := kv.get(d,0,"chips"), kv.get(d,0,"wires"), kv.get(d,0,"links")
    if nodes < 0 || wires < 0 || links < 0 || d[nodes].count != len(layout.chips) ||
       len(layout.chips) > 65535 || d[links].count > 65535 { return "invalid topology" }
    index := make(map[string]u16)
    programs := make([dynamic][]byte)
    rates := make([dynamic]u64)
    at := nodes+1
    for chip,i in layout.chips {
        if chip.id != kv.text(d,at,"id") || chip.id in index { return "invalid chip ID" }
        index[chip.id] = u16(i)
        #partial switch chip.kind {
        case .Cpu:
            name := kv.text(d,at,"firmware")
            code: []byte
            for image in images { if name == image.name { code = image.code; break } }
            if len(code) == 0 && name != "blank" { return "missing board firmware" }
            append(&programs, code)
            rate := number(d,at,"fuel_per_tick",max(int))
            append(&rates,min(ceiling,u64(rate)) if rate > 0 else ceiling)
        case .Button, .Keyboard, .Rom, .Switch, .Nic, .Pad, .Clock, .Led, .Crt, .Dac:
        case: return "device not available in this provider"
        }
        at = d[at].next
    }
    traces := make([]s.Wire,d[wires].count)
    cables := make([]s.Cable,d[links].count)
    lists := [2]int{wires,links}
    for list in lists {
        i := list+1
        for j in 0..<d[list].count {
            src, a := index[kv.text(d,i,"from_chip")]
            dst, b := index[kv.text(d,i,"to_chip")]
            if !a || !b { return "unresolved endpoint" }
            if list == wires {
                tx, rx := number(d,i,"from_pin",32), number(d,i,"to_pin",32)
                if tx < 0 || rx < 0 { return "invalid pin" }
                traces[j] = {j,src,u8(tx),dst,u8(rx)}
            } else {
                tx, rx := number(d,i,"from_port",16), number(d,i,"to_port",16)
                if tx < 0 || rx < 0 { return "invalid port" }
                cables[j] = {u16(j),src,u16(tx),dst,u16(rx)}
            }
            i = d[i].next
        }
    }
    context.allocator = allocator
    m.ceiling = ceiling
    m.circuit = s.create(len(layout.chips),len(cables),25000,125000)
    m.names = make([][12]byte,len(layout.chips))
    defer if error != "" { shutdown(m) }
    at = nodes+1
    for chip,i in layout.chips {
        m.circuit.chips[i].kind = chip.kind
        copy(m.names[i][:],transmute([]byte)chip.id)
        m.circuit.chips[i].plugged = true
        m.circuit.chips[i].switched = kv.flag(d,at,"initial")
        at = d[at].next
    }
    s.bake(m.circuit,traces)
    m.media = make([][]byte,len(m.circuit.roms))
    at = nodes+1
    slot := 0
    for chip in layout.chips {
        if chip.kind == .Rom {
            name := kv.text(d,at,"rom")
            if name != "" {
                m.media[slot] = builtin_rom(name,images,media)
                if len(m.media[slot]) == 0 { return fmt.aprintf("board %s requires ROM %s",id,name) }
            }
            slot += 1
        }
        at = d[at].next
    }
    s.routes(m.circuit,cables,16,7)
    m.cpus = make([]Guest,len(programs))
    largest := 0
    for &g,i in m.cpus {
        if len(programs[i]) == 0 {
            // A blank socket has reset and debug pins but no VM or rings.
            g = {allocator=allocator,approved=images,runtime=rt,pages=pages,allowance=rates[i]}
            continue
        }
        if why := open(&g,programs[i],rt,pages,rates[i]); why != "" { return why }
        g.approved = images
        largest = max(largest,g.descriptor.tx_size/8)
    }
    m.spans = make([]s.Span,largest)
    w,h := int(layout.crt_pixels.x),int(layout.crt_pixels.y)
    m.crt = {w,h,make([]s.Pixel,w*h),&m.palette}
    m.dac = {rate=48000,samples=make([][2]f32,48000)}
    s.settle_board(m.circuit,m,device)
    return ""
}

@(private)
push :: proc(g: ^Guest, port: u16, payload: []byte) -> bool {
    d := g.descriptor
    rx := e.view(g.vm.memory)[d.rx:][:d.rx_size]
    stats: s.Stats
    return s.receive(rx,d.wrapping,port,payload,&stats)
}

@(private)
read :: proc "c"(data: rawptr, i: int, out: ^s.Envelope) {
    context = runtime.default_context()
    m := cast(^Machine)data
    span := m.spans[i]
    ident := span.end-span.start == 1 && e.view(m.cpus[m.source].vm.memory)[span.start] == 0xfe
    out^ = {m.circuit.cpus[m.source],span.port,ident}
}

@(private)
deliver :: proc "c"(data: rawptr, i: int, r: ^s.Route) {
    context = runtime.default_context()
    m := cast(^Machine)data
    span := m.spans[i]
    p := e.view(m.cpus[m.source].vm.memory)[span.start:span.end]
    if r.port == m.circuit.jtag && r.cpu != max(u16) {
        if int(r.cpu) == m.source || !s.powered(m.circuit.chips[r.dst]) { return }
        reply: [4103]byte
        n := debug(&m.cpus[r.cpu], p, reply[:])
        if n > 0 {
            for back in s.outgoing(m.circuit,r.dst,r.port) {
                if s.receiver(m.circuit,back) && int(back.cpu) == m.source && back.port == span.port {
                    if !push(&m.cpus[m.source],back.port,reply[:n]) { m.failed = true }
                    break
                }
            }
        }
        return
    }
    req := s.request(m.circuit,r^,m.circuit.cpus[m.source],span.port,p,len(p),nil,m,mailbox)
    #partial switch req.operation {
    case .Receive:
        if push(&m.cpus[r.cpu],r.port,p) { m.messages += 1 } else { m.failed = true }
    case .Audio:
        s.audio_packet(&m.dac,p)
        m.audio += 1
    case .Screen:
        if s.video_packet(m.crt,p) { m.draws += 1 }
    case .ROM:
        reply: [32768+5]byte
        media := m.media[r.rom]
        if r.rom == 0 && len(m.rom) != 0 { media = m.rom }
        n := s.rom_request(media,1,p,reply[:])
        if n > 0 && s.admit(m.circuit,r^,n,nil,true,m,mailbox) {
            m.reads += 1
            inject(m,r.dst,r.port,reply[:n])
        }
    case .External:
        m.external += 1
        chip := m.circuit.chips[r.dst]
        if chip.kind == .Nic && chip.plugged && s.powered(chip) && 0 < len(p) && len(p) <= 1536 {
            append(&m.tx,byte(len(p)),byte(len(p)>>8))
            append(&m.tx,..p)
        }
    case .Ignore:
    case: m.failed = true
    }
}

@(private)
device :: proc "c"(data: rawptr, op: s.Device_Op, slot: int, value: uintptr) -> u32 {
    context = runtime.default_context()
    m := cast(^Machine)data
    b := m.circuit
    #partial switch op {
    case .Pad_RX:
        report := cast(^s.Delivery)value
        g := &m.cpus[b.table.cpu[report.dst]]
        if g.vm.vm != nil && !push(g,report.port,report.data[:]) { m.failed = true }
    case .Pending:
        if m.cpus[slot].single || m.cpus[slot].held { return 1 }
        g := &m.cpus[slot]
        if g.vm.vm == nil { return 0 }
        mem := e.view(g.vm.memory)
        count,used: u32
        return u32(s.word(mem[g.descriptor.output:])>>31 == 0 || f.rx_status(mem,g.descriptor,&count,&used))
    case .Sleep: f.cool(&m.cpus[slot].cycle)
    case .Run:
        g := &m.cpus[slot]
        g.held = false
        if g.vm.vm == nil { return 0 }
        if g.halted && !g.single { f.cool(&g.cycle); return 0 }
        out,ok := step(&m.cpus[slot],b.frame,u32(value),m.ceiling)
        if !ok { m.failed = true; return 0 }
        c := &b.chips[b.cpus[slot]]
        if out != c.drive { c.drive, b.dirty = out,true }
        return 1
    case .Drain:
        m.source = slot
        g := &m.cpus[slot]
        d := g.descriptor
        tx := e.view(g.vm.memory)[d.tx:][:d.tx_size]
        stats: s.Stats
        n := s.inspect(tx,d.wrapping,d.tx,m.spans,&stats)
        s.dispatch(b,m,n,max(int),1,read,deliver,probe,nil)
        s.drain(tx,d.wrapping)
    case .Silence: s.reset(&m.dac)
    case .Reset:
        m.failed = false
        s.reset(&m.dac)
        for &pixel in m.crt.pixels { pixel = {} }
    case .Cold_Start, .Power_Off, .Hold_Reset:
        g := &m.cpus[slot]
        if g.vm.vm == nil { g.held = op != .Cold_Start; return 0 }
        if op == .Cold_Start || !g.held {
            if reset(g) != "" { m.failed = true; return 0 }
        }
        g.held = op != .Cold_Start
        return s.word(e.view(g.vm.memory)[g.descriptor.output:])
    }
    return 0
}

advance :: proc(m: ^Machine, input: s.Input) -> bool {
    if m.failed || m.circuit == nil { return false }
    // All TX from the previous tick has drained, including JTAG commits.
    // Publish before settling wires or sampling any CPU's inputs.
    for &g,slot in m.cpus {
        if g.pending == nil { continue }
        publish_flash(&g,m)
        chip := &m.circuit.chips[m.circuit.cpus[slot]]
        chip.drive = s.word(e.view(g.vm.memory)[g.descriptor.output:])
        chip.active,chip.sampled = false,false
        m.circuit.dirty = true
    }
    clear(&m.tx)
    s.step(m.circuit,m,device,false,input)
    return !m.failed
}

@(private)
probe :: proc "c"(data: rawptr, src, port, slot: u16, id: ^s.Ident) {
    context = runtime.default_context()
    m := cast(^Machine)data
    chip := m.circuit.chips[id.remote]
    a,b := u32(m.crt.width),u32(m.crt.height)
    if chip.kind == .Cpu {
        g := &m.cpus[m.circuit.table.cpu[id.remote]]
        a,b = u32(len(g.code)),u32(status(g))
    }
    reply: [24]byte
    if s.identify(chip,m.names[id.remote][:],a,b,false,&reply) {
        if !push(&m.cpus[slot],port,reply[:]) { m.failed = true }
    }
}

@(private)
mailbox :: proc "c"(data: rawptr, slot: int, overflow: bool) -> int {
    context = runtime.default_context()
    g := &(cast(^Machine)data).cpus[slot]
    d := g.descriptor
    rx := e.view(g.vm.memory)[d.rx:][:d.rx_size]
    if overflow { s.overflow(rx,d.wrapping) }
    free,ok := s.space(rx,d.wrapping)
    return free if ok else 0
}

inject :: proc(m: ^Machine, chip, port: u16, payload: []byte) -> int {
    delivered := 0
    for r in s.outgoing(m.circuit,chip,port) {
        if s.receiver(m.circuit,r) && push(&m.cpus[r.cpu],r.port,payload) {
            delivered += 1
        }
    }
    return delivered
}

// Panel GPIO follows indicator order in the preset, after wire settling.
led_pins :: proc(m: ^Machine) -> (pins: u32) {
    bit: u32 = 1
    for chip in m.circuit.chips {
        if chip.kind != .Led { continue }
        if chip.plugged && s.powered(chip) && chip.input&1 != 0 { pins |= bit }
        bit <<= 1
    }
    return
}
