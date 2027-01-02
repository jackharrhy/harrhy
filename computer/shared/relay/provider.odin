package relay

// Inherited local stream. A producer paces the stream and interleaves complete
// frames with 20 ms stereo blocks. Dimensions remain fixed until detach.
Provider_Header :: struct {
    magic: [4]byte,
    kind, w, h, rate, bytes: u32le,
}

provider_valid :: proc(h: Provider_Header, image: Profile) -> bool {
    if (h.magic!=[4]byte{'C','J','P','1'}) {return false}
    if h.kind==AUDIO {return h.w==48000 && h.h==2 && h.rate==50 && h.bytes==BLOCK}
    if h.kind!=IMAGE || h.rate>1000 || h.w==0 || h.h==0 || u64(h.w)*u64(h.h)>MAX_BYTES/4 {return false}
    p:=Profile{h.w,h.h,h.rate,PIXELS}
    return h.bytes==h.w*h.h*4 && valid(IMAGE,p) && (image=={} || p==image)
}

// Source and receiver own different resolutions. The negotiated dimensions
// are clamped by the relay. Sample pixel centers when a smaller pane subscribes.
fit_rgba :: proc(out,src:[]byte, dst,from:Profile) -> bool {
    if !valid(IMAGE,dst) || !valid(IMAGE,from) || dst=={} || from=={} {return false}
    w,h:=int(dst.w),int(dst.h)
    sw,sh:=int(from.w),int(from.h)
    if len(out)!=w*h*4 || len(src)!=sw*sh*4 || w>sw || h>sh {return false}
    if w==sw && h==sh {copy(out,src);return true}
    for y in 0..<h {
        row:=((2*y+1)*sh/(2*h))*sw
        for x in 0..<w {
            i:=4*(row+(2*x+1)*sw/(2*w))
            copy(out[4*(y*w+x):][:4],src[i:][:4])
        }
    }
    return true
}
