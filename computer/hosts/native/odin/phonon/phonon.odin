// Handwritten subset of Valve's phonon.h 4.8.1. The caller owns the
// planar sample buffers and releases the effect before the HRTF/context.
package phonon

VERSION :: (4<<16)|(8<<8)|1
Context :: distinct rawptr
HRTF :: distinct rawptr
Effect :: distinct rawptr
Context_Settings :: struct {
    version: u32,
    log, allocate, release: rawptr,
    simd, flags: i32,
}
Audio_Settings :: struct { rate, frames: i32 }
HRTF_Settings :: struct {
    kind: i32,
    file: cstring,
    data: [^]u8,
    size: i32,
    volume: f32,
    normalization: i32,
}
Effect_Settings :: struct { hrtf: HRTF }
Parameters :: struct {
    direction: [3]f32,
    interpolation: i32,
    blend: f32,
    hrtf: HRTF,
    delays: [^]f32,
}
Buffer :: struct { channels, samples: i32, data: [^][^]f32 }

// 64-bit SDK layouts, checked against the official 4.8.1 headers.
when size_of(rawptr)==8 {
    #assert(size_of(Context_Settings)==40)
    #assert(size_of(Audio_Settings)==8)
    #assert(size_of(HRTF_Settings)==40)
    #assert(size_of(Effect_Settings)==8)
    #assert(size_of(Parameters)==40)
    #assert(size_of(Buffer)==16)
}

when #config(PHONON_STATIC, false) {
foreign import sdk "system:phonon"
foreign sdk {
    iplContextCreate :: proc "c"(settings: ^Context_Settings, ctx: ^Context) -> i32 ---
    iplContextRelease :: proc "c"(ctx: ^Context) ---
    iplHRTFCreate :: proc "c"(ctx: Context, audio: ^Audio_Settings, settings: ^HRTF_Settings, hrtf: ^HRTF) -> i32 ---
    iplHRTFRelease :: proc "c"(hrtf: ^HRTF) ---
    iplBinauralEffectCreate :: proc "c"(ctx: Context, audio: ^Audio_Settings, settings: ^Effect_Settings, effect: ^Effect) -> i32 ---
    iplBinauralEffectRelease :: proc "c"(effect: ^Effect) ---
    iplBinauralEffectReset :: proc "c"(effect: Effect) ---
    iplBinauralEffectApply :: proc "c"(effect: Effect, params: ^Parameters, input, output: ^Buffer) -> i32 ---
}
}
API :: struct {
    iplContextCreate: proc "c"(settings: ^Context_Settings, ctx: ^Context) -> i32,
    iplContextRelease: proc "c"(ctx: ^Context),
    iplHRTFCreate: proc "c"(ctx: Context, audio: ^Audio_Settings, settings: ^HRTF_Settings, hrtf: ^HRTF) -> i32,
    iplHRTFRelease: proc "c"(hrtf: ^HRTF),
    iplBinauralEffectCreate: proc "c"(ctx: Context, audio: ^Audio_Settings, settings: ^Effect_Settings, effect: ^Effect) -> i32,
    iplBinauralEffectRelease: proc "c"(effect: ^Effect),
    iplBinauralEffectReset: proc "c"(effect: Effect),
    iplBinauralEffectApply: proc "c"(effect: Effect, params: ^Parameters, input, output: ^Buffer) -> i32,
}
