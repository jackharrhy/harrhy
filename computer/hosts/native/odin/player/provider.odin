package player

import "base:intrinsics"
import "core:thread"
import "core:fmt"
import "core:os"
import "core:time"
import "../../../../shared/relay"
import "../../../../shared/session"
import q "../../../../core/network/quic"

Provider_State :: enum { Off, Waiting, Streaming, Finished, Failed }

Provider :: struct {
    active:bool,
    input:^Provider_Pipe,
    header:relay.Provider_Header,
    used:int,
    body:[dynamic]byte,
    image:relay.Profile,
    records:[2]int,
    next_audio:time.Tick,
}

// A kernel pipe may hold only a fraction of a frame. Draining it once
// per present throttles both tracks to pipe capacity times the frame rate.
// Publish only fully written spans. The desktop owns parsing and grant checks.
Provider_Pipe :: struct {
    worker:^thread.Thread,
    buffer:[]byte,
    written,read:int,
    stop,eof:bool,
}

drain_pipe :: proc(t:^thread.Thread) {
    pipe:=cast(^Provider_Pipe)t.data
    ring:=pipe.buffer
    for !intrinsics.atomic_load(&pipe.stop) {
        w:=intrinsics.atomic_load(&pipe.written)
        free:=len(ring)-(w-intrinsics.atomic_load(&pipe.read))
        if free==0 {time.sleep(time.Millisecond);continue}
        ready:=provider_available()
        if ready<0 {break}
        if ready==0 {continue}
        at:=w%len(ring)
        n,err:=os.read(os.stdin,ring[at:][:min(free,len(ring)-at)])
        if err!=nil || n<=0 {break}
        intrinsics.atomic_store(&pipe.written,w+n)
    }
    intrinsics.atomic_store(&pipe.eof,true)
}

provider_read :: proc(pipe:^Provider_Pipe,dst:[]byte) -> int {
    eof:=intrinsics.atomic_load(&pipe.eof)
    r:=intrinsics.atomic_load(&pipe.read)
    available:=intrinsics.atomic_load(&pipe.written)-r
    if available==0 {return -1 if eof else 0}
    at:=r%len(pipe.buffer)
    n:=copy(dst,pipe.buffer[at:][:min(available,len(pipe.buffer)-at)])
    intrinsics.atomic_store(&pipe.read,r+n)
    return n
}

close_provider :: proc(p:^Provider) {
    if pipe:=p.input;pipe!=nil {
        intrinsics.atomic_store(&pipe.stop,true)
        thread.destroy(pipe.worker)
        delete(pipe.buffer)
        free(pipe)
    }
    delete(p.body)
    p^={}
}

open_provider :: proc(d:^Desktop) {
    b:=&d.broadcast
    b.patched=true
    if session.mount_provider(&d.graph,true) &&
       local_patch(d,"connect /dev/provider/image /net/to/room/image") &&
       local_patch(d,"connect /dev/provider/audio /net/to/room/audio") {
        pipe:=new(Provider_Pipe)
        pipe.buffer=make([]byte,4<<20)
        pipe.worker=thread.create(drain_pipe,.Normal,"Stitch provider")
        pipe.worker.data=pipe
        thread.start(pipe.worker)
        b.provider.input=pipe
        b.provider.active=true
        fmt.println("Stitch provider attached")
    } else {
        session.mount_provider(&d.graph,false)
        fmt.println("Stitch provider denied")
    }
    d.topology=true
}

pump_provider :: proc(d:^Desktop,s:^q.Client) -> (state:Provider_State) {
    state=.Streaming
    b:=&d.broadcast
    p:=&b.provider
    if !p.active {return .Failed}
    // Limit work per host tick even for an unpaced pipe.
    for _ in 0..<128 {
        header:=(cast(^[size_of(relay.Provider_Header)]byte)&p.header)[:]
        reading:=p.used<len(header)
        // Input can accumulate during startup. Keep the interleaved records
        // in the pipe until this block is due instead of spending every
        // subscriber's audio credit in a single tick.
        if !reading && p.header.kind==relay.AUDIO && p.next_audio!={} &&
           time.tick_diff(time.tick_now(),p.next_audio)>0 {return}
        dest:=header[p.used:] if reading else p.body[p.used-len(header):]
        n:=provider_read(p.input,dest)
        if n==0 {return}
        if n<0 {
            invalid:=p.used!=0 || p.records=={}
            detach_provider(d,invalid)
            return .Failed if invalid else .Finished
        }
        p.used+=n
        if n<len(dest) {continue}
        if reading {
            if !relay.provider_valid(p.header,p.image) {detach_provider(d,true);return .Failed}
            resize(&p.body,int(p.header.bytes))
            continue
        }
        p.used=0
        h:=p.header
        k:=int(h.kind)
        if h.kind==relay.AUDIO {
            now:=time.tick_now()
            period:=time.Second/time.Duration(h.rate)
            // A 30 Hz host must deliver more than one 20 ms block per tick.
            // Allow catch-up within half the ordinary live credit window.
            credit:=time.Duration(relay.limit(relay.AUDIO,relay.PCM))
            if p.next_audio=={} || time.tick_diff(p.next_audio,now)>=period*(credit/2) {
                p.next_audio=now
            }
            // Allow one extra block per window when a source is recovering.
            // The source still clocks normal playback. A second rigid 50 Hz
            // clock here makes the adapter queue grow after every outage.
            p.next_audio=time.tick_add(p.next_audio,period*credit/(credit+1))
        }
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
            // Keep headroom for audio on this viewer's ordered stream.
            // After a late ACK, try a single picture per audio window until
            // sound catches up. Never block another viewer on this one.
            if sound,ok:=&b.outputs[dst.audio_grant];ok {
                credit:=relay.limit(relay.AUDIO,relay.PCM)
                if sound.pending>=credit/2 {
                    window:=time.Duration(credit)*time.Second/time.Duration(relay.PCM.hz)
                    if dst.pending!=0 || len(sound.delayed)>0 || (dst.due!={} && time.tick_diff(dst.due,now)<window) {
                        dst.skipped+=1
                        continue
                    }
                } else if sound.pending>0 && dst.pending>0 {
                    dst.skipped+=1
                    continue
                }
            }
            packet:=make([]byte,relay.SIZE+int(dim.w)*int(dim.h)*4,context.temp_allocator)
            if !relay.fit_rgba(packet[relay.SIZE:],p.body[:],dim,p.image) {continue}
            post_image(s,b,&dst,packet)
            if dst.due=={} || time.tick_diff(dst.due,now)>period {dst.due=now}
            dst.due=time.tick_add(dst.due,period)
        }
    }
    return
}

detach_provider :: proc(d:^Desktop,invalid:bool) {
    b:=&d.broadcast
    fmt.println("Stitch provider detached",b.provider.records,"sent",b.sent,"drops",b.dropped,"invalid",invalid)
    session.mount_provider(&d.graph,false)
    close_provider(&b.provider)
    d.topology=true
}
