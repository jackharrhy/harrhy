package silicon

import le "core:encoding/endian"

DAC :: struct {
    rate, last, frequency, phase: f32,
    previous, held: [2]f32,
    remaining: u32,
    samples: [][2]f32,
    head, count: int,
    scope: [128]i8,
    position, divider: u8,
}

reset :: proc(d: ^DAC) {
    d^ = DAC{rate=d.rate,samples=d.samples}
}

push :: proc(d: ^DAC,x: [2]f32) {
    n := len(d.samples)
    d.samples[(d.head+d.count)%n] = x
    if d.count == n { d.head = (d.head+1)%n } else { d.count += 1 }
}

audio_packet :: proc(d: ^DAC,p: []byte) {
    if len(p) == 0 { return }
    switch p[0] {
    case 0x21,0x26:
        stride := 4 if p[0]==0x26 else 2
        for i := 1; i+stride <= len(p); i += stride {
            l := f32(i16(le.unchecked_get_u16le(p[i:])))/32768
            r := f32(i16(le.unchecked_get_u16le(p[i+2:])))/32768 if stride==4 else l
            x := [2]f32{l,r}
            push(d,(d.previous+x)*0.5)
            push(d,x)
            d.previous = x
        }
    case 0x22: reset(d)
    case 0x23:
        if len(p) < 5 { return }
        d.frequency = f32(clamp(le.unchecked_get_u16le(p[1:]),80,4000))
        ms := f32(clamp(le.unchecked_get_u16le(p[3:]),10,600))
        d.remaining = max(1,u32(ms*0.001*d.rate))
    }
}

// Drain returns only generated samples. A device pull fills the entire buffer.
render :: proc(d: ^DAC,out: []f32,drain: bool,stereo:=false) -> int {
    channels := 2 if stereo else 1
    n := len(out)/channels
    if drain { n = min(n,d.count if d.count > 0 else min(800,int(d.remaining))) }
    inverse := 1/d.rate
    for i in 0..<n {
        if d.count > 0 {
            d.held = d.samples[d.head]
            d.head = (d.head+1)%len(d.samples)
            d.count -= 1
        } else { d.held *= 0.96 }
        x := d.held
        d.last = (x[0]+x[1])*0.5
        if d.remaining > 0 {
            b := f32(0.14) if d.phase < 0.5 else -0.14
            x += [2]f32{b,b}
            d.phase += d.frequency*inverse
            if d.phase >= 1 { d.phase -= 1 }
            d.remaining -= 1
        }
        for &v in x { v=clamp(v,-1,1) }
        mono := (x[0]+x[1])*0.5
        if stereo { out[2*i],out[2*i+1]=x[0],x[1] } else { out[i]=mono }
        d.divider += 1
        if d.divider&3 == 0 {
            d.scope[d.position] = i8(mono*127)
            d.position = (d.position+1)&127
        }
    }
    return n*channels
}
