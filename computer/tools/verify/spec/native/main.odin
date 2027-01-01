package main

import "core:fmt"
import le "core:encoding/endian"
import "../../../../shared/session"
import "../../../../sdk/odin/canvas"

foreign import cart "../../../../target/conformance/probe.a"
@(default_calling_convention="c")
foreign cart {
    fe_cart_init :: proc(rawptr) -> i32 ---
    fe_cart_destroy :: proc() ---
    probe_select :: proc(u32) -> i32 ---
    probe_expected :: proc() -> cstring ---
    probe_tick :: proc(u32, u32) -> i32 ---
    probe_tx :: proc() -> [^]byte ---
}

main :: proc() {
    desks: [3]session.Graph
    slots: [2]session.Slot
    for &s, i in slots {
        s = {name="stitch", state=session.LIVE, epoch=u32(i+1)}
    }
    for &g, i in desks {
        session.publish_graph(&g, slots[:] if i == 0 else nil)
    }
    defer for &g in desks { session.destroy_graph(&g) }
    assert(fe_cart_init(nil) == 0)
    defer fe_cart_destroy()
    for i := u32(0); ; i += 1 {
        actor := probe_select(i)
        if actor < 0 { break }
        g := &desks[actor]
        panes := slots[:] if actor == 0 else nil
        if actor != 0 && session.receive_files(g, session.child_files(&desks[0], u32(actor))) {
            session.publish_graph(g, panes)
        }
        n := probe_tick(u32(g.revision), u32(g.revision >> 32))
        assert(n >= 28)
        b := probe_tx()[:n]
        assert(le.unchecked_get_u32le(b) == 19 && le.unchecked_get_u32le(b[8:]) == canvas.RESOURCE_REQUEST)
        length := le.unchecked_get_u32le(b[16:])
        assert(le.unchecked_get_u32le(b[4:]) == length+12)
        request := b[20:][:length]
        session.graph_request(g, panes, request, false)
        fmt.printf("%d\t%s\t%s\t%s\n", actor, string(request[8:]), string(probe_expected()), string(g.reply[:]))
        session.publish_graph(g, panes)
    }
}
