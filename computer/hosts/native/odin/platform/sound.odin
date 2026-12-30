// Both backends consume interleaved 48 kHz stereo.
// The callback only drains ready stereo frames. The mixer owns all DSP.
package platform

import "base:intrinsics"
import "base:runtime"
import "core:mem"
import "core:time"
import "core:thread"
import sdl "vendor:sdl3"
import audio "../audio"

when ODIN_OS!=.Darwin {Darwin_Output :: struct {}}

when ODIN_OS!=.Windows {Exclusive :: struct {}}

Output :: struct {
    exclusive:Exclusive,
    stream: ^sdl.AudioStream,
    unit: Darwin_Output,
    mixer: ^audio.Mixer,
    ring: audio.Render_Ring,
    scratch: []f32,
    failed, audible: bool,
    missing, underruns, startup: u64,
    probe: ^Clock_Probe,
}

// Probes are silent unless explicitly auditioned. Read after stop joins the device.
Clock_Probe :: struct {
    audition:bool,
    peak:f32,
    delivery:[]i64,
    next:int,
    read_frames:u64,
    max_lead:int,
    calls, frames, late, worst_ns:u64,
    missing, underruns, startup:u64,
    attack_ns, latency_ns:u64,
    prev, burst, max_burst, max_request:u64,
}

@(private)
fill :: proc "c"(user: rawptr, stream: ^sdl.AudioStream, additional, total: i32) {
    context = runtime.default_context()
    device := (^Output)(user)
    remaining := (int(additional)+7)/8
    if remaining<=0 {return}
    count:=remaining
    drain_device(device,device.scratch[:min(count*2,len(device.scratch))],count)
    for remaining>0 {
        frames:=min(remaining,len(device.scratch)/2)
        samples:=device.scratch[:frames*2]
        if remaining!=count {mem.zero_slice(samples)}
        if !sdl.PutAudioStreamData(stream,raw_data(samples),i32(frames*8)) {
            intrinsics.atomic_store(&device.failed,true)
            return
        }
        remaining-=frames
    }
}

@(private)
drain_device :: proc(device:^Output,samples:[]f32,count:int) {
    start:time.Tick
    if device.probe!=nil {start=time.tick_now()}
    defer if device.probe!=nil && count>0 {
        elapsed:=u64(time.tick_since(start))
        device.probe.calls+=1
        intrinsics.atomic_add(&device.probe.frames,u64(count))
        if elapsed*audio.RATE>u64(count)*1_000_000_000 {device.probe.late+=1}
        device.probe.worst_ns=max(device.probe.worst_ns,elapsed)
    }
    if count > intrinsics.atomic_load(&device.mixer.device_frames) {
        intrinsics.atomic_store(&device.mixer.device_frames,count)
    }
    if count<=0 {return}
    if p:=device.probe;p!=nil {
        now:=sdl.GetTicksNS()
        if (now-p.prev)*audio.RATE>=u64(count)*500_000_000 {p.burst=0}
        p.prev=now
        p.burst+=u64(count)
        p.max_burst=max(p.max_burst,p.burst)
        p.max_request=max(p.max_request,u64(count))
    }
    ready:=intrinsics.atomic_load(&device.ring.ready)
    received:=0
    if ready {
        received=audio.take(&device.ring,samples)
        if p:=device.probe;p!=nil && len(p.delivery)>0 {
            p.max_lead=max(p.max_lead,intrinsics.atomic_load(&device.ring.goal)/2)
            end:=p.read_frames+u64(received)
            for p.next<len(p.delivery) {
                pos:=intrinsics.atomic_load(&device.mixer.chip.timeline.markers[p.next])
                if pos==0 || pos>end {break}
                if pos>p.read_frames {
                    p.delivery[p.next]=start._nsec+i64(pos-1-p.read_frames)*1_000_000_000/audio.RATE
                }
                p.next+=1
            }
            p.read_frames=end
        }
        audio.notify(&device.ring)
        if received<count {
            intrinsics.atomic_add(&device.missing,u64(count-received))
            intrinsics.atomic_add(&device.underruns,u64(1))
        }
    } else {
        intrinsics.atomic_add(&device.startup,u64(count))
    }
    probe:=device.probe
    if !intrinsics.atomic_load(&device.audible) || (probe!=nil && intrinsics.atomic_load(&probe.attack_ns)!=0) {
        for x,i in samples[:2*received] {
            if x!=0 {intrinsics.atomic_store(&device.audible,true)}
            if abs(x)>0.001 {
                if probe!=nil {
                    if stamp:=intrinsics.atomic_exchange(&probe.attack_ns,u64(0)); stamp!=0 {
                        elapsed:=sdl.GetTicksNS()-stamp
                        intrinsics.atomic_store(&probe.latency_ns,elapsed+u64(i/2)*1_000_000_000/audio.RATE)
                    }
                }
                break
            }
        }
    }
    if !ready || (probe!=nil && !probe.audition) {mem.zero_slice(samples)}
    else if probe!=nil {
        for &x in samples {
            x=clamp(x,-1,1)*0.005
            probe.peak=max(probe.peak,abs(x))
        }
    }
}

// SDL mixes independent conversion streams into one logical playback device.
// Only the main thread acquires/releases it. Each stream owns its callback.
playback_device: sdl.AudioDeviceID
playback_spec: sdl.AudioSpec
playback_users: int
playback_frames: i32

@(private)
audio_open :: proc(mixer: ^audio.Mixer,probe:^Clock_Probe,period,device:u32) -> ^Output {
    when ODIN_OS==.Darwin {
        if out:=open_unit(mixer,probe,period,device);out!=nil {return out}
    }
    when ODIN_OS==.Windows {
        if len(mixer.chip.timeline.incoming)>0 {if out:=open_exclusive(mixer,probe);out!=nil {return out}}
    }
    if playback_users==0 {
        // A preference only. Keep the driver's negotiated rate and period.
        sdl.SetHintWithPriority(sdl.HINT_AUDIO_DEVICE_SAMPLE_FRAMES,"128",.DEFAULT)
        if !sdl.InitSubSystem({.AUDIO}) { return nil }
        requested:=sdl.AudioSpec{format=.F32,channels=2,freq=audio.RATE}
        playback_device=sdl.OpenAudioDevice(sdl.AUDIO_DEVICE_DEFAULT_PLAYBACK,&requested)
        if playback_device==0 || !sdl.GetAudioDeviceFormat(playback_device,&playback_spec,&playback_frames) || playback_spec.freq<=0 || playback_frames<=0 {
            if playback_device!=0 { sdl.CloseAudioDevice(playback_device) }
            playback_device=0
            sdl.QuitSubSystem({.AUDIO})
            return nil
        }
    }
    playback_users+=1
    out := new(Output)
    out.mixer = mixer
    rate:=int(playback_spec.freq)
    frames:=(int(playback_frames)*audio.RATE+rate-1)/rate
    intrinsics.atomic_store(&mixer.device_frames,frames)
    audio.start_ring(&out.ring,mixer,frames)
    out.scratch=make([]f32,len(out.ring.samples))
    spec := sdl.AudioSpec{format=.F32,channels=2,freq=audio.RATE}
    out.probe=probe
    out.stream = sdl.CreateAudioStream(&spec,&playback_spec)
    if out.stream == nil || !sdl.SetAudioStreamGetCallback(out.stream,fill,out) ||
       !sdl.BindAudioStream(playback_device,out.stream) || !sdl.ResumeAudioDevice(playback_device) {
        audio_close(out)
        return nil
    }
    return out
}

// Used by the muted integration probe only. Send isolated attacks after silence.
mark_attack :: proc(probe:^Clock_Probe) {
    intrinsics.atomic_store(&probe.latency_ns,u64(0))
    intrinsics.atomic_store(&probe.attack_ns,sdl.GetTicksNS())
}

@(private)
audio_failed :: proc(out: ^Output) -> bool {
    if intrinsics.atomic_load(&out.failed) {return true}
    when ODIN_OS==.Darwin {if out.unit.handle!=nil {return false}}
    when ODIN_OS==.Windows {if out.exclusive.worker!=nil {return false}}
    return sdl.GetAudioStreamDevice(out.stream)==0
}

@(private)
audio_close :: proc(out: ^Output) {
    when ODIN_OS==.Darwin {
        if out.unit.handle!=nil {
            close_unit(out)
            release_output(out)
            return
        }
    }
    when ODIN_OS==.Windows {
        if out.exclusive.worker!=nil {
            intrinsics.atomic_store(&out.exclusive.stop,true)
            thread.destroy(out.exclusive.worker)
            release_output(out)
            return
        }
    }
    if out.stream!=nil {sdl.DestroyAudioStream(out.stream)}
    release_output(out)
    playback_users-=1
    if playback_users==0 {
        sdl.CloseAudioDevice(playback_device)
        playback_device=0
        sdl.QuitSubSystem({.AUDIO})
    }
}

@(private)
release_output :: proc(out:^Output) {
    audio.stop_ring(&out.ring)
    delete(out.scratch)
    if out.probe!=nil {
        out.probe.missing=out.missing
        out.probe.underruns=out.underruns
        out.probe.startup=out.startup
    }
    free(out)
}

// The backend joins its last callback before releasing the mixer.
Playback :: struct {
    output: ^Output,
    preferred_uid: string,
    device: u32, // zero follows the default output
    check_route: time.Tick,
    period: u32, // explicit session preference, zero uses launch settings
    retry: u64,
    failed: bool,
}

stop :: proc(p: ^Playback) {
    if p.output != nil { audio_close(p.output) }
    delete(p.preferred_uid)
    p^ = {}
}

update :: proc(p: ^Playback, mixer: ^audio.Mixer,probe:^Clock_Probe=nil) -> bool {
    if p.output != nil {
        when ODIN_OS==.Darwin {
            if p.output.unit.handle!=nil && time.tick_since(p.check_route)>=500*time.Millisecond {
                p.check_route=time.tick_now()
                refresh_route(p)
            }
        }
        if !audio_failed(p.output) { return true }
        audio_close(p.output)
        p.output = nil
        p.failed = true
        audio.clear_queue(mixer)
    }
    if !audio.ready(mixer) { return true }
    if p.retry != 0 {
        if sdl.GetTicksNS() < p.retry { return true }
        audio.clear_queue(mixer)
        p.retry = 0
    }
    when ODIN_OS==.Darwin {
        // A saved device may have vanished after loading the profile.
        if p.preferred_uid!="" {p.device=resolve_output(p.preferred_uid)}
    }
    p.output = audio_open(mixer,probe,p.period,p.device)
    if p.output == nil {
        p.retry = sdl.GetTicksNS()+5_000_000_000
        return false
    }
    return true
}

audible :: proc(p: ^Playback) -> bool {
    return p.output != nil && intrinsics.atomic_load(&p.output.audible)
}
