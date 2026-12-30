package chip

import "core:mem"
import "core:time"
import s "../../sdk/odin/signal"

Executor :: struct {
    data:rawptr,
    prepare:proc(rawptr)->int,
    run:proc(rawptr,int,int,rawptr,proc(rawptr,int,int))->int,
}
Owner :: struct {serial:u16, index:u16}
Part :: struct {
    population,job:int,
    elapsed_ns:f64,
    steps:[]Step,
    indices:[]int,
    tiles:[]Tile,
    mix:[QUANTUM]s.Stereo,
    changed:bool,
}

load_voice :: proc(v:^Voice,k:^s.Kernel,loader:Loader,n:Node)->bool {
    if loader.open==nil {return false}
    shape:[4]u32
    v.instance=loader.open(loader.context_data,n.port,n.epoch,raw_data(shape[:]))
    if v.instance==0 {return false}
    v.loader=loader
    v.loader.context_data=0
    k.inputs,k.outputs,k.trace=int(shape[0]),int(shape[1]),int(shape[2])
    v.packet=make([]u32,HEADER+2*QUANTUM*(k.inputs+k.outputs))
    v.poly=shape[3]!=0
    v.legacy=shape[3]==1
    v.frame.outputs=make([]s.Stereo,k.outputs*QUANTUM*(2 if v.poly else 1))
    return true
}

free_voice :: proc(v:^Voice) {
    if v.instance!=0 {v.loader.close(v.instance)}
    delete(v.packet)
    free(v.frame.state)
    delete(v.frame.outputs)
    delete(v.frame.trace)
    free(v)
}

free_parts :: proc(p:^Schedule) {
    if len(p.parts)==0 {return}
    for part in p.parts {
        for tile in part.tiles {
            delete(tile.inputs)
            delete(tile.outputs)
            delete(tile.packets)
        }
        delete(part.tiles)
        delete(part.indices)
    }
    for part in p.parts[1:] {
        for step in part.steps {delete(step.inputs)}
        delete(part.steps)
    }
    delete(p.parts)
    p.parts=nil
}

// Split only a lane-independent front end. A mono feed back into a
// polyphonic processor is a barrier and uses the ordinary ordered plan.
prepare_parts :: proc(p:^Schedule,executor:Executor,loader:Loader) {
    if executor.prepare==nil || p.legacy {return}
    n:=0
    for step in p.steps {
        if !step.state.poly {continue}
        if step.group!=0 || step.kernel.trace!=0 {return}
        n+=1
    }
    if n==0 {return}
    width:=executor.prepare(executor.data)
    if width<1 || (width==1 && loader.batch_width==nil) {return}
    p.parts=make([]Part,width)
    p.parts[0].steps=p.steps[:n]
    for worker in 1..<width {
        part:=&p.parts[worker]
        part.steps=make([]Step,n)
        for step,i in p.steps[:n] {
            v:=step.state
            if len(v.replicas)<worker {
                replica:=new(Voice)
                when ODIN_ARCH==.wasm32 {
                    // The worker owns the Wasm instance. Only reduction buffers live here.
                    replica.frame.outputs=make([]s.Stereo,len(v.frame.outputs))
                } else {
                    k:s.Kernel
                    if !load_voice(replica,&k,loader,step.node) ||
                       !replica.poly || replica.legacy || k.trace!=0 ||
                       k.inputs!=step.kernel.inputs || k.outputs!=step.kernel.outputs {
                        free_voice(replica)
                        free_parts(p)
                        return
                    }
                }
                append(&v.replicas,replica)
            }
            part.steps[i]=step
            part.steps[i].state=v.replicas[worker-1]
            when ODIN_ARCH==.wasm32 {part.steps[i].inputs=nil; continue}
            part.steps[i].inputs=make([]^s.Stereo,len(step.inputs))
        }
        when ODIN_ARCH==.wasm32 {continue}
        for wire in p.cables {
            dst:=p.index[wire.dst]
            if dst>=n {continue}
            src:=part.steps[p.index[wire.src]].state
            part.steps[dst].inputs[wire.input]=&src.frame.outputs[(2*int(wire.output)+1)*QUANTUM]
        }
    }
    if loader.batch_width!=nil {
        for &part,i in p.parts {
            when ODIN_ARCH==.wasm32 {if i!=0 {break}} else {_=i}
            prepare_tiles(p,&part,loader)
        }
    }
    if width==1 && len(p.parts[0].tiles)==0 {free_parts(p)}
}

// Transpose just the independent polyphonic prefix. Keep per-processor
// note order and the existing reduction order. Never interleave sinks.
Tile :: struct {
    packets:[]u32,
    inputs:[]^s.Stereo,
    outputs:[]s.Stereo,
}

prepare_tiles :: proc(p:^Schedule,part:^Part,loader:Loader) {
    width:=max(int)
    sinks:=0
    for step in part.steps {
        width=min(width,loader.batch_width(step.state.instance))
        if step.node.sink!=0 {sinks+=1}
        if width<2 || sinks>1 || len(step.spills)>0 {return}
    }
    part.indices=make([]int,width)
    part.tiles=make([]Tile,len(part.steps))
    for &tile,i in part.tiles {
        step:=part.steps[i]
        tile.packets=make([]u32,width*len(step.state.packet))
        tile.inputs=make([]^s.Stereo,len(step.inputs))
        tile.outputs=make([]s.Stereo,width*QUANTUM*len(step.outputs))
    }
    for wire in p.cables {
        dst:=p.index[wire.dst]
        if dst>=len(part.steps) {continue}
        src:=&part.tiles[p.index[wire.src]]
        part.tiles[dst].inputs[wire.input]=&src.outputs[int(wire.output)*width*QUANTUM]
    }
}

render_tiles :: proc(part:^Part,slot:int,notes:[]Playing,mix:[]s.Stereo) {
    width:=len(part.indices)
    n:=0
    remaining:=part.population
    for note,i in notes {
        if note.worker!=slot {continue}
        part.indices[n]=i
        n+=1
        remaining-=1
        if n<width && remaining!=0 {continue}
        for &step,k in part.steps {
            tile:=&part.tiles[k]
            v:=step.state
            words:=len(v.packet)
            for index,j in part.indices[:n] {
                voice:=notes[index]
                fill_packet(&step,tile.packets[j*words:][:words],tile.inputs,j,voice.lane,voice.event,len(mix))
            }
            ok:=v.loader.process(v.instance,raw_data(tile.packets),u32(n*words),u32(len(mix)))==1
            for index,j in part.indices[:n] {
                voice:=&notes[index]
                changed:=consume_packet(&step,tile.packets[j*words:][:words],mix,voice.lane,&voice.sounding,voice.onset,ok)
                part.changed=part.changed || changed
                for use,pin in step.outputs {
                    if !use.lane {continue}
                    src:=v.frame.outputs[(pin*2+1)*QUANTUM:][:len(mix)]
                    copy(tile.outputs[(pin*width+j)*QUANTUM:][:len(mix)],src)
                }
            }
        }
        n=0
    }
}

Batch :: struct {
    parts:[]Part,
    notes:[]Playing,
    frames,previous:int,
    start:time.Tick,
    deadline:f64,
}

render_part :: proc(data:rawptr,index,lane:int) {
    batch:=cast(^Batch)data
    slot:=batch.parts[index].job
    part:=&batch.parts[slot]
    begin:time.Tick
    when ODIN_ARCH!=.wasm32 {begin=time.tick_now()} else {_=begin}
    mix:=part.mix[:batch.frames]
    mem.zero_slice(mix)
    part.changed=false
    for &step,j in part.steps {
        v:=step.state
        if slot!=0 {v.controls=batch.parts[0].steps[j].state.controls}
        v.frame.cursor=0
        for use,pin in step.outputs {
            if use.sum {mem.zero_slice(v.frame.outputs[pin*2*QUANTUM:][:len(mix)])}
        }
    }
    // New attacks under a deadline still need per-note admission.
    if batch.deadline==0 && part.population>1 && len(part.tiles)>0 {
        render_tiles(part,slot,batch.notes,mix)
        when ODIN_ARCH!=.wasm32 {part.elapsed_ns=f64(time.tick_since(begin))}
        return
    }
    full:=false
    for &note,i in batch.notes {
        // Stable ownership keeps every envelope with its private Wasm store.
        if note.worker!=slot {continue}
        if full && i>=batch.previous {note.skipped=true;continue}
        for &step in part.steps {
            part.changed=run_block(&step,mix,note.lane,note.event,&note.sounding,note.onset) || part.changed
        }
        if batch.deadline>0 && i+1>=batch.previous && i+1<len(batch.notes) {
            when ODIN_ARCH!=.wasm32 {full=f64(time.tick_since(batch.start))>=batch.deadline}
        }
    }
    when ODIN_ARCH!=.wasm32 {part.elapsed_ns=f64(time.tick_since(begin))}
}

// Keep jobs on stable stores but wake only enough helpers for a useful
// slice of work. A single scheduling delay should not resize the pool.
dispatch_width :: proc(jobs:int,v:^Polyphony)->int {
    if jobs<=1 || v.serial_ns<=0 {return jobs}
    work:=v.serial_ns*f64(v.count)
    slice_ns:=1e9*QUANTUM/s.RATE/16.0
    if v.lanes>0 && v.lanes<=jobs &&
       work>=f64(v.lanes-1)*slice_ns*0.8 && work<=f64(v.lanes)*slice_ns*1.15 {return v.lanes}
    // Round up to a balanced number of passes over the jobs.
    need:=min(jobs,1+int(work/slice_ns))
    passes:=jobs/need
    return (jobs+passes-1)/passes
}

render_parts :: proc(c:^Chip,mix:[]s.Stereo,start:time.Tick,deadline:f64)->bool {
    parts:=c.active.parts
    when ODIN_ARCH==.wasm32 {parts=parts[:min(len(parts),c.executor.prepare(c.executor.data))]}
    v:=&c.voices
    batch:=Batch{parts,v.playing[:v.count],len(mix),v.previous,start,deadline}
    if v.offline || v.count<=v.previous {batch.deadline=0}
    // Keep held notes stable. Choose the lightest part for new attacks,
    // including repeated intervals that would collide with pitch modulo N.
    for &part in parts {part.population=0}
    for &note in batch.notes {
        owner:=v.owner[note.address]
        note.worker=-1
        if owner.serial==u16(note.event>>48) && int(owner.index)<len(parts) {
            note.worker=int(owner.index)
            parts[note.worker].population+=1
        }
    }
    for &note in batch.notes {
        if note.worker>=0 {continue}
        slot:=0
        for &part,i in parts {
            if part.population<parts[slot].population {slot=i}
        }
        v.owner[note.address]={u16(note.event>>48),u16(slot)}
        note.worker=slot
        parts[slot].population+=1
    }
    jobs:=0
    for &part,i in parts {
        if part.population==0 {continue}
        parts[jobs].job=i
        jobs+=1
    }
    if parts[0].population==0 {
        for &step in parts[0].steps {
            step.state.frame.cursor=0
            for use,pin in step.outputs {
                if use.sum {mem.zero_slice(step.state.frame.outputs[pin*2*QUANTUM:][:len(mix)])}
            }
        }
    }
    width:=jobs
    when ODIN_ARCH!=.wasm32 {width=dispatch_width(jobs,v)}
    if jobs==0 || (jobs==1 && parts[0].job==0) {
        if jobs==1 {render_part(&batch,0,0)}
        v.lanes=jobs
    } else {
        v.lanes=c.executor.run(c.executor.data,jobs,width,&batch,render_part)
    }
    when ODIN_ARCH!=.wasm32 {
        if jobs>0 && len(mix)==QUANTUM {
            elapsed:=0.0
            for job in parts[:jobs] {elapsed+=parts[job.job].elapsed_ns}
            cost:=elapsed/f64(v.count)
            if v.serial_ns<=0 {v.serial_ns=cost}
            else {v.serial_ns+=(min(cost,2*v.serial_ns)-v.serial_ns)*0.10}
        }
    }
    changed:=false
    for job in 0..<jobs {
        i:=parts[job].job
        part:=&parts[i]
        changed=part.changed || changed
        for &sample,j in mix {sample+=part.mix[j]}
        if i==0 {continue}
        for step,j in part.steps {
            dst:=parts[0].steps[j].state
            dst.frame.cursor|=step.state.frame.cursor
            for use,pin in step.outputs {
                if !use.sum {continue}
                at:=pin*2*QUANTUM
                for k in 0..<len(mix) {dst.frame.outputs[at+k]+=step.state.frame.outputs[at+k]}
            }
        }
    }
    return changed
}
