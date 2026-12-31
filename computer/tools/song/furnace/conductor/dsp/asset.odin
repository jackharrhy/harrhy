package conductor

import s "../../../../../sdk/odin/signal"
import vgm "../../stream"

// Bound each burst before playback. A moving 128-frame window includes
// short device pulls and the join between the end and the next loop.
Window :: struct {
    stamps:[3][len(s.Register_Block{}.writes)]u64,
    head:[3]int,
    score:^vgm.Stream,
    base:u64,
}

check :: proc(state:rawptr,port:int,cmd,addr,value:u8)->bool {
    w:=cast(^Window)state
    at:=1+w.base+w.score.next*160
    i:=w.head[port]
    prior:=w.stamps[port][i]
    if prior!=0 && at-prior<s.QUANTUM*147 {return false}
    w.stamps[port][i]=at
    w.head[port]=(i+1)%len(w.stamps[port])
    return true
}

prepare :: proc(state:rawptr,data:[]byte)->bool {
    v:=cast(^State)state
    w:=Window{score=&v.score}
    if !vgm.open(&v.score,data) {return false}
    when OUTPUTS<3 {
        available:=0
        for clock in v.score.clocks {if clock!=0 {available+=1}}
        if available!=OUTPUTS {return false}
    }
    // Continue over enough loop starts to cover even a very short score.
    for w.base<s.QUANTUM*147 {
        rewind(v)
        for i in 0..<3 {if !check(&w,i,0,0,0) {return false}}
        for !v.score.ended {if !vgm.advance(&v.score,&w,check) {return false}}
        w.base+=v.score.next*160
    }
    rewind(v)
    for i in 0..<3 {if !check(&w,i,0,0,0) {return false}}
    for !v.score.ended && v.score.next*160<s.QUANTUM*147 {
        if !vgm.advance(&v.score,&w,check) {return false}
    }
    rewind(v)
    return true
}

release :: proc(state:rawptr) {}
