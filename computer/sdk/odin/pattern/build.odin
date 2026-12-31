package pattern

// Bus layout and note timing belong to the document. Destinations are
// selected by the cables. Every order can alias a previous pattern.
init :: proc(q:^Score,dst:[]byte,title:string,bpm,rows,tracks,instruments:int,orders:[]u8,steps:=1)->bool {
    if steps<1 || steps>255 || bpm<1 || bpm>255 || rows<1 || rows>256 || tracks<1 || tracks>11 ||
       instruments<1 || instruments>255 || len(orders)<1 || len(orders)>256 {return false}
    used:[256]bool
    count:=0
    for index in orders {
        if !used[index] {count+=1}
        used[index]=true
    }
    macro_bytes:=(2+steps)*instruments
    size:=HEADER+tracks*(len(orders)+count*rows*3)+macro_bytes
    if size>min(len(dst),MAX_BYTES) {return false}
    for &x in dst[:HEADER] {x=0}
    copy(dst,"PAT1")
    dst[4],dst[5],dst[6],dst[7]=u8(rows-1),u8(len(orders)-1),u8(instruments-1),u8(bpm)
    remaining:=tracks
    for width,i in ([3]int{4,3,4}) {
        if remaining==0 {break}
        n:=min(width,remaining)
        dst[9+i]=u8((i<<4)|n)
        remaining-=n
    }
    copy(dst[12:HEADER],title)
    at:=HEADER
    for _ in 0..<tracks {at+=copy(dst[at:],orders)}
    for &x in dst[at:size-macro_bytes] {x=EMPTY}
    for k:=size-macro_bytes;k<size;k+=steps+2 {
        dst[k],dst[k+1]=u8(steps),EMPTY
        for &value in dst[k+2:][:steps] {value=15}
    }
    return decode(q,dst[:size])
}
