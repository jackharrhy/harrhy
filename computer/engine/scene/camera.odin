package scene

// Orbit tracks use the same guest math library as the C89 adapter.
foreign import math "fb_math.o"
@(private, default_calling_convention="c")
foreign math {
    sinf :: proc(x: f32) -> f32 ---
    cosf :: proc(x: f32) -> f32 ---
    tanf :: proc(x: f32) -> f32 ---
    logf :: proc(x: f32) -> f32 ---
    expf :: proc(x: f32) -> f32 ---
}

// Seconds, positive distance, continuous yaw and elevation in degrees,
// ground target x/z, half vertical FOV in degrees. Keys increase in time.
Orbit_Key :: [7]f32
Orbit :: struct {
    right, up, back, eye: [3]f32,
    distance, pitch, lens: f32,
}

@(private)
value :: proc(k: Orbit_Key, column: int) -> f32 {
    return column == 1 ? logf(k[1]) : k[column]
}

// The harmonic mean gives a monotone curve with no overshoot at turns.
@(private)
slope :: proc(track: []Orbit_Key, i, c: int) -> f32 {
    if i == 0 || i+1 == len(track) { return 0 }
    a := (value(track[i],c)-value(track[i-1],c))/(track[i][0]-track[i-1][0])
    b := (value(track[i+1],c)-value(track[i],c))/(track[i+1][0]-track[i][0])
    return a*b <= 0 ? 0 : 2*a*b/(a+b)
}

orbit :: proc(track: []Orbit_Key, seconds: f32) -> Orbit {
    assert(len(track) >= 2)
    i := 0
    for i+2 < len(track) && track[i+1][0] <= seconds { i += 1 }
    span := track[i+1][0]-track[i][0]
    x := clamp((seconds-track[i][0])/span, 0, 1)
    y := 1-x
    k: Orbit_Key
    for c in 1..<len(k) {
        k[c] = value(track[i],c)*(1+2*x)*y*y + value(track[i+1],c)*(1+2*y)*x*x +
               span*x*y*(y*slope(track,i,c)-x*slope(track,i+1,c))
    }
    RAD :: 0.01745329252
    d, yaw, pitch := expf(k[1]), k[2]*RAD, k[3]*RAD
    sy, cy, sp, cp := sinf(yaw), cosf(yaw), sinf(pitch), cosf(pitch)
    back := [3]f32{sy*cp, sp, cy*cp}
    return {right={cy,0,-sy}, up={-sy*sp,cp,-cy*sp}, back=back,
            eye=back*d+[3]f32{k[4],0,k[5]}, distance=d, pitch=pitch, lens=tanf(k[6]*RAD)}
}

// Measure at the closest depth of the entire group. A negative depth or
// unknown viewport keeps full detail. Fit the authored aspect inside the pane.
projected_radius :: proc(radius, depth, lens, aspect: f32, pixels: [2]f32) -> f32 {
    if depth <= 0 || lens <= 0 || aspect <= 0 || min(pixels.x,pixels.y) <= 0 {
        return max(f32)
    }
    return radius*min(pixels.y,pixels.x/aspect)/(2*depth*lens)
}

fade :: proc(lo, hi, value: f32) -> f32 {
    x := clamp((value-lo)/(hi-lo), 0, 1)
    return x*x*(3-2*x)
}
