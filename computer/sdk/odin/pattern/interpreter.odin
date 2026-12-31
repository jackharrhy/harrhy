package pattern

// A player owns the playhead and instrument history. It borrows a validated
// document. No host objects, sample buffers or graphics live in this state.
Transport :: struct { tick:u64, started:bool }
Position :: struct { row,phase:int, reset:bool }
Voice :: struct { note,volume,instrument,age,last:int }

seek :: proc(t:^Transport,q:^Score,tick:u64)->(Position,bool) {
    if t.started && tick==t.tick {return {},false}
    row:=int(tick/u64(q.speed)%u64(q.rows*q.orders))
    phase:=int(tick%u64(q.speed))
    reset:=!t.started || tick!=t.tick+1 || (row==0 && phase==0)
    t.started,t.tick=true,tick
    return {row,phase,reset},true
}

// A new processor can arrive anywhere in an order. Recover held columns
// and the instrument's tick age without replaying preceding audio.
locate :: proc(q:^Score,ch,row,phase:int)->Voice {
    v:=Voice{note=OFF,volume=15,instrument=EMPTY,last= -1}
    pitch,volume,ins:=false,false,false
    for i:=row;i>=0;i-=1 {
        c:=cell(q,ch,i/q.rows,i%q.rows)
        if !pitch && c.note!=EMPTY {
            v.note,v.age,pitch=int(c.note),(row-i)*q.speed+phase,true
        }
        if !volume && c.volume!=EMPTY {v.volume,volume=int(c.volume),true}
        if !ins && c.instrument!=EMPTY {v.instrument,ins=int(c.instrument),true}
        if pitch && volume && ins {break}
    }
    return v
}

macro_level :: proc(q:^Score,ch:^Voice)->int {
    level:=ch.volume if ch.note<OFF else 0
    if ch.instrument==EMPTY {return level}
    values:=macro(q,ch.instrument)
    loop:=int(q.data[q.macros[ch.instrument]+1])
    if ch.age>=len(values) {
        if loop<len(values) {ch.age=loop+(ch.age-loop)%(len(values)-loop)}
        else {ch.age=len(values)-1}
    }
    return level*int(values[ch.age])/15
}

// Return a held pitch, level and whether the receiver should see an event.
// An explicit attack is still a retrigger if the key and level are unchanged.
interpret :: proc(q:^Score,ch:^Voice,lane:int,pos:Position)->(int,int,bool) {
    hit:=pos.reset
    if pos.reset {ch^=locate(q,lane,pos.row,pos.phase)}
    else if pos.phase==0 {
        c:=cell(q,lane,pos.row/q.rows,pos.row%q.rows)
        if c.note!=EMPTY {ch.note,ch.age,hit=int(c.note),0,true}
        if c.volume!=EMPTY {ch.volume=int(c.volume)}
        if c.instrument!=EMPTY {ch.instrument=int(c.instrument)}
    }
    level:=macro_level(q,ch)
    changed:=hit || level!=ch.last
    ch.last=level
    ch.age+=1
    return ch.note,level,changed
}
