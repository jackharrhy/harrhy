package player

import "core:fmt"
import "core:os"
import "core:time"
import "../../../../shared/relay"
import "../../../../shared/session"
import q "../../../../core/network/quic"

Provider :: struct {
    active:bool,
    header:relay.Provider_Header,
    used:int,
    body:[dynamic]byte,
    image:relay.Profile,
    records:[2]int,
}

// Never wait for a child process on the render thread. Standard input is
// exclusively owned by this adapter only when the local operator requests it.
provider_read :: proc(dst:[]byte) -> int {
    if ready:=provider_available();ready<=0 {return ready}
    n,err:=os.read(os.stdin,dst)
    return n if err==nil && n>0 else -1
}

open_provider :: proc(d:^Desktop) {
    b:=&d.broadcast
    b.patched=true
    if session.mount_provider(&d.graph,true) &&
       local_patch(d,"connect /dev/provider/image /net/to/room/image") &&
       local_patch(d,"connect /dev/provider/audio /net/to/room/audio") {
        b.provider.active=true
        fmt.println("Stitch provider attached")
    } else {
        session.mount_provider(&d.graph,false)
        fmt.println("Stitch provider denied")
    }
    d.topology=true
}

pump_provider :: proc(d:^Desktop,s:^q.Client) {
    b:=&d.broadcast
    p:=&b.provider
    if !p.active {return}
    // Limit work per host tick even for an unpaced pipe.
    for _ in 0..<128 {
        header:=(cast(^[size_of(relay.Provider_Header)]byte)&p.header)[:]
        reading:=p.used<len(header)
        dest:=header[p.used:] if reading else p.body[p.used-len(header):]
        n:=provider_read(dest)
        if n==0 {return}
        if n<0 {detach_provider(d,p.used!=0);return}
        p.used+=n
        if n<len(dest) {continue}
        if reading {
            if !relay.provider_valid(p.header,p.image) {detach_provider(d,true);return}
            resize(&p.body,int(p.header.bytes))
            continue
        }
        p.used=0
        h:=p.header
        k:=int(h.kind)
        if k==0 {p.image={h.w,h.h,h.rate,relay.PIXELS}}
        p.records[k]+=1
        if !session.provider_track(&d.graph,k) {continue}
        for _,&dst in b.outputs {
            if int(dst.header.kind)!=k || dst.movie {continue}
            if k==1 {
                post_pcm(s,b,&dst,p.body[:])
                continue
            }
            dim:=dst.header.profile
            now:=time.tick_now()
            period:=time.Second/time.Duration(dim.hz)
            if dst.pending>=relay.limit(0,dim) || (dst.due!={} && time.tick_diff(now,dst.due)>period/4) {continue}
            packet:=make([]byte,relay.SIZE+int(dim.w)*int(dim.h)*4,context.temp_allocator)
            if !relay.fit_rgba(packet[relay.SIZE:],p.body[:],dim,p.image) {continue}
            post_image(s,b,&dst,packet)
            if dst.due=={} || time.tick_diff(dst.due,now)>period {dst.due=now}
            dst.due=time.tick_add(dst.due,period)
        }
    }
}

detach_provider :: proc(d:^Desktop,invalid:bool) {
    b:=&d.broadcast
    fmt.println("Stitch provider detached",b.provider.records,"sent",b.sent,"invalid",invalid)
    session.mount_provider(&d.graph,false)
    delete(b.provider.body)
    b.provider={}
    d.topology=true
}
