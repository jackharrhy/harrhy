package session

import "core:testing"

@(test)
socket_requires_current_local_lease :: proc(t: ^testing.T) {
    slots := []Slot{{state=LIVE, handle=0x10001, epoch=9}}
    bind := Request{op=11, handle=slots[0].handle, args={9, 2, 0}}
    testing.expect(t, control(&slots, bind).effect == .Socket)
    slots[0].epoch += 1
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    bind.args[0] = slots[0].epoch
    slots[0].handle += 1 << 16
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    bind.handle = slots[0].handle
    slots[0].secret = true
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    slots[0].secret = false
    slots[0].flags = 1 << 8
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    slots[0].flags = 0
    slots[0].state = DORMANT
    testing.expect(t, control(&slots, bind).effect == .Ignore)
}
