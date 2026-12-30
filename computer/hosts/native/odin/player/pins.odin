package player

import le "core:encoding/endian"
import "core:fmt"
import "core:time"
import "core:os"
import "../workers"
import "core:slice"
import "core:strings"
import "core:mem/virtual"
import board "../../../../core/board"
import si "../../../../core/board/silicon"
import kv "../../../../core/kv3"
import w "../../../../core/wasm"
import e "../../../../core/wasm/edge"
import fw "../../../../core/wasm/firmware"
import session "../../../../shared/session"

@(private)
bind_boards :: proc(bank: ^Peripherals) -> bool {
    when #config(BOARD_FIRMWARE,false) {
        // Only the build's embedded board binaries can supply native code.
        // Match the exact original Wasm prefix, including after firmware resets.
        sources :: #config(BOARD_SOURCES,"../../../../target/firmware")
        images :: #config(BOARD_IMAGES,"../../../../target/migration/wasm/aot/boards")
        for src in #load_directory(sources) {
            name := strings.trim_suffix(src.name,".wasm")
            if name == src.name { continue }
            for file in #load_directory(images) {
                if src.name != file.name { continue }
                if len(file.data)<=len(src.data) || string(file.data[:len(src.data)])!=string(src.data) { return false }
                append(&bank.artifacts,e.Artifact{src.data,file.data})
                append(&bank.images,fw.Image{name,src.data})
                break
            }
        }
        media :: #config(BOARD_MEDIA, "")
        when media != "" {
            for rom in #load_directory(media) {
                if !strings.has_suffix(rom.name, ".rom") { continue }
                append(&bank.media,fw.Image{strings.trim_suffix(rom.name,".rom"),rom.data})
            }
        }
        bank.runtime = {mode=.AOT,builtins=bank.artifacts[:],modules=new(e.Modules)}
        return len(bank.artifacts)>0
    } else {
        return true
    }
}

Drive :: struct {
    socket: ^Socket,
    input: session.Panel_Drive,
    data: []byte,
    size: int,
}

Peripherals :: struct {
    runtime: e.Runtime,
    artifacts: [dynamic]e.Artifact,
    worker_time: time.Duration,
    jobs: [dynamic]Drive,
    acquired: bool,
    ports: map[u32]^Socket,
    grants: [dynamic]session.Panel_Grant,
    images, media: [dynamic]fw.Image,
}

Socket :: struct {
    machine: fw.Machine,
    firmware_time: time.Duration,
    state: session.Panel_State,
    pin, display, jack: string,
    reply: [16+1600*4]byte,
    packets: [dynamic]byte,
    seen: u32,
}

@(private)
catalog_pins :: proc(bank: ^Peripherals) {
    allocator := context.allocator
    arena: virtual.Arena
    defer virtual.arena_destroy(&arena)
    context.allocator = virtual.arena_allocator(&arena)
    for file in #load_directory(#config(BOARD_PRESETS, "../../../../core/board/presets")) {
        name := strings.trim_suffix(file.name,".fboard")
        if name == file.name { continue }
        doc: kv.Document
        layout,why := board.preset(name,&doc)
        if why != "" { continue }
        keypad := kv.flag(doc,0,"keypad_bus")
        if !keypad && layout.screen.x == 0 { continue }
        grant := session.Panel_Grant{kind=.Peripheral}
        if keypad { grant.kind = .Keypad }
        else if !kv.flag(doc,0,"local_bus") { grant.kind = .Terminal }
        copy(grant.name[:],name)
        for chip in layout.chips {
            #partial switch chip.kind {
            case .Rom: grant.rom = true
            case .Switch: grant.switches += 1
            case .Button: grant.buttons += 1
            }
        }
        if grant.switches == 0 { continue }
        grant.switches -= 1
        context.allocator = allocator
        append(&bank.grants,grant)
        context.allocator = virtual.arena_allocator(&arena)
    }

}

@(private)
detach :: proc(s: ^w.Session, socket: ^Socket) {
    for path in ([3]string{socket.pin,socket.display,socket.jack}) {
        delete_key(&s.files,path)
        delete(path)
    }
    delete(socket.packets)
    delete(socket.machine.rom)
    fw.shutdown(&socket.machine)
    free(socket)
}

@(private)
unplug :: proc(bank: ^Peripherals,s: ^w.Session) {
    for _,socket in bank.ports { detach(s,socket) }
    if bank.acquired { workers.release() }
    delete(bank.jobs)
    delete(bank.ports)
    delete(bank.grants)
    delete(bank.images)
    delete(bank.media)
    if bank.runtime.modules != nil {
        e.clear_modules(bank.runtime.modules)
        free(bank.runtime.modules)
    }
    delete(bank.artifacts)
}

@(private)
service_pins :: proc(ctx: rawptr,s: ^w.Session,tx: []byte) -> string {
    bank := (^Peripherals)(ctx)
    clear(&bank.jobs)
    cursor: int
    for {
        effect,more,valid := w.next_event(tx,&cursor)
        if !valid { return "invalid committed event" }
        if !more { break }
        if effect.id != 0x31425046 { continue }
        if len(bank.grants) == 0 { catalog_pins(bank) }
        data := effect.data
        if len(data) != 12 && len(data) < 44 { continue }
        port := le.unchecked_get_u32le(data[8:])
        socket := bank.ports[port]
        state: session.Panel_State
        if socket != nil {
            if socket.seen == s.tick { return "duplicate panel drive" }
            state = socket.state
        }
        drive,why := session.panel_drive(bank.grants[:],state,effect.target,data,port)
        if why == "ungranted panel" { continue }
        if why != "" { return why }
        if drive.reset {
            name := string(cstring(&bank.grants[drive.slot].name[0]))
            next := new(Socket)
            if err := fw.boot(&next.machine,name,bank.images[:],bank.runtime,s.offer.pages,u64(max(u32)),bank.media[:]); err != "" {
                free(next)
                return err
            }
            if socket != nil { detach(s,socket) }
            socket = next
            bank.ports[port] = socket
            socket.state = {epoch=effect.target,slot=drive.slot}
            socket.pin = fmt.aprintf("mnt/pin/board%d",port)
            socket.display = fmt.aprintf("%s.crt",socket.pin)
            socket.jack = fmt.aprintf("%s.tx",socket.pin)
        }
        socket.seen = s.tick
        append(&bank.jobs,Drive{socket,drive,data,0})
    }
    // Each machine borrows only its own input. Publish after all lanes
    // finish so a sibling cannot read the next tick's pins early.
    if len(bank.jobs)>1 && !bank.acquired {
        workers.acquire(os.get_processor_core_count())
        bank.acquired = true
    }
    when PROFILE { start := time.tick_now() }
    workers.parallel_for(len(bank.jobs),bank,run_drive)
    when PROFILE { bank.worker_time += time.tick_since(start) }
    for job in bank.jobs {
        if job.size == 0 { return "peripheral execution failed" }
    }
    for job in bank.jobs {
        socket := job.socket
        s.files[socket.pin] = socket.reply[:job.size]
        s.files[socket.display] = slice.reinterpret([]byte,socket.machine.crt.pixels)
        s.files[socket.jack] = socket.packets[:]
    }
    // Collect first so map compaction cannot skip a socket.
    stale := make([dynamic]u32,context.temp_allocator)
    for port,socket in bank.ports {
        if socket.seen != s.tick { append(&stale,port) }
    }
    for port in stale {
        detach(s,bank.ports[port])
        delete_key(&bank.ports,port)
    }
    return ""
}

@(private)
run_drive :: proc(ctx: rawptr,i,lane: int) {
    job := &(^Peripherals)(ctx).jobs[i]
    socket,drive,data := job.socket,job.input,job.data
    m := &socket.machine
    kind := (^Peripherals)(ctx).grants[drive.slot].kind
    switches: u32
    size: int
    if kind == .Peripheral {
        switches = le.unchecked_get_u32le(data[44:])
        size = int(le.unchecked_get_u16le(data[48:]))
    }
    if size > 0 {
        delete(m.rom)
        m.rom = slice.clone(data[50:][:size])
    }
    buttons := drive.buttons
    power := true
    for &chip,i in m.circuit.chips {
        #partial switch chip.kind {
        case .Switch:
            on := drive.enabled if power else switches&1 != 0
            if !power { switches >>= 1 }
            power = false
            if on != chip.switched { chip.switched,m.circuit.dirty = on,true }
        case .Button:
            on := buttons&1 != 0
            buttons >>= 1
            if on != chip.pressed { chip.pressed,m.circuit.dirty = on,true }
        case .Keyboard:
            if drive.keys>0 && chip.plugged && si.powered(chip) {
                fw.inject(m,u16(i),0,data[len(data)-int(drive.keys):])
            }
        case .Nic:
            if !drive.enabled { continue }
            for at := 50+size; at < len(data); {
                n := int(le.unchecked_get_u16le(data[at:]))
                fw.inject(m,u16(i),0,data[at+2:][:n])
                at += n+2
            }
        }
    }
    when PROFILE { start := time.tick_now() }
    if !fw.advance(m,{}) { return }
    when PROFILE { socket.firmware_time += time.tick_since(start) }
    sample := session.Panel_Sample{live=drive.enabled,packets=u64(m.draws),width=u32(m.crt.width),height=u32(m.crt.height)}
    pcm: [1600]f32
    sample.pins = fw.led_pins(m)
    count := si.render(&m.dac,pcm[:],true,kind == .Peripheral)
    n := session.panel_reply(&socket.state,kind,&sample,pcm[:count],socket.reply[:])
    if n == 0 { return }
    if kind == .Peripheral && count > 0 { socket.reply[13] |= 128 }
    resize(&socket.packets,4)
    si.write(socket.packets[:],socket.state.epoch)
    append(&socket.packets,..m.tx[:])
    job.size = n
}
