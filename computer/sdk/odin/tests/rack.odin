package tests

import "core:testing"
import "computer:rack"

@(test)
rack_views :: proc(t: ^testing.T) {
    full: [16+rack.WIRE+rack.RECORD]u8
    copy(full[:],"FBRK")
    full[4],full[8],full[10],full[12] = 1,1,1,2
    full[16],full[20] = 1,1
    copy(full[24:],"host.pocket")
    item := full[16+rack.WIRE:]
    item[12],item[16],item[20] = 2,6,2
    copy(item[32:],"module")
    copy(item[352:],"fetch")
    v,ok := rack.open(full[:],.Catalog)
    testing.expect(t, ok && v.count == 1 && v.wires == 1 && v.plugged == 2)
    e,w := rack.entry(v,0),rack.wire(v,0)
    testing.expect(t, e.id == "module" && e.hint == "fetch" && e.state == .Missing)
    testing.expect(t, e.required &~ e.plugged == 4 && w.bit == 1 && w.id == "host.pocket")

    // FBUP puts the selected entry before the wire table.
    one: [len(full)]u8
    copy(one[:],"FBUP")
    one[4],one[8],one[12] = 1,1,2
    copy(one[16:],item)
    copy(one[16+rack.RECORD:],full[16:16+rack.WIRE])
    sel,valid := rack.open(one[:],.Selection)
    testing.expect(t, valid && rack.entry(sel,0) == e && rack.wire(sel,0) == w)
    one[16+32] = 'M'
    testing.expect(t, rack.entry(sel,0).id == "Module" && e.id == "module")
    for i in 0..<len(full) {
        _,a := rack.open(full[:i],.Catalog)
        _,b := rack.open(one[:i],.Selection)
        testing.expect(t,!a && !b)
    }
    full[16], one[11] = 32,255
    _,a := rack.open(full[:],.Catalog)
    _,b := rack.open(one[:],.Selection)
    testing.expect(t,!a && !b)
    testing.expect_value(t, rack.popcount(0x80000003), 3)
}
