// GNU Unifont 16.0.04, SIL Open Font License 1.1. See OFL.txt and pack.mjs.
package bitmap
import le "core:encoding/endian"
font := #load("glyphs.bin")
word :: proc(i:int)->int {
    v,_:=le.get_u32(font[i:],.Little)
    return int(v)
}
glyph :: proc(c:rune)->[]byte {
    count:=word(0)
    lo,hi:=0,count
    for lo<hi {
        mid:=(lo+hi)/2
        if word(4+mid*8)<int(c) {lo=mid+1} else {hi=mid}
    }
    if lo==count || word(4+lo*8)!=int(c) {
        if c=='�' {return nil}
        return glyph('�')
    }
    first:=4+(count+1)*8
    return font[first+word(8+lo*8):first+word(16+lo*8)]
}
