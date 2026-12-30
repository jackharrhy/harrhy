package workers

import "base:intrinsics"
import "core:sync"
import "core:thread"

@(private)
state: struct {
    lock: sync.Mutex,
    pool: thread.Pool,
    owners, lanes: int,
}

acquire :: proc(available: int) {
    sync.guard(&state.lock)
    state.owners += 1
    if state.owners != 1 { return }
    state.lanes = max(1,available)
    if state.lanes > 1 {
        thread.pool_init(&state.pool,context.allocator,state.lanes-1)
        thread.pool_start(&state.pool)
    }
}

release :: proc() {
    sync.guard(&state.lock)
    state.owners -= 1
    if state.owners == 0 && state.lanes > 1 {
        thread.pool_join(&state.pool)
        thread.pool_destroy(&state.pool)
        state.pool = {}
        state.lanes = 0
    }
}

Work :: #type proc(data: rawptr, index,lane: int)
Work_Batch :: struct {
    done: sync.Wait_Group,
    next,count: int,
    data: rawptr,
    run: Work,
}

drain_work :: proc(task: thread.Task) {
    b := cast(^Work_Batch)task.data
    defer sync.wait_group_done(&b.done)
    for {
        i := intrinsics.atomic_add(&b.next,1)
        if i >= b.count { break }
        b.run(b.data,i,task.user_index)
    }
}

// Only callers submit. A worker never waits on another worker.
parallel_for :: proc(count: int, data: rawptr, run: Work) {
    lanes := min(count,state.lanes)
    if lanes <= 1 {
        for i in 0..<count { run(data,i,0) }
        return
    }
    b := Work_Batch{count=count,data=data,run=run}
    sync.wait_group_add(&b.done,lanes)
    for {
        if _,ok := thread.pool_pop_done(&state.pool); !ok { break }
    }
    for lane in 1..<lanes {
        thread.pool_add_task(&state.pool,context.allocator,drain_work,rawptr(&b),lane)
    }
    drain_work({data=&b})
    sync.wait_group_wait(&b.done)
}

lanes :: proc() -> int { return state.lanes }
