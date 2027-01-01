package sn76489

import s "../../../sdk/odin/signal"
import r "../../../tools/song/furnace/receiver"

when ODIN_OS==.Freestanding {foreign import chip "support.o"} else when ODIN_OS==.Windows {foreign import chip "system:sn76489.lib"} else {foreign import chip "system:sn76489"}
@(default_calling_convention="c")
foreign chip {
    sn76489_bytes :: proc()->u32 ---
    sn76489_reset :: proc(p:rawptr,sn,ay,ym,dmg:u32) ---
    sn76489_write :: proc(p:rawptr,cmd,addr,value:u32) ---
    sn76489_sample :: proc(p:rawptr,port:u32,out:^s.Stereo) ---
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(r.State)+int(sn76489_bytes()),inputs=1,outputs=1,configure=r.configure,block=block}
}

block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    r.render(f,planes,n,0,sn76489_reset,sn76489_write,sn76489_sample)
}
