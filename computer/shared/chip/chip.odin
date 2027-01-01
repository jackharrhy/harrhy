// A single device clock executes a prewired signal graph. Control side owns
// construction, publication and reclamation. No calls to a UI VM on pull.
package chip

import "base:intrinsics"
import "core:mem"
import s "../../sdk/odin/signal"

Node :: struct {
    port, epoch, source, key, sink:u32, // source is one-based, zero means unplugged
    words:s.Words,
}
Cable :: struct { src, output, dst, input: u32 }
// The producer opens and closes instances. The device invokes one
// private processor per vector and copies planar stereo across the sandbox.
Loader :: struct {
    context_data:uintptr,
    open:proc "c"(uintptr,u32,u32,[^]u32)->uintptr,
    process:proc "c"(uintptr,[^]u32,u32,u32)->u32,
    close:proc "c"(uintptr),
    batch_width:proc "c"(uintptr)->int,
}
QUANTUM :: s.QUANTUM
HEADER :: 8+QUANTUM
Voice :: struct {
    attenuation:u32,
    poly, legacy:bool,
    replicas:[dynamic]^Voice,
    instance:uintptr,
    loader:Loader,
    packet:[]u32,
    controls:s.Words,
    refs:int,
    words:s.Words,
    version, phase:u32,
    frame:s.Frame,
}
Step :: struct {
    node:Node,
    state:^Voice,
    kernel:s.Kernel,
    inputs:[]^s.Stereo,
    // A normal poly cable uses one reusable vector per output.
    // Only a cable that crosses a mono stage needs all vectors at once.
    spill_inputs:[]bool,
    outputs:[]Output_Use,
    returns:[dynamic]Return,
    spills:[dynamic]Spill,
    group:int,
}
Return :: struct {target:^Voice, pcm:bool}
Output_Use :: struct {lane,sum:bool}
Spill :: struct {pin:int, samples:[]s.Stereo}
Schedule :: struct {
    legacy,poly:bool,
    parts:[]Part,
    steps:[]Step,
    boundaries:[dynamic]int,
    cables:[]Cable,
    external:bool,
    index:map[u32]int,
}
Chip :: struct {
    executor:Executor,
    keys:Keys,
    timeline:Timeline,
    voices:Polyphony,
    latest, pending, active, retired:^Schedule,
    last, offset:s.Stereo,
    transition:int,
    attenuation:u32,
    loss:s.Stereo,
    needs_fade:bool,
    frames:u64,
    origin_us,room_frame:i64,
    synced:bool,
}

release_plan :: proc(p:^Schedule) {
    if p==nil {return}
    free_parts(p)
    for step in p.steps {
        if step.state==nil {continue}
        delete(step.inputs)
        delete(step.spill_inputs)
        delete(step.outputs)
        delete(step.returns)
        for store in step.spills {delete(store.samples)}
        delete(step.spills)
        v:=step.state
        v.refs-=1
        if v.refs==0 {
            for replica in v.replicas {free_voice(replica)}
            delete(v.replicas)
            free_voice(v)
        }
    }
    delete(p.steps)
    delete(p.cables)
    delete(p.boundaries)
    delete(p.index)
    free(p)
}

destroy :: proc(c:^Chip) {
    delete(c.timeline.incoming)
    delete(c.timeline.pending)
    release_plan(c.pending)
    release_plan(c.active)
    release_plan(c.retired)
    c^={}
}

lookup :: proc(p:^Schedule,port:u32) -> ^Step {
    if p!=nil {
        if i,ok:=p.index[port]; ok {return &p.steps[i]}
    }
    return nil
}

publish :: proc(step:^Step, words:s.Words) {
    step.node.words=words
    v:=step.state
    intrinsics.atomic_add(&v.version,u32(1))
    for word,i in words {intrinsics.atomic_store(&v.words[i],word)}
    intrinsics.atomic_add(&v.version,u32(1))
}

bake :: proc(c:^Chip,nodes:[]Node,cables:[]Cable,loader:Loader={},bind:Resolver=nil) -> bool {
    release_plan(intrinsics.atomic_exchange(&c.retired,nil))
    if c.latest==nil && len(nodes)==0 {return true}
    same:=c.latest!=nil && len(c.latest.steps)==len(nodes)
    if same {
        same=len(c.latest.cables)==len(cables)
        if same {for wire,i in cables {if c.latest.cables[i]!=wire {same=false;break}}}
    }
    for n,i in nodes {
        // UI transports publish in port order. Unordered batches go through
        // full validation, which also rejects duplicate port leases.
        if i>0 && nodes[i-1].port>=n.port {same=false; break}
        old:=lookup(c.latest,n.port)
        if old==nil || old.node.epoch!=n.epoch || old.node.source!=n.source ||
           old.node.key!=n.key || old.node.sink!=n.sink || (old.node.words[0]~n.words[0])&(s.RETURN_PROVIDER|s.RETURN_RECEIVER)!=0 {same=false; break}
    }
    if same {
        for n in nodes {
            step:=lookup(c.latest,n.port)
            if step.node.words!=n.words { publish(step,n.words) }
        }
        return true
    }
    return compile(c,nodes,cables,bind,loader)
}

root :: proc(parent:[]int,i:int) -> int {
    p:=i
    for parent[p]!=p {
        parent[p]=parent[parent[p]]
        p=parent[p]
    }
    return p
}

Resolver :: #type proc(u32)->(s.Kernel,bool)

compile :: proc(c:^Chip,nodes:[]Node,cables:[]Cable,bind:Resolver,loader:Loader={}) -> bool {
    release_plan(intrinsics.atomic_exchange(&c.retired,nil))
    by_port:=make(map[u32]int)
    defer delete(by_port)
    parent:=make([]int,len(nodes))
    defer delete(parent)
    for &v,i in parent {v=i}
    upstream:=make([]int,len(nodes))
    defer delete(upstream)
    degree:=make([]int,len(nodes))
    defer delete(degree)
    edges:=make([][dynamic]Cable,len(nodes))
    defer {
        for list in edges {delete(list)}
        delete(edges)
    }
    p:=new(Schedule)
    p.steps=make([]Step,len(nodes))
    p.cables=make([]Cable,len(cables))
    copy(p.cables,cables)
    p.external=bind==nil
    accepted:=false
    defer if !accepted {release_plan(p)}
    for n,i in nodes {
        if _,exists:=by_port[n.port]; exists {return false}
        by_port[n.port]=i
        k:s.Kernel
        v:^Voice
        if old:=lookup(c.latest,n.port); old!=nil && old.node.epoch==n.epoch && old.node.key==n.key && (old.node.words[0]~n.words[0])&s.RETURN_RECEIVER==0 {
            v,k=old.state,old.kernel
        } else {
            v=new(Voice)
            if p.external {
                if !load_voice(v,&k,loader,n) {free(v);return false}
            } else {
                desc,ok:=bind(n.key)
                if !ok {free(v);return false}
                k=desc
                v.frame.state=mem.alloc(k.state_bytes) or_else nil
                if k.state_bytes!=0 && v.frame.state==nil {free(v);return false}
                v.frame.outputs=make([]s.Stereo,k.outputs)
            }
            points:=k.trace
            if n.words[0]&s.RETURN_RECEIVER!=0 && points==0 {points=s.SCOPE_POINTS}
            v.frame.trace=make([]u32,points)
        }
        v.refs+=1
        p.poly=p.poly || v.poly
        p.legacy=p.legacy || v.legacy
        p.steps[i]={node=n,state=v,kernel=k,inputs=make([]^s.Stereo,k.inputs),spill_inputs=make([]bool,k.inputs),outputs=make([]Output_Use,k.outputs)}
        if n.sink>1 || (n.sink!=0 && k.outputs==0) {return false}
    }
    for link in cables {
        a,src_ok:=by_port[link.src]
        b,dst_ok:=by_port[link.dst]
        if !src_ok || !dst_ok {return false}
        outputs:=p.steps[a].state.frame.outputs
        inputs:=p.steps[b].inputs
        if link.output>=u32(p.steps[a].kernel.outputs) || link.input>=u32(len(inputs)) || inputs[link.input]!=nil {return false}
        poly:=p.steps[a].state.poly
        stride:=(2 if poly else 1)*(QUANTUM if p.external else 1)
        offset:=QUANTUM if poly && p.steps[b].state.poly else 0
        inputs[link.input]=&outputs[int(link.output)*stride+offset]
        use:=&p.steps[a].outputs[link.output]
        if poly && offset==0 {use.sum=true} else {use.lane=true}
        if p.external && int(link.input)+1==len(inputs) && link.output==0 &&
           nodes[a].words[0]&s.RETURN_RECEIVER!=0 && !poly && p.steps[a].kernel.trace==0 && p.steps[a].kernel.outputs==2 {
            upstream[b]=a+1
        }
        parent[root(parent,b)]=root(parent,a)
        degree[b]+=1
        append(&edges[a],link)
    }
    if p.external {
        // The register side is evaluated before its provider. The PCM side
        // becomes available after it. Add those dependencies before sorting
        // so even a consumer created before the provider sees this block.
        claimed:=make([]bool,len(nodes))
        defer delete(claimed)
        for &step,i in p.steps {
            if step.node.words[0]&s.RETURN_PROVIDER==0 || step.state.poly || step.kernel.outputs<=s.BANK_SLOTS || step.kernel.inputs==0 {continue}
            for next:=upstream[i];next!=0;next=upstream[next-1] {
                j:=next-1
                if claimed[j] {return false}
                claimed[j]=true
                branch:=&p.steps[j]
                pcm:=branch.outputs[1].lane
                append(&step.returns,Return{branch.state,pcm})
                if pcm {
                    for edge in edges[j] {
                        if edge.output!=1 {continue}
                        degree[by_port[edge.dst]]+=1
                        append(&edges[i],edge)
                    }
                }
            }
        }
    }
    queue:=make([dynamic]int,0,len(nodes))
    defer delete(queue)
    for n,i in degree {if n==0 {append(&queue,i)}}
    for i:=0;i<len(queue);i+=1 {
        for edge in edges[queue[i]] {
            dst:=by_port[edge.dst]
            degree[dst]-=1
            if degree[dst]==0 {append(&queue,dst)}
        }
    }
    if len(queue)!=len(nodes) {return false}
    // Keep each connected component contiguous without changing the
    // topological order within it. Independent components need no barriers.
    cursor:=make([]int,len(nodes))
    defer delete(cursor)
    for j in queue {cursor[root(parent,j)]+=1}
    offset:=0
    for &n in cursor {
        if n==0 {continue}
        size:=n
        n=offset
        offset+=size
        append(&p.boundaries,offset)
    }
    p.index=make(map[u32]int)
    // Drain terminal mono monitors after all voices have been summed.
    if p.poly {
        order:=make([]int,len(queue))
        defer delete(order)
        pos:=0
        for terminal in ([2]bool{false,true}) {
            for j in queue {
                if (!p.steps[j].state.poly && len(edges[j])==0)==terminal {
                    order[pos]=j
                    pos+=1
                }
            }
        }
        copy(queue[:],order)
    }
    sorted:=make([]Step,len(nodes))
    for j in queue {
        group:=root(parent,j)
        i:=cursor[group] if !p.poly else len(p.index)
        cursor[group]+=1
        sorted[i]=p.steps[j]
        p.index[nodes[j].port]=i
        publish(&sorted[i],nodes[j].words)
    }
    delete(p.steps)
    p.steps=sorted
    if p.poly {wire_groups(p); prepare_parts(p,c.executor,loader)}
    c.latest=p
    release_plan(intrinsics.atomic_exchange(&c.pending,p))
    accepted=true
    return true
}

monitor :: proc(c:^Chip, port, epoch:u32, dst:[]u32) -> int {
    step:=lookup(c.latest,port)
    if step==nil || step.node.epoch!=epoch {return 0}
    if len(dst)==0 {return 1+len(step.state.frame.trace)}
    v:=step.state
    trace:=v.frame.trace
    cursor:=int(intrinsics.atomic_load(&v.phase))
    dst[0]=u32(cursor)
    n:=min(len(trace),len(dst)-1)
    for i in 0..<n {dst[i+1]=intrinsics.atomic_load(&trace[(cursor+len(trace)-n+i)%len(trace)])}
    return n+1
}

// A cable edit can reorder the schedule without changing any instrument.
// A held chord is still playing on the same stores in that case.
same_processors :: proc(old,next:^Schedule)->bool {
    if old==nil || len(old.steps)!=len(next.steps) || old.poly!=next.poly { return false }
    for step in next.steps {
        prior:=lookup(old,step.node.port)
        if prior==nil || prior.state!=step.state { return false }
    }
    return true
}

// One coherent pair per listener. Slew on the sample clock so a sudden
// camera move cannot click. This touches only the final speaker mix.
locate :: proc(c:^Chip, attenuation:u32) {
    intrinsics.atomic_store(&c.attenuation,attenuation)
}

// Room speakers share the device with other desktops. Apply listener loss
// only at that output, leaving signal cables and sibling rooms untouched.
locate_output :: proc(c:^Chip, port,epoch,attenuation:u32) {
    step:=lookup(c.latest,port)
    if step!=nil && step.node.epoch==epoch && step.node.sink!=0 {
        intrinsics.atomic_store(&step.state.attenuation,attenuation)
    }
}

render :: proc(c:^Chip,out:[]f32) {
    // The web worker publishes with an empty pull while rebuilding its
    // mailbox. Consume the transition only when we emit its first sample.
    changed:=c.needs_fade
    defer c.needs_fade=changed
    if intrinsics.atomic_load(&c.retired)==nil {
        if p:=intrinsics.atomic_exchange(&c.pending,nil); p!=nil {
            old:=c.active
            c.active=p
            c.voices.browser_capacity=0
            if !same_processors(old,p) {
                c.voices.debt_ns,c.voices.pressure_frames=0,0
                c.voices.attack_frames,c.voices.previous=0,0
                c.voices.cost_ns,c.voices.serial_ns,c.voices.lanes=0,0,0
            }
            intrinsics.atomic_store(&c.retired,old)
            changed=true
        }
    }
    if c.active==nil {return}
    defer if c.synced {c.room_frame+=i64(len(out)/2)}
    if len(c.active.steps)>0 {intrinsics.atomic_add(&c.frames,u64(len(out)/2))}
    for &step in c.active.steps {
        v:=step.state
        v.frame.inputs=step.inputs
        version:=intrinsics.atomic_load(&v.version)
        // Keep the previous coherent settings instead of spinning on the producer.
        if version&1==0 {
            words:s.Words
            for &w,i in words {w=intrinsics.atomic_load(&v.words[i])}
            if version==intrinsics.atomic_load(&v.version) {
                if words[3]==s.CLOCK_REQUEST {
                    // Word four is a local edit serial on the panel side.
                    // The processor sees only the delivery clock.
                    words[4]=1+u32(c.room_frame%s.ROOM_PERIOD) if c.synced else 0
                }
                if c.active.external {v.controls=words}
                else {changed=step.kernel.configure(&v.frame,words) || changed}
            }
        }
    }
    a:=intrinsics.atomic_load(&c.attenuation)
    target:=s.Stereo{f32(a&65535),f32(a>>16)}/65535
    spatial:=a!=0 || c.loss!=(s.Stereo{})
    // Tile the mix, not the device request. Keep one signal chain hot
    // across a vector instead of walking every unrelated rack per sample.
    for at:=0;at<len(out)/2;at+=128 {
        tile:[128]s.Stereo
        mix:=tile[:min(len(tile),len(out)/2-at)]
        lo:=0
        if c.active.external {
            changed=render_external(c,mix) || changed
        } else {
        for hi in c.active.boundaries {
            steps:=c.active.steps[lo:hi]
            for &y in mix {
                for &step in steps {
                    step.kernel.sample(&step.state.frame)
                    if step.node.sink!=0 {y+=step.state.frame.outputs[0]}
                }
            }
            lo=hi
        }
        }
        for y,i in mix {
            sample:=y
            if changed {c.transition,c.offset,changed=s.FADE,c.last-y,false}
            if c.transition>0 {
                sample+=c.offset*(f32(c.transition)/s.FADE)
                c.transition-=1
            }
            c.last=sample
            if spatial {
                for &v,k in sample {
                    c.loss[k]+=clamp(target[k]-c.loss[k],-1.0/256,1.0/256)
                    v*=1-c.loss[k]
                }
            }
            for a,j in sample {out[2*(at+i)+j]=clamp(out[2*(at+i)+j]+a,-1,1)}
        }
    }
    for &step in c.active.steps {
        intrinsics.atomic_store(&step.state.phase,step.state.frame.cursor)
    }
}

run_block :: proc(step:^Step,mix:[]s.Stereo,lane:int,event:u64,sounding:^bool,onset:^int=nil) -> bool {
    v:=step.state
    count:=len(mix)
    fill_packet(step,v.packet,step.inputs,-1,lane,event,count)
    if step.node.words[0]&s.RETURN_PROVIDER!=0 && !v.poly && step.kernel.trace==0 &&
       len(step.outputs)>s.BANK_SLOTS && len(step.inputs)>0 {
        planes:u32
        bank:=cast(^s.Register_Bank)&v.packet[HEADER+2*QUANTUM*(len(step.inputs)-1)]
        if bank[0]==s.BANK_MAGIC {
            // Only the scheduler assigns return offsets, never cart data.
            for &word in bank[1:] {word &= 65535}
            for r in step.returns {
                if !r.pcm {continue}
                slot:=s.bank_address(r.target.controls)
                if slot<=s.BANK_SLOTS && bank[slot]>>s.RETURN_SHIFT==0 {
                    planes+=1
                    bank[slot]|=planes<<s.RETURN_SHIFT
                }
            }
        }
        // Header word 8 is unused by trace-free kernels. Limit sandbox
        // copies to the active prefix. The owned allocation stays fixed.
        v.packet[8]=u32(len(v.packet))-(s.BANK_SLOTS-planes)*2*QUANTUM
    }
    ok:=v.loader.process(v.instance,raw_data(v.packet),u32(len(v.packet)),u32(count))==1
    return consume_packet(step,v.packet,mix,lane,sounding,onset,ok)
}

fill_packet :: proc(step:^Step,packet:[]u32,inputs:[]^s.Stereo,slot,lane:int,event:u64,count:int) {
    v:=step.state
    copy(packet[:5],v.controls[:])
    if v.poly {packet[5],packet[6],packet[7]=u32(lane),u32(event),u32(event>>32)}
    planes:=cast([^]s.Stereo)&packet[HEADER] if len(packet)>HEADER else nil
    // Block ports (e.g. timed register bursts) can occupy the whole plane
    // even on a one-frame tail. Mono planes always have QUANTUM storage.
    length:=count if v.poly else QUANTUM
    for input,j in inputs {
        dst:=planes[j*QUANTUM:j*QUANTUM+length]
        start:=lane*QUANTUM if step.spill_inputs[j] else 0
        if slot>=0 {start=slot*QUANTUM}
        if input!=nil {copy(dst,(cast([^]s.Stereo)input)[start:start+length])}
        else {mem.zero_slice(dst)}
    }
}

consume_packet :: proc(step:^Step,packet:[]u32,mix:[]s.Stereo,lane:int,sounding:^bool,onset:^int,ok:bool)->bool {
    v:=step.state
    count:=len(mix)
    planes:=cast([^]s.Stereo)&packet[HEADER] if len(packet)>HEADER else nil
    stride:=QUANTUM*(2 if v.poly else 1)
    outputs:=step.outputs
    if step.node.words[0]&s.RETURN_PROVIDER!=0 && len(outputs)>s.BANK_SLOTS && !v.poly {
        outputs=outputs[:len(outputs)-s.BANK_SLOTS]
    }
    for use,pin in outputs {
        sink:=pin==0 && step.node.sink!=0
        if !use.lane && !use.sum && !sink {continue}
        base:=pin*stride
        first:=(len(step.inputs)+pin)*QUANTUM
        length:=QUANTUM if !v.poly && !sink else count
        src:=planes[first:first+length]
        if !ok {mem.zero_slice(src)}
        if sink && onset!=nil && onset^==0 {
            for y,i in src {
                if max(abs(y.x),abs(y.y))>0.000001 {onset^=i+1;break}
            }
        }
        gain:=s.Stereo{1,1}
        if sink {
            a:=intrinsics.atomic_load(&v.attenuation)
            gain-=s.Stereo{f32(a&65535),f32(a>>16)}/65535
        }
        route(src,v.frame.outputs[base:],mix,use,v.poly,sink,sounding,gain)
    }
    for spill in step.spills {
        at:=spill.pin*stride+QUANTUM
        copy(spill.samples[lane*QUANTUM:lane*QUANTUM+count],v.frame.outputs[at:at+count])
    }
    if step.kernel.trace==0 && len(v.frame.trace)!=0 {s.record(&v.frame,0)}
    if len(step.returns)>0 {
        meters:=cast(^s.Register_Bank)&planes[(len(step.inputs)+len(step.outputs)-1-s.BANK_SLOTS)*QUANTUM]
        for r in step.returns {
            target:=r.target
            slot:=s.bank_address(target.controls)
            point:u32
            if ok && meters[0]==s.METER_MAGIC && slot<=s.BANK_SLOTS {
                point=meters[slot]&65535
                offset:=int(meters[slot]>>s.RETURN_SHIFT)
                if r.pcm && offset>0 && offset<=s.BANK_SLOTS {
                    start:=(len(step.inputs)+len(step.outputs)-1-s.BANK_SLOTS+offset)*QUANTUM
                    copy(target.frame.outputs[QUANTUM:QUANTUM+count],planes[start:start+count])
                }
            }
            // The sender already advanced once this quantum, including if
            // unplugged. Fill the reserved point before publishing its cursor.
            frame:=&target.frame
            at:=(int(frame.cursor)+len(frame.trace)-1)%len(frame.trace)
            intrinsics.atomic_store(&frame.trace[at],point | point<<16)
        }
    }
    if !ok {return false}
    if step.kernel.trace>0 {
        for x in packet[8:8+min(int(packet[6]),count)] {s.record(&v.frame,x)}
    } else if v.poly {v.frame.cursor|=packet[5]} else if len(v.frame.trace)==0 {v.frame.cursor=packet[5]}
    return packet[7]!=0
}
