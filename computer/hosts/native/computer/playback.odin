package computer

import "base:intrinsics"
import "core:fmt"
import "core:time"
import sdl "vendor:sdl3"
import "../odin/player"
import "../odin/platform"
import "../odin/processors"
import "../../../shared/chip"

// Exercise the loaded VCV starter without opening a window or saving edits.
// The only consumer during this interval is the negotiated hardware callback.
test_playback :: proc(d:^player.Desktop,notes:int) -> string {
    if d==nil || d.audible {return "expected offscreen desktop"}
    r:=&d.rack
    if len(r.nodes)!=15 || len(r.cables)!=22 {return "expected VCV starter"}
    index:=-1
    for cable,i in r.cables {if cable.output==3 {index=i;break}}
    if index<0 {return "missing starter waveform cable"}
    s:=r.sound
    c:=&s.mixer.chip
    probe:=platform.Clock_Probe{audition=true}
    p:=&s.playback
    defer platform.stop(p)
    if !platform.update(p,&s.mixer,&probe) || p.output==nil {
        fmt.eprintln("audio",sdl.GetError())
        return "cannot open default playback device"
    }
    if p.output.stream!=nil {
        driver:=string(sdl.GetCurrentAudioDriver())
        if driver=="dummy" || driver=="disk" {return "expected real audio driver"}
        fmt.println("output",driver,sdl.GetAudioDeviceName(sdl.GetAudioStreamDevice(p.output.stream)))
    } else {
        when ODIN_OS==.Darwin {
            uid:=platform.output_uid(p.output.unit.device)
            defer delete(uid)
            fmt.println("output CoreAudio",uid)
        }
    }
    fmt.println("period frames",p.output.ring.device_frames,"requested",notes)
    start:=time.tick_now()
    for intrinsics.atomic_load(&probe.frames)<7200 {
        if time.tick_since(start)>3*time.Second {return "device did not start"}
        time.sleep(time.Millisecond)
    }
    base:=intrinsics.atomic_load(&probe.frames)
    platform.mark_attack(&probe)
    for i in 0..<notes {chip.midi(c,0x500090 | u32(36+i%64)<<8 | u32(i>>6))}
    // Pace edits against actual audio consumption even on high latency drivers.
    for i in 0..<25 {
        for intrinsics.atomic_load(&probe.frames)-base<u64(i+1)*3840 {
            if time.tick_since(start)>8*time.Second {return "device stopped draining"}
            time.sleep(time.Millisecond)
        }
        if i==24 {break}
        r.cables[index].output=0 if i%2==0 else 3
        if !chip.bake(c,r.nodes[:],r.cables[:],processors.loader(&r.pool)) {return "playback edit failed"}
    }
    platform.stop(p)
    v:=&c.voices
    fmt.println("voices",v.previous,"lanes",v.lanes,"stolen",v.stolen,"pressure",v.pressure_cuts,"attack",v.attack_cuts,"overruns",v.overloads)
    fmt.println("callbacks",probe.calls,"frames",probe.frames,"late",probe.late,"startup",probe.startup,"underruns",probe.underruns,"missing",probe.missing,"max request",probe.max_request,"burst",probe.max_burst,"latency us",probe.latency_ns/1000,"peak",probe.peak)
    chip.midi(c,0)
    if probe.peak<=0 || probe.frames<2*48000 || probe.latency_ns==0 {return "incomplete playback"}
    if probe.underruns!=0 || v.previous!=notes || v.stolen!=0 {return "playback dropped frames or voices"}
    return ""
}
