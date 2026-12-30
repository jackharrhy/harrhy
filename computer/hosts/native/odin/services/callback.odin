package services

import "base:runtime"
import w "../../../../core/wasm"

@(export)
direct_service :: proc "c"(host: rawptr, op: u32, req: [^]byte, n: u32, data: [^]byte, cap: u32) -> i32 {
    context = runtime.default_context()
    return w.service((^w.Session)(host),op,req[:n],data[:cap])
}
