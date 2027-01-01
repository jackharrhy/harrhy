package pattern_panel

import fe "computer:posix"
import "computer:audio"
import "computer:draw"
import "computer:panel"
import cp "computer:checkpoint"
import v "computer:vector"
import s "computer:signal"
import score "computer:pattern"

import samples "shared:song"

foreign import rt "footbag.o"
foreign rt {
    fe_wasm_arena :: proc "c"(bytes:u32) -> rawptr ---
}

module:samples.Document
scratch:[samples.SCRATCH_BYTES]byte
p:panel.Panel
song:score.Score
buffers:[2][]byte
blank:[score.MAX_BYTES]byte
allocated:int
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
    if len(module.data)>0 {data=module.data}
    return cp.save_bytes(out,cap,data)
}

restore :: proc(h:fe.Host) {
    next:=1-buffer
    path :: "mnt/pin/shared.fgs1"
    size,err:=fe.file_size(h,path)
    if err!=nil || size<=72 {return}
    // A remote replacement must validate before releasing the current view.
    if int(size)>len(buffers[next]) {
        remaining:=int(max(i32))-allocated
        if size>u32(remaining) {return}
        n:=max(int(size),2*min(remaining/2,len(buffers[next])))
        base:=fe_wasm_arena(u32(allocated+n))
        if base==nil {return}
        buffers[next]=(cast([^]byte)base)[allocated:allocated+n]
        allocated+=n
    }
    data,e:=fe.read_file(h,path,buffers[next][:size])
    if e!=nil || len(data)!=int(size) || !cp.valid(data) {return}
    payload:=data[72:]
    if string(payload)==string(song.data) || string(payload)==string(module.data) {return}
    if len(payload)>=4 && string(payload[:4])=="FBS1" {
        doc,issue:=samples.open_document(payload,scratch[:])
        if issue!="" {return}
        if doc.title!=module.title || order>=samples.orders(&doc) {order,page=0,0}
        module,buffer,song=doc,next,{}
        page=min(page,last_page())
        select_preview(page*LINES)
        revision+=1
        p.dirty=true
        return
    }
    q:score.Score
    if !score.decode(&q,data[72:]) {return}
    if song.lanes!=q.lanes || song.rows!=q.rows || song.orders!=q.orders || song.title!=q.title {
        bank,page,channel,order=0,0,0,0
    }
    inst=clamp(inst,0,q.instruments-1)
    section=min(section,(len(score.macro(&q,inst))-1)/16)
    module={}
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
    if len(module.data)>0 {sample_press(pt/p.size*panel.Point{666,540});return}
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
            if score.init(&song,blank[:],"Untitled",120,16,11,4,orders[:],16) {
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
    if view==.Tracker {
        if c,ok:=score.hit(tracker_window(),&song,x,y-48); ok {
            cursor=c
            channel=c.lane
            if score.stamp(&song,order,c,-1,octave,inst) {revision+=1;edited+=1}
            p.dirty=true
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
cursor:=score.Cursor{row= -1}
tracker_window :: proc()->score.Window {
    return {width=666,height=400,top=32,step=23,first=page*16,bank=bank*4,order=order,
        selected=cursor,playing=int(p.phase)-1}
}
tracker_draw :: proc(ctx:rawptr,x,y,w,h:int,color:u32,label:string) {
    b:=(cast(^v.Canvas)ctx)^
    if len(label)==0 {box(b,x,48+y,w,h,color)}
    else {text(b,x,48+y,label,color)}
}
tracker_view :: proc(b:v.Canvas) {
    target:=b
    score.draw_tracker({&target,tracker_draw},tracker_window(),&song)
    text(b,333,472,"Click a pitch, instrument or level to advance its value",muted)
}

paint :: proc(b:v.Canvas) {
    if len(module.data)>0 {sample_paint(b);return}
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

LINES :: 14
preview_index:int
preview_data:[2*224+24]f32
preview_meta:[5]i32
preview_size:int

select_preview :: proc(index:int) {
    preview_index,preview_size=index,0
    for i in index..<samples.events(&module,order) {
        c:=samples.event(&module,order,i)
        if c.instrument==0 {continue}
        key:=i32(c.note)-1 if c.note>0 && c.note<=120 else 48
        preview_size=int(samples.preview(&module,i32(c.instrument)-1,key,preview_data[:],preview_meta[:]))
        preview_index=i
        break
    }
}

last_page :: proc()->int {return max(0,samples.events(&module,order)-1)/LINES}

sample_press :: proc(pt:panel.Point) {
    x,y:=int(pt.x),int(pt.y)
    if x<0 || x>=666 || y<0 || y>=540 {return}
    if y<49 {
        if x>=311 && x<471 {
            order=clamp(order+(1 if x>=391 else -1),0,samples.orders(&module)-1)
            page=0
        } else if x>=490 {
            page=clamp(page+(1 if x>=570 else -1),0,last_page())
        }
        select_preview(page*LINES)
        p.dirty=true
        return
    }
    if x<192 && y>=94 && y<94+LINES*27 {
        select_preview(page*LINES+(y-94)/27)
        p.dirty=true
        return
    }
    if x<192 || x>=648 || y<94 || y>=94+LINES*27 {return}
    column:=samples.Column((x-192)/76)
    step:=1 if (x-192)%76>=38 else -1
    if samples.edit(&module,order,page*LINES+(y-94)/27,column,step) {
        select_preview(page*LINES+(y-94)/27)
        revision+=1
        edited+=1
        p.dirty=true
    }
}

wide_number :: proc(b:v.Canvas,x,y,n:int,color:u32) {
    number(b,x,y,n>>8,color)
    number(b,x+22,y,n,color)
}

sample_paint :: proc(b:v.Canvas) {
    text(b,125,22,module.title,green)
    select_bar(b,391,18,"ORD",order)
    select_bar(b,570,18,"PG",page)
    text(b,46,67,"ROW",muted)
    text(b,105,67,"TRK",muted)
    text(b,158,67,"COL",muted)
    labels:=[6]string{"NOTE","INST","VOL","LVL","FX","ARG"}
    for label,i in labels {text(b,230+i*76,67,label,inks[i/2])}
    for i in 0..<LINES {
        c:=samples.event(&module,order,page*LINES+i)
        if c==nil {break}
        y:=94+i*27
        hot:=int(p.phase>>16)==order && int(p.phase&0xffff)==int(c.row)+1
        if hot || i%2==0 {box(b,10,y,646,26,0xff434936 if hot else 0xff282320)}
        if page*LINES+i==preview_index {box(b,9,y,3,26,green)}
        wide_number(b,35,y+13,int(c.row),green if hot else muted)
        number(b,105,y+13,int(c.track),muted)
        number(b,158,y+13,int(c.column),muted)
        values:=[6]u8{c.note,c.instrument,u8(c.volume),c.level,u8(c.effect),c.parameter}
        for value,j in values {
            x:=192+j*76
            text(b,x+11,y+13,"-",muted)
            number(b,x+38,y+13,int(value),inks[j/2])
            text(b,x+65,y+13,"+",muted)
        }
    }
    text(b,60,503,"PATTERN",muted)
    wide_number(b,134,503,samples.pattern_number(&module,order),green)
    if preview_size>0 {
        c:=samples.event(&module,order,preview_index)
        text(b,225,503,"INS",muted)
        number(b,264,503,int(c.instrument),green)
        box(b,301,478,336,50,0xff171412)
        for i in 0..<preview_size {
            a,h:=int(preview_data[2*i]*23),int(preview_data[2*i+1]*23)
            left:=i*336/preview_size
            box(b,301+left,503-h,(i+1)*336/preview_size-left,max(1,h-a),inks[2])
        }
        if preview_meta[3]!=0 {
            for k in 1..=2 {box(b,301+int(preview_meta[k])*336/int(preview_meta[0]),478,1,50,green)}
        }
    } else {text(b,426,503,"EDIT - / +   HEX   79 OFF   7A CUT",muted)}
}
