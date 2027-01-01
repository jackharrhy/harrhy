// Run with the two original level probes from levels.mjs and fixture.mjs.
package main

import "core:fmt"
import "core:os"
import s "../../../../sdk/odin/pattern"
import dsp "../../../../carts/sequencer/dsp"
import driver "../../../../sdk/odin/voicing"
import signal "../../../../sdk/odin/signal"

probe :: proc(raw:[]u8,frame:int)->[3]signal.Register_Block {
    state:=new(dsp.State)
    defer free(state)
    packet:=make([]byte,72+len(raw))
    defer delete(packet)
    copy(packet,"FGS1")
    copy(packet[72:],raw)
    assert(dsp.prepare(state,packet))
    f:=signal.Frame{state=state}
    dsp.configure(&f,{0,0,0,signal.CLOCK_REQUEST,u32(frame+1)})
    buses:[3]signal.Register_Block
    planes:=make([]signal.Phrase,int(dsp.kernel().outputs)+1)
    defer delete(planes)
    dsp.block(&f,cast([^]signal.Stereo)raw_data(planes),128)
    v:=driver.State{gain=50}
    vf:=signal.Frame{state=&v}
    clocks:=[3]int{3579545,1789773,4194304}
    for family,i in ([3]int{1,2,4}) {
        assert(signal.phrase_valid(&planes[i+1],128))
        io:=[2]signal.Phrase{planes[i+1],{}}
        driver.render(&vf,cast([^]signal.Stereo)&io,128,family,clocks[i])
        buses[i]=transmute(signal.Register_Block)io[1]
    }
    for &b in buses {assert(signal.register_valid(&b,128))}
    assert(f.cursor==u32((frame+127)/4800%128+1))
    return buses
}

main :: proc() {
    assert(len(os.args)==3)
    dst:[s.MAX_BYTES]byte
    for name,i in os.args[1:] {
        file,e:=os.read_entire_file(name,context.allocator)
        assert(e==nil)
        defer delete(file)
        for j in 0..<len(file) {
            n,_:=s.parse(file[:j],dst[:])
            assert(n==0)
        }
        n,why:=s.parse(file,dst[:])
        assert(why=="" && n>0)
        q:s.Score
        assert(s.decode(&q,dst[:n]))
        assert(q.title=="Pulse lab" && q.lanes==11)
        first:=s.cell(&q,0,0,0)
        assert(first.note==105 && first.volume==2)
        assert(first==s.cell(&q,0,1,0))
        if i==0 {
            assert(q.hz==60 && q.speed==6 && q.rows==32 && q.orders==4)
            seq:=s.macro(&q,0)
            assert(seq[0]==15 && seq[8]==11 && q.data[q.macros[0]+1]==8)
            baseline:=probe(q.data,0)
            first.note+=1
            changed:=probe(q.data,0)
            assert(baseline[0]!=changed[0] && baseline[1]==changed[1] && baseline[2]==changed[2])
            seq[0]=0
            muted:=probe(q.data,0)
            for bus,k in muted {assert(bus!=changed[k])}
            seq[0]=15
            assert(probe(q.data,32*4800)==changed)
            assert(probe(q.data,128*4800)==changed)
            _=probe(q.data,4799)
            _=probe(q.data,690123)
            q.data[q.macros[0]+1]=254
            assert(!s.decode(&q,dst[:n]))
        } else {assert(q.rows==64 && q.orders==8)}
        fmt.println("Verified",name,n,"score bytes")
    }
}
