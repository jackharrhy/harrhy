#+build !freestanding
package controls

import "core:testing"
import n "../../../core/network"

@(test)
room_clock_filters_wait_and_recovers :: proc(t:^testing.T) {
    c:Room_Clock
    reply:=n.Message{kind=.Read,action=n.JOURNAL,revision=n.TIME_SAMPLE,sequence=100_000,subject=14_000}
    observe(&c,1_085_000,1_101_000,reply)
    testing.expect_value(t,c.origin_us,1_000_000)
    reply.sequence+=100_000
    observe(&c,1_185_000,1_235_000,reply)
    testing.expect_value(t,c.origin_us,1_000_000)
    reply.sequence+=4_000_000
    observe(&c,5_205_000,5_223_000,reply)
    testing.expect_value(t,c.origin_us,1_021_000)
    reply.revision=0
    observe(&c,5_305_000,5_320_000,reply)
    testing.expect_value(t,c.samples,2+1)
}
