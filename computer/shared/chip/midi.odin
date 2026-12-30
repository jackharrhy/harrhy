package chip

import "base:intrinsics"
import s "../../sdk/odin/signal"

// MIDI channels and the typing keyboard are independent sources.
// The input writer owns the typing map. Only the renderer applies
// scheduled CCs and held keys at the selected sample boundary.
TYPING :: s.MIDI_CHANNELS
Key :: struct {
    serial:u32,
    channel,note,velocity,pressure:u8,
    down,held:bool,
}
Channel :: struct {
    pedal:bool,
    wheel:u8,
    bend:i16,
}
Keys :: struct {
    channels:[TYPING+1]Channel,
    keys:[s.MIDI_KEYS]Key,
    events:[s.MIDI_KEYS]u64,
    revision:u32, // invalidates the voice snapshot after each published slot
    serial:u32,
    octave:int,
    typing:[128]u8,
}

publish_key :: proc(k:^Keys,i:int) {
    a:=k.keys[i]
    c:=k.channels[a.channel]
    // pitch, attack velocity, gate, signed bend (+/-2 semitones), modulation,
    // pressure and a generation for retriggering an already active lane.
    bits:=u64(a.note) | u64(a.velocity)<<8 | u64(a.held)<<15 |
          u64(u16(c.bend))<<16 | u64(c.wheel)<<32 | u64(a.pressure)<<40 | u64(a.serial)<<48
    intrinsics.atomic_store(&k.events[i],bits if a.serial!=0 else 0)
    intrinsics.atomic_add(&k.revision,u32(1))
}

silence :: proc(k:^Keys) {
    k.channels={}
    for &a,i in k.keys {if a.serial!=0 {a={}; publish_key(k,i)}}
}

note :: proc(k:^Keys,ch,pitch,velocity:u8) {
    slot:=int(ch)*128+int(pitch)
    a:=&k.keys[slot]
    if velocity>0 {
        serial:=intrinsics.atomic_add(&k.serial,u32(1))+1
        if u16(serial)==0 {serial=intrinsics.atomic_add(&k.serial,u32(1))+1}
        a^={serial,ch,pitch,velocity,0,true,true}
    } else {
        if a.note!=pitch || a.channel!=ch || !a.down {return}
        a.down=false
        a.held=k.channels[ch].pedal
    }
    publish_key(k,slot)
}

controller :: proc(k:^Keys,ch,kind,x,y:u8) {
    c:=&k.channels[ch]
    switch kind {
    case 0x80: note(k,ch,x,0); return
    case 0x90: note(k,ch,x,y); return
    case 0xe0: c.bend=i16(x)+(i16(y)<<7)-8192
    case 0xb0:
        switch x {
        case 1: c.wheel=y
        case 64: c.pedal=y>=64
        case 121: c^={}
        case 120,123:
        case: return
        }
    case 0xa0,0xd0:
    case: return
    }
    // Released keys still receive expression until their tails finish.
    start:=int(ch)*128
    end:=start+128
    if kind==0xa0 {start+=int(x);end=start+1}
    for i in start..<end {
        a:=&k.keys[i]
        if a.serial==0 {continue}
        if kind==0xb0 {
            if x==120 {a^={}}
            if x==123 {a.down=false}
            if !a.down && !c.pedal {a.held=false}
        }
        if kind==0xa0 {a.pressure=y}
        if kind==0xd0 {a.pressure=x}
        publish_key(k,i)
    }
}

midi :: proc(c:^Chip,word:u32) {
    if word==0 {c.keys.typing={}; silence(&c.keys);return}
    controller(&c.keys,TYPING if word&0x1000000!=0 else u8(word&15),u8(word&0xf0),u8(word>>8&127),u8(word>>16&127))
}

// USB HID page 7. A W S E D F T G Y H U J K O L P ; = C4 .. E5.
type_event :: proc(c:^Chip,word:u32,ns:i64) {
    if len(c.timeline.incoming)!=0 {enqueue(c,word,ns)}
    else {midi(c,word)}
}

typing :: proc(c:^Chip,code,state,mods:u32,ns:i64=0) -> bool {
    k:=&c.keys
    if code>=len(k.typing) {return false}
    if state==0 && k.typing[code]!=0 {
        type_event(c,0x1000080|u32(k.typing[code])<<8,ns)
        k.typing[code]=0
        return true
    }
    if state!=0 && mods&14!=0 {return false}
    switch code {
    case 29,27: // Z / X
        if state==1 {k.octave=clamp(k.octave+(1 if code==27 else -1),-4,4)}
        return true
    case 44:
        type_event(c,0x10040b0|(u32(127)<<16 if state!=0 else 0),ns)
        return true
    case 41:
        k.typing={}
        type_event(c,0,ns)
        return false
    }
    for hid,i in ([?]u32{4,26,22,8,7,9,23,10,28,11,24,13,14,18,15,19,51}) {
        if code!=hid {continue}
        if state==1 && k.typing[code]==0 {
            pitch:=u8(60+i+12*k.octave)
            k.typing[code]=pitch
            type_event(c,0x1680090|u32(pitch)<<8,ns)
        }
        return true
    }
    return false
}
