// Readback buffers can outlive the pane that issued them. Only opaque
// request IDs and completed bytes cross back to the session.
package presenter

import "base:runtime"
import d "../device"

Return :: struct {
    id: u64,
    ticket: ^d.Download,
}

Returns :: struct {
    next: u64,
    waiting: [dynamic]Return,
    ready: [dynamic]Return,
    posters: int,
}

enqueue :: proc(h: ^Host, t: ^d.Download) -> u64 {
    if t == nil { return 0 }
    r := &h.returns
    r.next += 1
    if t.poster { r.posters += 1 }
    append(&r.waiting,Return{r.next,t})
    return r.next
}

collect :: proc(h: ^Host, drain: bool) {
    r := &h.returns
    for i := len(r.waiting)-1; i >= 0; i -= 1 {
        v := r.waiting[i]
        if !d.completed(&h.screen.gpu,v.ticket,drain) { continue }
        append(&r.ready,v)
        unordered_remove(&r.waiting,i)
    }
}

close_returns :: proc(h: ^Host) {
    r := &h.returns
    for queue in ([2][dynamic]Return{r.waiting,r.ready}) {
        for v in queue { d.release_download(&h.screen.gpu,v.ticket) }
        delete(queue)
    }
}

@(export)
fb_gpu_next :: proc "c"(h: ^Host) -> u64 {
    context = runtime.default_context()
    q := h.returns.ready
    return q[len(q)-1].id if len(q) > 0 else 0
}

@(export)
fb_gpu_take :: proc "c"(h: ^Host, id: u64, dst: []byte) -> bool {
    context = runtime.default_context()
    if id == 0 || fb_gpu_next(h) != id { return false }
    v := pop(&h.returns.ready)
    defer d.release_download(&h.screen.gpu,v.ticket)
    if v.ticket.poster { h.returns.posters -= 1 }
    return d.download_bytes(v.ticket,dst)
}

@(export)
fb_gpu_saving :: proc "c"(h: ^Host) -> bool {
    context = runtime.default_context()
    return h.returns.posters > 0
}
