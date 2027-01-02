package wasmtime

import "core:sync"
import "core:time"
import a "../../assets"

Modules :: struct {
	lock: sync.Mutex,
	engine: rawptr,
	compiled: map[a.Digest]rawptr,
	compile_time: time.Duration,
	loads: int,
}

module_count :: proc(m: ^Modules) -> int {
	sync.guard(&m.lock)
	return len(m.compiled)
}

module_loads :: proc(m: ^Modules) -> int {
	sync.guard(&m.lock)
	return m.loads
}

clear_modules :: proc(m: ^Modules) {
	sync.guard(&m.lock)
    for _, module in m.compiled { cj_wt_drop(module) }
    delete(m.compiled)
    if m.engine!=nil {cj_wt_destroy(m.engine)}
    m.engine=nil
    m.compiled=nil
    m.compile_time=0
    m.loads=0
}
