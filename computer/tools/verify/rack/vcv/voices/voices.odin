// Signal equivalents for the jacks used in the Rack starter patch.
package voices

import "core:math"
import s "../../../../../sdk/odin/signal"

Kind :: enum u32 { MIDI, Octave, LFO, Gain, Osc, Wave, ADSR, Noise, Mix, Filter, Scope, Out }
State :: struct {
    kind:Kind,
    p:[]f32,
    phase,env,low,band:f32,
    coefficient:[4]f32,
    rng:u32,
    attack,muted:bool,
    last:s.Words,
}

bind :: proc(id:u32) -> (s.Kernel,bool) {
    // Only the jacks exercised by the template are modelled.
    k:=s.Kernel{state_bytes=size_of(State),configure=configure,sample=step}
    switch Kind(id) {
    case .MIDI: k.outputs=6
    case .Octave: k.inputs,k.outputs=1,1
    case .LFO: k.outputs=2
    case .Gain: k.inputs,k.outputs=2,1
    case .Osc: k.inputs,k.outputs=4,4
    case .Wave: k.inputs,k.outputs=4,1
    case .ADSR: k.inputs,k.outputs=5,1
    case .Noise: k.outputs=1
    case .Mix: k.inputs,k.outputs=5,1
    case .Filter: k.inputs,k.outputs=4,1
    case .Scope: k.inputs,k.trace=1,s.RATE/4
    case .Out: k.inputs,k.outputs=1,1
    }
    return k,true
}

configure :: proc(f:^s.Frame,words:s.Words) -> bool {return false}
advance :: proc(v:^State,hz:f32) -> f32 {
    v.phase+=clamp(hz,0,s.RATE*0.45)/s.RATE
    if v.phase>=1 {v.phase-=1}
    return v.phase
}

step :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    if v.muted {for &o in f.outputs {o={}};return}
    sample(f,v,v.kind,f)
}

Planes :: struct {input,output:[^]s.Stereo, at:int}
cv :: #force_inline proc(io:$T,i:int)->f32 {
    when T==Planes {return io.input[i*s.QUANTUM+io.at].x} else {return s.input(io,i).x}
}
put :: #force_inline proc(io:$T,i:int,x:f32) {
    when T==Planes {io.output[i*s.QUANTUM+io.at]={x,x}} else {io.outputs[i]={x,x}}
}

// Fold one turn to [-pi/2,pi/2] before evaluating the odd sine series.
sine_cycle :: #force_inline proc(t:f32)->f32 {
    x:=(0.25-abs(t-0.25) if t<0.5 else abs(t-0.75)-0.25)*(2*math.PI)
    z:=x*x
    return x*(1+z*(-1.0/6+z*(1.0/120+z*(-1.0/5040+z*(1.0/362880-z/39916800)))))
}

// Base-two pitch, reduced to half an octave either side
// of the nearest integer. Clamp before constructing the normal exponent.
pitch_ratio :: #force_inline proc(pitch:f32)->f32 {
    p:=clamp(pitch,-120,120)
    n:=int(p+0.5 if p>=0 else p-0.5)
    t:=(p-f32(n))*math.LN2
    scale:=transmute(f32)(u32(n+127)<<23)
    return scale*(1+t*(1+t*(0.5+t*(1.0/6+t*(1.0/24+t*(1.0/120+t*(1.0/720+t/5040)))))))
}

// Specializing on the cart kind leaves one straight loop in each guest.
block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int,$kind:Kind) {
    v:=cast(^State)f.state
    out:=cast([^]s.Stereo)&planes[len(f.inputs)*s.QUANTUM]
    if v.muted {
        for pin in 0..<len(f.outputs) {
            for i in 0..<n {out[pin*s.QUANTUM+i]={}}
        }
        return
    }
    when ODIN_ARCH!=.wasm32 {if constant_span(f,v,planes,out,n,kind) {return}}
    for i in 0..<n {sample(f,v,kind,Planes{planes,out,i})}
}

sample :: #force_inline proc(f:^s.Frame,v:^State,kind:Kind,io:$T) {
    p:=v.p
    switch kind {
    case .MIDI:
        pitch:=int(f.note&127)
        gate:=f.note&0x8000!=0
        bend:=f32(i16(f.note>>16))/8192
        put(io,0,(f32(pitch-60)+bend*2)/12)
        put(io,1,10 if gate else 0)
        put(io,2,10*f32(f.note>>8&127)/127)
        put(io,3,10*f32(f.note>>40&127)/127)
        put(io,4,5*bend)
        put(io,5,10*f32(f.note>>32&127)/127)
        displayed:=pitch-60 if pitch>=60 && pitch<=76 else pitch%12
        f.cursor=u32(1)<<uint(displayed) if gate else 0
    case .Octave: put(io,0,cv(io,0)+p[0])
    case .LFO:
        t:=advance(v,pitch_ratio(p[2]))
        put(io,0,5*sine_cycle(t))
        put(io,1,5-20*abs(t-0.5))
    case .Gain: put(io,0,p[0]*cv(io,0)*0.1*cv(io,1))
    case .Osc,.Wave:
        pitch,fm:=cv(io,0),cv(io,1)
        if kind==.Wave {pitch,fm=cv(io,3),cv(io,0)}
        t:=advance(v,261.6256*pitch_ratio(pitch+p[2]/12+fm*p[4]))
        sine:=5*sine_cycle(t)
        if kind==.Wave {
            put(io,0,sine*(1-p[3])+(10*t-5)*p[3])
        } else {
            put(io,0,sine)
            put(io,1,5-20*abs(t-0.5))
            put(io,2,10*t-5)
            put(io,3,5 if t<clamp(p[5]+0.1*p[6]*cv(io,3),0.01,0.99) else -5)
        }
    case .ADSR:
        gate:=cv(io,4)>1
        if !gate {v.attack=true}
        target,index:=f32(0),3
        if gate {
            if v.attack {target,index=1.1,0} else {target,index=p[2],1}
        }
        v.env+=(target-v.env)*v.coefficient[index]
        if v.env>=1 {v.attack=false}
        put(io,0,10*v.env)
    case .Noise:
        v.rng=v.rng*1664525+1013904223
        put(io,0,f32(i32(v.rng))*(5.0/2147483648))
    case .Mix:
        y:f32
        for i in 1..=4 {y+=cv(io,i)*p[i]*p[i]}
        put(io,0,p[0]*y*cv(io,0)*0.1)
    case .Filter:
        hz:=261.6256*pitch_ratio(10*p[0]-5+cv(io,0)*p[3])
        g:=clamp(hz*(2*math.PI/s.RATE),0.001,0.7)
        v.low+=g*v.band
        v.band+=g*(cv(io,3)-v.low-(1.5-p[2])*v.band)
        put(io,0,v.low)
    case .Scope: s.record(f,transmute(u32)cv(io,0))
    case .Out:
        velocity:=f32(f.note>>8&127)/127
        put(io,0,cv(io,0)*p[0]*0.025*velocity)
    }
}

// Reset parameter values only when the panel changes. The exact imported
// value is retained until its dial moves.
control :: proc(f:^s.Frame,words:s.Words,kind:Kind,seed:u32,params:[]f32,initial:[]f32,indices:[]int,defaults:[]int) -> bool {
    v:=cast(^State)f.state
    if v.rng!=0 && v.last==words {return false}
    if v.rng==0 {
        v.kind,v.rng,v.attack,v.p=kind,seed,true,params
    }
    copy(params,initial)
    v.last=words
    v.muted=words[0]&256==0
    for j,i in indices {
        value:=int(words[1]>>uint(8*i)&255)
        if value==defaults[i] {params[j]=initial[j];continue}
        x:=f32(value)*0.01
        if kind==.Octave {x=math.round(8*x-4)}
        if kind==.LFO && j==2 {x=10*x-5}
        if (kind==.Osc || kind==.Wave) && j==2 {x=24*x-12}
        params[j]=x
    }
    if kind==.ADSR {
        for &a,i in v.coefficient {a=(1000.0/s.RATE)*math.pow(f32(10000),-params[i])}
    }
    return true
}

wave :: #force_inline proc(io:$T,p:[]f32,t:f32,kind:Kind) {
    sine:=5*sine_cycle(t)
    if kind==.Wave {
        put(io,0,sine*(1-p[3])+(10*t-5)*p[3])
    } else {
        put(io,0,sine)
        put(io,1,5-20*abs(t-0.5))
        put(io,2,10*t-5)
        put(io,3,5 if t<clamp(p[5]+0.1*p[6]*cv(io,3),0.01,0.99) else -5)
    }
}

constant_span :: proc(f:^s.Frame,v:^State,planes,out:[^]s.Stereo,n:int,$kind:Kind)->bool {
    when ODIN_ARCH!=.wasm32 {
        // A MIDI span holds exactly one event until the next sample split.
        when kind==.MIDI {
            if n==0 {return true}
            sample(f,v,kind,Planes{planes,out,0})
            for pin in 0..<len(f.outputs) {
                dst:=out[pin*s.QUANTUM:pin*s.QUANTUM+n]
                value:=dst[0]
                for &y in dst {y=value}
            }
            return true
        }
        // A held pitch with no active FM needs one exponential per span.
        // Recheck both inputs after every edit, including audio-rate modulation.
        when kind==.Osc || kind==.Wave || kind==.LFO {
            p:=v.p
            hz:f32
            steady:=true
            when kind==.LFO {hz=pitch_ratio(p[2])}
            else {
                a,b:=0,1
                when kind==.Wave {a,b=3,0}
                pitch:=planes[a*s.QUANTUM].x
                fm:=planes[b*s.QUANTUM].x
                for i in 1..<n {
                    if planes[a*s.QUANTUM+i].x!=pitch || planes[b*s.QUANTUM+i].x!=fm {steady=false;break}
                }
                hz=261.6256*pitch_ratio(pitch+p[2]/12+fm*p[4])
            }
            if steady {
                // Keep the phase recurrence scalar. The independent wave
                // shapes below can then run in parallel across samples.
                phases:[s.QUANTUM]f32
                for i in 0..<n {phases[i]=advance(v,hz)}
                for t,i in phases[:n] {
                    io:=Planes{planes,out,i}
                    when kind==.LFO {
                        put(io,0,5*sine_cycle(t))
                        put(io,1,5-20*abs(t-0.5))
                    } else {wave(io,p,t,kind)}
                }
                return true
            }
        }
    }
    return false
}
