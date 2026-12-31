package chip

import "base:intrinsics"
import s "../../sdk/odin/signal"

// Two stereo samples per register. Packet memory may only be word aligned.
// Sanitize every consumed lane at the guest boundary, including odd tails.
Pair :: #simd [4]f32
Bits :: #simd [4]u32

load_pair :: #force_inline proc(p:^s.Stereo)->Pair {
    return intrinsics.unaligned_load(cast(^Pair)p)
}

store_pair :: #force_inline proc(p:^s.Stereo,y:Pair) {
    intrinsics.unaligned_store(cast(^Pair)p,y)
}

route :: proc(src,dst,mix:[]s.Stereo,use:Output_Use,poly,sink:bool,sounding:^bool,gain:s.Stereo) {
    offset:=QUANTUM if poly else 0
    i:=0
    when ODIN_ARCH!=.wasm32 {
        peak:=Pair{}
        for ;i+1<len(src);i+=2 {
            x:=load_pair(&src[i])
            exponent:=(transmute(Bits)x) & Bits{0x7f800000,0x7f800000,0x7f800000,0x7f800000}
            valid:=intrinsics.simd_lanes_ne(exponent,Bits{0x7f800000,0x7f800000,0x7f800000,0x7f800000})
            y:=intrinsics.simd_select(valid,x,Pair{})
            if use.lane {store_pair(&dst[offset+i],y)}
            if use.sum {store_pair(&dst[i],load_pair(&dst[i])+y)}
            if sink {
                store_pair(&mix[i],load_pair(&mix[i])+y*Pair{gain.x,gain.y,gain.x,gain.y})
                peak=intrinsics.simd_max(peak,intrinsics.simd_abs(y))
            }
        }
        if sink && sounding!=nil && intrinsics.simd_reduce_max(peak)>0.000001 {sounding^=true}
    }
    for ;i<len(src);i+=1 {
        y:=src[i]
        for &x in y {if transmute(u32)x & 0x7f80_0000 == 0x7f80_0000 {x=0}}
        if use.lane {dst[offset+i]=y}
        if use.sum {dst[i]+=y}
        if sink {
            mix[i]+=y*gain
            if sounding!=nil && max(abs(y.x),abs(y.y))>0.000001 {sounding^=true}
        }
    }
}
