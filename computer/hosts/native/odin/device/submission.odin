package device

import w "vendor:wgpu"

// Keep at most two frames in flight. The submission fence belongs to the
// device queue, so a guest never receives a driver token or callback pointer.
when !STANDARD_WEBGPU {
    Queue :: struct {previous, last: w.SubmissionIndex}

    submit_frame :: proc(d: ^Device, q: ^Queue, cmd: w.CommandBuffer) {
        q.previous,q.last = q.last,w.QueueSubmitForIndex(d.queue,{cmd})
    }

    previous_frame :: proc(d: ^Device, q: ^Queue) {
        if q.previous!=0 { _ = w.DevicePoll(d.handle,true,&q.previous) }
    }

    drain :: proc(d: ^Device, q: ^Queue) {
        poll(d,true)
        q^ = {}
    }
} else {
    // The standard WebGPU interface signals completion asynchronously.
    // Never move a callback target or reuse its slot until it has fired.
    Queue :: struct {
        replies: [2]Reply,
        pending: [2]bool,
        next: int,
    }

    previous_frame :: proc(d: ^Device, q: ^Queue) {
        if !q.pending[q.next] { return }
        r := &q.replies[q.next]
        wait(d,r)
        if r.error!=.NoError { record_fault(d.fault,string(r.text[:r.count])) }
        q.pending[q.next] = false
    }

    submit_frame :: proc(d: ^Device, q: ^Queue, cmd: w.CommandBuffer) {
        previous_frame(d,q)
        r := &q.replies[q.next]
        r^ = {}
        w.QueueSubmit(d.queue,{cmd})
        _ = w.QueueOnSubmittedWorkDone(d.queue,{mode=.AllowProcessEvents,callback=fence_done,userdata1=r})
        q.pending[q.next] = true
        q.next = 1 - q.next
    }

    drain :: proc(d: ^Device, q: ^Queue) {
        poll(d,true)
        for _ in q.replies {
            previous_frame(d,q)
            q.next = 1 - q.next
        }
    }
}
