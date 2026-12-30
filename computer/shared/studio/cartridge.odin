package studio

import "../../sdk/odin/audio"

// FMC2 is pointer free. Header, operators and edges use little endian
// words. Endpoints index this image, never the original canvas or a pane.
write_word :: proc(b:[]byte,i:int,x:u32) {
    v:=transmute([4]byte)u32le(x)
    copy(b[i:i+4],v[:])
}

read_word :: proc(b:[]byte,i:int) -> u32 {
    v:[4]byte
    copy(v[:],b[i:i+4])
    return u32(transmute(u32le)v)
}

HEADER :: 20
ROW :: 24
freeze :: proc(p:^Program,live:^audio.Performance,kind:int,$alloc:Memory) -> []byte {
    if kind<1 || kind>2 || p.active==0 || !audio.valid(live^) { return nil }
    payload:=size_of(audio.Song) if kind==2 else 0
    bytes:=HEADER+u64(p.count)*ROW+u64(p.used)*8+u64(payload)
    if bytes>0x7fff_ffff { return nil }
    ptr:=cast([^]byte)alloc(int(bytes))
    if ptr==nil { return nil }
    b:=ptr[:int(bytes)]
    copy(b,"FMC2")
    write_word(b,4,u32(kind))
    write_word(b,8,u32(p.count))
    write_word(b,12,u32(p.used))
    write_word(b,16,u32(live.gain) if kind==2 else 0)
    at:=HEADER
    for &n in p.code[:p.count] {
        u:=n.unit
        for v,k in ([6]u32{u.id,u.op,u.amount,u.wave,u.lane,u.pitch}) { write_word(b,at+k*4,v) }
        at+=ROW
    }
    for &edge in p.inputs[:p.used] {
        write_word(b,at,u32(edge.source))
        write_word(b,at+4,u32(edge.target))
        at+=8
    }
    if kind==2 {
        raw:=transmute([size_of(audio.Song)]byte)live.song
        copy(b[at:],raw[:])
    }
    return b
}

thaw :: proc(b:[]byte,kind:int,p:^Program,live:^audio.Performance,$alloc:Memory) -> bool {
    if len(b)<HEADER || string(b[:4])!="FMC2" || kind<1 || kind>2 || read_word(b,4)!=u32(kind) { return false }
    n,e,gain:=read_word(b,8),read_word(b,12),read_word(b,16)
    payload:=size_of(audio.Song) if kind==2 else 0
    if n<STARTER || HEADER+u64(n)*ROW+u64(e)*8+u64(payload)!=u64(len(b)) || gain>100 { return false }
    if !prepare(p,int(n),int(e),alloc) { return false }
    at:=HEADER
    for i in 0..<int(n) {
        u:=Unit{id=read_word(b,at),op=read_word(b,at+4),amount=read_word(b,at+8),
                wave=read_word(b,at+12),lane=read_word(b,at+16),pitch=read_word(b,at+20)}
        if u.id==0 || u.id>=WIRE || u.amount>100 || u.wave>3 || u.lane>4 || u.pitch>24 { return false }
        if i==6 || i==7 {
            if u.op!=LEFT+u32(i-6) { return false }
        } else if u.op>DELAY { return false }
        p.code[i]={unit=u,first=-1}
        at+=ROW
    }
    for _ in 0..<int(e) {
        if !connect(p,int(read_word(b,at)),int(read_word(b,at+4))) { return false }
        at+=8
    }
    if p.used!=int(e) || !schedule(p) { return false }
    if kind==2 {
        raw:[size_of(audio.Song)]byte
        copy(raw[:],b[at:])
        trial:=live^
        trial.song,trial.gain=transmute(audio.Song)raw,u8(gain)
        if !audio.valid(trial) { return false }
        live^=trial
    }
    return true
}
