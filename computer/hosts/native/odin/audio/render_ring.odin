package device_audio

import "base:intrinsics"
import "core:mem"
import "core:sync"
import "core:thread"
import patch "../../../../shared/chip"

// One DSP producer and one device consumer. Only the producer waits.
Render_Ring :: struct {
    mixer: ^Mixer,
    reader: Reader,
    worker: ^thread.Thread,
    samples: []f32,
    write_at, read_at, queued: int, // interleaved samples
    goal: int, // interleaved samples to keep ready
    device_frames: int,
    wake: sync.Futex,
    stop, ready: bool,
}

reserve_frames :: proc(frames:int)->int {return 2*max(frames,patch.QUANTUM)+patch.QUANTUM}

// Short device periods need room to ride out a worker scheduling burst.
// Only grow toward this ceiling on observed depletion, never at startup.
max_reserve :: proc(frames:int)->int {
    return max(reserve_frames(frames)+2*patch.QUANTUM,patch.ATTACK_WINDOW)
}

// A logically full ring can have up to one vector minus one frame free.
// Allow two back-to-back requests even at the worst read alignment.
ring_frames :: proc(frames:int)->int {
    quantum :: patch.QUANTUM
    max_goal:=max_reserve(frames)
    required:=max_goal+(quantum-1)
    return ((required+quantum-1)/quantum)*quantum
}

start_ring :: proc(r:^Render_Ring,m:^Mixer,frames:int) {
    r.mixer=m
    r.reader={RATE,2,0,u32(RATE/60+frames)}
    r.samples=make([]f32,2*ring_frames(frames))
    // Two requests plus a DSP block for worker scheduling jitter.
    // Period validation uses the negotiated size, independent of queue depth.
    r.device_frames=frames
    r.goal=2*reserve_frames(frames)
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
    r.mixer.chip.voices.buffered=false
    delete(r.samples)
    r^={}
}

@(private)
produce :: proc(t:^thread.Thread) {
    r:=cast(^Render_Ring)t.data
    quantum :: 2*patch.QUANTUM
    for {
        ticket:=intrinsics.atomic_load(&r.wake)
        if intrinsics.atomic_load(&r.stop) {return}
        queued:=intrinsics.atomic_load(&r.queued)
        if queued>=intrinsics.atomic_load(&r.goal) {
            intrinsics.atomic_store(&r.ready,true)
            sync.futex_wait(&r.wake,u32(ticket))
            continue
        }
        // Ring capacity and writes are vector aligned. The consumer may
        // drain any frame count, including resampled fractional periods.
        r.mixer.chip.voices.buffered=queued>2*r.device_frames
        pull(r.mixer,&r.reader,r.samples[r.write_at:][:quantum])
        r.write_at=(r.write_at+quantum)%len(r.samples)
        before:=intrinsics.atomic_add(&r.queued,quantum)
        // If scheduling drained the reserve, protect the next request.
        // Add one vector for a near miss, two for an empty queue. Never
        // chase sustained overload with an ever growing input delay.
        if before<=2*r.device_frames && intrinsics.atomic_load(&r.ready) {
            spare:=2*quantum if before==0 else quantum
            goal:=intrinsics.atomic_load(&r.goal)
            target:=min(2*max_reserve(r.device_frames),goal+spare)
            if target>goal { intrinsics.atomic_store(&r.goal,target) }
        }
    }
}

// Snapshot once per device request. Never replay stale samples on a miss.
take :: proc(r:^Render_Ring,out:[]f32)->int {
    n:=min(len(out),intrinsics.atomic_load(&r.queued))
    first:=copy(out[:n],r.samples[r.read_at:])
    copy(out[first:n],r.samples[:n-first])
    mem.zero_slice(out[n:])
    r.read_at=(r.read_at+n)%len(r.samples)
    intrinsics.atomic_add(&r.queued,-n)
    return n/2
}
