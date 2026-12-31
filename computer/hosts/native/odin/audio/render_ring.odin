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
    device_frames: int,
    consumed,missing:u64,
    callback_ns,next_ns:i64,
    floor,guard,block:int,
    tuning:Tuning,
    wake: sync.Futex,
    stop, ready: bool,
}

reserve_frames :: proc(frames:int)->int {return 2*frames}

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

// For a fixed device period D, writes of Q can overshoot a refill by
// at most Q-gcd(D,Q). A resampler can request any fractional alignment.
refill_guard :: proc(frames:int)->int {
    a,b:=frames,int(patch.QUANTUM)
    for b!=0 {a,b=b,a%b}
    return patch.QUANTUM-a
}

init_ring :: proc(r:^Render_Ring,m:^Mixer,frames:int,dedicated:=false) {
    r.mixer=m
    if m.trace!=nil {r.tuning.loss_only=m.trace.loss_only}
    r.reader={RATE,2,0,u32(RATE/60+frames)}
    capacity:=ring_frames(frames)
    // Keep spare capacity separate from the steady operating lead.
    // Period validation uses the negotiated size, independent of queue depth.
    r.device_frames=frames
    r.floor=reserve_frames(frames)
    r.guard=refill_guard(frames)
    r.block=patch.QUANTUM
    // WASAPI event streams always request D. For a short even period
    // render two equal spans so no vector straddles a refill deadline.
    if dedicated && frames%2==0 && frames>patch.QUANTUM && frames<=2*patch.QUANTUM {
        r.block=frames/2
        r.floor=frames+r.block
        r.guard=0
    }
    r.samples=make([]f32,2*((capacity+r.block-1)/r.block)*r.block)
    r.goal=2*r.floor
}

start_ring :: proc(r:^Render_Ring,m:^Mixer,frames:int,dedicated:=false) {
    init_ring(r,m,frames,dedicated)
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
    for {
        ticket:=intrinsics.atomic_load(&r.wake)
        if intrinsics.atomic_load(&r.stop) {return}
        trace:=r.mixer.trace
        row:Trace_Row
        if trace!=nil {row.start=time.tick_now()._nsec;trace.join_ns=0}
        queued:=intrinsics.atomic_load(&r.queued)/2
        goal:=intrinsics.atomic_load(&r.goal)/2
        if intrinsics.atomic_load(&r.ready) {
            consumed:=intrinsics.atomic_load(&r.consumed)
            missing:=intrinsics.atomic_load(&r.missing)
            goal=tune(&r.tuning,r.device_frames,goal,consumed,missing,queued,r.floor)
            intrinsics.atomic_store(&r.goal,2*goal)
        }
        if trace!=nil {
            row.consumed,row.missing=r.tuning.consumed,r.tuning.missing
            row.left,row.goal=queued,goal
        }
        if queued>=goal {
            if trace!=nil {record(trace.polls,&trace.polled,row)}
            intrinsics.atomic_store(&r.ready,true)
            sync.futex_wait(&r.wake,u32(ticket))
            continue
        }
        render_block(r,queued,goal,intrinsics.atomic_load(&r.callback_ns))
        commit_block(r)
        if trace!=nil {
            row.end_ns=time.tick_now()._nsec
            row.join_ns=trace.join_ns
            record(trace.polls,&trace.polled,row)
        }
    }
}

// The virtual device delays publication independently of synthesis. Both
// clocks use the same sample placement and wrap at the same block boundary.
render_block :: proc(r:^Render_Ring,left,goal:int,callback_ns:i64) {
    quantum:=2*r.block
    // Ring capacity and writes are vector aligned. The consumer may
    // drain any frame count, including resampled fractional periods.
    r.mixer.chip.voices.buffered=left>=r.device_frames
    // Map the first unrendered sample to the consumer clock, including
    // refill overshoot so even the final vector has a full input span.
    // Subsequent pulls in a burst advance on that same sample timeline.
    anchor:=callback_ns
    if anchor==0 {anchor=time.tick_now()._nsec}
    ahead:=goal-left+r.guard
    wanted:=anchor-i64(ahead)*1_000_000_000/RATE
    drift:=wanted-r.next_ns
    if r.next_ns==0 || abs(drift)>1_000_000_000*patch.QUANTUM/RATE {
        r.next_ns=wanted
    } else {r.next_ns+=drift/16}
    patch.present(&r.mixer.chip,anchor/1000+i64(left+r.device_frames)*1_000_000/RATE)
    pull(r.mixer,&r.reader,r.samples[r.write_at:][:quantum],r.next_ns)
    r.next_ns+=1_000_000_000*i64(r.block)/RATE
}

commit_block :: proc(r:^Render_Ring) {
    quantum:=2*r.block
    r.write_at=(r.write_at+quantum)%len(r.samples)
    intrinsics.atomic_add(&r.queued,quantum)
}

Trace_Row :: struct {
    start,end_ns,join_ns:i64,
    consumed,missing:u64,
    left,goal:int,
}

// One writer per slice. Only the stopped benchmark reads these records.
Trace :: struct {
    loss_only:bool, // verification only
    polls,calls:[]Trace_Row,
    polled,called:int,
    join_ns:i64,
}

record :: proc(rows:[]Trace_Row,index:^int,row:Trace_Row) {
    if index^<len(rows) {rows[index^]=row}
    index^+=1
}

Tuning :: struct {consumed,missing,clean:u64, loss_only:bool}

// A normal refill leaves exactly one period at 2D. Only an actual shortage
// or a near-empty queue justifies increasing latency. Decay by draining PCM.
tune :: proc(t:^Tuning,period,goal:int,consumed,missing:u64,left:int,floor:int)->int {
    if consumed==t.consumed && missing==t.missing {return goal}
    elapsed:=consumed-t.consumed
    lost:=missing-t.missing
    t.consumed,t.missing=consumed,missing
    if lost>0 || (!t.loss_only && left<(floor-period)/2) {
        t.clean=0
        return min(max_reserve(period),goal+patch.QUANTUM)
    }
    if left>=period {t.clean+=elapsed}
    else {t.clean=0}
    if t.clean>=RATE {
        t.clean=0
        return max(floor,goal-patch.QUANTUM)
    }
    return goal
}

// Snapshot once per device request. Never replay stale samples on a miss.
take :: proc(r:^Render_Ring,out:[]f32,stamp:i64=0)->int {
    now:=stamp if stamp!=0 else time.tick_now()._nsec
    intrinsics.atomic_store(&r.callback_ns,now)
    queued:=intrinsics.atomic_load(&r.queued)
    n:=min(len(out),queued)
    first:=copy(out[:n],r.samples[r.read_at:])
    copy(out[first:n],r.samples[:n-first])
    mem.zero_slice(out[n:])
    r.read_at=(r.read_at+n)%len(r.samples)
    intrinsics.atomic_add(&r.queued,-n)
    if n<len(out) {intrinsics.atomic_add(&r.missing,u64((len(out)-n)/2))}
    intrinsics.atomic_add(&r.consumed,u64(len(out)/2))
    if r.mixer!=nil && r.mixer.trace!=nil {
        t:=r.mixer.trace
        record(t.calls,&t.called,{start=now,end_ns=time.tick_now()._nsec,left=queued/2,
            consumed=u64(len(out)/2),missing=u64((len(out)-n)/2),goal=intrinsics.atomic_load(&r.goal)/2})
    }
    return n/2
}
