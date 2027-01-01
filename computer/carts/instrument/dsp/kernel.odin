package instrument_dsp
import s "../../../sdk/odin/signal"

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(u32),outputs=1,configure=configure,block=block}
}
configure :: proc(f:^s.Frame,w:s.Words)->bool {
    slot:=s.bank_address(w)
    (cast(^u32)f.state)^=u32(slot) if slot<=s.BANK_SLOTS && w[0]&256!=0 else 0
    return false
}
block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    dst:=cast(^s.Register_Bank)planes
    dst^={}
    dst[0],dst[1]=s.MAP_MAGIC,(cast(^u32)f.state)^
}
