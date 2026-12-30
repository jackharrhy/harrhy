package tracker

import "computer:audio"

// A tracker card stores attacks at sixteenth-note resolution, with four
// pitches per row. Reject unrepresentable parts before touching the shelf.
Midi :: struct {
    song:audio.Song,
    division,tempo:u32,
    notes:int,
    capture:^[dynamic]Timed_Message,
}

vlq :: proc(b:[]byte,pos:^int) -> (u32,bool) {
    n:u32
    for _ in 0..<4 {
        if pos^>=len(b) { return 0,false }
        x:=b[pos^]
        pos^+=1
        n=(n<<7)|u32(x&127)
        if x<128 { return n,true }
    }
    return 0,false
}

track :: proc(m:^Midi,b:[]byte) -> bool {
    tick:u64
    running:u8
    i:=0
    for i<len(b) {
        delta,ok:=vlq(b,&i)
        if !ok || i>=len(b) { return false }
        tick+=u64(delta)
        status:=b[i]
        if status>=128 { i+=1 }
        else { status=running }
        if status>=0xf0 {
            running=0
            tag:u8
            if status==0xff {
                if i>=len(b) { return false }
                tag=b[i]
                i+=1
            } else if status!=0xf0 && status!=0xf7 { return false }
            size,valid:=vlq(b,&i)
            if !valid || int(size)>len(b)-i { return false }
            if tag==0x2f { return size==0 && i==len(b) }
            if tag==0x51 {
                if size!=3 { return false }
                tempo:=u32(b[i])<<16|u32(b[i+1])<<8|u32(b[i+2])
                if tempo==0 {return false}
                if m.capture!=nil {record(m,tick,0,tempo)}
                else if tick!=0 && tempo!=m.tempo {return false}
                m.tempo=tempo
            }
            i+=int(size)
            continue
        }
        if status<128 { return false }
        running=status
        op:=status>>4
        if i>=len(b) || b[i]>=128 { return false }
        key:=b[i]
        i+=1
        velocity:u8
        if op!=12 && op!=13 {
            if i>=len(b) || b[i]>=128 {return false}
            velocity=b[i]
            i+=1
        }
        if m.capture!=nil {
            record(m,tick,u32(status)|u32(key)<<8|u32(velocity)<<16,0)
            continue
        }
        if op!=9 || velocity==0 { continue }
        row:=(tick*4+u64(m.division)/2)/u64(m.division)
        if row>=64 || key<24 || key>96 { return false }
        notes:=&m.song.patterns[row/16][row%16]
        lane:=int(status&3)
        placed:=false
        for offset in 0..<len(notes^) {
            k:=(lane+offset)%len(notes^)
            if notes[k]!=0 { continue }
            notes[k]=key
            placed=true
            break
        }
        if !placed { return false }
        m.notes+=1
    }
    return false
}

scan_midi :: proc(m:^Midi,b:[]byte) -> bool {
    if len(b)<14 || string(b[:4])!="MThd" || b[4]!=0 || b[5]!=0 || b[6]!=0 || b[7]!=6 ||
       b[8]!=0 || b[9]>1 || b[12]>=128 { return false }
    tracks:=int(b[10])*256+int(b[11])
    m.division=u32(b[12])*256+u32(b[13])
    m.tempo=500000
    if m.division==0 || b[9]==0 && tracks!=1 { return false }
    pos:=14
    for _ in 0..<tracks {
        if len(b)-pos<8 || string(b[pos:pos+4])!="MTrk" { return false }
        size:=u32(b[pos+4])<<24|u32(b[pos+5])<<16|u32(b[pos+6])<<8|u32(b[pos+7])
        pos+=8
        if size>u32(len(b)-pos) || !track(m,b[pos:pos+int(size)]) { return false }
        pos+=int(size)
    }
    return pos==len(b)
}

import_midi :: proc(b:[]byte) -> (audio.Song,bool) {
    m:Midi
    if !scan_midi(&m,b) {return {},false}
    bpm:=(60000000+m.tempo/2)/m.tempo
    if m.notes==0 || bpm<30 || bpm>255 { return {},false }
    m.song.order={0,1,2,3}
    m.song.bpm=u8(bpm)
    return m.song,true
}
