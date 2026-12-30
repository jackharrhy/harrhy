package host

import "base:runtime"
import audio "audio"
import "platform"

Sound :: struct {
    mixer: audio.Mixer,
    playback: platform.Playback,
}

@(export)
fb_sound_new :: proc "c"() -> ^Sound {
    context = runtime.default_context()
    return new(Sound)
}

@(export)
fb_sound_free :: proc "c"(s: ^Sound) {
    context = runtime.default_context()
    when #config(COMPUTER_PRESENTER,false) { platform.stop(&s.playback) }
    free(s)
}

@(export)
fb_sound_begin :: proc "c"(s: ^Sound) {
    context = runtime.default_context()
    audio.begin(&s.mixer)
}

@(export)
fb_sound_stage :: proc "c"(s: ^Sound, samples: []f32, channels: u32, focused: bool) -> u32 {
    context = runtime.default_context()
    return audio.stage(&s.mixer,samples,channels,focused)
}

@(export)
fb_sound_publish :: proc "c"(s: ^Sound) {
    context = runtime.default_context()
    audio.publish(&s.mixer)
}

@(export)
fb_sound_clear :: proc "c"(s: ^Sound) {
    context = runtime.default_context()
    audio.clear_queue(&s.mixer)
}

@(export)
fb_sound_drain :: proc "c"(s: ^Sound, dst: []f32) -> int {
    context = runtime.default_context()
    return audio.drain(&s.mixer,dst)
}

when #config(COMPUTER_PRESENTER,false) {
    @(export)
    fb_sound_totals :: proc "c"(s: ^Sound, out: ^audio.Totals) {
        context = runtime.default_context()
        out^ = audio.snapshot(&s.mixer)
    }

    @(export)
    fb_sound_due :: proc "c"(s:^Sound,frames:u32) -> i32 {
        context=runtime.default_context()
        if s.playback.output==nil { return -1 }
        return audio.device_due(&s.mixer,int(frames))
    }

    @(export)
    fb_sound_update :: proc "c"(s: ^Sound) -> bool {
        context = runtime.default_context()
        return platform.update(&s.playback,&s.mixer)
    }

    @(export)
    fb_sound_status :: proc "c"(s: ^Sound, live,audible,failed: ^bool) {
        context = runtime.default_context()
        live^ = s.playback.output != nil
        audible^ = platform.audible(&s.playback)
        failed^ = s.playback.failed
    }
}
