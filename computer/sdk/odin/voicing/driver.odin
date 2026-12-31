package voicing

import s "../signal"
import a "../audio"

State :: struct { transpose,gain:int }
configure :: proc(f:^s.Frame,words:s.Words)->bool {
    v:=cast(^State)f.state
    control,ok:=a.decode_patch(words)
    if ok {
        v.transpose=(int(control.knobs.x)-50)/2
        v.gain=int(control.knobs.y) if control.enabled else 0
    }
    return false
}

render :: proc(f:^s.Frame,planes:[^]s.Stereo,n,family,clock:int) {
    state:=cast(^State)f.state
    src:=cast(^s.Phrase)planes
    dst:=cast(^s.Register_Block)&planes[s.QUANTUM]
    dst^={}
    if !s.phrase_valid(src,n) || state.gain==0 {return}
    dst^={magic=s.REGISTER_MAGIC,family=f32(family),clock=f32(clock),frames=f32(n),gain={0.6,0.6}}
    for e in src.events[:int(src.count)] {
        at,lane:=int(e.x)>>8,int(e.x)&255
        if lane==255 {
            write(dst,at,s.REGISTER_RESET,0)
            if family==2 {write(dst,at,7,56)}
            if family==4 {
                write(dst,at,22,128)
                write(dst,at,20,119)
                write(dst,at,21,255)
                for j in 0..<16 {write(dst,at,32+j,(j if j<8 else 15-j)*34)}
            }
        } else if lane<(3 if family==2 else 4) {
            key:=clamp((int(e.y)>>8)+state.transpose,0,255)
            level:=min(15,((int(e.y)&255)*state.gain+425)/850)
            voice(dst,at,lane,key,level)
        }
    }
}

write :: proc(bus:^s.Register_Block,at,addr,x:int) {
    // At most one tick per 128 frames. Even a full reset plus all four
    // channels retriggering fits in the register plane.
    s.register_push(bus,at,addr,x)
}

voice :: proc(bus:^s.Register_Block,at,ch,note,vol:int) {
    hz:=a.freq(u8(clamp(note-48,12,127)))
    switch int(bus.family) {
    case 1:
        if ch==3 {write(bus,at,0,0xe4|(note%3))}
        else {
            t:=clamp(int(3579545/(32*hz)+0.5),1,1023)
            write(bus,at,0,128+32*ch+(t&15))
            write(bus,at,0,t>>4)
        }
        write(bus,at,0,144+32*ch+15-vol)
    case 2:
        t:=clamp(int(1789773/(16*hz)+0.5),1,4095)
        write(bus,at,ch*2,t&255)
        write(bus,at,ch*2+1,t>>8)
        write(bus,at,8+ch,vol)
    case 4:
        base:=5*ch
        if ch==2 {
            write(bus,at,base,0)
            if vol==0 {return}
            write(bus,at,base,128)
            write(bus,at,base+2,32 if vol>10 else (64 if vol>5 else 96))
        } else {
            write(bus,at,base+2,vol<<4)
            if vol==0 {return}
            if ch==3 {
                write(bus,at,18,clamp(10-(note-48)/10,0,10)<<4|1)
                write(bus,at,19,128)
                return
            }
            write(bus,at,base+1,128)
        }
        t:=clamp(int(2048.5-f32(65536 if ch==2 else 131072)/hz),0,2047)
        write(bus,at,base+3,t&255)
        write(bus,at,base+4,128|(t>>8))
    }
}
