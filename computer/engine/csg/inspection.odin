package csg

import "core:math"

// Interpolate signed distances, including the outside layer. All input
// positions use machine XYZ in tenths of a millimetre.
distance :: proc(s: ^Field,p: [3]f32) -> f32 {
    if len(s.nodes) == 0 { return 0 }
    if s.used > 0 && !s.lost {
        d,_ := composite(s,p,s.history[:s.used])
        return d
    }
    q: [3]f32
    i := 0
    for &x,k in q {
        x = clamp(grid_index(s,k,p[k]),0,f32(s.dim[k]-1))
        base := min(int(x),s.dim[k]-2)
        i += s.stride[k]*base
        x -= f32(base)
    }
    d: f32
    for z in 0..=1 {
        for y in 0..=1 {
            p0 := i+y*s.stride.y+z*s.stride.z
            a,b := s.nodes[p0].d,s.nodes[p0+1].d
            d += (a+(b-a)*q.x)*(q.y if y == 1 else 1-q.y)*(q.z if z == 1 else 1-q.z)
        }
    }
    return d
}

Inspection :: struct {
    removed_mm3,worst_mm,rms_mm: f64,
    gouges, samples: int,
}

inspect :: proc(s: ^Field, nominal: [][3]f32, tolerance_mm := 0.35) -> Inspection {
    result: Inspection
    result.removed_mm3 = s.removed_volume*0.001
    for i := 0; i < len(nominal); i += max(1,len(nominal)/2000) {
        d := f64(distance(s,nominal[i]))*0.1
        if d > tolerance_mm { result.gouges += 1 }
        result.worst_mm = max(result.worst_mm,d)
        result.rms_mm += d*d
        result.samples += 1
    }
    result.rms_mm = math.sqrt(result.rms_mm/f64(max(result.samples,1)))
    return result
}
