package main

import m "../../shared/relay"

// A receiver never needs older pipe data than the unacknowledged window.
// Keep the bytes until new transmissions overwrite their slots. Partial
// pages are terminal, including an empty page after an exact multiple.
Window :: struct {
    pages:[m.PAGES_IN_FLIGHT][m.PAGE]byte,
    sizes:[m.PAGES_IN_FLIGHT]int,
    head:u64,
    ended:bool,
}

can_resume :: proc(w:^Window,block:u32le) -> bool {
    position:=u64(block)
    if position==w.head {return !w.ended}
    return position<w.head && w.head-position<=m.PAGES_IN_FLIGHT
}

retain_page :: proc(w:^Window,data:[]byte) {
    slot:=w.head%m.PAGES_IN_FLIGHT
    w.sizes[slot]=copy(w.pages[slot][:],data)
    w.ended=len(data)<m.PAGE
    w.head+=1
}

recall :: proc(w:^Window,block:u32le,buffer:[]byte) -> int {
    if !can_resume(w,block) || u64(block)==w.head {return -1}
    slot:=u64(block)%m.PAGES_IN_FLIGHT
    return copy(buffer,w.pages[slot][:w.sizes[slot]])
}
