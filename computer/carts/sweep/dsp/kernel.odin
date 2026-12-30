package sweep_dsp

import a "../../../sdk/odin/audio"
import s "../../../sdk/odin/signal"

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State),outputs=1,prepare=prepare,release=release,configure=configure,sample=sample}
}

configure :: proc(f:^s.Frame, words:s.Words) -> bool {
    v:=cast(^State)f.state
    playing:=words[0]&256!=0
    changed:=playing!=v.playing
    if changed {
        v.playing,v.count,v.next=playing,0,0
        v.clock=int(words[3]%a.SWEEP_PERIOD) if playing else 0
        for v.next<len(v.notes) && v.notes[v.next].when_at<v.clock {v.next+=1}
    }
    v.advance=50+min(int(words[1]&255),100)
    v.tail=960+min(int(words[1]>>8&255),100)*96
    return changed
}

// The sorted crossing cursor visits only new notes. Every overlapping
// release owns a voice allocated at patch publication, never on pull.
sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    f.outputs[0]={}
    if v.playing {
        end:=v.clock+v.advance
        for {
            for v.next<len(v.notes) && v.notes[v.next].when_at<end {
                v.voices[v.count]={index=v.next}
                v.next+=1
                v.count+=1
            }
            if end<a.SWEEP_PERIOD {break}
            end-=a.SWEEP_PERIOD
            v.next=0
        }
        v.clock=end
        for i:=0;i<v.count; {
            tone:=&v.voices[i]
            n:=v.notes[tone.index]
            fade:=1-f32(tone.age)/f32(v.tail)
            amp:=(1-4*abs(tone.phase-0.5))*0.16*min(1,f32(tone.age)/36)*fade*fade
            f.outputs[0]+=s.Stereo{1-n.pan,1+n.pan}*amp
            tone.phase+=n.frequency
            if tone.phase>=1 {tone.phase-=1}
            tone.age+=1
            if tone.age>=v.tail {
                v.count-=1
                v.voices[i]=v.voices[v.count]
            } else {i+=1}
        }
    }
    f.cursor=u32(v.clock)
}
