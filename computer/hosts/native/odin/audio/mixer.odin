package device_audio

import "core:sync"
import "core:time"
import patch "../../../../shared/chip"
import "core:mem"
import "base:intrinsics"

// One producer owns write_at. The consumer owns read_at. Publish complete
// stereo frames by updating queued only after copying both spans.
CAPACITY :: RATE*2/4 // one quarter second of interleaved stereo

Block :: struct {
    pending: Pending,
    samples: [CAPACITY]f32,
}

Mixer :: struct {
    broadcast,reception:Room_Queue,
    chip: Chip,
    trace:^Trace,
    staging: Block,
    samples: [CAPACITY]f32,
    read_at, write_at, queued: int,
    device_frames: int,
    mutex: sync.Mutex,
    totals: Totals,

}

// Frames at the session clock, before SDL converts to the device format.
Totals :: struct {
    published, requested, dry, priming, dropped, cleared, queued, missed: u64,
}

snapshot :: proc(m: ^Mixer) -> Totals {
    return Totals{
        published=intrinsics.atomic_load(&m.totals.published),
        requested=intrinsics.atomic_load(&m.totals.requested),
        dry=intrinsics.atomic_load(&m.totals.dry),
        priming=intrinsics.atomic_load(&m.totals.priming),
        dropped=intrinsics.atomic_load(&m.totals.dropped),
        cleared=intrinsics.atomic_load(&m.totals.cleared),
        queued=u64(intrinsics.atomic_load(&m.queued)/2),
        missed=intrinsics.atomic_load(&m.totals.missed),
    }
}

begin :: proc(m: ^Mixer) {
    m.staging.pending = {}
}

stage :: proc(m: ^Mixer, samples: []f32, channels: u32, focused: bool) -> u32 {
    dst := m.staging.samples[:] if focused else nil
    return append_chunk(&m.staging.pending, dst, samples, channels)
}

@(private)
spans :: proc(b: ^Block) -> Frames {
    start, n := b.pending.start, b.pending.count
    first := min(n,CAPACITY-start)
    return {b.samples[start:start+first],b.samples[:n-first]}
}

@(private)
available :: proc(m: ^Mixer) -> Frames {
    n := intrinsics.atomic_load(&m.queued)
    first := min(n,CAPACITY-m.read_at)
    return {m.samples[m.read_at:m.read_at+first],m.samples[:n-first]}
}

@(private)
consume :: proc(m: ^Mixer, n: int) {
    assert(n >= 0 && n%2 == 0 && n <= intrinsics.atomic_load(&m.queued))
    m.read_at = (m.read_at+n)%CAPACITY
    intrinsics.atomic_add(&m.queued,-n)
}

publish :: proc(m: ^Mixer) {
    n := m.staging.pending.count
    if n == 0 { return }
    // Only eviction moves the consumer cursor. Ordinary publication can
    // proceed while the callback owns the read side.
    if intrinsics.atomic_load(&m.queued)+n > CAPACITY {
        sync.mutex_lock(&m.mutex)
        overflow := max(0,intrinsics.atomic_load(&m.queued)+n-CAPACITY)
        consume(m,overflow)
        intrinsics.atomic_add(&m.totals.dropped,u64(overflow/2))
        sync.mutex_unlock(&m.mutex)
    }
    src := spans(&m.staging)
    for part in ([2][]f32{src.head,src.tail}) {
        first := copy(m.samples[m.write_at:],part)
        copy(m.samples[:],part[first:])
        m.write_at = (m.write_at+len(part))%CAPACITY
    }
    intrinsics.atomic_add(&m.queued,n)
    intrinsics.atomic_add(&m.totals.published,u64(n/2))
    begin(m)
}

clear_queue :: proc(m: ^Mixer) {
    sync.mutex_lock(&m.mutex)
    defer sync.mutex_unlock(&m.mutex)
    n := intrinsics.atomic_load(&m.queued)
    intrinsics.atomic_add(&m.totals.cleared,u64(n/2))
    consume(m,n)
}

ready :: proc(m: ^Mixer) -> bool {
    return intrinsics.atomic_load(&m.queued) != 0 || (m.chip.latest!=nil && len(m.chip.latest.steps)>0)
}

// Offline consumers can wait for publication. Never split a stereo pair.
drain :: proc(m: ^Mixer, dst: []f32) -> int {
    sync.mutex_lock(&m.mutex)
    defer sync.mutex_unlock(&m.mutex)
    src := available(m)
    out := dst[:len(dst)&~1]
    n := copy(out,src.head)
    n += copy(out[n:],src.tail)
    consume(m,n)
    return n
}

// Contention produces silence without advancing the reader or dropping PCM.
pull :: proc(m: ^Mixer, r: ^Reader, out: []f32, input_ns:i64=0) {
    mem.zero_slice(out)
    // The patch is independent of the legacy producer queue, even on contention.
    start:=input_ns if input_ns!=0 else time.tick_now()._nsec-i64(len(out)/2)*1_000_000_000/RATE
    defer room_mix(m,out)
    defer patch.render_at(&m.chip,out,start)
    if m.chip.active!=nil && len(m.chip.active.steps)>0 && intrinsics.atomic_load(&m.queued)==0 { return }
    if !sync.mutex_try_lock(&m.mutex) {
        intrinsics.atomic_add(&m.totals.missed,u64(len(out)/2))
        return
    }
    defer sync.mutex_unlock(&m.mutex)
    priming := min(int(r.priming),len(out)/2)
    n := read(r,available(m),out)
    consume(m,n)
    if r.rate == RATE && r.channels == 2 {
        intrinsics.atomic_add(&m.totals.requested,u64(len(out)/2))
        intrinsics.atomic_add(&m.totals.priming,u64(priming))
        intrinsics.atomic_add(&m.totals.dry,u64((len(out)-n)/2-priming))
    }
}

// SDL may pull a complete callback just before the next tick arrives.
// Cover the current and following device pull and leave space for the next write.
device_due :: proc(m:^Mixer, period:int) -> i32 {
    burst:=intrinsics.atomic_load(&m.device_frames)
    if burst<=0 || period<=0 { return -1 }
    target:=min(2*period+2*burst,max(period,CAPACITY/2-period))
    // Snapshot the deficit once so slow rendering cannot create an endless catch-up loop.
    missing := max(0,target-intrinsics.atomic_load(&m.queued)/2)
    return i32((missing+period-1)/period)
}
