package pattern

// Only the editable score crosses the room. Patterns are shared by all
// orders referring to the same (channel, pattern number) pair.
EMPTY :: 255
OFF :: 180
HEADER :: 48
MAX_BYTES :: 65535
Cell :: struct { note, instrument, volume:u8 }
Score :: struct {
    data:[]u8,
    title:string,
    rows,orders,lanes,instruments,hz,speed,divisor:int,
    buses:[11]u8,
    voices:[11]int,
    patterns:[11][256]int,
    macros:[256]int,
}

cell :: proc(q:^Score,channel,order,row:int)->^Cell {
    index:=q.data[HEADER+channel*q.orders+order]
    return cast(^Cell)&q.data[q.patterns[channel][index]+3*row]
}

macro :: proc(q:^Score,id:int)->[]u8 {
    at:=q.macros[id]
    return q.data[at+2:][:q.data[at]]
}

decode :: proc(q:^Score,b:[]u8)->bool {
    if len(b)<HEADER || string(b[:4])!="PAT1" {return false}
    q^={data=b,rows=int(b[4])+1,orders=int(b[5])+1,instruments=int(b[6])+1,hz=int(b[7]),speed=int(b[8])}
    if q.hz<1 {return false}
    q.divisor=1
    if q.speed==0 {q.speed,q.divisor=1,15} // sixteenths at b[7] BPM
    mask:=0
    for group in b[9:12] {
        if group==0 {continue}
        bus,width:=group>>4,int(group&15)
        if bus>2 || width<1 || width>4 || q.lanes+width>len(q.buses) || mask&(1<<bus)!=0 {return false}
        mask|=1<<bus
        for j in 0..<width {
            q.buses[q.lanes]=bus
            q.voices[q.lanes]=j
            q.lanes+=1
        }
    }
    if q.lanes==0 {return false}
    end:=12
    for end<HEADER && b[end]!=0 {end+=1}
    q.title=string(b[12:end])
    at:=HEADER+q.lanes*q.orders
    if at>len(b) {return false}
    for pat,i in b[HEADER:at] {
        ptr:=&q.patterns[i/q.orders][pat]
        if ptr^!=0 {continue}
        ptr^=at
        if at+3*q.rows>len(b) {return false}
        for _ in 0..<q.rows {
            c:=cast(^Cell)&b[at]
            if c.note!=EMPTY && c.note>OFF || c.instrument!=EMPTY && int(c.instrument)>=q.instruments ||
               c.volume!=EMPTY && c.volume>15 {return false}
            at+=3
        }
    }
    for i in 0..<q.instruments {
        if at+2>len(b) {return false}
        q.macros[i]=at
        n:=int(b[at])
        if n==0 || (b[at+1]!=EMPTY && int(b[at+1])>=n) || at+2+n>len(b) {return false}
        for v in b[at+2:][:n] {if v>15 {return false}}
        at+=2+n
    }
    return at==len(b)
}
