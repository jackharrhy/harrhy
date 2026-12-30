package silicon

import le "core:encoding/endian"

Pixel :: [4]u8
Palette :: [256]Pixel
CRT :: struct {
    width,height: int,
    pixels: []Pixel,
    palette: ^Palette,
}

rgb332 :: proc(v: u8) -> Pixel {
    return {u8(u16(v>>5)*255/7),u8(u16((v>>2)&7)*255/7),u8(u16(v&3)*85),255}
}

rectangle :: proc(c: CRT,x,y,w,h:int,color:Pixel) -> bool {
    x0,x1 := max(0,x),min(c.width,x+w)
    y0,y1 := max(0,y),min(c.height,y+h)
    if x0 >= x1 || y0 >= y1 { return false }
    for j in y0..<y1 {
        for &px in c.pixels[j*c.width+x0:j*c.width+x1] { px = color }
    }
    return true
}

// Return whether scanout changed. Palette writes affect only future blits.
video_packet :: proc(c: CRT, p: []byte) -> bool {
    if len(p) == 0 { return false }
    switch p[0] {
    case 1:
        if len(p) < 4 { return false }
        return rectangle(c,0,0,c.width,c.height,{p[1],p[2],p[3],255})
    case 2,6:
        if len(p) < 9 { return false }
        x,y := le.unchecked_get_u16le(p[1:]),le.unchecked_get_u16le(p[3:])
        w,h := int(le.unchecked_get_u16le(p[5:])),int(le.unchecked_get_u16le(p[7:]))
        if p[0] == 2 {
            if len(p) < 12 { return false }
            return rectangle(c,int(i16(x)),int(i16(y)),w,h,{p[9],p[10],p[11],255})
        }
        cols,rows := min(w,c.width-int(x)),min(h,c.height-int(y))
        if cols <= 0 || rows <= 0 || len(p) == 9 { return false }
        for j in 0..<rows {
            at := 9+j*w
            if at >= len(p) { break }
            dest := (int(y)+j)*c.width+int(x)
            for v,i in p[at:min(at+cols,len(p))] { c.pixels[dest+i] = c.palette[v] }
        }
        return true
    case 4:
        if len(p) <= 5 { return false }
        offset := int(le.unchecked_get_u32le(p[1:]))
        if offset < 0 || offset >= len(c.pixels) { return false }
        for v,i in p[5:5+min(len(p)-5,len(c.pixels)-offset)] { c.pixels[offset+i] = rgb332(v) }
        return true
    case 5:
        for i in 0..<min(256,(len(p)-1)/3) {
            c.palette[i] = {p[1+3*i],p[2+3*i],p[3+3*i],255}
        }
    }
    return false
}
