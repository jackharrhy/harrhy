package device_audio

import "base:intrinsics"

// One writer and one reader. Never wait on a socket or allocate from the
// sound callback. Drop excess audio instead of stretching the play clock.
Room_Queue :: struct {
    enabled:bool,
    read,write,queued:int,
    written,consumed,discard:u64,
    samples:[960*2*8]i16le,
}

// Called only by the producer. The reader owns the read index.
room_flush :: proc(q:^Room_Queue) {
    intrinsics.atomic_store(&q.discard,q.written)
}

room_write :: proc(q:^Room_Queue,src:[]$T) {
    if !intrinsics.atomic_load(&q.enabled) || len(src)>len(q.samples)-intrinsics.atomic_load(&q.queued) {return}
    for v in src {
        when T==f32 {q.samples[q.write]=i16le(clamp(v,-1,1)*32767)}
        else {q.samples[q.write]=v}
        q.write=(q.write+1)%len(q.samples)
    }
    q.written+=u64(len(src))
    intrinsics.atomic_add(&q.queued,len(src))
}

room_read :: proc(q:^Room_Queue,dst:[]$T)->bool {
    when T==f32 {if !intrinsics.atomic_load(&q.enabled) {return false}}
    if cut:=intrinsics.atomic_load(&q.discard);cut>q.consumed {
        n:=int(cut-q.consumed)
        q.read=(q.read+n)%len(q.samples)
        q.consumed=cut
        intrinsics.atomic_sub(&q.queued,n)
    }
    if intrinsics.atomic_load(&q.queued)<len(dst) {return false}
    for &v in dst {
        when T==f32 {v=f32(q.samples[q.read])/32768}
        else {v=q.samples[q.read]}
        q.read=(q.read+1)%len(q.samples)
    }
    q.consumed+=u64(len(dst))
    intrinsics.atomic_sub(&q.queued,len(dst))
    return true
}

room_mix :: proc(m:^Mixer, out:[]f32) {
    room_write(&m.broadcast,out)
    // A late packet must not route the local tap back into the selected feed.
    if intrinsics.atomic_load(&m.reception.enabled) && !room_read(&m.reception,out) {
        for &v in out {v=0}
    }
}
