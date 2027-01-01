package dmgapu

import s "../../../sdk/odin/signal"
import r "../../../tools/song/furnace/receiver"

when ODIN_OS==.Freestanding {foreign import chip "support.o"} else when ODIN_OS==.Windows {foreign import chip "system:dmgapu.lib"} else {foreign import chip "system:dmgapu"}
@(default_calling_convention="c")
foreign chip {
    dmgapu_bytes :: proc()->u32 ---
    dmgapu_reset :: proc(p:rawptr,sn,ay,ym,dmg:u32) ---
    dmgapu_write :: proc(p:rawptr,cmd,addr,value:u32) ---
    dmgapu_sample :: proc(p:rawptr,port:u32,out:^s.Stereo) ---
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(r.State)+int(dmgapu_bytes()),inputs=1,outputs=1,configure=r.configure,block=block}
}

block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    r.render(f,planes,n,2,dmgapu_reset,dmgapu_write,dmgapu_sample)
}
