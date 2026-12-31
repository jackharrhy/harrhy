package signal

// A register pin carries one ordered burst per pull. Use exact positive
// integers in float lanes so the normal DSP finite-value filter is safe.
// Offset is relative to this pull. Equal offsets retain insertion order.
// A zeroed plane means unplugged. A valid zero-length block means pause.
REGISTER_MAGIC :: 0x524731
REGISTER_RESET :: 255
Register_Block :: struct {
    magic, family, clock, frames: f32,
    gain: Stereo,
    count, reserved: f32,
    writes: [2*QUANTUM-8]f32,
}

#assert(size_of(Register_Block)==QUANTUM*size_of(Stereo))

register_push :: proc(b:^Register_Block, offset,addr,value:int)->bool {
    if !(b.count>=0 && b.count<len(b.writes)) || offset<0 || offset>=QUANTUM ||
       addr<0 || addr>255 || value<0 || value>255 {return false}
    b.writes[int(b.count)]=f32((offset<<16)|(addr<<8)|value)
    b.count+=1
    return true
}

register_valid :: proc(b:^Register_Block,n:int)->bool {
    if b.magic!=REGISTER_MAGIC || !(b.frames>=0 && b.frames<=f32(n)) ||
       !(b.count>=0 && b.count<=len(b.writes)) || !(b.clock>=1 && b.clock<=10000000) ||
       !(abs(b.gain.x)<=16 && abs(b.gain.y)<=16) {return false}
    if f32(int(b.frames))!=b.frames || f32(int(b.count))!=b.count || f32(int(b.clock))!=b.clock {return false}
    last:=0
    for x in b.writes[:int(b.count)] {
        if !(x>=0 && x<f32(1<<23)) || f32(int(x))!=x {return false}
        offset:=int(x)>>16
        if offset<last || offset>=int(b.frames) {return false}
        last=offset
    }
    return true
}
