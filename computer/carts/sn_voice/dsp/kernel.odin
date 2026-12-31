package sn_voice

import s "../../../sdk/odin/signal"
import v "../../../sdk/odin/voicing"

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(v.State),inputs=1,outputs=1,configure=v.configure,block=block}
}

block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    v.render(f,planes,n,1,3579545)
}
