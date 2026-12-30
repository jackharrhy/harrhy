package studio

import "../../sdk/odin/audio"

// A–D are note buses. Any number of oscillators can subscribe to a bus.
// The first eight identities name the starter patch and the stereo sinks.
VOICE :: 1
FILTER :: 2
DELAY :: 3
LEFT :: 4
RIGHT :: 5
STARTER :: 8

MODULE :: 0x53000001
AMOUNT :: MODULE+1
WAVE :: MODULE+2
LANE :: MODULE+3
PITCH :: MODULE+4
LOCATION :: MODULE+5
WIRE :: u32(0x80000000)

Unit :: struct {
    id, op, amount, wave, lane, pitch: u32,
    pos: [2]f32,
}
Cord :: struct { src,dst:u32, enabled:bool }
Network :: struct {
    units: []Unit,
    cords: []Cord,
    count, used: int,
    changed:bool,
}
Memory :: #type proc(bytes:int) -> rawptr

reserve :: proc(a:^[]$T,n:int,$alloc:Memory) -> bool {
    if n<=len(a^) { return true }
    count:=max(n,8,2*len(a^))
    if count>0x7fff_ffff/size_of(T) { return false }
    p:=cast([^]T)alloc(count*size_of(T))
    if p==nil { return false }
    copy(p[:count],a^)
    a^=p[:count]
    return true
}

unit_index :: proc(net:^Network,id:u32) -> int {
    if id>0 && id<=STARTER && int(id)<=net.count { return int(id)-1 }
    for &u,i in net.units[:net.count] { if u.id==id { return i } }
    return -1
}

starter :: proc(net:^Network,ins:audio.Instrument,$alloc:Memory) -> bool {
    if !reserve(&net.units,STARTER,alloc) { return false }
    net.count=max(net.count,STARTER)
    for i in 0..<4 {
        net.units[i]={u32(i+1),VOICE,u32(ins.level[i]),u32(ins.shape[i]),u32(ins.source[i]),12,{}}
    }
    net.units[4]={id=5,op=FILTER,amount=u32(ins.cutoff)}
    net.units[5]={id=6,op=DELAY,amount=u32(ins.feedback)}
    net.units[6]={id=7,op=LEFT}
    net.units[7]={id=8,op=RIGHT}
    net.changed=true
    return true
}

unit_key :: proc(k:u32) -> bool { return k&0xff000000==MODULE&0xff000000 || k&WIRE!=0 }

valid_unit :: proc(id,key,x,y:u32) -> bool {
    if id==0 || id>=WIRE { return false }
    if key&WIRE!=0 {
        dst:=key&~WIRE
        return dst>4 && dst!=id && (dst>STARTER || id>STARTER) && id!=7 && id!=8 && x<=1 && y==0
    }
    if id<=STARTER || y!=0 && key!=LOCATION { return false }
    switch key {
    case MODULE: return x<=DELAY
    case AMOUNT: return x<=100
    case WAVE: return x<=3
    case LANE: return x<=4
    case PITCH: return x<=24
    case LOCATION: return abs(transmute(f32)x)<=1e7 && abs(transmute(f32)y)<=1e7
    }
    return false
}

// Insertion order in a saved document need not be topological. Keep endpoint
// IDs intact while reconstructing a batch. Resolve them at compile time.
edit :: proc(net:^Network,id,key,x,y:u32,$alloc:Memory) -> bool {
    if !valid_unit(id,key,x,y) { return false }
    if net.count==0 && !starter(net,audio.initial().instrument,alloc) { return false }
    if key&WIRE!=0 {
        dst:=key&~WIRE
        for &c in net.cords[:net.used] {
            if c.src==id && c.dst==dst { c.enabled=x!=0; net.changed=true; return true }
        }
        if !reserve(&net.cords,net.used+1,alloc) { return false }
        net.cords[net.used]={id,dst,x!=0}
        net.used+=1
        net.changed=true
        return true
    }
    i:=unit_index(net,id)
    if i<0 {
        if !reserve(&net.units,net.count+1,alloc) { return false }
        i=net.count
        net.units[i]={id=id,amount=72,pitch=12}
        net.count+=1
    }
    u:=&net.units[i]
    switch key {
    case MODULE: u.op=x
    case AMOUNT: u.amount=x
    case WAVE: u.wave=x
    case LANE: u.lane=x
    case PITCH: u.pitch=x
    case LOCATION: u.pos={transmute(f32)x,transmute(f32)y}; return true
    }
    net.changed=true
    return true
}

Signal :: struct {
    phase, step, env, low, sample, peak:f32,
    delay:[]f32,
    cursor:int,
}
Instruction :: struct {
    unit:Unit,
    first, degree:int,
}
Input :: struct { source,target,next:int }
Program :: struct {
    code:[]Instruction,
    inputs:[]Input,
    order:[]int,
    count, used, active:int,
}
Synth :: struct {
    states:[]Signal,
    row,clock:int,
    peak:[8]f32,
}

connect :: proc(p:^Program,src,dst:int) -> bool {
    if src<0 || dst<0 || src>=p.count || dst>=p.count || src==dst || p.used>=len(p.inputs) { return false }
    a,b:=p.code[src].unit.op,p.code[dst].unit.op
    if a==0 || b==0 { return true } // deleted endpoints
    if a>DELAY || b==VOICE { return false }
    p.inputs[p.used]={src,dst,p.code[dst].first}
    p.code[dst].first=p.used
    p.code[dst].degree+=1
    p.used+=1
    return true
}

schedule :: proc(p:^Program) -> bool {
    // Stable topological order. A rejected cycle never enters the sample loop.
    p.active=0
    for i in 0..<p.count {
        n:=&p.code[i]
        if n.unit.op==0 { continue }
        p.active+=1
    }
    written:=0
    for written<p.active {
        before:=written
        for &n,i in p.code[:p.count] {
            if n.unit.op==0 || n.degree<0 { continue }
            ready:=true
            for j:=n.first;j>=0;j=p.inputs[j].next {
                if p.code[p.inputs[j].source].degree>=0 { ready=false; break }
            }
            if ready { p.order[written]=i; written+=1; n.degree=-1 }
        }
        if before==written { p.active=0; return false }
    }
    return true
}

prepare :: proc(p:^Program,count,edges:int,$alloc:Memory) -> bool {
    p.active,p.used=0,0
    if !reserve(&p.code,count,alloc) || !reserve(&p.order,count,alloc) || !reserve(&p.inputs,edges,alloc) { return false }
    p.count=count
    return true
}

compile :: proc(net:^Network,ins:audio.Instrument,p:^Program,$alloc:Memory) -> bool {
    if !starter(net,ins,alloc) || !prepare(p,net.count,net.used+24,alloc) { return false }
    for u,i in net.units[:net.count] { p.code[i]={unit=u,first=-1} }
    for mask,i in ins.bus {
        for j in 0..<6 { if mask&(1<<uint(j))!=0 && !connect(p,j,4+i) { return false } }
    }
    for c in net.cords[:net.used] {
        if !c.enabled { continue }
        a,b:=unit_index(net,c.src),unit_index(net,c.dst)
        if a<0 || b<0 { continue }
        if !connect(p,a,b) { return false }
    }
    net.changed=false
    return schedule(p)
}

ready :: proc(s:^Synth,p:^Program,reset:bool,$alloc:Memory) -> bool {
    old:=len(s.states)
    if !reserve(&s.states,p.count,alloc) { return false }
    for &st in s.states[old:] { st={} }
    if reset { s.clock,s.row,s.peak=0,0,{} }
    for &st,i in s.states[:p.count] {
        if reset {
            st={delay=st.delay}
            for &x in st.delay { x=0 }
        }
        if p.code[i].unit.op==DELAY && len(st.delay)==0 {
            if !reserve(&st.delay,12000,alloc) { return false }
            for &x in st.delay { x=0 }
        }
    }
    return true
}

render :: proc(s:^Synth,p:^Program,song:^audio.Song,gain:u8,out:[][2]f32le) {
    if p.active==0 { for &pair in out { pair={} }; return }
    for &st in s.states[:p.count] { st.peak*=0.85 }
    for &pair in out {
        trigger:=s.clock<=0
        if trigger { s.clock+=48000*60 }
        for i in p.order[:p.active] {
            n:=&p.code[i]
            u:=&n.unit
            st:=&s.states[i]
            v:=f32(0)
            for j:=n.first;j>=0;j=p.inputs[j].next { v+=s.states[p.inputs[j].source].sample }
            switch u.op {
            case VOICE:
                if u.lane==0 { st.env=0 }
                else if trigger {
                    pattern:=song.order[s.row/16]
                    note:=song.patterns[pattern][s.row%16][u.lane-1]
                    if note!=0 { st.step=audio.freq(u8(int(note)+int(u.pitch)-12))/48000; st.env=1 }
                }
                st.phase+=st.step
                if st.phase>=1 { st.phase-=1 }
                t:=st.phase
                wave:=1-4*abs(t-0.5)
                switch u.wave {
                case 1: wave=2*t-1
                case 2: wave=t<0.5 ? 1 : -1
                case 3: wave=t<0.2 ? 1 : -1
                }
                v=wave*st.env*f32(u.amount)*0.0025
                st.env*=0.99972
            case FILTER:
                k:=f32(u.amount)*0.01
                st.low+=(v-st.low)*(0.003+0.95*k*k)
                v=st.low
            case DELAY:
                value:=st.delay[st.cursor]
                st.delay[st.cursor]=clamp(v+value*f32(u.amount)*0.008,-1,1)
                st.cursor=(st.cursor+1)%len(st.delay)
                v=value
            case LEFT,RIGHT:
                v=clamp(v*f32(gain)*0.01,-0.94,0.94)
                pair[u.op-LEFT]=f32le(v)
            }
            st.sample=v
            st.peak=max(st.peak,abs(v))
        }
        s.clock-=int(song.bpm)*4
        if s.clock<=0 { s.row=(s.row+1)%64 }
    }
    for &st,i in s.states[:8] { s.peak[i]=st.peak }
}
