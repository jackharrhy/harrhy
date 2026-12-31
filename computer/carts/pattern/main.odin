package pattern_panel

import fe "computer:posix"
import "computer:audio"
import "computer:draw"
import "computer:panel"
import cp "computer:checkpoint"
import v "computer:vector"
import s "computer:signal"
import score "computer:pattern"

p:panel.Panel
song:score.Score
buffers:[2][score.MAX_BYTES+72]byte
buffer,bank,page,order,channel,inst,section,octave:int
revision,edited:u32
idle:[1]byte

@(export)
fe_cart_init :: proc "c"(h:fe.Host)->fe.Error {
    context=fe.guest_context()
    revision,octave=1,4
    return panel.init(&p,h,{enabled=true},{0xff1e1916,0xffeae5df,0xffaee880,0xff3c3430,.Mono})
}
@(export)
fe_cart_destroy :: proc "c"() {}
@(export)
fe_cart_parameter :: proc "c"(schema,index:u32)->u32 {
    context=fe.guest_context()
    if schema!=audio.PATCH_SCHEMA {return 0}
    switch index {
    case 0:return audio.CHECKPOINT_ASSET|256
    case 2:return revision
    case 3:return s.CLOCK_REQUEST
    case 4:return edited
    }
    return 0
}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]u8,cap:u32)->i32 {
    context=fe.guest_context()
    data:=idle[:] if song.lanes==0 else song.data
    fields:=[1]cp.Field{{1,.Bytes,u32(len(data)),0}}
    return cp.save(out,cap,fields[:],data)
}

restore :: proc(h:fe.Host) {
    next:=1-buffer
    data,e:=fe.read_file(h,"mnt/pin/shared.fgs1",buffers[next][:])
    if e!=nil || len(data)<=72 || !cp.valid(data) || string(data[72:])==string(song.data) {return}
    q:score.Score
    if !score.decode(&q,data[72:]) {return}
    if song.lanes!=q.lanes || song.rows!=q.rows || song.orders!=q.orders || song.title!=q.title {
        bank,page,channel,order=0,0,0,0
    }
    inst=clamp(inst,0,q.instruments-1)
    section=min(section,(len(score.macro(&q,inst))-1)/16)
    buffer,song=next,q
    revision+=1
    p.dirty=true
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32)->i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}
frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring)->fe.Error {
    context=fe.guest_context()
    return panel.frame(&p,h,rx,n,r,press,paint,refresh,nil,restore)
}
refresh :: proc(h:fe.Host) {panel.monitor(&p,h)}

groups := [3]string{"A","B","C"}
inks := [3]u32{0xff8bdcf9,0xffe7b9ee,0xffe6d378}
muted :: 0xffaaa098
green :: 0xffaee880
amber :: 0xff8bdcf9
hex := "0123456789ABCDEF"

view:score.View
tabs:=[3]string{"GRID","TRACKER","AUTOMATION"}

layout :: proc()->score.Layout {
    l:=score.Layout{origin={74,76},spacing={36,35},rows=min(16,song.rows-page*16),lanes=min(4,song.lanes-bank*4),view=view}
    if view==.Tracker {l.origin,l.spacing={58,77},{150,23}}
    if view==.Automation {l.spacing.y=56}
    return l
}

press :: proc(pt:panel.Point) {
    if pt.y>=p.size.y*500/540 {
        if pt.x>=0 && pt.x<p.size.x {view=score.View(clamp(int(pt.x*3/p.size.x),0,2))}
        p.dirty=true
        return
    }
    at:=pt/p.size*panel.Point{666,540}
    x,y:=int(at.x),int(at.y)
    if x<0 || y<0 || x>=666 || y>=500 {return}
    if song.lanes==0 {
        if x>=188 && x<478 && y>=302 && y<360 {
            orders:=[4]u8{0,1,2,3}
            if score.init(&song,buffers[buffer][72:],"Untitled",120,16,11,4,orders[:],16) {
                revision+=1
                edited+=1
            }
        }
        return
    }
    if y<50 {
        if x>=216 {
            delta:=1 if (x-216)%150>=75 else -1
            switch (x-216)/150 {
            case 0:order=(order+song.orders+delta)%song.orders
            case 1:page=(page+(song.rows+15)/16+delta)%((song.rows+15)/16)
            case 2:bank=(bank+(song.lanes+3)/4+delta)%((song.lanes+3)/4)
            }
            if channel/4!=bank {channel=bank*4}
        }
        return
    }
    l:=layout()
    if row,lane,part,level,ok:=score.pick(l,at);ok {
        channel=bank*4+lane
        cell:=score.cell(&song,channel,order,page*16+row)
        if view==.Automation {cell.volume=level}
        else {score.advance(cell,part,octave,inst,song.instruments)}
        revision+=1
        edited+=1
        return
    }
    if view==.Tracker {return}
    if y>=307 && y<359 {
        if x<205 {
            inst=(inst+song.instruments+(1 if x>=100 else -1))%song.instruments
            section=0
        } else if x>=474 {
            count:=(len(score.macro(&song,inst))+15)/16
            section=(section+count+(1 if x>=566 else -1))%count
        } else if x>=363 {octave=(octave+1)%9}
        return
    }
    col:=(x-74)/36
    if view==.Grid && x<74 && y>=76 && y<216 {
        lane:=bank*4+(y-76)/35
        if lane<song.lanes {channel=lane}
        return
    } else if view==.Grid && x>=74 && col<16 && y>=237 && y<301 && page*16+col<song.rows {
        c:=score.cell(&song,channel,order,page*16+col)
        c.volume=u8((300-y)/4)
    } else if x>=74 && col<16 && y>=365 && y<461 {
        values:=score.macro(&song,inst)
        if section*16+col>=len(values) {return}
        values[section*16+col]=u8((460-y)/6)
    } else {return}
    revision+=1
    edited+=1
}

text :: proc(b:v.Canvas,x,y:int,label:string,color:u32) {
    panel.label(&p,b,p.size*panel.Point{f32(x)/666,f32(y)/540},label,color)
}
box :: proc(b:v.Canvas,x,y,w,h:int,color:u32) {
    d:=p.size/panel.Point{666,540}
    v.rect(b,f32(x)*d.x,f32(y)*d.y,f32(w)*d.x,f32(h)*d.y,color)
}
number :: proc(b:v.Canvas,x,y,n:int,color:u32) {
    buf:=[2]byte{hex[(n>>4)&15],hex[n&15]}
    text(b,x,y,string(buf[:]),color)
}
select_bar :: proc(b:v.Canvas,x,y:int,name:string,n:int) {
    text(b,x-58,y,"<",green)
    text(b,x-13,y,name,muted)
    number(b,x+28,y,n,p.style.text)
    text(b,x+58,y,">",green)
}

note_label :: proc(b:v.Canvas,x,y:int,note:u8,ink:u32) {
    buf:[3]byte
    color:=muted if note==score.EMPTY else (amber if note==score.OFF else ink)
    text(b,x,y,score.pitch_label(note,&buf),color)
}
read_cell :: proc(row,j:int)->score.Cell {
    return score.cell(&song,bank*4+j,order,row)^
}
paint_row :: proc(ctx:rawptr,at:score.Point,row:int,hot:bool) {
    b:=(cast(^v.Canvas)ctx)^
    y:=int(at.y)
    if hot || row%4==0 {box(b,4,y,655,22,0xff403930 if hot else 0xff2d2824)}
    number(b,28,y+11,row,green if hot else muted)
}
paint_cell :: proc(ctx:rawptr,at:score.Point,row,j:int,c:score.Cell,hot:bool) {
    b:=(cast(^v.Canvas)ctx)^
    x,y:=int(at.x),int(at.y)
    lane:=bank*4+j
    ink:=inks[song.buses[lane]]
    if row==16*page {
        text(b,x+14,59,groups[song.buses[lane]],ink)
        number(b,x+38,59,song.voices[lane]+1,ink)
        text(b,x+80,59,"INS",muted)
        text(b,x+126,59,"VOL",muted)
    }
    box(b,x,y,2,23,p.style.track)
    note_label(b,x+30,y+11,c.note,ink)
    if c.instrument!=255 {number(b,x+80,y+11,int(c.instrument),amber)}
    else {text(b,x+80,y+11,"--",muted)}
    if c.volume!=255 {number(b,x+126,y+11,int(c.volume),green)}
    else {text(b,x+126,y+11,"--",muted)}
}
tracker_view :: proc(b:v.Canvas) {
    target:=b
    score.table({layout(),page*16,int(p.phase)-1-order*song.rows,read_cell,paint_row,paint_cell},&target)
    text(b,333,472,"Click a pitch, instrument or level to advance its value",muted)
}

paint :: proc(b:v.Canvas) {
    for name,i in tabs {
        active:=int(view)==i
        box(b,i*222+3,503,216,34,0xff443d34 if active else 0xff2c2622)
        if active {box(b,i*222+3,503,216,2,green)}
        text(b,i*222+111,520,name,green if active else muted)
    }
    if song.lanes==0 {
        text(b,333,216,"DROP A MODULE OR MIDI CLIP",green)
        text(b,333,250,"EVENT BUS   A   /   B   /   C",p.style.text)
        box(b,188,302,290,58,p.style.track)
        text(b,333,331,"+  NEW PATTERN",green)
        return
    }
    text(b,108,25,song.title[:min(len(song.title),20)],green)
    select_bar(b,291,25,"ORDER",order)
    select_bar(b,441,25,"ROW",16*page)
    select_bar(b,591,25,"BANK",bank)
    if view==.Tracker {tracker_view(b);return}
    text(b,36,61,"PAT",muted)
    for j in 0..<4 {
        lane:=bank*4+j
        if lane>=song.lanes {break}
        y:=76+(56 if view==.Automation else 35)*j
        ink:=inks[song.buses[lane]]
        if lane==channel {box(b,5,y,4,32,green)}
        text(b,26,y+16,groups[song.buses[lane]],ink)
        number(b,55,y+16,int(song.data[score.HEADER+lane*song.orders+order]),muted)
    }
    if view==.Grid {text(b,37,263,"VOL",green)}
    select_bar(b,100,333,"INST",inst)
    text(b,286,333,"VOLUME MACRO",amber)
    text(b,404,333,"OCT",muted)
    number(b,443,333,octave,p.style.text)
    select_bar(b,566,333,"STEP",16*section)
    loop:=int(song.data[song.macros[inst]+1])
    seq:=score.macro(&song,inst)
    for i in 0..<16 {
        x:=74+36*i
        row:=page*16+i
        if row<song.rows {
            hot:=int(p.phase)==order*song.rows+row+1
            number(b,x+16,59,row,green if hot else muted)
            if hot {box(b,x,70,32,3,green)}
            for j in 0..<4 {
                lane:=bank*4+j
                if lane>=song.lanes {break}
                c:=score.cell(&song,lane,order,row)
                y:=76+35*j
                color:=inks[song.buses[lane]]
                if view==.Automation {
                    y=76+56*j
                    box(b,x,y,32,52,p.style.track)
                    if c.volume!=255 {
                        h:=3*(int(c.volume)+1)
                        box(b,x,y+52-h,32,h,color)
                        number(b,x+16,y+27,int(c.volume),p.style.paper if h>=28 else p.style.text)
                    }
                    continue
                }
                active:=c.note<score.OFF
                box(b,x,y,32,31,color if active else (0xff483f38 if i%4==0 else p.style.track))
                if c.note!=255 {note_label(b,x+16,y+15,c.note,p.style.paper)}
            }
            if view==.Grid {
                vol:=score.cell(&song,channel,order,row).volume
                box(b,x,237,32,64,p.style.track)
                if vol!=255 {box(b,x,297-4*int(vol),32,4*int(vol)+4,green)}
            }
        }
        idx:=section*16+i
        if idx<len(seq) {
            height:=6*int(seq[idx])+6
            box(b,x,365,32,96,p.style.track)
            box(b,x,461-height,32,height,amber)
            number(b,x+16,481,idx,green if loop==idx else muted)
            if loop==idx {box(b,x,463,32,3,green)}
        }
    }
}
