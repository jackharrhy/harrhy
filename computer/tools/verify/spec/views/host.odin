package views

import le "core:encoding/endian"
import r "../../../../shared/resource"
import desk "../../../../shared/session"
import "../../../../sdk/odin/pins"

Host :: struct {
    graph: desk.Graph,
    slots: [3]desk.Slot,
    ada: r.Handle,
}

request :: proc(h: ^Host, cmd, expected: string, revision := max(u64)) {
    g := &h.graph
    buf: [128]byte
    le.put_u64(buf[:], .Little, g.revision if revision == max(u64) else revision)
    copy(buf[8:], cmd)
    desk.graph_request(g, h.slots[:], buf[:8+len(cmd)], false)
    assert(string(g.reply[:]) == expected)
    desk.publish_graph(g, h.slots[:])
}

attach :: proc(h: ^Host, scope: r.Scope) -> r.Handle {
    ns := &h.graph.ns
    source, opened := r.open(ns, 0, "/proc/0/routes", {.Read, .Observe, .Delegate})
    assert(opened == .Ok)
    grant, bound := r.bind(ns, source, scope, "/mnt/parent/song", {.Read, .Observe})
    assert(bound == .Ok)
    return grant
}

// Both hosts run this schedule between guest ticks. Only the graph owner
// can name the other panes or write the receiver's input.
advance :: proc(h: ^Host, tick: u32) {
    first :: "connect /proc/0/out/out /proc/2/in/in"
    switch tick {
    case 0:
        for &slot, i in h.slots {
            slot = {name="stitch", inputs="audio:in", pins=pins.AUDIO_OUT, offer=r.LOCAL, state=desk.LIVE, epoch=u32(i+1)}
        }
        desk.publish_graph(&h.graph, h.slots[:])
        request(h, first, "Ok")
        h.ada = attach(h, 2)
        request(h, "cat /proc/1/routes", "inputs 0 outputs 0")
    case 1:
        previous := h.graph.revision
        request(h, "connect /proc/1/out/out /proc/2/in/in", "Ok")
        request(h, first, "Stale", previous)
        request(h, "cat /proc/0/routes", "inputs 0 outputs 0")
    case 2:
        attach(h, 3)
    case 3:
        request(h, "connect /proc/2/out/out /proc/1/in/in", "Conflict")
        request(h, "cat /proc/1/routes", "inputs 0 outputs 1")
        assert(len(h.graph.links) == 1 && h.graph.links[0].src_port == 1 && h.graph.links[0].dst_port == 2)
        request(h, first, "Ok")
    case 5:
        assert(r.revoke(&h.graph.ns, h.ada))
    case 8:
        request(h, "cat /proc/0/routes", "inputs 0 outputs 1")
        desk.destroy_graph(&h.graph)
    }
}
