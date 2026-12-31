package signal

// Ordered changes to polyphonic lanes. Exact integers in float lanes survive
// both the native and portable sample pipes. No chip or instrument IDs.
PHRASE_MAGIC :: 0x504831
Phrase :: struct {
    magic, frames, count, reserved:f32,
    events:[QUANTUM-2]Stereo,
}
#assert(size_of(Phrase)==QUANTUM*size_of(Stereo))
phrase_push :: proc(b:^Phrase,at,lane,key,level:int)->bool {
    if !(b.count>=0 && b.count<len(b.events)) || at<0 || at>=int(b.frames) ||
       lane<0 || lane>255 || key<0 || key>255 || level<0 || level>255 {return false}
    b.events[int(b.count)]={f32((at<<8)|lane),f32((key<<8)|level)}
    b.count+=1
    return true
}
phrase_valid :: proc(b:^Phrase,n:int)->bool {
    if b.magic!=PHRASE_MAGIC || b.frames!=f32(n) || !(b.count>=0 && b.count<=len(b.events)) ||
       f32(int(b.count))!=b.count {return false}
    last:=0
    for e in b.events[:int(b.count)] {
        if !(e.x>=0 && e.x<f32(n*256) && e.y>=0 && e.y<=65535) ||
           f32(int(e.x))!=e.x || f32(int(e.y))!=e.y || int(e.x)>>8<last {return false}
        last=int(e.x)>>8
    }
    return true
}
