// The same quantized swatch feeds an image wire and a fused material.
package pins

swatch :: proc(h,s,v: f32) -> [4]byte {
    r := [4]byte{0,0,0,255}
    for phase,i in ([3]f32{0,4,2}) {
        k := h*6+phase
        if k >= 6 { k -= 6 }
        r[i] = byte(255*v*(1-s*clamp(min(k-1,5-k),0,1))+0.5)
    }
    return r
}
