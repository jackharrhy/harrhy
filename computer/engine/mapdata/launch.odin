// Both session hosts produce the same little-endian launch record. The mode
// borrows the packet until the cartridge copies it into its 32-byte mode slot.
package mapdata

import le "core:encoding/endian"

Options :: struct {
    mode: string,
    seed, marker, players, viewer: u32,
    has_seed, hosted: bool,
}

DEFAULT_OPTIONS :: Options{players=1,viewer=1}
Launch :: [56]byte

encode_launch :: proc(o: Options) -> Launch {
    if o.viewer==0 || o.viewer>o.players || len(o.mode)>=32 { return {} }
    p: Launch
    copy(p[:],"CJL1")
    le.put_u32(p[4:],.Little,o.players)
    le.put_u32(p[8:],.Little,o.viewer)
    le.put_u32(p[12:],.Little,o.seed)
    le.put_u32(p[16:],.Little,o.marker)
    p[20],p[21],p[22]=u8(o.hosted),u8(o.has_seed),u8(len(o.mode))
    copy(p[24:],o.mode)
    return p
}

session_launch :: proc(players,viewer,seed,marker:u32,hosted:bool) -> Launch {
    return encode_launch({players=players,viewer=viewer,seed=seed,marker=marker,hosted=hosted,has_seed=true})
}

decode_launch :: proc(p:[]byte) -> (Options,bool) {
    if len(p)==0 { return DEFAULT_OPTIONS,true }
    if len(p)!=len(Launch) || string(p[:4])!="CJL1" ||
       p[20]>1 || p[21]>1 || p[22]>=32 || p[23]!=0 { return {},false }
    o:=Options{
        players=le.unchecked_get_u32le(p[4:]),
        viewer=le.unchecked_get_u32le(p[8:]),
        seed=le.unchecked_get_u32le(p[12:]),
        marker=le.unchecked_get_u32le(p[16:]),
        hosted=p[20]!=0,has_seed=p[21]!=0,
        mode=string(p[24:24+int(p[22])]),
    }
    for b in p[24:24+int(p[22])] { if b==0 { return {},false } }
    return o,o.viewer>0 && o.viewer<=o.players
}
