package wear

import "core:math"

Profile :: struct {
    core,opacity: f32,
    curve: u32,
}

coverage :: proc(p:Profile,d2:f32) -> f32 {
    if d2>=1 { return 0 }
    if p.curve==0 { return clamp((1-d2)*1.6,0,1) } // Original strokes.
    t:=clamp((1-math.sqrt(d2))/max(0.0001,1-p.core),0,1)
    if p.curve==1 { return p.opacity*t*t*(3-2*t) }
    if p.curve==2 { return p.opacity*t }
    return p.opacity*t*t
}

// Red is premultiplied wear. Green is manual coverage. The upper bytes
// temporarily hold peak coverage for a single continuous stroke.
blend :: proc(pixel,mode:u32,k:f32) -> u32 {
    ink,alpha:=f32(pixel&255),f32((pixel>>8)&255)
    ink+=((f32(255) if mode==1 else 0)-ink)*k
    alpha+=((f32(0) if mode==3 else 255)-alpha)*k
    return u32(ink+0.5)|(u32(alpha+0.5)<<8)
}
