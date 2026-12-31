package relay

// Fixed little-endian records. Peer is supplied by the authority on
// advertisements. Grant identifies a single directed subscription.
Header :: struct {
    op,kind,peer,grant:u32le,
    profile:Profile,
}
Profile :: struct {w,h,hz,formats:u32le}
SIZE :: size_of(Header)
HELLO :: 0
OFFER :: 1
REQUEST :: 2
START :: 3
MOUNT :: 4
DATA :: 5
ACK :: 6
IDENTIFY :: 7
HAVE :: 8
CLOCK :: 9
OPUS :: 32
MAX_OPUS :: 1275
PIXELS :: 1
VP8 :: 2
// Versioned, opt-in visualizer plans. The viewer must already possess
// every pipeline. One 64-bin signal row and one or two pass records.
SIGNAL :: 4
FILTERED_SIGNAL :: 8
EXACT_VP8 :: 16
signal_bytes :: proc(format:u32le)->int {
    if format==SIGNAL {return 256+52}
    if format==FILTERED_SIGNAL {return 256+104}
    return 0
}
PCM :: Profile{48000,2,50,1}
// A local movie can subscribe to its own tracks without mixer feedback.
OPUS_STEREO :: Profile{48000,2,50,OPUS}
AUDIO_ANY :: Profile{48000,2,50,OPUS|1}
movie_source :: proc(kind:int,p:Profile)->bool {
    return p==OPUS_STEREO if kind==1 else p.formats==VP8|EXACT_VP8
}
BLOCK :: 3840
// Maximum untrusted in-flight allocation per track. Not the desktop resolution.
MAX_BYTES :: 32*1024*1024

bytes :: proc(h:^Header)->[]byte {return (cast(^[SIZE]byte)h)[:]}
read :: proc(src:[]byte)->(h:Header) {copy(bytes(&h),src);return}

valid :: proc(kind:u32,p:Profile)->bool {
    if p=={} {return true}
    if kind==1 {return p==PCM || p==OPUS_STEREO || p==AUDIO_ANY}
    return kind==0 && p.w>0 && p.h>0 && p.hz>0 && p.formats&3!=0 &&
           u64(p.w)*u64(p.h)<=MAX_BYTES/4
}

negotiate :: proc(kind:u32,src,dst:Profile)->Profile {
    formats:=src.formats & dst.formats
    if !valid(kind,src) || !valid(kind,dst) {return {}}
    if kind==1 {
        if formats&OPUS!=0 {return OPUS_STEREO}
        return PCM if formats&1!=0 else Profile{}
    }
    if formats&3==0 {return {}}
    // Already compressed media cannot be resized in the relay.
    if src.formats&EXACT_VP8!=0 {
        if formats&VP8==0 || src.w>dst.w || src.h>dst.h ||
            src.w>=16384 || src.h>=16384 || src.w%2!=0 || src.h%2!=0 {return {}}
        return {src.w,src.h,min(src.hz,dst.hz),VP8}
    }
    // Fit into the receiving socket, preserving source aspect. Never upscale.
    w,h:=u64(src.w),u64(src.h)
    if w>u64(dst.w) {h=max(1,h*u64(dst.w)/w);w=u64(dst.w)}
    if h>u64(dst.h) {w=max(1,w*u64(dst.h)/h);h=u64(dst.h)}
    codec:u32le=PIXELS
    if formats&FILTERED_SIGNAL!=0 && w*h*4>=360 {codec=FILTERED_SIGNAL}
    else if formats&SIGNAL!=0 && w*h*4>=308 {codec=SIGNAL}
    else if formats&VP8!=0 && min(w,h)>=2 && max(w,h)<16384 {codec=VP8;w &~= 1;h &~= 1}
    else if formats&PIXELS==0 {return {}}
    return {u32le(w),u32le(h),min(src.hz,dst.hz),codec}
}

// Allow enough frames to cover a 50 ms path without allocating more than
// one admission window of decoded pictures. Sound has 160 ms of credit.
limit :: proc(kind:u32,p:Profile)->int {
    if kind==1 {return 8}
    if p.w==0 || p.h==0 {return 0}
    return min(int((u64(p.hz)+19)/20),MAX_BYTES/4/int(p.w)/int(p.h))
}
fits :: proc(kind:u32,p:Profile,n:int)->bool {
    if kind==1 {return (p==PCM && n==BLOCK) || (p==OPUS_STEREO && n>0 && n<=MAX_OPUS)}
    if size:=signal_bytes(p.formats);size!=0 {return n==size}
    return n>0 && n<=int(p.w)*int(p.h)*4
}
