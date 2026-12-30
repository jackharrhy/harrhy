package silicon

import le "core:encoding/endian"

Pad :: 0xfffe
Stats :: struct { count,used: u32 }

word :: proc(p:[]byte) -> u32 { return le.unchecked_get_u32le(p) }
write :: proc(p:[]byte,x:u32) { _ = le.put_u32(p,.Little,x) }

space :: proc(p:[]byte, wrapping:bool) -> (int,bool) {
    if len(p)<8 { return 0,false }
    second := word(p[4:])
    if second&3 != 0 { return 0,false }
    if !wrapping {
        if second < 8 || uint(second)>uint(len(p)) { return 0,false }
        return len(p)-int(second),true
    }
    capacity := len(p)-16
    if capacity<8 || capacity&(capacity-1)!=0 { return 0,false }
    head := word(p)
    used := head-second
    if head&3!=0 || uint(used)>uint(capacity) { return 0,false }
    return capacity-int(used),true
}

overflow :: proc(p:[]byte, wrapping:bool) {
    if wrapping && len(p)>=16 { write(p[8:],word(p[8:])+1) }
}

// Publish the new head only once the complete padded record is visible.
receive :: proc(p:[]byte,wrapping:bool,port:u16,payload:[]byte,stats:^Stats) -> (ok:bool) {
    defer { if !ok { overflow(p,wrapping) } }
    free,valid := space(p,wrapping)
    if !valid || len(payload)>free-8 { return false }
    size := 8+((len(payload)+3)&~3)
    if size>free { return false }
    head,tail := word(p),word(p[4:])
    offset := int(tail)
    advance := size
    if wrapping {
        capacity := len(p)-16
        pos := int(head & u32(capacity-1))
        left := capacity-pos
        if left<size {
            if left>free-size { return false }
            write(p[16+pos:],Pad)
            if left>=8 { write(p[20+pos:],u32(left-8)) }
            advance += left
            pos = 0
        }
        offset = 16+pos
    }
    dst := p[offset:][:size]
    write(dst,u32(port))
    write(dst[4:],u32(len(payload)))
    copy(dst[8:],payload)
    for &x in dst[8+len(payload):] { x = 0 }
    if wrapping {
        head += u32(advance)
        write(p,head)
        if stats.count != max(u32) { stats.count += 1 }
        stats.used = head-tail
    } else {
        write(p,head+1)
        write(p[4:],u32(offset+size))
        stats^ = {head+1,u32(offset+size-8)}
    }
    return true
}

Span :: struct { start,end:int, port:u16 }

// Spans borrow payloads in linear memory until the caller finishes routing.
inspect :: proc(p:[]byte,wrapping:bool,base:int,out:[]Span,stats:^Stats) -> int {
    if len(p)<8 { return 0 }
    head,tail := word(p),word(p[4:])
    capacity := len(p)-16
    limit := len(out)
    if wrapping {
        if _,ok := space(p,true); !ok { return 0 }
        stats^ = {0,head-tail}
    } else {
        limit = min(limit,(len(p)-8)/8)
        limit = int(min(u32(limit),head))
        stats^ = {u32(limit),max(tail,8)-8}
    }
    n,at := 0,8
    for n<limit {
        available := len(p)-at
        if wrapping {
            if head == tail { break }
            at = 16+int(tail & u32(capacity-1))
            available = min(len(p)-at,int(head-tail))
            if available<4 { break }
            if le.unchecked_get_u16le(p[at:]) == Pad {
                if len(p)-at > available { break }
                tail += u32(len(p)-at)
                continue
            }
        }
        if available<8 { break }
        length := word(p[at+4:])
        if uint(length)>uint(available-8) { break }
        size := 8+((int(length)+3)&~3)
        if size>available { break }
        start := base+at+8
        out[n] = {start,start+int(length),le.unchecked_get_u16le(p[at:])}
        n += 1
        if wrapping { tail += u32(size); stats.count += 1 } else { at += size }
    }
    return n
}

drain :: proc(p:[]byte,wrapping:bool) {
    if len(p)<8 { return }
    if wrapping { write(p[4:],word(p)) } else { write(p,0); write(p[4:],8) }
}
