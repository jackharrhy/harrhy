package pattern

// The views own navigation. A document adapter supplies a cell when
// visited, then commits only the fields the gesture actually changed.
Field :: enum { Pitch, Instrument, Level, Command, Argument }
View :: enum { Grid, Tracker, Automation }
Point :: [2]f32
Layout :: struct {
    origin,spacing:Point,
    rows,lanes:int,
    view:View,
}
position :: proc(layout:Layout,row,lane:int)->Point {
    axis:=Point{f32(row),f32(lane)}
    if layout.view==.Tracker {axis={axis.y,axis.x}}
    return layout.origin+layout.spacing*axis
}
pick :: proc(layout:Layout,at:Point)->(row,lane:int,part:Field,level:u8,ok:bool) {
    if min(layout.spacing.x,layout.spacing.y)<=0 {return}
    v:=(at-layout.origin)/layout.spacing
    if !(v.x>=0 && v.y>=0) {return}
    if layout.view==.Tracker {
        if v.x>=f32(layout.lanes) || v.y>=f32(layout.rows) {return}
        row,lane=int(v.y),int(v.x)
        x:=v.x-f32(lane)
        if x>=102.0/150 {part=.Level}
        else if x>=59.0/150 {part=.Instrument}
    } else {
        if v.x>=f32(layout.rows) || v.y>=f32(layout.lanes) {return}
        row,lane=int(v.x),int(v.y)
        if layout.view==.Automation {
            part=.Level
            level=u8(clamp(15-int((v.y-f32(lane))*16),0,15))
        }
    }
    ok=true
    return
}

advance :: proc(c:^Cell,field:Field,octave,instrument,count:int) {
    #partial switch field {
    case .Pitch:
        if c.note==OFF {c^={EMPTY,EMPTY,EMPTY}}
        else if c.note==EMPTY {c^={u8(60+12*octave),u8(instrument),12}}
        else if c.note%12==11 {c^={OFF,EMPTY,EMPTY}}
        else {c.note+=1;c.instrument=u8(instrument)}
    case .Instrument:
        c.instrument=u8((int(c.instrument)+1)%count) if c.instrument!=EMPTY else u8(instrument)
    case .Level: c.volume=u8((int(c.volume)+1)%16)
    }
}

pitch_label :: proc(note:u8,buf:^[3]byte)->string {
    if note==EMPTY {return "..."}
    if note==OFF {return "OFF"}
    names:=[12]string{"C","C#","D","D#","E","F","F#","G","G#","A","A#","B"}
    n:=copy(buf[:],names[note%12])
    hex:="0123456789ABCDEF"
    buf[n]=hex[clamp(int(note)/12-5,0,15)]
    return string(buf[:n+1])
}

// A row in the same tracker can be drawn over a compact removable card
// or the full instrument table. A zero-width column is never requested.
Table :: struct {
    layout:Layout,
    first,playing:int,
    read:proc(int,int)->Cell,
    row:proc(rawptr,Point,int,bool),
    draw:proc(rawptr,Point,int,int,Cell,bool),
}
table :: proc(t:Table,ctx:rawptr) {
    for i in 0..<t.layout.rows {
        row:=t.first+i
        hot:=row==t.playing
        t.row(ctx,position(t.layout,i,0),row,hot)
        for lane in 0..<t.layout.lanes {
            t.draw(ctx,position(t.layout,i,lane),row,lane,t.read(row,lane),hot)
        }
    }
}
