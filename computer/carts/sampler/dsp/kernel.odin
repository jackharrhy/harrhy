package sampler_dsp
import s "../../../sdk/odin/signal"

State :: struct {slot:int, level:u32}
kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State),inputs=2,outputs=2,configure=configure,block=block}
}
configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    v.slot=s.bank_address(w)
    v.level=min(100,w[1]>>16&255) if w[0]&256!=0 else 0
    return false
}
// Compile a slot into the same vector as the upstream branches. The bank
// resolves zones once per trigger and mixes voices in tracker order.
block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    v:=cast(^State)f.state
    // Clear the return even if our provider disappears on this publication.
    for &x in planes[3*s.QUANTUM:3*s.QUANTUM+n] {x={}}
    mapping:=cast(^s.Register_Bank)planes
    prior:=cast(^s.Register_Bank)&planes[s.QUANTUM]
    dst:=cast(^s.Register_Bank)&planes[2*s.QUANTUM]
    if prior[0]==s.BANK_MAGIC {dst^=prior^}
    else {dst^={};dst[0]=s.BANK_MAGIC}
    if v.slot<=s.BANK_SLOTS {
        source:=mapping[1]&255 if mapping[0]==s.MAP_MAGIC else 0
        dst[v.slot]=source | v.level<<8
    }
}
