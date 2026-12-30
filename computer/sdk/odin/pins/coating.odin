package pins

// A closed Pigment → Finish group specialises the same cart in the editor
// and on disk. Parameter zero is the public value, never a memory address.
RGB :: 0x31424752
COAT :: 0x31544143
VALID :: 1 << 31
COATING_ROUTE :: "/coating/"

rgb24 :: proc(c: [4]byte) -> u32 {
    return u32(c.r) | u32(c.g)<<8 | u32(c.b)<<16
}

pack_finish :: proc(v: [3]f32) -> u32 {
    return u32(v.x) | u32(v.y*16383+0.5)<<2 | u32((v.z-0.4)*16383.5+0.5)<<16
}

unpack_finish :: proc(word: u32) -> [3]f32 {
    return {f32(word&3), f32((word>>2)&16383)/16383, 0.4+f32((word>>16)&32767)/16383.5}
}

path :: proc(rgb,finish:u32) -> [len(COATING_ROUTE)+16]byte {
    data: [len(COATING_ROUTE)+16]byte
    copy(data[:],COATING_ROUTE)
    digits:="0123456789abcdef"
    for v,k in ([2]u32{rgb,finish}) {
        for i in 0..<8 { data[len(COATING_ROUTE)+k*8+i] = digits[(v>>u32(4*i))&15] }
    }
    return data
}

coating :: proc(data:[]u8) -> ([4]f32,bool) {
    n :: len(COATING_ROUTE)
    if len(data)!=n+16 || string(data[:n])!=COATING_ROUTE { return {},false }
    words: [2]u32
    for c,i in data[n:] {
        d:u32
        switch {
        case c>='0' && c<='9': d=u32(c-'0')
        case c>='a' && c<='f': d=u32(c-'a')+10
        case: return {},false
        }
        words[i/8] |= d<<u32(4*(i%8))
    }
    if words[0]>0xffffff || words[1]&VALID!=0 || words[1]&3==0 { return {},false }
    v:=unpack_finish(words[1])
    return {v.x,v.y,v.z,f32(words[0])},true
}
