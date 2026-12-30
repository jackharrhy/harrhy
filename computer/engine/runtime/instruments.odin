// Switches, local packets and a cold-mounted ROM. Firmware owns the
// controller. The game supplies only encoder feedback and physical motion.
package simulation

import "core:math"

import le "core:encoding/endian"
import "engine:archive"
import "computer:draw"
import "computer:audio"
import "shared:studio"
import "computer:vector/faceplate"
import fe "computer:posix"

Local_Bus :: struct {
    values: [len(faceplate.controls)]u8,
    drag: u32,
    position: f32,
    inputs: [4]audio.Cable,
    transport: u64,
    decimator: [2][6]f32,
    cables: [5]Cord, // four returns and a splitter feed
    last_source, last_tap: u32,
    routed: u16,
    groups: [4]u16,
    vu, peak: [5]f32,
    trims: [4]f32,
    switches, count, end, bytes: u32,
    cold, gantry, servo, packets_read: bool,
    rom: []u8,
    buttons, aux, strobe, held_note: u8,
    request, selected: u8,
    spindle: u16,
    stock: Billet,
    scrap: Billet,
    seats: u32,
    display_mount: u32, // one-based removable support, zero for fixed panels
    fitted: []Billet,
    axes, demand: Vec,
    out: [4096+1]u8,
}

BUS_HEADER :: 62

mount_bus :: proc(b: ^Board, a: ^Actor, config: [^]u8, packed_flags: u32) {
    s := &b.bus
    s.count, s.switches = word_at(config),word_at(config,4)
    copy(b.hint.bytes[:],config[12:][:archive.PANEL_HINT])
    s.gantry = a.flags & archive.PANEL_GANTRY != 0
    for &group,i in s.groups {
        if archive.grouped(a.flags) { group = le.unchecked_get_u16le(config[archive.BUS_CONFIG+2*i:][:2]) }
        else { group = 1 << ((a.flags >> (16+4*uint(i))) & 15) }
    }
    n := word_at(config,8)
    rom := config[archive.bus_bytes(packed_flags):]
    s.rom = rom[:n]
    if s.gantry { s.seats=packed_flags>>8 }
    if s.gantry { mount_stock(b,a,config[archive.BUS_CONFIG:],rom) }
    le.put_u16(b.drive[60:],.Little,u16(n))
    s.cold,s.end = true,BUS_HEADER
}

reset_bus :: proc(b: ^Board) {
    s := &b.bus
    s.bytes,s.servo,s.selected,s.spindle = 0,false,0,0
    if !s.cold { s.end = BUS_HEADER }
    s.packets_read=false
}

// The TX pin is separate from the DAC. Only packet consumers need it.
read_packets :: proc(h:fe.Host,b:^Board) {
    s:=&b.bus
    if s.packets_read || !b.connected || !b.powered { return }
    s.packets_read=true
    path: Label
    data,err := fe.read_at(h,pin_file(b,&path,".tx"),0,s.out[:])
    if err == .None && 4 < len(data) && len(data) < len(s.out) && word_at(raw_data(data)) == b.epoch {
        s.bytes = u32(len(data))
    }
}

route_packets :: proc(h:fe.Host,actors: []Thing_Id,wires: []Connection, audio_only := false) {
    // An unplugged send falls back into the internal mix on the next block.
    if !device_audio || audio_only {
        for ref,i in actors {
            a := actor_at(ref)
            if a.kind != .Board || a.flags & archive.PANEL_TRACK == 0 || a.flags & archive.PANEL_INSERTS == 0 { continue }
            b := boards[a.port]
            if !b.powered || !b.connected || b.bus.end+7 > len(b.drive) { continue }
            msg := b.drive[b.bus.end:][:7]
            msg[0],msg[1],msg[2] = 5,0,0x28
            for tap in 1..=4 { msg[tap+2] = 255 }
            for other in actors {
                fx := actor_at(other)
                if fx.kind != .Board || fx.flags & archive.PANEL_FX == 0 || fx.patch_source != u32(i+1) || fx.tap == 0 || fx.tap > 4 { continue }
                receiver := boards[fx.port]
                if receiver.powered && receiver.connected { msg[fx.tap+2] = u8((a.flags >> (16+4*(fx.tap-1))) & 15) }
            }
            b.bus.end += 7
        }
    }
    // Recompute ownership per audio block. Only connected MIDI channels
    // replace their internal sample voices. No edits to the song clock.
    if !device_audio || audio_only {
        for ref in actors {
            a := actor_at(ref)
            if a.flags & archive.PANEL_TRACK != 0 { boards[a.port].bus.routed = 0 }
        }
        for ref in actors {
            dst := actor_at(ref)
            tap := source_tap(actors,dst.via,dst.tap)
            if dst.patch_source == 0 || tap == 0 || tap > 4 || dst.flags & (archive.PANEL_SYNTH|archive.PANEL_MIXER) == 0 { continue }
            a := actor_at(actors[dst.patch_source-1])
            if a.flags & (archive.PANEL_TRACK|archive.PANEL_CHANNELS) != (archive.PANEL_TRACK|archive.PANEL_CHANNELS) { continue }
            if boards[dst.port].powered && boards[dst.port].connected {
                boards[a.port].bus.routed |= boards[a.port].bus.groups[tap-1]
            }
        }
    }
    for ref in actors {
        dst := actor_at(ref)
        if !studio_device(dst) { continue }
        sink := boards[dst.port]
        if device_audio && !audio_only { continue }
        if !sink.powered || !sink.connected { continue }
        if dst.flags & archive.PANEL_TRACK != 0 {
            midi(sink,0x29,u8(sink.bus.routed),u8(sink.bus.routed>>8))
        }
        if dst.flags & archive.PANEL_MIXER != 0 && dst.flags>>16 == 3 { midi(sink,0x2d,1,0) }
        if cv_sender(dst) || cv_receiver(dst) { midi(sink,0x2a,u8(dst.flags>>16),0) }
        tap := source_tap(actors,dst.via,dst.tap)
        active := dst.patch_source
        if active != 0 {
            upstream := boards[actor_at(actors[active-1]).port]
            if !upstream.powered || !upstream.connected { active = 0 }
        }
        if dst.flags & (archive.PANEL_SYNTH|archive.PANEL_MIXER) != 0 &&
           (sink.bus.last_source != active || sink.bus.last_tap != tap) {
            if sink.bus.last_source != 0 { midi(sink,0xb0,123,0) }
            sink.bus.last_source,sink.bus.last_tap = active,tap
        }
        src: ^Board
        if dst.patch_source != 0 { src = boards[actor_at(actors[dst.patch_source-1]).port] }
        if dst.flags & archive.PANEL_SUM != 0 { mix_returns(sink,dst,actors) }
        else if dst.flags & archive.PANEL_FX != 0 && src != nil && dst.tap > 0 && actor_at(actors[dst.patch_source-1]).flags & archive.PANEL_INSERTS != 0 {
            read_packets(h,src)
            for at := u32(4); at+2 <= src.bus.bytes; {
                n := u32(le.unchecked_get_u16le(src.bus.out[at:]))
                if n==0 || at+n+2>src.bus.bytes { break }
                if n==804 && src.bus.out[at+2]==0x28 && src.bus.out[at+3]==u8(dst.tap) && sink.bus.end+1608<=len(sink.drive) {
                    pan := f32(i16(le.unchecked_get_u16le(src.bus.out[at+4:])))/32768
                    for side in 0..<2 {
                        packet:=sink.drive[sink.bus.end:][:804]
                        le.put_u16(packet,.Little,802)
                        packet[2],packet[3]=0x24,u8(2+2*side)
                        gain:=math.sqrt(1-pan if side==0 else 1+pan)
                        for i in 0..<400 {
                            x:=f32(i16(le.unchecked_get_u16le(src.bus.out[int(at)+6+2*i:])))
                            le.put_u16(packet[4+2*i:],.Little,u16(i16(clamp(x*gain,-32768,32767))))
                        }
                        sink.bus.end+=804
                    }
                    break
                }
                at += 2+n
            }
        }
        else if dst.flags & (archive.PANEL_MONITOR|archive.PANEL_FX) != 0 {
            line_input(sink,src,dst.flags & archive.PANEL_MONITOR != 0,int(max(dst.tap,1)-1)%2)
        } else if src != nil && src.powered && src.connected {
            read_packets(h,src)
            for at := u32(4); at+2 <= src.bus.bytes; {
                n := u32(le.unchecked_get_u16le(src.bus.out[at:]))
                if n == 0 || n > 1536 || at+2+n > src.bus.bytes || sink.bus.end+2+n > len(sink.drive) { break }
                if src.bus.out[at+2]==0x28 { at+=2+n; continue }
                // Channel selection follows the physical tap when the plug moves.
                source := actor_at(actors[dst.patch_source-1])
                if n == 3 && source.flags & archive.PANEL_CHANNELS != 0 && tap > 0 {
                    status := src.bus.out[at+2]
                    mask := src.bus.groups[tap-1]
                    if status & 0xf0 != 0xb0 && mask & (1 << (status&15)) == 0 {
                        at += 2+n
                        continue
                    }
                }
                copy(sink.drive[sink.bus.end:],src.bus.out[at:][:2+n])
                sink.bus.end += 2+n
                at += 2+n
            }
        }
    }
    if audio_only { return }
    for wire in wires {
        if wire.bit >= archive.PATCH_BUS { continue }
        if wire.bit == archive.PACKET_LINK && studio_device(actor_at(actors[wire.target])) && studio_device(actor_at(actors[wire.source])) { continue }
        if !wire.plugged || wire.bit < archive.SERVO_BUS { continue }
        b := boards[actor_at(actors[wire.source]).port]
        read_packets(h,b)
        s := &b.bus
        if wire.bit == archive.SERVO_BUS { s.servo = true }
        for at := u32(4); at+2 <= s.bytes; {
            n := u32(le.unchecked_get_u16le(s.out[at:]))
            if n == 0 || n > 1536 || n+2 > s.bytes-at { break }
            frame := s.out[at+2:][:n]
            switch wire.bit {
            case archive.LIFT_BUS:
                if n == 2 && frame[0] == 0x53 { s.selected = frame[1] }
            case archive.PACKET_LINK:
                dest := boards[actor_at(actors[wire.target]).port]
                if dest.bus.end+2+n <= len(dest.drive) {
                    copy(dest.drive[dest.bus.end:],s.out[at:][:n+2])
                    dest.bus.end += n+2
                }
            case archive.SERVO_BUS:
                if n == 16 {
                    for &axis,i in s.demand { axis = f32(i16(le.unchecked_get_u16le(frame[2*i:]))) }
                    s.aux,s.strobe = frame[14],frame[15]
                    if s.aux == 9 && !s.stock.done && s.stock.carrier == 0 {
                        x := f32(i16(le.unchecked_get_u16le(frame[8:])))
                        y := f32(i16(le.unchecked_get_u16le(frame[10:])))-640
                        engrave(&s.stock,x,y)
                    }
                    if frame[15]&4 != 0 && !s.stock.done && !s.stock.finishing {
                        stock := &s.stock.solid
                        if stock.removed > 0 || stock.detail || stock.used > 0 { finish_stock(b) }
                    }
                    s.spindle = le.unchecked_get_u16le(frame[6:])
                }
            }
            at += 2+n
        }
    }
}

drive_bus :: proc(b: ^Board) {
    s := &b.bus
    put_word(raw_data(b.drive[:]),56,s.switches)
    if !s.cold { le.put_u16(b.drive[60:],.Little,0) }
    if !s.servo || !b.powered || !b.connected || !assembled(s) { return }
    if s.end+12 > len(b.drive) { return }
    payload := b.drive[s.end:][:12]
    le.put_u16(payload,.Little,10)
    previous := s.axes
    error: f32
    for &axis,i in s.axes {
        axis = approach(axis,s.demand[i],48)
        error = max(error,abs(axis-s.demand[i]))
        le.put_u16(payload[2+2*i:],.Little,u16(i16(axis)))
    }
    mill(s,previous)
    payload[8],payload[9] = u8(min(error,255)),0
    payload[10],payload[11] = s.buttons|0x0c,2
    s.end += 12
}

position_tool :: proc(b: ^Board,a: ^Actor,part: u32,it: ^draw.Instance) {
    it.pos = joint_position(&b.bus,part)
    if part == archive.TOOL {
        if b.bus.aux&4 != 0 && b.powered { it.tint = 0xff95d9ff }
    }
}

toggle_dip :: proc(b: ^Board, index: u32) {
    if index < b.bus.count { b.bus.switches ~= 1<<index }
}

bus_key :: proc(b: ^Board,key: u32) {
    if key == 19 { b.powered = !b.powered; return }
    if !b.powered { return }
    s := &b.bus
    if s.gantry {
        if key == 44 { s.buttons = 1 }
        if key == 27 { s.buttons = 2 }
    }
    if key >= 30 && key <= 38 { toggle_dip(b,key-30) }
}

bus_hint :: proc(b: ^Board) -> cstring {
    if !b.powered { return "P   Power on" }
    if b.bus.gantry {
        if !b.bus.servo { return "Servo cable unplugged" }
        return "Space   Run    X   Stop    P   Power"
    }
    if b.bus.count != 0 {
        return cast(cstring)&b.hint.bytes[0]
    }
    return "P   Power"
}

// Stereo lines carry two synchronised FLINK packets. A cabinet terminates
// one side of a pair (odd taps left, even taps right).
line_input :: proc(sink,src: ^Board,monitor: bool,side:int) {
    sources := [1]^Board{src}
    audio.connect(&sink.bus.inputs[0],signal_id(src),1,0)
    send_bus(sink,sources[:],monitor,false,side)
}

signal_id :: proc(src:^Board) -> u64 {
    if src==nil || !src.connected || !src.powered || src.frames==0 { return 0 }
    return u64(src.port)+1
}

// Five identical trims. Position 96 is unity, full right is +6 dB.
trim :: proc(v:u8) -> f32 {
    if v == 0 { return 0 }
    if v >= 96 { return audio.level(f32(v-96)*(6.0/31)) }
    return audio.level((f32(v)-96)*0.5)
}

studio_return: audio.Receiver

mix_returns :: proc(sink: ^Board,a: ^Actor,actors: []Thing_Id) {
    s := &sink.bus
    first :: faceplate.MIX_START
    master := trim(faceplate.value(first+4,s.values[first+4]))
    sources: [4]^Board
    for &c,ch in s.inputs {
        input := input_at(a,ch)
        if input.patch_source == 0 { c={}; s.trims[ch]=0; continue }
        sources[ch] = boards[actor_at(actors[input.patch_source-1]).port]
        level := trim(faceplate.value(first+ch,s.values[first+ch]))
        s.trims[ch] = level
        audio.connect(&c,signal_id(sources[ch]),level*master,800)
    }
    // A patched line joins the summing amp before its limiter, meters,
    // physical output cables and the cabinet's acoustic simulation.
    line: [800][2]f32le
    frames:=0
    if a.flags & archive.STITCH_RETURN != 0 && studio_return.playing {
        audio.render(&studio_return.player,&studio_return.live,line[:])
        frames=len(line)
    }
    if a.flags & archive.STITCH_RETURN != 0 {
        for &performance in workspace.buses[:workspace.bus_count] {
            if !performance.running { continue }
            for &sample,i in line { sample+=performance.block[i] }
            frames=len(line)
        }
    }
    if deck:=sink.deck; deck!=nil && deck.playing && has_deck(a) {
        if frames==0 {
            studio.render(&deck.player,&deck.program,&deck.patch.song,deck.patch.gain,line[:])
            frames=len(line)
        } else {
            card:[800][2]f32le
            studio.render(&deck.player,&deck.program,&deck.patch.song,deck.patch.gain,card[:])
            for &sample,i in line { sample+=card[i] }
        }
    }
    send_bus(sink,sources[:],true,true,0,line[:frames],master)
    send_meters(sink)
}

// Average rectifier with 99% settling in 300 ms. 0 VU = -18 dBFS sine.
update_vu :: proc(s:^Local_Bus,i:int,mean,peak:f32) {
    s.vu[i] += (mean-s.vu[i])*0.225736
    s.peak[i] = 0.5 if peak >= 0.999 else max(0,s.peak[i]-1.0/60)
}

send_meters :: proc(b:^Board) {
    s := &b.bus
    if int(s.end)+13 > len(b.drive) { return }
    p := b.drive[s.end:][:13]
    p[0],p[1],p[2] = 11,0,0x2c
    for v,i in s.vu {
        db := 20*math.log10(max(v,0.00001)/0.080146)
        p[3+i] = u8(clamp(30+db*1.5,0,43))
        p[8+i] = u8(s.peak[i]>0)
    }
    s.end += 13
}

send_bus :: proc(sink:^Board,sources:[]^Board,monitor,limit:bool,side:int,line:[][2]f32le=nil,master:f32=1) {
    s:=&sink.bus
    channels := 1 if monitor && !limit else 2
    if int(s.end)+804*channels > len(sink.drive) { return }
    original := s.inputs
    mean, maximum: [5]f32
    for ch in 0..<channels {
    s.inputs = original
    signals:[4]audio.Signal
    planar:[4][800]f32le = ---
    for src,i in sources {
        id:=signal_id(src)
        if id==0 { continue }
        pcm:=cast([^]f32le)raw_data(src.reply[int(src.prefix):])
        count:=min(int(src.frames),800)
        if src.stereo {
            for j in 0..<count { planar[i][j]=pcm[2*j+side+ch] }
            signals[i]={id,planar[i][:count]}
        } else { signals[i]={id,pcm[:count]} }
    }
    if limit {
        for sig,i in signals {
            sum,peak := f32(0),f32(0)
            for sample in sig.samples {
                x := abs(f32(sample)*s.trims[i])
                sum += x
                peak = max(peak,x)
            }
            mean[i] = max(mean[i],sum/800)
            maximum[i] = max(maximum[i],peak)
        }
    }
    packet:=sink.drive[s.end:][:804]
    le.put_u16(packet,.Little,802)
    packet[2],packet[3]=0x24,u8(monitor)
    if channels==2 { packet[3] |= u8(2+2*ch) }
    block:[800]f32 = ---
    if !audio.render_bus(s.transport,s.inputs[:len(sources)],signals[:len(sources)],nil,block[:]) { return }
    for frame,i in line {
        x:=f32(frame[ch])
        if x>=-1 && x<=1 { block[i]+=master*x }
    }
    z:=&s.decimator[ch]
    mix:[400]f32 = ---
    for &value,i in mix {
        l,r:=block[2*i],block[2*i+1]
        value= -0.0456359*(z[0]+l)+0.2956359*(z[2]+z[4])+0.5*z[3]
        z^={z[2],z[3],z[4],z[5],l,r}
    }
    if limit {
        sum := f32(0)
        for sample in mix {
            sum += abs(sample)
            maximum[4] = max(maximum[4],abs(sample))
        }
        mean[4] = max(mean[4],sum/400)
    }
    // Unity through the linear region, soft knee for coincident peaks.
    for v,i in mix {
        peak := abs(v)
        y := v
        if limit && peak > 0.75 {
            over := peak-0.75
            y = (v/peak)*(0.75+over/(1+4*over))
        }
        le.put_u16(packet[4+i*2:],.Little,u16(i16(32767*clamp(y,-1,1))))
    }
    s.end += 804
    }
    if limit { for m,i in mean { update_vu(s,i,m,maximum[i]) } }
    s.transport+=800
}
