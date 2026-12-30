package chip

import "base:intrinsics"
import "core:mem"
import "core:slice"
import s "../../sdk/odin/signal"
import "core:time"

// Only old DSP3 binaries indexed their state by VCV cable channel.
DSP3_WIDTH :: 16
// A cold Wasm store and a waking performance core skew the first few
// vectors. Ramp a large chord over the attack instead of stealing it early.
ATTACK_WINDOW :: s.RATE/50
Playing :: struct {
    event:u64,
    address,lane,age:int,
    worker:int,
    sounding,skipped:bool,
    onset:^int,
}
Polyphony :: struct {
    playing:[s.MIDI_KEYS]Playing,
    ended:[s.MIDI_KEYS]u16,
    owner:[s.MIDI_KEYS]Owner,
    serial_ns:f64, // measured total worker time per note at QUANTUM frames
    lanes:int,
    legacy:[DSP3_WIDTH]int,
    revision:u32,
    count:int,
    cost_ns:f64,
    attack_frames,previous:int,
    pressure_frames:int,
    retry:bool,
    browser_capacity:int,
    offline:bool,
    buffered:bool, // producer has more than one device request in reserve
    pressure_cuts,attack_cuts:u64,
    last_load_ns,debt_ns:f64,
    stolen,overloads,peaks:u64,
    envelope:f32,
}

// A run of poly processors can execute voice by voice. Fan-out to mono
// consumes the sum. Keep per-note samples only across a mono dependency.
wire_groups :: proc(p:^Schedule) {
    group:=0
    for &step in p.steps {
        if !step.state.poly {group+=1}
        step.group=group
    }
    for wire in p.cables {
        a,b:=lookup(p,wire.src),lookup(p,wire.dst)
        if !a.state.poly || !b.state.poly || a.group==b.group {continue}
        pin:=int(wire.output)
        samples:[]s.Stereo
        for spill in a.spills {
            if spill.pin==pin {samples=spill.samples; break}
        }
        if samples==nil {
            samples=make([]s.Stereo,s.MIDI_KEYS*QUANTUM)
            append(&a.spills,Spill{pin,samples})
        }
        b.inputs[wire.input]=raw_data(samples)
        b.spill_inputs[wire.input]=true
    }
}

refresh_notes :: proc(c:^Chip) {
    v:=&c.voices
    version:=intrinsics.atomic_load(&c.keys.revision)
    if version==v.revision && !v.retry {return}
    v.retry=false
    v.revision=version
    v.count=0
    serial:=intrinsics.atomic_load(&c.keys.serial)
    for &word,i in c.keys.events {
        event:=intrinsics.atomic_load(&word)
        if event==0 {v.ended[i]=0; continue}
        if v.ended[i]==u16(event>>48) {continue}
        age:=int(u16(serial-u32(event>>48)))
        onset:^int
        if c.timeline.watching!=0 && c.timeline.address==i {onset=&c.timeline.offset}
        v.playing[v.count]={event,i,i,age,0,false,false,onset}
        v.count+=1
    }
    slice.sort_by(v.playing[:v.count],proc(a,b:Playing)->bool {
        if (a.event&0x8000)!=(b.event&0x8000) {return a.event&0x8000!=0}
        return a.age<b.age
    })
}

truncate_notes :: proc(v:^Polyphony,n:int,provisional:=false) -> bool {
    if n>=v.count {return false}
    // A cold processor can take longer on its first pull. Give a chord
    // a brief window to finish attacking.
    if provisional && v.attack_frames<ATTACK_WINDOW {
        v.retry=true
        v.count=n
        return false
    }
    for p in v.playing[n:v.count] {v.ended[p.address]=u16(p.event>>48)}
    v.stolen+=u64(v.count-n)
    v.count=n
    return true
}

legacy_lanes :: proc(v:^Polyphony) {
    used:[DSP3_WIDTH]bool
    for &p in v.playing[:v.count] {
        p.lane=-1
        for key,i in v.legacy {
            if key==p.address+1 {p.lane=i; used[i]=true; break}
        }
    }
    for &p in v.playing[:v.count] {
        if p.lane>=0 {continue}
        for busy,i in used {
            if !busy {p.lane=i; v.legacy[i]=p.address+1; used[i]=true; break}
        }
    }
}

// Browsers don't provide a wall clock in the audio worklet. The page
// reports underruns or sustained lag against the audio context clock.
browser_pressure :: proc(c:^Chip,late:bool) {
    v:=&c.voices
    if late && v.count>1 {
        v.browser_capacity=max(1,v.count*3/4)
        v.overloads+=1
    } else if !late && v.browser_capacity>0 {
        v.browser_capacity+=1
        if v.browser_capacity>=s.MIDI_KEYS {v.browser_capacity=0}
    }
}

// Integrate missed audio time only while low on ready samples. One wakeup
// stall cannot by itself consume a full quantum of sustained pressure.
record_pressure :: proc(v:^Polyphony,elapsed,budget:f64,frames:=QUANTUM) {
    if v.buffered || v.offline || v.attack_frames<ATTACK_WINDOW {
        v.debt_ns,v.pressure_frames=0,0
        return
    }
    v.debt_ns=max(0,v.debt_ns+min(elapsed-budget,budget*0.5))
    if v.debt_ns==0 {v.pressure_frames=0}
    else {v.pressure_frames=min(ATTACK_WINDOW,v.pressure_frames+frames)}
}

under_pressure :: proc(v:^Polyphony,deadline:f64)->bool {
    // A modest deficit gets one attack window to recover. A graph that
    // cannot even run at half speed must shed load promptly.
    estimate:=v.cost_ns*f64(v.previous)
    return !v.buffered && v.debt_ns>=deadline && estimate>deadline &&
           (v.pressure_frames>=ATTACK_WINDOW || estimate>=2*deadline)
}

render_external :: proc(c:^Chip,mix:[]s.Stereo) -> bool {
    steps:=c.active.steps
    v:=&c.voices
    changed:=false
    if !c.active.poly {
        for &step in steps {changed=run_block(&step,mix,-1,0,nil) || changed}
        return changed
    }
    // Keep room for mono work, device conversion and scheduler jitter.

    // Express the rate estimate in ns per full quantum. The device can
    // finish a large request with a short tail. Never compare that tail's
    // deadline to the cost of an entire vector.
    full_budget:=1e9*f64(QUANTUM)/s.RATE
    // An event split is part of one quantum. A tiny attack tail still
    // incurs a full worker dispatch, so admit it against a vector deadline.
    target:=full_budget*0.80
    start:time.Tick
    when ODIN_ARCH!=.wasm32 {start=time.tick_now()} else {_=start}
    refresh_notes(c)
    if c.active.legacy {
        changed=truncate_notes(v,DSP3_WIDTH)
        legacy_lanes(v)
    } else {
        for &p in v.playing[:v.count] {p.lane=p.address}
    }
    if !v.offline {
        if v.cost_ns>0 && v.attack_frames>=ATTACK_WINDOW {
            // Only a sustained deficit may evict held notes. Use headroom
            // to size the recovery, never as a deadline for the existing chord.
            if under_pressure(v,full_budget) {
                keep:=max(1,int(target/v.cost_ns))
                v.debt_ns,v.pressure_frames=0,0
                if keep<v.count {
                    v.pressure_cuts+=u64(v.count-keep)
                    v.last_load_ns=v.cost_ns*f64(v.previous)
                }
                changed=truncate_notes(v,keep) || changed
            }
        }
        if v.browser_capacity>0 {changed=truncate_notes(v,v.browser_capacity) || changed}
    }
    for &p in v.playing[:v.count] {p.sounding,p.skipped=false,false}
    first:=true
    lo:=0
    if len(c.active.parts)>0 {
        changed=render_parts(c,mix,start,target) || changed
        lo=len(c.active.parts[0].steps)
    }
    for ;lo<len(steps); {
        if !steps[lo].state.poly {
            changed=run_block(&steps[lo],mix,-1,0,nil) || changed
            lo+=1
            continue
        }
        hi:=lo
        for hi<len(steps) && steps[hi].state.poly {
            step:=&steps[hi]
            step.state.frame.cursor=0
            for use,pin in step.outputs {
                if !use.sum {continue}
                at:=pin*QUANTUM*2
                mem.zero_slice(step.state.frame.outputs[at:at+len(mix)])
            }
            hi+=1
        }
        for &p,i in v.playing[:v.count] {
            when ODIN_ARCH==.wasm32 {_=i}
            for &step in steps[lo:hi] {
                changed=run_block(&step,mix,p.lane,p.event,&p.sounding,p.onset) || changed
            }
            when ODIN_ARCH!=.wasm32 {
                if first && !v.offline && v.count>v.previous && i+1<v.count &&
                   i+1>=v.previous && f64(time.tick_since(start))>=target {
                    changed=truncate_notes(v,i+1,true) || changed
                    break
                }
            }
        }
        first=false
        lo=hi
    }
    when ODIN_ARCH!=.wasm32 {
        if v.count>0 {
            processed:=v.count
            if len(c.active.parts)>0 {for note in v.playing[:v.count] {if note.skipped {processed-=1}}}
            elapsed:=f64(time.tick_since(start))
            budget:=1e9*f64(len(mix))/s.RATE
            record_pressure(v,elapsed,budget,len(mix))
            if elapsed>budget {v.overloads+=1}
            cost:=elapsed*QUANTUM/(f64(max(1,processed))*f64(len(mix)))
            if v.cost_ns==0 {v.cost_ns=cost}
            else if v.attack_frames<ATTACK_WINDOW {
                // Use the device's steady rate once dispatch is warm.
                v.cost_ns=min(v.cost_ns,cost)
            } else {
                // Short blocks pay the same dispatch overhead, but represent
                // proportionally less of the timeline.
                weight:=f64(len(mix))/(s.RATE*0.04)
                v.cost_ns+=(cost-v.cost_ns)*weight
            }
            v.attack_frames=min(ATTACK_WINDOW,v.attack_frames+len(mix))
        } else {
            v.debt_ns,v.pressure_frames=0,0
            v.cost_ns=0
            v.attack_frames=0
        }
    }
    n:=0
    for p in v.playing[:v.count] {
        if p.skipped {
            if v.attack_frames<ATTACK_WINDOW {v.retry=true}
            else {v.attack_cuts+=1; v.stolen+=1; v.ended[p.address]=u16(p.event>>48)}
        } else if p.event&0x8000==0 && !p.sounding {v.ended[p.address]=u16(p.event>>48)}
        else {v.playing[n]=p; n+=1}
    }
    v.count=n
    v.previous=n
    // Stereo-linked peak protection. Preserve quiet patches at unity.
    for &y in mix {
        // Many finite channels may overflow when summed. Never poison the limiter.
        for &x in y {if transmute(u32)x & 0x7f80_0000 == 0x7f80_0000 {x=0}}
        peak:=max(abs(y.x),abs(y.y))
        if peak>1 {v.peaks+=1}
        v.envelope=max(peak,v.envelope*0.9998)
        if v.envelope>1 {y/=v.envelope}
    }
    return changed
}
