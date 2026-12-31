package tests

import "core:testing"
import "../chip"
import s "../../sdk/odin/signal"

@(test)
worker_load :: proc(t:^testing.T) {
    v:=chip.Polyphony{count=64}
    testing.expect(t,chip.dispatch_width(0,&v)==0)
    v.serial_ns=1000
    testing.expect(t,chip.dispatch_width(15,&v)==1)
    v.serial_ns=9000
    medium:=chip.dispatch_width(15,&v)
    testing.expect(t,medium>1 && medium<15)
    v.lanes=medium
    v.count=256
    testing.expect(t,chip.dispatch_width(15,&v)==15)
    testing.expect(t,chip.dispatch_width(3,&v)==3)
}

@(test)
invalid_pcm :: proc(t:^testing.T) {
    inf:=transmute(f32)u32(0x7f800000)
    nan:=transmute(f32)u32(0x7fc01234)
    input:=[3]s.Stereo{{inf,0.25},{-0.5,nan},{nan,-inf}}
    actual,output:[3]s.Stereo
    chip.route(input[:],output[:],actual[:],{lane=true},false,true,nil,{1,1})
    want:=[3]s.Stereo{{0,0.25},{-0.5,0},{}}
    testing.expect(t,actual==want && output==want)
    actual={}
    chip.route(input[:],output[:],actual[:],{lane=true},false,true,nil,{0.5,0})
    testing.expect(t,output==want && actual==[3]s.Stereo{{},{-0.25,0},{}})
}

@(test)
publish_without_pcm :: proc(t:^testing.T) {
    c:=chip.Chip{last={0.25,-0.25}}
    defer chip.destroy(&c)
    c.pending=new(chip.Schedule)
    chip.render(&c,nil)
    chip.render(&c,nil)
    first:[2]f32
    chip.render(&c,first[:])
    testing.expect(t,first==[2]f32{0.25,-0.25})
    testing.expect(t,c.transition==s.FADE-1 && !c.needs_fade)
}

@(test)
cable_reorder_keeps_processors :: proc(t:^testing.T) {
    a,b,replacement:chip.Voice
    before:=[2]chip.Step{{node={port=4},state=&a},{node={port=7},state=&b}}
    after:=[2]chip.Step{before[1],before[0]}
    old:=chip.Schedule{steps=before[:],poly=true}
    old.index[4]=0
    old.index[7]=1
    defer delete(old.index)
    next:=chip.Schedule{steps=after[:],poly=true}
    testing.expect(t,chip.same_processors(&old,&next))
    after[0].state=&replacement
    testing.expect(t,!chip.same_processors(&old,&next))
}

@(test)
voice_pressure :: proc(t:^testing.T) {
    deadline :: 1e9*chip.QUANTUM/s.RATE
    v:=chip.Polyphony{previous=256,attack_frames=chip.ATTACK_WINDOW,cost_ns=deadline*0.99/256}
    for _ in 0..<100 {chip.record_pressure(&v,deadline*0.99,deadline)}
    testing.expect(t,!chip.under_pressure(&v,deadline))
    v.cost_ns=deadline*1.1/256
    chip.record_pressure(&v,deadline*20,deadline)
    testing.expect(t,!chip.under_pressure(&v,deadline))
    chip.record_pressure(&v,deadline*0.45,deadline)
    testing.expect(t,v.debt_ns==0)
    for _ in 0..<12 {chip.record_pressure(&v,deadline*1.1,deadline)}
    testing.expect(t,chip.under_pressure(&v,deadline))
    v.buffered=true
    chip.record_pressure(&v,deadline*2,deadline)
    testing.expect(t,!chip.under_pressure(&v,deadline) && v.debt_ns==0)
}

@(test)
scheduled_input :: proc(t:^testing.T) {
    c:=new(chip.Chip)
    defer free(c)
    chip.prepare_midi(c,4)
    defer chip.destroy(c)
    markers:[4]u64
    c.timeline.markers=markers[:]
    out:[256]f32
    // A later event arrived first. Identical timestamps retain wire order.
    // Rounds forward to the next block without arriving late.
    chip.enqueue(c,0x633c90,2_660_000,4)
    chip.enqueue(c,0x003c80,2_000_000,3)
    chip.enqueue(c,0x603c90,1_000_000,1)
    chip.enqueue(c,0x643c90,1_000_000,2)
    chip.render_at(c,out[:],0)
    testing.expect(t,markers==[4]u64{49,49,97,0} && !c.keys.keys[60].held)
    chip.render_at(c,out[:],2_666_667)
    testing.expect(t,markers[3]==129 && c.keys.keys[60].held && c.timeline.late==0)
    chip.enqueue(c,0x633d90,8_000_000)
    chip.enqueue(c,0,5_000_000)
    chip.render_at(c,out[:],5_333_333)
    chip.render_at(c,out[:],8_000_000)
    testing.expect(t,!c.keys.keys[60].held && !c.keys.keys[61].held && c.timeline.late==1)
    for _ in 0..<4 {testing.expect(t,chip.enqueue(c,0x603c90,11_000_000))}
    testing.expect(t,!chip.enqueue(c,0x003c80,12_000_000))
    chip.render_at(c,out[:],10_666_667)
    testing.expect(t,!c.keys.keys[60].held && c.timeline.overflow==1)
}

@(test)
poly_packet_tiles :: proc(t:^testing.T) {
    // Nine notes across two workers exercise complete tiles, a partial
    // tile and the scalar tail. Non-finite guest output must be removed
    // before it crosses a cable into the downstream packet.
    loader:=chip.Loader{
        open=proc "c"(_:uintptr,port,epoch:u32,shape:[^]u32)->uintptr {
            shape[0],shape[1],shape[2],shape[3]=port,1,0,2
            return uintptr(port)+1
        },
        close=proc "c"(_:uintptr){},
        batch_width=proc "c"(_:uintptr)->int {return 3},
        process=proc "c"(id:uintptr,p:[^]u32,words,frames:u32)->u32 {
            stride:=chip.HEADER+2*chip.QUANTUM*int(id)
            if int(words)%stride!=0 || int(words)/stride>3 {return 0}
            for j in 0..<int(words)/stride {
                q:=p[j*stride:][:stride]
                x:=cast([^]s.Stereo)&q[chip.HEADER]
                for i in 0..<int(frames) {
                    pitch:=f32(q[5]+1)/4096
                    if id==1 {x[i]={pitch,transmute(f32)u32(0x7fc00000)}}
                    else {
                        if x[i].x!=pitch || x[i].y!=0 {return 0}
                        x[chip.QUANTUM+i]={pitch,pitch}
                    }
                }
                q[5],q[6],q[7]=0,0,0
            }
            return 1
        },
    }
    c:chip.Chip
    defer chip.destroy(&c)
    c.executor.prepare=proc(_:rawptr)->int {return 2}
    c.executor.run=proc(_:rawptr,n,width:int,data:rawptr,run:proc(rawptr,int,int))->int {
        for i in 0..<n {run(data,i,0)}
        return n
    }
    c.voices.offline=true
    nodes:=[2]chip.Node{{epoch=1},{port=1,key=1,epoch=1,sink=1}}
    wires:=[1]chip.Cable{{0,0,1,0}}
    testing.expect(t,chip.bake(&c,nodes[:],wires[:],loader))
    for i in 0..<9 {chip.midi(&c,0x500090 | u32(i)<<8)}
    pcm:[2*513]f32
    chip.render(&c,pcm[:])
    testing.expect(t,len(c.active.parts[0].indices)==3)
    testing.expect(t,c.voices.count==9 && pcm[len(pcm)-1]==45.0/4096)
    // A projected listener can mute one ear without affecting the processor
    // or the opposite channel. Returning to a private desk restores unity.
    chip.locate(&c,0xffff)
    pcm={}
    chip.render(&c,pcm[:])
    testing.expect(t,pcm[0]>pcm[510] && pcm[510]==0 && pcm[511]==45.0/4096)
    chip.locate(&c,0)
    pcm={}
    chip.render(&c,pcm[:])
    testing.expect(t,pcm[510]==45.0/4096 && pcm[511]==pcm[510])
}

@(test)
room_cursor_tracks_output_and_rejoins :: proc(t:^testing.T) {
    c:chip.Chip
    chip.present(&c,1_000_000)
    testing.expect(t,!c.synced)
    chip.align(&c,1_000_000)
    chip.present(&c,2_500_000)
    testing.expect_value(t,c.room_frame,72_000)
    // Simulate a fractionally faster audio device and callback jitter.
    for i in 1..<2001 {
        c.room_frame+=128
        at:=2_500_000+i64(i)*128*1_000_000/48_005+i64(i%3-1)*300
        chip.present(&c,at)
        testing.expect(t,abs(c.room_frame-(at-1_000_000)*48/1000)<40)
    }
    // Refill after losing 40 ms on a busy host should immediately rejoin.
    stalled:=2_500_000+i64(2000)*128*1_000_000/48_005+40_000
    chip.present(&c,stalled)
    testing.expect_value(t,c.room_frame,(stalled-1_000_000)*48/1000)
    chip.present(&c,125_000_000)
    testing.expect_value(t,c.room_frame,124*48_000)
    chip.align(&c,0)
    chip.present(&c,125_100_000)
    testing.expect(t,!c.synced)
}
