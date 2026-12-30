/*
48 kHz, unclipped stereo. The caller owns the mix bus, the decoded prefix
of each source, and one zeroed Filter per moving voice. Clip only after
all voices have contributed. No I/O, allocation or clock in the mixer.
*/
package audio

import "base:intrinsics"
import "core:math/linalg"

Stereo :: [2]f32
Listener :: struct {
    eye, right, front: [3]f32,
}

@(private)
Coefficient :: enum { Left, Right, B0, B1, B2, A1, A2 }
Target :: [Coefficient]f32
Filter :: struct {
    last: Target,
    x, y: [2]Stereo,
    live: b32,
}

#assert(size_of(Filter) == 16 * size_of(f32))
#assert(size_of(Listener) == 9 * size_of(f32))

// Padé approximation of exp(x/16) for the engine's -48 to +3 dB controls.
level :: proc "contextless" (db: f32) -> f32 {
    t := f64(db) * 0.007195578415606393
    a := 12 + t*t
    g := (a + 6*t) / (a - 6*t)
    g *= g
    g *= g
    g *= g
    return f32(g*g)
}

// The pan uses the listener's horizontal plane. Distance includes elevation.
// A second-order 5 kHz shelf follows attenuation before the bus fader.
spatial :: proc(ear: Listener, position: [3]f32, gain, unit, radius: f32) -> Target {
    if unit <= 0 || radius <= 0 { return {} }
    d := position - ear.eye
    x, z := linalg.dot(d, ear.right), linalg.dot(d, ear.front)
    plane := intrinsics.sqrt(x*x + z*z)
    pan: f32
    if plane > 0.000001 { pan = 0.6*x / plane }
    dist := intrinsics.sqrt(linalg.dot(d, d))
    amp := min(1.4125375, gain / (dist/unit + 0.00001)) * max(0, 1-dist/radius)
    g := level(-24 * (1 - min(1, amp)))
    a, b, c := 1+g, g-1, f32(0.79335334)
    s := 0.60876143 * intrinsics.sqrt(g)
    inv := 1 / (a - b*c + s)
    return {
        .Left  = amp * intrinsics.sqrt(0.5 * (1-pan)),
        .Right = amp * intrinsics.sqrt(0.5 * (1+pan)),
        .B0    = g * (a + b*c + s) * inv,
        .B1    = -2 * g * (b + a*c) * inv,
        .B2    = g * (a + b*c - s) * inv,
        .A1    = 2 * (a*c - b) * inv,
        .A2    = -(a - b*c - s) * inv,
    }
}

@(private)
RAMP :: 512

@(private)
silent :: proc "contextless" (p: Target) -> bool {
    return p[.Left] == 0 && p[.Right] == 0
}

// Advance the source clock for the entire block, but decode only this prefix.
audible :: proc(filter: ^Filter, target: Target, frames: int) -> int {
    if !silent(target) { return frames }
    if silent(filter.last) { return 0 }
    return min(frames, RAMP)
}

mix_stereo :: proc(dst, src: []Stereo, gain, bus: f32) {
    for frame, i in src[:min(len(src), len(dst))] {
        dst[i] += frame * gain * bus
    }
}

mix_spatial :: proc(dst, src: []Stereo, filter: ^Filter, target: Target, bus: f32) {
    ramp := min(len(dst), RAMP)
    if ramp == 0 { return }

    p := filter.last
    if !filter.live { p = target }
    if !filter.live || silent(filter.last) {
        filter.x = {}
        filter.y = {}
    }
    filter.last = target
    filter.live = true
    step: Target
    for k in Coefficient { step[k] = (target[k] - p[k]) / f32(ramp) }
    for frame, i in src[:min(len(src), len(dst))] {
        if i == ramp { p = target }
        mono := 0.5 * (frame.x + frame.y)
        input := Stereo{p[.Left], p[.Right]} * mono
        output := input*p[.B0] + filter.x[0]*p[.B1] + filter.x[1]*p[.B2] +
                  filter.y[0]*p[.A1] + filter.y[1]*p[.A2]
        filter.x = {input, filter.x[0]}
        filter.y = {output, filter.y[0]}
        dst[i] += output * bus
        if i < ramp { p += step }
    }
}
