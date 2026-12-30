// The patch is ordered by signal flow. Voices consume tracker lanes,
// processors and the stereo returns sum any earlier audio pins.
package audio

Song :: struct {
    bpm: u8,
    order: [4]u8,
    patterns: [4][16][4]u8, // MIDI note, zero is a rest
}
Instrument :: struct {
    source: [4]u8, // lane + 1, zero disconnects
    shape: [4]u8,
    level: [4]u8,
    bus: [4]u8, // low pass, echo, left and right
    cutoff, feedback: u8,
}
Performance :: struct { song: Song, instrument: Instrument, gain: u8 }
// The type tag selects exactly one payload. All fields in the wire
// format are bytes, so a cart is identical on wasm32 and native hosts.
Card :: struct {
    kind: int,
    data: Performance,
}
CARD_BYTES :: 5+size_of(Performance)
Card_Buffer :: [CARD_BYTES]u8

initial :: proc() -> Performance {
    return {song={bpm=108}, instrument={
        source={1,2,3,4}, shape={0,1,2,3}, level={72,60,54,46},
        bus={3,16,52,56}, cutoff=42, feedback=34,
    }, gain=70}
}

valid :: proc(p: Performance) -> bool {
    if p.song.bpm < 30 || p.gain>100 || p.instrument.cutoff>100 || p.instrument.feedback>100 { return false }
    for k in 0..<4 {
        if p.song.order[k]>3 || p.instrument.source[k]>4 || p.instrument.shape[k]>3 ||
           p.instrument.level[k]>100 || p.instrument.bus[k] >= (1<<uint(min(4+k,6))) { return false }
    }
    for pattern in p.song.patterns { for row in pattern { for note in row {
        if note!=0 && (note<24 || note>96) { return false }
    }}}
    return true
}

encode :: proc(dst:^Card_Buffer, c:Card) -> []byte {
    if c.kind<0 || c.kind>2 || !valid(c.data) { return nil }
    copy(dst[:],"FMC1")
    dst[4]=u8(c.kind)
    bytes:=transmute([size_of(Performance)]byte)c.data
    switch c.kind {
    case 0: return dst[:5+copy(dst[5:],bytes[:size_of(Song)])]
    case 1: return dst[:5+copy(dst[5:],bytes[size_of(Song):][:size_of(Instrument)])]
    }
    return dst[:5+copy(dst[5:],bytes[:])]
}

decode :: proc(src:[]byte) -> (Card,bool) {
    if len(src)<5 || string(src[:4])!="FMC1" { return {},false }
    body:=src[5:]
    bytes:=transmute([size_of(Performance)]byte)initial()
    switch src[4] {
    case 0: if len(body)!=size_of(Song) { return {},false }; copy(bytes[:],body)
    case 1: if len(body)!=size_of(Instrument) { return {},false }; copy(bytes[size_of(Song):],body)
    case 2: if len(body)!=len(bytes) { return {},false }; copy(bytes[:],body)
    case: return {},false
    }
    p:=transmute(Performance)bytes
    return {int(src[4]),p},valid(p)
}

load_card :: proc(p:^Performance,c:Card) {
    switch c.kind {
    case 0: p.song=c.data.song
    case 1: p.instrument=c.data.instrument
    case 2: p^=c.data
    }
}

toggle :: proc(inst:^Instrument,src,dst:int) -> bool {
    if src<0 || dst<0 || dst>=8 { return false }
    if dst<4 {
        if src>=4 { return false }
        inst.source[dst]=inst.source[dst]==u8(src+1) ? 0 : u8(src+1)
    } else {
        if src<4 || src>=min(dst+4,10) { return false }
        inst.bus[dst-4] ~= 1<<uint(src-4)
    }
    return true
}

Player :: struct {
    row: int,
    clock: int,
    phase,delta,env: [4]f32,
    low: f32,
    delay: [12000]f32,
    cursor: int,
    peak: [8]f32,
}

freq :: proc(note:u8) -> f32 {
    table := [?]f32{16.3516,17.3239,18.354,19.4454,20.6017,21.8268,23.1247,24.4997,25.9565,27.5,29.1352,30.8677}
    return table[note%12]*f32(u32(1)<<uint(note/12-1))
}

mix :: proc(x:[6]f32,mask:u8) -> (sum:f32) {
    for a,i in x { if mask & (1<<uint(i)) != 0 { sum+=a } }
    return
}

render :: proc(s:^Player,p:^Performance,out:[][2]f32le) {
    inst:=&p.instrument
    s.peak *= 0.85
    for &pair in out {
        if s.clock<=0 {
            pattern:=p.song.order[s.row/16]
            for lane,i in inst.source {
                if lane==0 { continue }
                note:=p.song.patterns[pattern][s.row%16][lane-1]
                if note!=0 { s.delta[i]=freq(note)/48000; s.env[i]=1 }
            }
            s.clock+=48000*60
        }
        x:[6]f32
        for lane,i in inst.source {
            if lane==0 { s.env[i]=0; continue }
            t:=s.phase[i]+s.delta[i]
            if t>=1 { t-=1 }
            s.phase[i]=t
            wave:=1-4*abs(t-0.5)
            switch inst.shape[i] {
            case 1: wave=2*t-1
            case 2: wave=t<0.5 ? 1 : -1
            case 3: wave=t<0.2 ? 1 : -1
            }
            x[i]=wave*s.env[i]*f32(inst.level[i])*0.0025
            s.env[i]*=0.99972
        }
        k:=f32(inst.cutoff)*0.01
        s.low+=(mix(x,inst.bus[0])-s.low)*(0.003+0.95*k*k)
        x[4]=s.low
        x[5]=s.delay[s.cursor]
        s.delay[s.cursor]=clamp(mix(x,inst.bus[1])+x[5]*f32(inst.feedback)*0.008,-1,1)
        s.cursor=(s.cursor+1)%len(s.delay)
        for value,i in x { s.peak[i]=max(s.peak[i],abs(value)) }
        for &ch,i in pair {
            value:=clamp(mix(x,inst.bus[2+i])*f32(p.gain)*0.01,-0.94,0.94)
            ch=f32le(value)
            s.peak[6+i]=max(s.peak[6+i],abs(value))
        }
        s.clock-=int(p.song.bpm)*4
        if s.clock<=0 { s.row=(s.row+1)%64 }
    }
}

// A complete revision is assembled in order and checked before the audio
// callback sees it. Text routes carry ASCII only, at most 64 bytes per row.
PART :: 28
PARTS :: (size_of(Performance)+PART-1)/PART
Message :: [6+2*PART]u8
Receiver :: struct {
    data: [size_of(Performance)]u8,
    next: int,
    mode: u8,
    live: Performance,
    player: Player,
    playing: bool,
}

message :: proc(p:Performance,index:int,playing:bool,restart:bool) -> (out:Message) {
    copy(out[:],"FBS2")
    out[4]=65+u8(index)
    out[5]=65+u8(playing)+2*u8(restart)
    data:=transmute([size_of(Performance)]u8)p
    for i:=0;i<PART;i+=1 {
        at:=index*PART+i
        x:=at<len(data) ? data[at] : u8(0)
        out[6+2*i]=65+(x>>4)
        out[7+2*i]=65+(x&15)
    }
    return
}

// A card is a one-time transfer. Subsequent monitor packets only change
// the live line. No sender memory or desktop handle is retained.
Hand :: struct { occupied:bool, card:Card, image:[]byte }

carry_message :: proc(c:Card,index:int) -> Message {
    p:=initial()
    load_card(&p,c)
    m:=message(p,index,false,false)
    m[5]=69+u8(c.kind)
    return m
}

// The seat is assigned by the authority. Never accept a player ID from
// the sender. The packet is byte-aligned on every target.
Transfer :: struct { mode:u8, patch:Performance }

valid_transfer :: proc(t:Transfer) -> bool {
    return t.mode>=65 && t.mode<=72 && valid(t.patch)
}

apply_transfer :: proc(r:^Receiver,t:Transfer,hand:^Hand) {
    if t.mode>=69 {
        if hand==nil { return }
        if t.mode==72 { hand^={} }
        else {
            c:=Card{int(t.mode-69),initial()}
            load_card(&c.data,{c.kind,t.patch})
            hand^={occupied=true,card=c}
        }
    } else {
        r.live=t.patch
        r.playing=(t.mode-65)&1!=0
        if t.mode>=67 { r.player={} }
    }
}

receive :: proc(r:^Receiver,bytes:[]u8,hand:^Hand=nil) -> bool {
    msg:Transfer
    ok:=assemble(r,bytes,&msg)
    if msg.mode!=0 { apply_transfer(r,msg,hand) }
    return ok
}

assemble :: proc(r:^Receiver,bytes:[]u8,out:^Transfer) -> bool {
    if len(bytes)!=len(Message) || string(bytes[:4])!="FBS2" { return false }
    index:=int(bytes[4])-65
    if index==0 { r.next=0; r.mode=bytes[5] }
    if index!=r.next || bytes[5]!=r.mode || bytes[5]<65 || bytes[5]>72 { r.next=0; return true }
    for i:=0;i<PART;i+=1 {
        at:=index*PART+i
        if at>=len(r.data) { break }
        a,b:=bytes[6+2*i],bytes[7+2*i]
        if min(a,b)<65 || max(a,b)>80 { r.next=0; return true }
        r.data[at]=(a-65)*16+(b-65)
    }
    r.next+=1
    if r.next==PARTS {
        r.next=0
        p:=transmute(Performance)r.data
        if valid(p) { out^={r.mode,p} }
    }
    return true
}

// A writer targets the machine's physical outlet, never a player's hand.
Eject :: struct { board,kind:u32le }

valid_eject :: proc(e:Eject) -> bool {
    return e.board!=0 && e.kind<=2
}

// Byte offset of the FMC2 performance inside a single-field FGS1 array.
TRACKER_HEADER :: 72

// Monitor data only. Six bits identify the row and each meter has eight
// display levels. The audio path keeps its full floating point precision.
tracker_cursor :: proc(row:int,peak:[8]f32) -> u32 {
    value:=u32(row)&63
    for p,i in peak {value|=u32(clamp(p*20+0.5,0,7))<<uint(6+3*i)}
    return value
}

tracker_position :: proc(value:u32) -> (row:int,peak:[8]f32) {
    row=int(value&63)
    for &p,i in peak {p=f32((value>>uint(6+3*i))&7)/20}
    return
}
