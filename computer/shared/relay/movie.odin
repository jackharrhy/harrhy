package relay

import le "core:encoding/endian"

import "core:crypto/sha2"

// The content ID covers the timeline and a SHA-256 per access unit. Only
// the index is resident. Verify each range before submitting to a decoder.
MOVIE_HEADER :: 24
ENTRY :: 52
Digest :: [32]byte
Timeline :: struct {start_ms:u64,first,epoch:u32}
Movie :: struct {
    image:Profile,
    frames,blocks,duration:u32,
    index:[]byte,
    id:Digest,
    using clock:Timeline,
}
Cursor :: struct {epoch,next,floor:u32}
Unit :: struct {offset:u64,size:int,ms,epoch:u32,hash:Digest,discard:bool}
Follower :: struct {clock:Timeline,last:u64,cursor:Cursor}

digest :: proc(data:[]byte)->(id:Digest) {
    h:sha2.Context_256
    sha2.init_256(&h)
    sha2.update(&h,data)
    sha2.final(&h,id[:])
    return
}

index_size :: proc(header:[]byte,size:u64)->int {
    if len(header)<MOVIE_HEADER || string(header[:4])!="CJM2" {return 0}
    count:=u64(le.unchecked_get_u32le(header[12:]))+u64(le.unchecked_get_u32le(header[16:]))+1
    n:=MOVIE_HEADER+count*ENTRY
    if n+count>size || n>u64(max(int)) {return 0}
    return int(n)
}

unit_at :: proc(m:^Movie,i:int)->(u:Unit) {
    b:=m.index[MOVIE_HEADER+i*ENTRY:][:ENTRY]
    u.ms=u32(le.unchecked_get_u64le(b)/1000)
    u.offset=le.unchecked_get_u64le(b[8:])
    u.size=int(le.unchecked_get_u32le(b[16:]))
    copy(u.hash[:],b[20:])
    return
}

// The caller transfers ownership of the index on success.
movie_open :: proc(data:[]byte,size:u64)->(Movie,bool) {
    if len(data)==0 || index_size(data,size)!=len(data) {return {},false}
    m:=Movie{index=data,frames=le.unchecked_get_u32le(data[12:]),blocks=le.unchecked_get_u32le(data[16:]),duration=le.unchecked_get_u32le(data[20:])}
    if m.frames==0 || m.duration==0 || m.blocks!=u32((u64(m.duration)+19)/20) {return {},false}
    m.image={u32le(le.unchecked_get_u32le(data[4:])),u32le(le.unchecked_get_u32le(data[8:])),1,EXACT_VP8|VP8}
    screen := Profile{m.image.w,m.image.h,m.image.hz,VP8}
    if negotiate({OFFER,IMAGE,m.image},{REQUEST,IMAGE,screen})=={} {return {},false}
    offset:=u64(len(data))
    prev:u64
    for i in 0..<int(m.frames)+int(m.blocks)+1 {
        u:=unit_at(&m,i)
        if u.offset!=offset || u.size<=0 || u64(u.size)>size-offset {return {},false}
        offset+=u64(u.size)
        pts:=le.unchecked_get_u64le(data[MOVIE_HEADER+i*ENTRY:])
        if i<int(m.frames) {
            if pts>=u64(m.duration)*1000 || (i>0 && pts<=prev) || u.size<10 || !fits(0,m.image,u.size) {return {},false}
            if i>0 {m.image.hz=max(m.image.hz,u32le((999999+pts-prev)/(pts-prev)))}
            prev=pts
        } else if u.size>MAX_OPUS || pts!=u64(max(0,i-int(m.frames)-1))*20000 {return {},false}
    }
    if offset!=size {return {},false}
    m.id=digest(data)
    return m,true
}

seek :: proc(m:^Movie,ms,now:u64)->bool {
    if ms>=u64(m.duration) {return false}
    m.first=u32(ms)
    m.start_ms=now
    m.epoch+=1
    if m.epoch==0 {m.epoch=1}
    return true
}

position :: proc(c:Timeline,now:u64)->u64 {
    return u64(c.first)+max(now,c.start_ms)-c.start_ms
}

PULSE_MS :: 500

pulse :: proc(m:^Movie,c:^Cursor,now:u64)->(Profile,bool) {
    ms:=min(position(m.clock,now),u64(m.duration))
    if m.epoch==0 || (c.epoch==m.epoch && (ms==u64(c.next) || (ms<u64(m.duration) && ms<u64(c.next)+PULSE_MS))) {return {},false}
    c^={epoch=m.epoch,next=u32(ms)}
    return {w=u32le(ms),formats=u32le(m.epoch)},true
}

follow :: proc(f:^Follower,p:Profile,now:u64) {
    // Small differences in packet arrival must not reset the decoder.
    if f.clock.epoch!=u32(p.formats) || abs(i64(position(f.clock,now))-i64(p.w))>80 {
        f.clock={now,u32(p.w),u32(p.formats)}
        f.cursor={}
    }
    f.last=now
}

next_unit :: proc(m:^Movie,c:^Cursor,kind:int,now:u64,clock:Timeline)->(Unit,bool) {
    if clock.epoch==0 || now<clock.start_ms {return {},false}
    ms:=position(clock,now)
    if kind==0 {
        if now-clock.start_ms<40 {return {},false}
        ms-=40
    }
    if ms>=u64(m.duration) {return {},false}
    u:Unit
    if kind==0 {
        // Find the most recent presentation timestamp, including VFR gaps.
        lo,hi:=0,int(m.frames)
        for lo<hi {
            mid:=lo+(hi-lo)/2
            if u64(unit_at(m,mid).ms)<=ms {lo=mid+1} else {hi=mid}
        }
        if lo==0 || (c.epoch==clock.epoch && c.next>=u32(lo)) {return {},false}
        u=unit_at(m,lo-1)
        c^={epoch=clock.epoch,next=u32(lo)}
    } else {
        // Packet zero is priming. Decode 80 ms of history before a seek.
        head:=u32(ms/20)+1
        if c.epoch!=clock.epoch || head>=c.next+u32(limit(1,PCM)) {
            c^={epoch=clock.epoch,next=max(head,4)-4,floor=head}
        }
        if c.next>head {return {},false}
        u=unit_at(m,int(m.frames)+int(c.next))
        u.discard=c.next<c.floor
        c.next+=1
    }
    u.epoch=clock.epoch
    return u,true
}

// The backend supplies capabilities. Never infer consent to share the
// signal from a viewer asking for it.
image_formats :: proc(vp8,can_signal,receiver:bool,plan:u32)->u32le {
    formats:u32le=PIXELS
    if vp8 {formats|=VP8}
    if can_signal {
        if receiver {formats|=SIGNAL|FILTERED_SIGNAL}
        else if plan==SIGNAL || plan==FILTERED_SIGNAL {formats|=u32le(plan)}
    }
    return formats
}
