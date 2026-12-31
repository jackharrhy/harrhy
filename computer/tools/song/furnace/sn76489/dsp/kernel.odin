package sn76489

import s "../../../../../sdk/odin/signal"
import r "../../receiver"

foreign import chip "support.o"
@(default_calling_convention="c")
foreign chip {
    rack_bytes :: proc()->u32 ---
    rack_reset :: proc(p:rawptr,sn,ay,ym,dmg:u32) ---
    rack_write :: proc(p:rawptr,cmd,addr,value:u32) ---
    rack_sample :: proc(p:rawptr,port:u32,out:^s.Stereo) ---
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(r.State)+int(rack_bytes()),inputs=1,outputs=1,configure=r.configure,block=block}
}

block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    r.render(f,planes,n,0,rack_reset,rack_write,rack_sample)
}
