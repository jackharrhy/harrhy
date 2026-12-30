// Stereo spectrum for visual instruments. All analysis happens at display
// cadence, on the newest samples in the monitor, never on the audio thread.
package spectrum

import "core:math"
import le "core:encoding/endian"

// The monitor prefix is the sample cursor. The remaining words are
// chronological packed stereo pairs. A visual can request just the tail.
unpack :: proc(data:[]byte,pcm:[][2]f32) -> (peak:f32) {
    if len(data)<4+len(pcm)*4 {return}
    start:=len(data)-len(pcm)*4
    for &x,i in pcm {
        word,_:=le.get_u32(data[start+4*i:],.Little)
        x={f32(i16(word))/32767,f32(i16(word>>16))/32767}
        peak=max(peak,abs(x.x),abs(x.y))
    }
    return
}

N :: 2048
BANDS :: 64
Bins :: [BANDS]f32
Analysis :: struct {
    bins:Bins,
    window:[N]f32,
    roots:[N/2]complex64,
    reverse:[N]int,
    z:[N]complex64,
    ready:bool,
}

prepare :: proc(a:^Analysis) {
    for i in 0..<N {
        angle:=f32(i)*(2*math.PI/N)
        a.window[i]=0.5-0.5*math.cos(angle)
        if i<N/2 {a.roots[i]=complex(math.cos(angle),-math.sin(angle))}
        j:=i
        for bit:=1;bit<N;bit*=2 {
            a.reverse[i]=2*a.reverse[i]+(j&1)
            j>>=1
        }
    }
    a.ready=true
}

// Pack left and right into one complex FFT. The sum of squared magnitudes
// at conjugate bins preserves energy even when the channels cancel in mono.
update :: proc(a:^Analysis,samples:[][2]f32) {
    if !a.ready {prepare(a)}
    n:=min(len(samples),N)
    for i in 0..<N {
        x:[2]f32
        if i>=N-n {x=samples[len(samples)-N+i]}
        a.z[a.reverse[i]]=complex(x.x*a.window[i],x.y*a.window[i])
    }
    for half:=1;half<N;half*=2 {
        for base:=0;base<N;base+=2*half {
            for j in 0..<half {
                even:=a.z[base+j]
                odd:=a.z[base+j+half]*a.roots[j*(N/(2*half))]
                a.z[base+j],a.z[base+j+half]=even+odd,even-odd
            }
        }
    }
    // One bin at low frequencies, progressively wider groups toward Nyquist.
    first:=1
    for &level,i in a.bins {
        stop:=min(N/2,max(first+1,int(math.pow(f32(N/2),f32(i+1)/BANDS)+0.5)))
        power:f32
        for k in first..<stop {
            x,y:=a.z[k],a.z[N-k]
            power=max(power,real(x)*real(x)+imag(x)*imag(x)+real(y)*real(y)+imag(y)*imag(y))
        }
        level=math.sqrt(power)*(2.0/N)
        first=stop
    }
}

db_height :: proc(amplitude:f32) -> f32 {
    return clamp(1+math.log10(max(0.0001,amplitude))/4,0,1)
}
