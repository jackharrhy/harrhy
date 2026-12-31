package pocket_dsp

import s "../../../sdk/odin/signal"
import a "../../../sdk/odin/audio"

when ODIN_OS==.Freestanding { foreign import apu "support.o" } else { foreign import apu "system:pocket" }
@(default_calling_convention="c")
foreign apu {
    pocket_bytes :: proc() -> u32 ---
    pocket_reset :: proc(p:rawptr) ---
    pocket_write :: proc(p:rawptr,reg,value:u32) ---
    pocket_sample :: proc(p:rawptr,out:^s.Stereo) ---
}

State :: struct {
    keys: [4]int,
    controls: a.Controls,
    active: bool,
    // Keep the trailing C state aligned.
    alignment:u64,
}

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State)+int(pocket_bytes()),inputs=4,outputs=1,configure=configure,sample=sample}
}

configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    v.controls,_=a.decode_patch(w)
    if !v.active {
        pocket_reset(rawptr(uintptr(f.state)+size_of(State)))
        v.keys={-1,-1,-1,-1}
        v.active=true
    }
    return false
}

sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    p:=rawptr(uintptr(f.state)+size_of(State))
    mask:=u32(0)
    for &last,i in v.keys {
        key,velocity,hit:=s.read_note(s.input(f,i))
        if !v.controls.enabled {key= -1}
        if key>=0 {mask|=1<<uint(i)}
        if key==last && !hit {continue}
        last=key
        base:=u32(0x10+i*5)
        if key<0 {
            pocket_write(p,base+(0 if i==2 else 2),0)
            continue
        }
        volume:=u32(velocity*14+1)
        if i==3 {
            pocket_write(p,0x21,volume<<4|2)
            pocket_write(p,0x22,u32(clamp(10-key/10,0,10))<<4 | 1)
            pocket_write(p,0x23,0x80)
        } else {
            hz:=a.freq(u8(key))
            period:=u32(clamp(2048.5-(65536 if i==2 else 131072)/hz,0,2047))
            if i==2 {
                pocket_write(p,base,0)
                pocket_write(p,base,128)
                pocket_write(p,base+2,0x20 if volume>10 else 0x40)
            } else {
                duty:=u32(v.controls.knobs[i])*4/101
                pocket_write(p,base+1,duty<<6)
                pocket_write(p,base+2,volume<<4|3)
            }
            pocket_write(p,base+3,period&255)
            pocket_write(p,base+4,0x80|(period>>8))
        }
    }
    pocket_sample(p,&f.outputs[0])
    f.outputs[0]*=f32(v.controls.knobs.z)*0.01
    f.cursor=mask
}
