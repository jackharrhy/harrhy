package simulation

import "engine:history"

record_change :: proc(h: ^history.History, old, next: []u8, before, after: u32) {
    a, b, c := difference(old,next)
    history.store_change(h,old,next,before,after,a,b,c)
}
