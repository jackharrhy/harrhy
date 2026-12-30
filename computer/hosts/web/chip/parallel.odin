package audio_device

import "base:runtime"
import patch "../../../shared/chip"
import s "../../../sdk/odin/signal"

foreign import env "env"
@(default_calling_convention="c")
foreign env {
    dsp_start :: proc(slot,words:int) ---
    dsp_finish :: proc(slot:int) ---
}

parallelism:int
mail:[]u32
local:[s.MIDI_KEYS]patch.Playing

width :: proc(_:rawptr)->int {return parallelism}

@(export)
parallel :: proc "c"(n:int) {
    parallelism=n
    if n>0 {device.executor={nil,width,dispatch}}
}

// Worker stores are private. Transfer only the assigned MIDI events, the
// reduced bus and outputs crossing the polyphonic / mono boundary.
prepare_mailbox :: proc() {
    patch.render(&device,nil)
    if device.active==nil {return}
    words:=2+3*s.MIDI_KEYS+2*s.QUANTUM
    for step in device.active.steps {
        if !step.state.poly {break}
        words+=1
        for use in step.outputs {if use.sum {words+=2*s.QUANTUM}}
    }
    if len(mail)<words {
        delete(mail)
        mail=make([]u32,words)
    }
}

@(export)
mail_ptr :: proc "c"()->uintptr {return uintptr(raw_data(mail))}
@(export)
mail_words :: proc "c"()->int {return len(mail)}
@(export)
lanes :: proc "c"()->int {
    if device.active==nil {return 1}
    return max(1,min(parallelism,len(device.active.parts)))
}
@(export)
protected_frames :: proc "c"()->u32 {return u32(device.voices.peaks)}

exchange :: proc(part:^patch.Part,n,offset:int,send:bool)->int {
    i:=offset
    if send {mail[i]=u32(part.changed)} else {part.changed=mail[i]!=0}
    i+=1
    samples:=(cast([^]u32)&part.mix[0])[:2*n]
    if send {copy(mail[i:],samples)} else {copy(samples,mail[i:])}
    i+=2*n
    for step in part.steps {
        v:=step.state
        if send {mail[i]=v.frame.cursor} else {v.frame.cursor=mail[i]}
        i+=1
        for use,pin in step.outputs {
            if !use.sum {continue}
            data:=(cast([^]u32)&v.frame.outputs[pin*2*s.QUANTUM])[:2*n]
            if send {copy(mail[i:],data)} else {copy(data,mail[i:])}
            i+=2*n
        }
    }
    return i
}

dispatch :: proc(_:rawptr,jobs,_:int,data:rawptr,run:proc(rawptr,int,int))->int {
    b:=cast(^patch.Batch)data
    for job in b.parts[:jobs] {
        if job.job==0 {continue}
        mail[0],mail[1]=u32(b.frames),u32(b.parts[job.job].population)
        i:=2
        for note in b.notes {
            if note.worker!=job.job {continue}
            mail[i],mail[i+1],mail[i+2]=u32(note.address),u32(note.event),u32(note.event>>32)
            i+=3
        }
        dsp_start(job.job,i)
    }
    if b.parts[0].population!=0 {run(data,0,0)}
    for job in b.parts[:jobs] {
        if job.job==0 {continue}
        dsp_finish(job.job)
        i:=0
        for &note in b.notes {
            if note.worker==job.job {note.sounding=mail[i]!=0; i+=1}
        }
        exchange(&b.parts[job.job],b.frames,i,false)
    }
    return jobs
}

@(export)
work :: proc "c"()->int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    frames,count:=int(mail[0]),int(mail[1])
    for &note,j in local[:count] {
        i:=2+3*j
        note={address=int(mail[i]),lane=int(mail[i]),event=u64(mail[i+1])|u64(mail[i+2])<<32}
    }
    steps:=device.active.steps
    k:=0
    for k<len(steps) && steps[k].state.poly {k+=1}
    parts:=[1]patch.Part{{steps=steps[:k]}}
    if len(device.active.parts)>0 {parts[0]=device.active.parts[0]}
    parts[0].population=count
    batch:=patch.Batch{parts=parts[:],notes=local[:count],frames=frames}
    patch.render_part(&batch,0,0)
    for note,i in batch.notes {mail[i]=u32(note.sounding)}
    return exchange(&parts[0],frames,count,true)
}
