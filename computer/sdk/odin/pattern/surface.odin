package pattern

import "../theme"

// Logical points, packed ABGR and centered labels. Each host owns its fonts
// and backing scale. Empty labels are fills. Text is borrowed for one call.
Painter :: struct {
    target:rawptr,
    emit:proc(rawptr,int,int,int,int,u32,string),
}
Cursor :: struct {row,lane:int,field:Field}
Window :: struct {
    width,height,top,step,first,bank,order:int,
    selected:Cursor,
    playing:int, // absolute row, -1 if paused
    compact:bool,
}

columns :: proc(w:Window,q:^Score)->int {return max(0,min((w.width-48)/(117 if w.compact else 134),q.lanes-w.bank))}
visible :: proc(w:Window,q:^Score)->int {return max(0,min((w.height-w.top)/max(1,w.step),q.rows-w.first))}
pitch_width :: proc(w:Window,q:^Score)->int {return (w.width-48)/max(1,columns(w,q))}

// Column order belongs to a view. Cursors, cells and output pins always
// keep the original track index, including when the view is scrolled.
valid_columns :: proc(order:[]u8,lanes:int)->bool {
    if len(order)==0 {return true}
    if len(order)!=lanes {return false}
    seen:[256]bool
    for id in order {
        if int(id)>=lanes || seen[id] {return false}
        seen[id]=true
    }
    return true
}

track_at :: proc(order:[]u8,column:int)->int {
    return column if len(order)==0 else int(order[column])
}

hit :: proc(w:Window,q:^Score,x,y:int,order:[]u8=nil)->(Cursor,bool) {
    if w.bank<0 || !valid_columns(order,q.lanes) {return {},false}
    width:=pitch_width(w,q)
    if x<48 || y<w.top || width<1 || w.step<1 {return {},false}
    lane,row:=(x-48)/width,(y-w.top)/w.step
    if lane>=columns(w,q) || row>=visible(w,q) {return {},false}
    local:=(x-48)%width
    field:=Field.Pitch
    if w.compact {
        for start,k in XM_START[:5] {if local>=width*start/100 {field=Field(k)}}
    } else if local>=width*7/10 {field=.Level}
    else if local>=width*4/10 {field=.Instrument}
    return {w.first+row,track_at(order,w.bank+lane),field},true
}

stamp :: proc(q:^Score,order:int,cursor:Cursor,key,octave,inst:int)->bool {
    if order<0 || order>=q.orders || cursor.lane<0 || cursor.lane>=q.lanes ||
       cursor.row<0 || cursor.row>=q.rows || inst<0 || inst>=q.instruments || octave<0 || octave>8 {return false}
    c:=cell(q,cursor.lane,order,cursor.row)
    old:=c^
    switch key {
    case -3:c^={EMPTY,EMPTY,EMPTY}
    case -2:c^={OFF,EMPTY,EMPTY}
    case -1:advance(c,cursor.field,octave,inst,q.instruments)
    case:
        if key<0 || key>=OFF {return false}
        c^={u8(key),u8(inst),12}
    }
    return old!=c^
}

@(private)
digits :: proc(p:Painter,x,y,n:int,ink:u32) {
    hex := "0123456789ABCDEF"
    b:=[2]byte{hex[(n>>4)&15],hex[n&15]}
    p.emit(p.target,x,y,0,0,ink,string(b[:]))
}

XM_START := [6]int{0,26,46,66,79,100}

Grid_Style :: struct {
    paper,dim,ink,header,beat,selection,playing,divider:u32,
    focus,playhead:u32,
    buses:[3]u32,
    fields:[5]u32,
}

// Resolve once when mounting a panel. The desktop host has no theme mount.
grid_style :: proc "contextless"(t: ^theme.Theme = nil) -> Grid_Style {
    fallback: theme.Theme
    src := t
    if src == nil {
        theme.graphite(&fallback)
        src = &fallback
    }
    dark := src.flags & 1 != 0
    light: u32 = 5 if dark else 2
    mix :: theme.color_mix
    cobalt := theme.color_matrix(9, light, .Vivid_P3)
    focus := mix(cobalt, theme.color_matrix(8, light, .Vivid_P3), 0.42)
    playhead := mix(theme.color_matrix(1, light, .Vivid_P3), theme.color_matrix(0, light, .Vivid_P3), 0.40)
    paper := mix(src.bg_win, cobalt, 0.075)
    header := mix(src.bg_bar, cobalt, 0.10)
    ink := mix(src.ink_primary, focus, 0.09)
    return {
        paper = paper, header = header, ink = ink,
        dim = mix(src.ink_secondary, focus, 0.22) if dark else mix(src.ink_secondary, ink, 0.12),
        divider = mix(src.border_subtle, cobalt, 0.14),
        beat = mix(paper, header, 0.56),
        selection = mix(paper, cobalt, 0.24),
        playing = mix(paper, playhead, 0.22),
        focus = focus, playhead = playhead,
        buses = {focus, mix(ink, cobalt, 0.35), playhead},
        fields = {ink, focus, mix(ink, cobalt, 0.45), playhead, mix(playhead, ink, 0.38)},
    }
}

xm_row :: proc(p:Painter,c:[5]u8,x,y,width,step:int,focus:int,style:Grid_Style) {
    for value,k in c {
        a,b:=x+width*XM_START[k]/100,x+width*XM_START[k+1]/100
        ink:=style.fields[k]
        if k<3 && value==0 || k>=3 && c[3]==0 && c[4]==0 {
            if focus!=k {continue}
        }
        if focus==k {
            p.emit(p.target,a+1,y,b-a-1,step,style.focus,"")
            ink=style.paper
        }
        mid,cy:=(a+b)/2,y+step/2
        if k==0 {
            buf:[3]byte
            n:=EMPTY if value==0 else (OFF if value>=97 else int(value)+59)
            p.emit(p.target,mid,cy,0,0,ink,pitch_label(u8(n),&buf))
        } else if k==3 {
            alphabet:="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ?"
            index:=min(int(value),len(alphabet)-1)
            p.emit(p.target,mid,cy,0,0,ink,alphabet[index:index+1])
        } else {digits(p,mid,cy,int(value),ink)}
    }
}

draw_tracker :: proc(p:Painter,w:Window,q:^Score,style:Grid_Style,sampled:[][5]u8=nil,order:[]u8=nil) {
    if !valid_columns(order,q.lanes) {return}
    if w.order<0 || w.order>=q.orders || w.first<0 || w.bank<0 {return}
    width:=pitch_width(w,q)
    palette:=style.buses
    paper,dim,ink:=style.paper,style.dim,style.ink
    p.emit(p.target,0,0,w.width,w.height,paper,"")
    p.emit(p.target,0,0,w.width,w.top,style.header,"")
    p.emit(p.target,24,w.top/2,0,0,dim,"ROW")
    for j in 0..<columns(w,q) {
        lane:=track_at(order,j+w.bank)
        accent:=style.focus if sampled!=nil else palette[q.buses[lane]]
        x:=48+j*width
        if lane==w.selected.lane {
            p.emit(p.target,x+1,0,width-1,w.top,style.selection,"")
            p.emit(p.target,x+1,0,width-1,2,style.focus,"")
        }
        if sampled!=nil {
            digits(p,x+width*13/100,w.top/2,lane+1,accent)
            label_x:=[3]int{36,56,83}
            for title,k in ([3]string{"IN","VL","FX"}) {
                p.emit(p.target,x+width*label_x[k]/100,w.top/2,0,0,dim,title)
            }
            continue
        }
        names:=[3]string{"SN","AY","GB"}
        p.emit(p.target,x+width/8,w.top/2,0,0,accent,names[q.buses[lane]])
        digits(p,x+width*3/10,w.top/2,q.voices[lane]+1,accent)
        p.emit(p.target,x+width*55/100,w.top/2,0,0,ink,"INS")
        p.emit(p.target,x+width*85/100,w.top/2,0,0,ink,"VOL")
    }
    for i in 0..<visible(w,q) {
        row,y:=w.first+i,w.top+i*w.step
        live:=w.playing==w.order*q.rows+row
        base:=paper
        if row%4==0 {base=style.beat}
        if row==w.selected.row {base=style.selection}
        if live {base=style.playing}
        if base!=paper {p.emit(p.target,0,y,w.width,w.step,base,"")}
        cy:=y+w.step/2
        if live {p.emit(p.target,0,y,4,w.step,style.playhead,"")}
        digits(p,24,cy,row,style.playhead if live else (ink if row%4==0 else dim))
        for j in 0..<columns(w,q) {
            lane,x:=track_at(order,w.bank+j),48+j*width

            selected:=w.selected.row==row && w.selected.lane==lane
            p.emit(p.target,x,y,1,w.step,style.divider,"")
            if sampled!=nil {
                xm_row(p,sampled[i*q.lanes+lane],x,y,width,w.step,int(w.selected.field) if selected else -1,style)
                continue
            }
            c:=cell(q,lane,w.order,row)
            accent:=palette[q.buses[lane]]
            if selected {
                left:=[3]int{0,40,70}
                k:=int(w.selected.field)
                p.emit(p.target,x+left[k]*width/100+1,y,width*(40 if k==0 else 30)/100-1,w.step,style.focus,"")
            }
            buf:[3]byte
            note:=accent if c.note!=EMPTY else dim
            if selected && w.selected.field==.Pitch {note=paper}
            p.emit(p.target,x+width/5,cy,0,0,note,pitch_label(c.note,&buf))
            for v,k in ([2]u8{c.instrument,c.volume}) {
                color:=style.fields[k+1] if v!=EMPTY else dim
                if selected && int(w.selected.field)==k+1 {color=paper}
                cx:=x+width*(55+k*30)/100
                if v!=EMPTY {digits(p,cx,cy,int(v),color)}
                else {p.emit(p.target,cx,cy,0,0,color,"--")}
            }
        }
    }
}

// A host translates its keys into ASCII. Both editors share pending hex
// input, octave mapping, and the same command values used by stamp.
Entry :: struct {
    pending: int,
    cursor: Cursor,
    order: int,
}
type_key :: proc(e:^Entry,c:Cursor,order,octave,ch:int)->(int,bool) {
    if e.cursor!=c || e.order!=order {e.pending=0}
    e.cursor,e.order=c,order
    if ch=='+' || ch=='=' {e.pending=0;return -1,true}
    if c.field==.Pitch {
        for k,i in "zsxdcvgbhnjm,l.;/" {
            if int(k)==ch {return 60+12*octave+i,true}
        }
    } else {
        for k,i in "0123456789abcdefghijklmnopqrstuvwxyz" {
            if int(k)!=ch {continue}
            if c.field==.Command {return i,true}
            if i>=16 {break}
            if e.pending==0 {e.pending=i+1;return 0,false}
            n:=(e.pending-1)*16+i
            e.pending=0
            return n,true
        }
    }
    e.pending=0
    return 0,false
}
