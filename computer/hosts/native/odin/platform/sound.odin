// SDL converts the guest's 48 kHz stereo stream to the hardware format.
// The callback borrows the session queue for a bounded block, never the guest.
package platform

import "base:intrinsics"
import "base:runtime"
import sdl "vendor:sdl3"
import audio "../audio"

Output :: struct {
    stream: ^sdl.AudioStream,
    mixer: ^audio.Mixer,
    reader: audio.Reader,
    failed, audible: bool,
    started: bool,
}

@(private)
fill :: proc "c"(user: rawptr, stream: ^sdl.AudioStream, additional, total: i32) {
    context = runtime.default_context()
    device := (^Output)(user)
    remaining := (int(additional)+7)/8
    if remaining > intrinsics.atomic_load(&device.mixer.device_frames) {
        intrinsics.atomic_store(&device.mixer.device_frames,remaining)
    }
    // The pull clock can request another whole block just before the next
    // simulation tick publishes. Cover that phase difference at startup.
    if !device.started && remaining > 0 {
        device.reader.priming += u32(remaining)
        // Keep the measured startup burst as the minimum queue allowance.
        device.started = true
    }
    for remaining > 0 {
        block: [1024]f32
        frames := min(remaining,len(block)/2)
        samples := block[:frames*2]
        audio.pull(device.mixer,&device.reader,samples)
        if !intrinsics.atomic_load(&device.audible) {
            for v in samples {
                if v != 0 {
                    intrinsics.atomic_store(&device.audible,true)
                    break
                }
            }
        }
        if !sdl.PutAudioStreamData(stream,&block[0],i32(frames*8)) {
            intrinsics.atomic_store(&device.failed,true)
            return
        }
        remaining -= frames
    }
}

// SDL mixes independent conversion streams into one logical playback device.
// Only the main thread acquires/releases it. Each stream owns its callback.
playback_device: sdl.AudioDeviceID
playback_spec: sdl.AudioSpec
playback_users: int

@(private)
audio_open :: proc(mixer: ^audio.Mixer) -> ^Output {
    if playback_users==0 {
        if !sdl.InitSubSystem({.AUDIO}) { return nil }
        playback_device=sdl.OpenAudioDevice(sdl.AUDIO_DEVICE_DEFAULT_PLAYBACK,nil)
        if playback_device==0 || !sdl.GetAudioDeviceFormat(playback_device,&playback_spec,nil) {
            if playback_device!=0 { sdl.CloseAudioDevice(playback_device) }
            playback_device=0
            sdl.QuitSubSystem({.AUDIO})
            return nil
        }
    }
    playback_users+=1
    out := new(Output)
    out.mixer = mixer
    intrinsics.atomic_store(&mixer.device_frames,0)
    out.reader = {audio.RATE,2,0,audio.RATE/60}
    spec := sdl.AudioSpec{format=.F32,channels=2,freq=audio.RATE}
    out.stream = sdl.CreateAudioStream(&spec,&playback_spec)
    if out.stream == nil || !sdl.SetAudioStreamGetCallback(out.stream,fill,out) ||
       !sdl.BindAudioStream(playback_device,out.stream) || !sdl.ResumeAudioDevice(playback_device) {
        audio_close(out)
        return nil
    }
    return out
}

@(private)
audio_failed :: proc(out: ^Output) -> bool {
    return intrinsics.atomic_load(&out.failed) || sdl.GetAudioStreamDevice(out.stream) == 0
}

@(private)
audio_close :: proc(out: ^Output) {
    if out.stream != nil { sdl.DestroyAudioStream(out.stream) }
    free(out)
    playback_users-=1
    if playback_users==0 {
        sdl.CloseAudioDevice(playback_device)
        playback_device=0
        sdl.QuitSubSystem({.AUDIO})
    }
}


// Only the main thread services the device. DestroyAudioStream joins any
// pending pull before we let the session release its mixer.
Playback :: struct {
    output: ^Output,
    retry: u64,
    failed: bool,
}

stop :: proc(p: ^Playback) {
    if p.output != nil { audio_close(p.output) }
    p^ = {}
}

update :: proc(p: ^Playback, mixer: ^audio.Mixer) -> bool {
    if p.output != nil {
        if !audio_failed(p.output) { return true }
        stop(p)
        p.failed = true
        audio.clear_queue(mixer)
    }
    if !audio.ready(mixer) { return true }
    if p.retry != 0 {
        if sdl.GetTicksNS() < p.retry { return true }
        audio.clear_queue(mixer)
        p.retry = 0
    }
    p.output = audio_open(mixer)
    if p.output == nil {
        p.retry = sdl.GetTicksNS()+5_000_000_000
        return false
    }
    return true
}

audible :: proc(p: ^Playback) -> bool {
    return p.output != nil && intrinsics.atomic_load(&p.output.audible)
}
