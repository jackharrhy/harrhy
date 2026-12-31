package chip

import "base:intrinsics"
import s "../../sdk/odin/signal"

// The control thread publishes the latest clock estimate. Only the
// audio producer advances the sample cursor, including split MIDI blocks.
align :: proc(c:^Chip,origin_us:i64) {
    intrinsics.atomic_store(&c.origin_us,origin_us)
}

present :: proc(c:^Chip,playout_us:i64) {
    origin:=intrinsics.atomic_load(&c.origin_us)
    if origin==0 {c.synced=false;return}
    target:=max(i64(0),(playout_us-origin)*s.RATE/1_000_000)
    error:=target-c.room_frame
    // A producer stall can leave us behind even before the first audible
    // block. Skip missed time beyond four vectors. Allow more jitter in the
    // opposite direction so a refill burst won't replay a recent attack.
    if !c.synced || error>4*QUANTUM || error< -s.RATE/20 {
        c.room_frame=target
    } else {
        c.room_frame+=clamp(error/16,-2,2)
    }
    c.synced=true
}
