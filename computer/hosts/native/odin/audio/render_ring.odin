package device_audio

import "base:intrinsics"
import "core:mem"
import "core:sync"
import "core:thread"
import "core:time"
import patch "../../../../shared/chip"

// One DSP producer and one device consumer. Only the producer waits.
Render_Ring :: struct {
    mixer: ^Mixer,
    reader: Reader,
    worker: ^thread.Thread,
    samples: []f32,
    write_at, read_at, queued: int, // interleaved samples
    goal: int, // interleaved samples to keep ready
    period: time.Duration, // zero for drivers that can batch requests
    deadline_ns: i64,
    slipped: bool,
    wake: sync.Futex,
    stop, ready: bool,
}

vector_time :: time.Second*patch.QUANTUM/RATE

// A logically full ring can have up to one vector minus one frame free.
// Allow two back-to-back requests even at the worst read alignment.
ring_frames :: proc(frames:int)->int {
    quantum :: patch.QUANTUM
    required:=2*frames+quantum-1
    return ((required+quantum-1)/quantum)*quantum
}

start_ring :: proc(r:^Render_Ring,m:^Mixer,frames:int,periodic:=false) {
    r.mixer=m
    r.reader={RATE,2,0,u32(RATE/60+frames)}
    r.samples=make([]f32,2*ring_frames(frames))
    // A direct output unit has one request per period. SDL can batch
    // several logical requests, so keep its full two-request reserve.
    r.goal=4*frames
    if periodic {
        r.goal=2*frames
        r.period=time.Duration(frames)*time.Second/RATE
    }
    r.worker=thread.create(produce,.High,"Stitch mix")
    r.worker.data=r
    thread.start(r.worker)
}

notify :: proc(r:^Render_Ring) {
    intrinsics.atomic_add(&r.wake,1)
    sync.futex_signal(&r.wake)
}

stop_ring :: proc(r:^Render_Ring) {
    if r.worker==nil {return}
    intrinsics.atomic_store(&r.stop,true)
    notify(r)
    thread.destroy(r.worker)
    delete(r.samples)
    r^={}
}

@(private)
produce :: proc(t:^thread.Thread) {
    r:=cast(^Render_Ring)t.data
    quantum :: 2*patch.QUANTUM
    cost:=r.period/4
    for {
        ticket:=intrinsics.atomic_load(&r.wake)
        if intrinsics.atomic_load(&r.stop) {return}
        queued:=intrinsics.atomic_load(&r.queued)
        if queued>=r.goal {
            intrinsics.atomic_store(&r.ready,true)
            sync.futex_wait(&r.wake,u32(ticket))
            continue
        }
        // Delay the next render until just before its device deadline.
        // MIDI arriving during the wait can still affect the entire block.
        // A short read disables the wait for the rest of this stream.
        if r.period>0 && !intrinsics.atomic_load(&r.slipped) {
            deadline:=intrinsics.atomic_load(&r.deadline_ns)
            left:=time.Duration(deadline-time.tick_now()._nsec)-2*cost-vector_time
            if left>0 {
                sync.futex_wait_with_timeout(&r.wake,u32(ticket),left)
                continue
            }
        }
        start:=time.tick_now()
        // Match the device period including fractional sample-rate conversion
        // tails. SDL always uses full vectors and its extra burst reserve.
        remaining:=r.goal-queued
        if r.period==0 {remaining=quantum}
        for remaining>0 {
            n:=min(quantum,remaining,len(r.samples)-r.write_at)
            pull(r.mixer,&r.reader,r.samples[r.write_at:][:n])
            r.write_at=(r.write_at+n)%len(r.samples)
            intrinsics.atomic_add(&r.queued,n)
            remaining-=n
        }
        cost=max(time.tick_since(start),cost-cost/16)
    }
}

// Snapshot once per device request. Never replay stale samples on a miss.
take :: proc(r:^Render_Ring,out:[]f32)->int {
    n:=min(len(out),intrinsics.atomic_load(&r.queued))
    if r.period>0 {
        // A late callback must not push the predicted next request late too.
        now:=time.tick_now()._nsec
        previous:=intrinsics.atomic_load(&r.deadline_ns)
        base:=previous if previous<=now && now-previous<i64(vector_time) else now
        duration:=time.Duration(len(out)/2)*time.Second/RATE
        intrinsics.atomic_store(&r.deadline_ns,base+i64(duration))
        if n<len(out) {intrinsics.atomic_store(&r.slipped,true)}
    }
    first:=copy(out[:n],r.samples[r.read_at:])
    copy(out[first:n],r.samples[:n-first])
    mem.zero_slice(out[n:])
    r.read_at=(r.read_at+n)%len(r.samples)
    intrinsics.atomic_add(&r.queued,-n)
    return n/2
}
