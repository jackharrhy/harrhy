package csg

import "core:math"
import la "core:math/linalg"

// Factory plates and live stock use the same crease and directional fill.
same_fan :: proc(sum,unit: [3]f32) -> bool {
    return la.dot(sum,unit) > 0.66*math.sqrt(la.dot(sum,sum))
}

metal_gain :: proc(n: [3]f32) -> f32 {
    return clamp(0.72+0.10*n.y+0.075*n.z+0.03*n.x,0.4,1)
}

// RGBA tooling chart in bed coordinates. R follows flute ridges, G marks
// the cut, B flags chamfer / gouge, A holds the independent laser pass.
Finish :: [256][512][4]u8

@(private)
pixel :: proc(size: [3]int,p: [2]f32) -> [2]int {
    return cast([2]int)((p/cast([2]f32)size.xy+0.5)*[2]f32{511,255}+0.5)
}

toolmark :: proc(chart: ^Finish,size: [3]int,a,b: [2]f32,r: f32,profile: Profile,wave: proc(angle:f32) -> f32,gouge := false) {
    if chart == nil || r <= 0 { return }
    delta := b-a
    dist := math.sqrt(la.dot(delta,delta))
    forward := delta/max(dist,0.0001)
    steps := clamp(int(math.ceil(dist/max(5,r*0.42))),1,48)
    scale := cast([2]f32)size.xy
    for step in 0..=steps {
        center := a+delta*(f32(step)/f32(steps))
        lo,hi := pixel(size,center-r),pixel(size,center+r)
        for y in max(0,lo.y)..=min(255,hi.y) {
            for x in max(0,lo.x)..=min(511,hi.x) {
                q := (([2]f32{f32(x)/511,f32(y)/255}-0.5)*scale-center)/r
                d := math.sqrt(la.dot(q,q))
                if d > 1 { continue }
                trail := clamp(-la.dot(q,forward),0,1)
                ridge := 0.5+wave(11*d+0.72*f32(step))*(0.21+0.19*trail)
                chart[y][x] = {u8(ridge*255),255,255 if gouge else 128 if profile == .Chamfer else 0,0}
            }
        }
    }
}

burn :: proc(chart: ^Finish,size: [3]int,p: [2]f32,radius: int) {
    if chart == nil { return }
    c := pixel(size,p)
    r := clamp(radius,1,32)
    for y in max(0,c.y-r)..=min(255,c.y+r) {
        for x in max(0,c.x-r)..=min(511,c.x+r) {
            d := math.sqrt(f32((x-c.x)*(x-c.x)+(y-c.y)*(y-c.y)))
            if d > f32(r) { continue }
            a := &chart[y][x][3]
            a^ = max(a^,u8(255*(1-d/(f32(r)+0.5))))
        }
    }
}

finish_gain :: proc(chart: ^Finish,size: [3]int,v: Dual) -> u8 {
    if chart == nil || v.n.z < 60 { return 255 }
    q := pixel(size,v.p.xy)
    c := chart[clamp(q.y,0,255)][clamp(q.x,0,511)]
    gain := f32(1)
    if v.cut && c[1] != 0 { gain = 0.968+f32(c[0])*0.00012-f32(c[2])*0.00012 }
    return u8(255*gain*(1-f32(c[3])*0.003))
}
