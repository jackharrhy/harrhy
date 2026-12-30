package host

import "base:runtime"
import "workers"

parallel_for :: workers.parallel_for

@(export)
fb_workers_acquire :: proc "c"(available: int) {
    context = runtime.default_context()
    workers.acquire(available)
}

@(export)
fb_workers_release :: proc "c"() {
    context = runtime.default_context()
    workers.release()
}

Foreign_Work :: struct {
    run: proc "c"(rawptr,int,int),
    data: rawptr,
}

@(export)
fb_workers_run :: proc "c"(count: int, data: rawptr, run: proc "c"(rawptr,int,int)) {
    context = runtime.default_context()
    f := Foreign_Work{run,data}
    parallel_for(count,&f,proc(ptr: rawptr,i,lane: int) {
        job := cast(^Foreign_Work)ptr
        job.run(job.data,i,lane)
    })
}
