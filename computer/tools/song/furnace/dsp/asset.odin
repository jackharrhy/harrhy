package chips

import vgm "../stream"

prepare :: proc(state:rawptr,data:[]byte)->bool {
    v:=cast(^State)state
    if !vgm.open(&v.performance,data) {return false}
    v.rack=rawptr(uintptr(state)+size_of(State))
    rewind(v)
    return true
}
release :: proc(state:rawptr) {}
