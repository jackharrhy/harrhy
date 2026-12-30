package linked

import _ "../services"
import w "../../../../core/wasm"
import program "direct:cart"
import fe "computer:posix"

foreign import sdk "footbag.o"
foreign sdk {
    linked_cart_destroy :: proc "c"() ---
    linked_cart_tick :: proc "c"(host: rawptr, rx: [^]byte, size: u32, tx: [^]byte, cap: u32) -> i32 ---
}

initialize :: proc "c"(host: rawptr) -> i32 {
    return i32(program.fe_cart_init(fe.Host(host)))
}

executor :: proc() -> w.Linked {
    return {init=initialize,tick=linked_cart_tick,destroy=linked_cart_destroy}
}
