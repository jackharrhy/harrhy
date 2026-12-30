// A bake or editor owns a pool. The compiler publishes only after all
// spans finish. Nested shading runs inline on the worker that owns a face.
package author

import "base:intrinsics"
import "base:runtime"
import "core:os"
import "core:sync"
import "core:thread"
import "../world"

Workers :: struct {
	pool: thread.Pool,
	width: int,
	active: bool,
}

@(private)
Batch :: struct {
	user: rawptr,
	run: world.Span,
	count, grain, next: int,
	wait: sync.Wait_Group,
}

dispatcher :: proc(w: ^Workers, width := 0) -> world.Dispatch {
	if w.width == 0 {
		w.width = width if width > 0 else max(1,os.get_processor_core_count())
	}
	return {w,distribute}
}

stop :: proc(w: ^Workers) {
	if w.pool.allocator.procedure != nil {
		thread.pool_join(&w.pool)
		thread.pool_destroy(&w.pool)
	}
	w^ = {}
}

@(private)
drain :: proc(b: ^Batch) {
	for {
		first := intrinsics.atomic_add(&b.next,b.grain)
		if first >= b.count { break }
		b.run(b.user,first,min(b.count,first+b.grain))
	}
}

@(private)
worker :: proc(task: thread.Task) {
	b := cast(^Batch)task.data
	drain(b)
	sync.wait_group_done(&b.wait)
}

@(private)
distribute :: proc(owner, user: rawptr, count, grain: int, run: world.Span) {
	w := cast(^Workers)owner
	if count <= grain || w.active || w.width == 1 { run(user,0,count); return }
	w.active = true
	defer { w.active = false }
	heap := runtime.default_context().allocator
	if w.pool.allocator.procedure == nil {
		thread.pool_init(&w.pool,heap,w.width-1)
		thread.pool_start(&w.pool)
	}
	for _ in thread.pool_pop_done(&w.pool) {}
	b := Batch{user=user,run=run,count=count,grain=grain}
	n := min(w.width-1,(count-1)/grain)
	sync.wait_group_add(&b.wait,n)
	for _ in 0..<n { thread.pool_add_task(&w.pool,heap,worker,rawptr(&b)) }
	drain(&b)
	sync.wait_group_wait(&b.wait)
}
