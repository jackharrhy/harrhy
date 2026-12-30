// Deterministic sink. Device deadlines advance during a simulated render.
// The real patch synthesizes each block. Only its publication time is virtual.
package main

import "core:fmt"
import "core:slice"
import "core:strings"
import "core:strconv"
import "../../../../hosts/native/odin/workers"
import audio "../../../../hosts/native/odin/audio"
import "../../../../shared/chip"

Request :: struct {ns,wake,cost:i64, frames:int}
Service :: struct {render,dispatch:i64}
Script :: struct {
    loss_only:bool,
    period:int,
    dedicated:bool,
    clock:[dynamic]Request,
    services:[dynamic]Service,
    expected:[dynamic][2]int,
    chord:i64,
    attacks,edits:[dynamic]i64,
}

dispose :: proc(s:^Script) {
    delete(s.clock)
    delete(s.services)
    delete(s.expected)
    delete(s.attacks)
    delete(s.edits)
}

ns_at :: proc(frames:int)->i64 {return i64(frames)*1_000_000_000/audio.RATE}

pattern :: proc(period,spacing,stall:int,seed:u32,mode:string)->Script {
    origin :: 1_000_000_000
    s:=Script{period=period,dedicated=period==160,chord=origin+150_000_000}
    frame,i:=0,0
    for frame<12*audio.RATE {
        n:=period
        if period==140 {n=(i+1)*20480/147-i*20480/147}
        req:=Request{origin+ns_at(frame),50_000,900_000,n}
        if spacing>0 && (i+int(seed)%spacing)%spacing<stall {req.wake=ns_at(n)+1}
        switch mode {
        case "cluster":
            // One near miss precedes a longer stall within the decay window.
            if i%750==150 || i%750==250 || i%750==251 {req.wake=ns_at(n)+1}
        case "burst": if i%450==40 {req.ns+=ns_at(n)}
        case "join": if i%450==40 {req.cost=ns_at(3*128)+500_000}
        case "ramp": if frame>=2*audio.RATE && frame<5*audio.RATE {req.cost=2_420_000}
        case "overload": if frame>=2*audio.RATE && frame<3*audio.RATE {req.cost=3_100_000}
        case "period": if frame>=4*audio.RATE && frame<8*audio.RATE {req.frames=period+1}
        }
        append(&s.clock,req)
        frame+=req.frames
        i+=1
    }
    rng:=seed
    stamp:=s.chord+150_000_000
    for _ in 0..<200 {
        rng=rng*1664525+1013904223
        stamp+=i64(17000+rng%16000)*1000
        append(&s.attacks,stamp)
    }
    for ms in 0..<145 {append(&s.edits,s.chord+150_000_000+80_000_000*i64(ms))}
    return s
}

Policy :: enum {Floor, Current, Loss}
simulate :: proc(g:Graph,loader:chip.Loader,s:^Script,name:string,policy:Policy) {
    nodes:=slice.reinterpret([]chip.Node,g.nodes)
    links:=slice.reinterpret([]chip.Cable,g.links)
    wire:=waveform(links)
    original:=links[wire]
    defer links[wire]=original
    d:Dispatch
    defer workers.stop_realtime(&d.pool)
    m:=new(audio.Mixer)
    defer free(m)
    c:=&m.chip
    defer chip.destroy(c)
    c.executor={&d,prepare,dispatch}
    // Wall time on the replay host must not change voice admission.
    c.voices.offline=true
    chip.prepare_midi(c)
    assert(chip.bake(c,nodes,links,loader))
    r:audio.Render_Ring
    audio.init_ring(&r,m,s.period,s.dedicated)
    defer delete(r.samples)
    r.tuning.loss_only=policy==.Loss
    markers:[200]u64
    c.timeline.markers=markers[:]
    c.timeline.measure_audio=true
    for r.queued/2<r.floor {
        audio.render_block(&r,r.queued/2,r.floor,s.clock[0].ns-ns_at(s.period))
        audio.commit_block(&r)
    }
    pcm:=make([]f32,2*(s.period+1))
    defer delete(pcm)
    job,mismatch:=0,0
    end,dispatch_delay,ready_at:i64
    goal:=r.floor
    changes,high,short,peak:=0,0,0,goal
    attack,edit,next,over:=0,0,0,0
    chord:=false
    latency:[200]int
    last_change,max_recovery:i64
    for req,i in s.clock {
        assert(req.frames<=len(pcm)/2)
        if len(s.expected)>0 && s.expected[i]!=([2]int{r.queued/2,goal}) {mismatch+=1}
        received:=audio.take(&r,pcm[:req.frames*2],req.ns)
        if received<req.frames {short+=1}
        pos:=r.consumed-r.missing
        for next<len(s.attacks) && markers[next]!=0 && markers[next]<=pos {
            offset:=i64(received)+i64(markers[next])-1-i64(pos)
            assert(offset>=0)
            us:=int((req.ns+ns_at(int(offset))-s.attacks[next])/1000)
            latency[next]=us
            if us>=10_000 {over+=1}
            next+=1
        }
        if goal>r.floor {high+=req.frames}
        if i+1==len(s.clock) {break}
        due:=s.clock[i+1].ns
        now:=req.ns+req.wake
        if ready_at>req.ns {now=ready_at}
        if end!=0 {now=end}
        for now<due {
            if end!=0 {
                audio.commit_block(&r)
                end=0
                // A callback can consume the completed block before the
                // producer polls again, especially during driver recovery.
                ready_at=now+dispatch_delay
                now=ready_at
                if now>=due {break}
            }
            left:=r.queued/2
            before:=goal
            if policy!=.Floor {
                goal=audio.tune(&r.tuning,s.period,goal,r.consumed,r.missing,left,r.floor)
            }
            if before!=goal {
                if before==r.floor {last_change=now}
                if goal==r.floor {max_recovery=max(max_recovery,now-last_change)}
                peak=max(peak,goal)
                changes+=1
            }
            if left>=goal {break}
            if !chord && now>=s.chord {
                for k in 0..<256 {assert(chip.enqueue(c,0x500090|u32(36+k%64)<<8|u32(k>>6),s.chord))}
                chord=true
            }
            for attack<len(s.attacks) && s.attacks[attack]<=now {
                assert(chip.enqueue(c,0x640090|u32(36+attack%64)<<8,s.attacks[attack],u32(attack+1)))
                attack+=1
            }
            for edit<len(s.edits) && s.edits[edit]<=now {
                links[wire].output=0 if edit%2==0 else original.output
                assert(chip.bake(c,nodes,links,loader))
                edit+=1
            }
            audio.render_block(&r,left,goal,r.callback_ns)
            cost:=req.cost
            dispatch_delay=0
            if job<len(s.services) {
                cost=s.services[job].render
                dispatch_delay=s.services[job].dispatch
            }
            job+=1
            end=now+cost
            now=end
        }
    }
    if policy!=.Floor && (policy==.Loss)==s.loss_only && len(s.expected)>0 {fmt.eprintln("queue/goal differences",name,mismatch,"of",len(s.clock))}
    slice.sort(latency[:next])
    assert(c.voices.stolen==0 && c.timeline.overflow==0 && c.voices.previous==256)
    assert(next==len(s.attacks))
    if goal!=r.floor {max_recovery=-1_000_000}
    if name=="steady" {assert(short==0 && changes==0)}
    if name=="skip-450x1" {assert(short==0 && (changes>0)==(policy==.Current))}
    if name=="cluster" {assert((short==0)==(policy==.Current))}
    fmt.printf("%s,%v,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d\n",name,policy,
        short,r.missing,peak,changes,100*high/int(r.consumed),max_recovery/1_000_000,
        latency[next/2-1],latency[95*next/100-1],latency[99*next/100-1],latency[next-1],
        over,c.timeline.late,c.voices.previous,goal)
}

compare_policy :: proc(g:Graph,loader:chip.Loader,s:^Script,name:string) {
    for policy in Policy {simulate(g,loader,s,name,policy)}
    dispose(s)
}

recovery :: proc(g:Graph,loader:chip.Loader,files:[]string) {
    fmt.println("scenario,policy,short,missing,peak_goal,changes,above_floor_pct,recovery_ms,p50_us,p95_us,p99_us,max_us,over10ms,late,voices,final_goal")
    if len(files)>0 {
        for file in files {
            s:=load_trace(file)
            compare_policy(g,loader,&s,file)
        }
        return
    }
    for period in ([4]int{128,140,160,480}) {
        s:=pattern(period,0,0,71,"")
        compare_policy(g,loader,&s,"steady" if period==128 else fmt.tprintf("period-%d",period))
    }
    for spacing in ([3]int{350,375,450}) {
        for stall in 1..=3 {
            s:=pattern(128,spacing,stall,71,"")
            compare_policy(g,loader,&s,fmt.tprintf("skip-%dx%d",spacing,stall))
        }
    }
    for stall in 1..=2 {
        s:=pattern(128,450,stall,233,"")
        compare_policy(g,loader,&s,fmt.tprintf("heldout-%d",stall))
    }
    for name in ([6]string{"cluster","burst","join","ramp","overload","period"}) {
        s:=pattern(128,0,0,137,name)
        compare_policy(g,loader,&s,name)
    }
}

// Check the recorded policy against every real observation before running
// counterfactuals. Replay input timing and service cost, never recorded goals.
load_trace :: proc(path:string)->Script {
    raw:=read(path)
    defer delete(raw)
    lines:=strings.split_lines(string(raw))
    defer delete(lines)
    s:=Script{period=128}
    t:audio.Tuning
    goal:=2*s.period
    polls,xruns,short:=0,0,0
    start:=0
    last:i64
    render_max,join_max,gap_max,wake_max:i64
    for line in lines {
        if strings.contains(line,"underrun occurred") {xruns+=1}
        fields:=strings.fields(line)
        defer delete(fields)
        if len(fields)==0 {continue}
        kind:=fields[0]
        if kind=="policy" {
            assert(len(fields)==2 && (fields[1]=="current" || fields[1]=="loss"))
            t.loss_only=fields[1]=="loss"
            continue
        }
        if kind!="call" && kind!="poll" && kind!="attack" && kind!="edit" && kind!="chord" {continue}
        row:[7]int
        for x,j in fields[1:] {
            value,ok:=strconv.parse_int(x)
            assert(ok)
            row[j]=value
        }
        at:=i64(row[0])
        switch kind {
        case "attack": append(&s.attacks,at)
        case "edit": append(&s.edits,at)
        case "chord": s.chord=at
        case "call":
            assert(row[2]==s.period)
            // Estimate the instant of the atomic read within take(). Neither
            // thread records its timestamp atomically with queue publication.
            at+=(i64(row[1])-at)/2
            if row[3]>0 {short+=1}
            if len(s.clock)>0 {gap_max=max(gap_max,at-s.clock[len(s.clock)-1].ns)}
            append(&s.clock,Request{at,0,900000,s.period})
            append(&s.expected,[2]int{row[4],row[5]})
        case "poll":
            goal=audio.tune(&t,s.period,goal,u64(row[2]),u64(row[3]),row[4],2*s.period)
            assert(goal==row[5],"recorded target diverged")
            polls+=1
            if len(s.clock)==0 || at<s.clock[0].ns {continue}
            if row[1]==0 {last=0;continue}
            if last==0 {
                for start<len(s.clock) && s.clock[start].ns<=at {
                    wake:=at-s.clock[start].ns
                    if start+1==len(s.clock) || s.clock[start+1].ns>at {wake_max=max(wake_max,wake)}
                    // A callback already covered by a running job has no wake cost.
                    if wake<ns_at(s.period) {s.clock[start].wake=wake}
                    start+=1
                }
            } else if len(s.services)>0 {s.services[len(s.services)-1].dispatch=at-last}
            last=i64(row[1])
            render_max=max(render_max,last-at)
            join_max=max(join_max,i64(row[6]))
            append(&s.services,Service{render=last-at})
        }
    }
    s.loss_only=t.loss_only
    assert(polls>0 && len(s.clock)>0 && len(s.attacks)==200 && s.chord!=0)
    fmt.eprintln(path,"verified polls",polls,"short",short,"ALSA xruns",xruns,
        "max gap/wake/render/join us",gap_max/1000,wake_max/1000,render_max/1000,join_max/1000)
    return s
}
