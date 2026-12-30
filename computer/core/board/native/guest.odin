package native

import "base:runtime"
import fw "../firmware_runtime"

@(export)
fb_guest_decode :: proc "c"(mem: []byte, at: int, desc: ^fw.Descriptor, error: []byte) -> int {
    context = runtime.default_context()
    d, why := fw.decode(mem,at)
    desc^ = d
    return copy(error, transmute([]byte)why)
}
@(export)
fb_guest_clear :: proc "c"(mem: []byte, desc: ^fw.Descriptor) {
    context = runtime.default_context()
    fw.clear_rings(mem,desc^)
}
@(export)
fb_guest_rx :: proc "c"(mem: []byte, desc: ^fw.Descriptor, count, used: ^u32) -> bool {
    context = runtime.default_context()
    return fw.rx_status(mem,desc^,count,used)
}
@(export)
fb_guest_tick :: proc "c"(cycle: ^fw.Cycle, frame: u32, ceiling: u64, provider: rawptr, invoke: fw.Invoke) {
    context = runtime.default_context()
    fw.tick(cycle,frame,ceiling,provider,invoke)
}
@(export)
fb_guest_cool :: proc "c"(cycle: ^fw.Cycle) {
    context = runtime.default_context()
    fw.cool(cycle)
}

@(export)
fb_guest_warm :: proc "c"(cycle: ^fw.Cycle) {
    context = runtime.default_context()
    fw.warm(cycle,max(1,cycle.rate))
}
