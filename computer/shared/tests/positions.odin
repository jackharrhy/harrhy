package tests

import "core:testing"
import "core:encoding/endian"
import n "../../core/network"

@(test)
committed_listener :: proc(t: ^testing.T) {
    bytes: [92]byte
    bytes[0], bytes[20], bytes[32], bytes[40] = 17, 6, 1, 1
    endian.unchecked_put_u32le(bytes[56:],transmute(u32)f32(3.75))
    for size in 0..<80 {
        _, valid := n.world_frame(bytes[:size])
        testing.expect(t,!valid)
    }
    frame, valid := n.world_frame(bytes[:])
    testing.expect(t,valid && frame.tick == 17 && frame.revision == 6 && len(frame.entities) == 80)
    p,ok := n.listener_origin(frame,0,1)
    testing.expect(t,ok && p.x == 3.75)
    _,ok = n.listener_origin(frame,0,2)
    testing.expect(t,!ok)
    bytes[40] = 2
    _,ok = n.listener_origin(frame,0,1)
    testing.expect(t,!ok)
    bytes[40] = 1
    endian.unchecked_put_u32le(bytes[60:],0x7fc00000)
    _,ok = n.listener_origin(frame,0,1)
    testing.expect(t,!ok)
}
