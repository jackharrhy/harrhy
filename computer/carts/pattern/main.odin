package pattern_panel

import fe "computer:posix"
import "computer:audio"
import "computer:draw"
import "computer:panel"
import cp "computer:checkpoint"
import v "computer:vector"
import s "computer:signal"
import score "computer:pattern"

import comp "shared:composition"
import samples "shared:song"

foreign import rt "footbag.o"
foreign rt {
    fe_wasm_arena :: proc "c"(bytes:u32) -> rawptr ---
}

xm:comp.Document
xm_follow:enum {Auto,Follow,Hold}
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
    return panel.init(&p,h,{enabled=true})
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
    if len(xm.data)>0 {data=xm.data}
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
    if comp.is_xm(payload) {
        doc,n:=comp.scan(payload,dense=true)
        if n==0 || string(payload)==string(xm.data) {return}
        if xm.orders!=doc.orders || xm.tracks!=doc.tracks || string(xm.data[:min(37,len(xm.data))])!=string(payload[:37]) {
            order,page,bank,cursor,inst=0,0,0,{row=0},0
            xm_follow=.Auto
        }
        xm,buffer,module=doc,next,{}
        song={orders=doc.orders,lanes=doc.tracks,instruments=doc.instruments}
        xm_bounds()
        revision+=1
        p.dirty=true
        return
    }
    if len(payload)>=4 && string(payload[:4])=="FBS1" {
        doc,issue:=samples.open_document(payload,scratch[:])
        if issue!="" {return}
        if doc.title!=module.title || order>=samples.orders(&doc) {order,page=0,0}
        module,buffer,song,xm=doc,next,{},{}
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
    module,xm={},{}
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
    if len(xm.data)>0 {
        for at:=u32(fe.RX_HEADER_BYTES); at<n; {
            ev:fe.Event
            fe.next_event(rx[:n],&at,&ev) or_return
            if ev.tag==.Key && ev.u[1]==1 {xm_key(ev.u[0])}
        }
    }
    return panel.frame(&p,h,rx,n,r,press,paint,refresh,nil,restore)
}
refresh :: proc(h:fe.Host) {panel.monitor(&p,h)}

groups := [3]string{"A","B","C"}
bus_ink :: proc(bus: u8) -> u32 { return v.role_channel(&p.theme, u32(bus)) }
muted_ink :: proc() -> u32 { return p.theme.ink_muted }
active_ink :: proc() -> u32 { return p.theme.signal_ok }
param_ink :: proc() -> u32 { return p.theme.signal_warn }
grid_style :: proc()->score.Grid_Style {
    t:=&p.theme
    fx:=v.role_signal(t,.Keyword)
    return {
        t.bg_win,t.ink_muted,t.ink_primary,t.bg_bar,v.surface_beat(t),v.surface_selection(t),
        v.color_mix(t.bg_win,t.signal_ok,0.25),t.border_subtle,
        {bus_ink(0),bus_ink(1),bus_ink(2)},
        {t.signal_ok,v.role_signal(t,.Literal),t.signal_warn,fx,fx},
    }
}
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
    if len(xm.data)>0 {xm_press(pt);return}
    if len(module.data)>0 {return}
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
    text(b,x-58,y,"<",active_ink())
    text(b,x-13,y,name,muted_ink())
    number(b,x+28,y,n,p.style.text)
    text(b,x+58,y,">",active_ink())
}

note_label :: proc(b:v.Canvas,x,y:int,note:u8,ink:u32) {
    buf:[3]byte
    color:=muted_ink() if note==score.EMPTY else (param_ink() if note==score.OFF else ink)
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
    score.draw_tracker({&target,tracker_draw},tracker_window(),&song,style=grid_style())
    text(b,333,472,"Click a pitch, instrument or level to advance its value",muted_ink())
}

paint :: proc(b:v.Canvas) {
    if len(xm.data)>0 {xm_paint(b);return}
    if len(module.data)>0 {
        text(b,333,244,module.title,active_ink())
        text(b,333,275,"Playback bank   /   Drop the source XM to edit",muted_ink())
        return
    }
    for name,i in tabs {
        active:=int(view)==i
        box(b,i*222+3,503,216,34,v.surface_row_active(&p.theme) if active else v.surface_row_alt(&p.theme))
        if active {box(b,i*222+3,503,216,2,active_ink())}
        text(b,i*222+111,520,name,active_ink() if active else muted_ink())
    }
    if song.lanes==0 {
        text(b,333,216,"DROP A MODULE OR MIDI CLIP",active_ink())
        text(b,333,250,"EVENT BUS   A   /   B   /   C",p.style.text)
        box(b,188,302,290,58,p.style.track)
        text(b,333,331,"+  NEW PATTERN",active_ink())
        return
    }
    text(b,108,25,song.title[:min(len(song.title),20)],active_ink())
    select_bar(b,291,25,"ORDER",order)
    select_bar(b,441,25,"ROW",16*page)
    select_bar(b,591,25,"BANK",bank)
    if view==.Tracker {tracker_view(b);return}
    text(b,36,61,"PAT",muted_ink())
    for j in 0..<4 {
        lane:=bank*4+j
        if lane>=song.lanes {break}
        y:=76+(56 if view==.Automation else 35)*j
        ink:=bus_ink(song.buses[lane])
        if lane==channel {box(b,5,y,4,32,active_ink())}
        text(b,26,y+16,groups[song.buses[lane]],ink)
        number(b,55,y+16,int(song.data[score.HEADER+lane*song.orders+order]),muted_ink())
    }
    if view==.Grid {text(b,37,263,"VOL",active_ink())}
    select_bar(b,100,333,"INST",inst)
    text(b,286,333,"VOLUME MACRO",param_ink())
    text(b,404,333,"OCT",muted_ink())
    number(b,443,333,octave,p.style.text)
    select_bar(b,566,333,"STEP",16*section)
    loop:=int(song.data[song.macros[inst]+1])
    seq:=score.macro(&song,inst)
    beat_bg:=v.surface_beat(&p.theme)
    for i in 0..<16 {
        x:=74+36*i
        row:=page*16+i
        if row<song.rows {
            hot:=int(p.phase)==order*song.rows+row+1
            number(b,x+16,59,row,active_ink() if hot else muted_ink())
            if hot {box(b,x,70,32,3,active_ink())}
            for j in 0..<4 {
                lane:=bank*4+j
                if lane>=song.lanes {break}
                c:=score.cell(&song,lane,order,row)
                y:=76+35*j
                color:=bus_ink(song.buses[lane])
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
                box(b,x,y,32,31,color if active else (beat_bg if i%4==0 else p.style.track))
                if c.note!=255 {note_label(b,x+16,y+15,c.note,p.style.paper)}
            }
            if view==.Grid {
                vol:=score.cell(&song,channel,order,row).volume
                box(b,x,237,32,64,p.style.track)
                if vol!=255 {box(b,x,297-4*int(vol),32,4*int(vol)+4,active_ink())}
            }
        }
        idx:=section*16+i
        if idx<len(seq) {
            height:=6*int(seq[idx])+6
            box(b,x,365,32,96,p.style.track)
            box(b,x,461-height,32,height,param_ink())
            number(b,x+16,481,idx,active_ink() if loop==idx else muted_ink())
            if loop==idx {box(b,x,463,32,3,active_ink())}
        }
    }
}

entry:score.Entry

xm_window :: proc()->score.Window {
    return {width=int(p.size.x),height=max(60,int(p.size.y)-72),top=36,step=24,first=page,bank=bank,
            order=order,selected=cursor,playing=(int(p.phase)>>16)*song.rows+(int(p.phase)&65535)-1,compact=true}
}

// Compact panes monitor the room. A wider editor keeps its own selection.
// Never chase playback by moving the cell that a keyboard edit will write.
xm_follows :: proc()->bool {
    return xm_follow==.Follow || xm_follow==.Auto && p.size.x<=666
}

xm_playhead :: proc()->(int,int,bool) {
    at,row:=int(p.phase>>16),int(p.phase&65535)-1
    if at>=xm.orders || row<0 || row>=xm.height[comp.pattern(&xm,at)] {return 0,0,false}
    return at,row,true
}

xm_view :: proc()->score.Window {
    w:=xm_window()
    at,row,ok:=xm_playhead()
    if ok && xm_follows() {
        rows:=xm.height[comp.pattern(&xm,at)]
        lines:=max(1,(w.height-w.top)/w.step)
        w.order,w.playing=at,at*rows+row
        w.first=clamp(row-lines/3,0,max(0,rows-lines))
        w.selected.row= -1
    } else if !ok || at!=w.order {w.playing= -1}
    return w
}

xm_bounds :: proc() {
    order=clamp(order,0,xm.orders-1)
    song.rows=xm.height[comp.pattern(&xm,order)]
    cursor.row=clamp(cursor.row,0,song.rows-1)
    cursor.lane=clamp(cursor.lane,0,song.lanes-1)
    inst=clamp(inst,0,max(0,song.instruments-1))
    w:=xm_window()
    cols:=max(1,(w.width-48)/117)
    lines:=max(1,(w.height-w.top)/w.step)
    bank=clamp(bank,max(0,cursor.lane-cols+1),min(cursor.lane,max(0,song.lanes-cols)))
    page=clamp(page,max(0,cursor.row-lines+1),min(cursor.row,max(0,song.rows-lines)))
    p.dirty=true
}

xm_stamp :: proc(key:int) {
    items:=comp.cells(&xm,comp.pattern(&xm,order))
    if comp.stamp(&items[cursor.row*song.lanes+cursor.lane],int(cursor.field),key,inst,xm.instruments) {
        revision+=1
        edited+=1
        p.dirty=true
    }
}

xm_press :: proc(pt:panel.Point) {
    entry={}
    if pt.y>=p.size.y-36 && pt.x>=p.size.x-185 && pt.x<p.size.x-94 {
        xm_follow=.Hold if xm_follows() else .Follow
        return
    }
    following:=xm_follows()
    if following {
        w:=xm_view()
        order,page=w.order,w.first
        song.rows=xm.height[comp.pattern(&xm,order)]
        cursor.row=page
        xm_follow=.Hold
    }
    if pt.y<36 {
        i:=int(pt.x)/142
        step:=1 if int(pt.x)%142>=71 else -1
        switch i {
        case 0: order+=step;cursor.row=0
        case 1: cursor.lane+=step*max(1,(int(p.size.x)-48)/117)
        case 2: octave=clamp(octave+step,0,7)
        case 3: inst+=step
        }
    } else if pt.y>=p.size.y-36 {
        cursor.row+=(1 if pt.x>p.size.x/2 else -1)*max(1,(int(p.size.y)-108)/24)
    } else if c,ok:=score.hit(xm_window(),&song,int(pt.x),int(pt.y)-36);ok {
        again:=!following && c==cursor
        cursor=c
        if again {xm_stamp(-1)}
    }
    xm_bounds()
}

xm_key :: proc(code:u32) {
    if xm_follows() {
        if at,row,ok:=xm_playhead();ok {order,cursor.row=at,row}
        xm_follow=.Hold
        xm_bounds()
    }
    switch code {
    case 79:cursor.lane+=1
    case 80:cursor.lane-=1
    case 81:cursor.row+=1
    case 82:cursor.row-=1
    case 43:cursor.field=score.Field((int(cursor.field)+1)%5)
    case 42,76:xm_stamp(-3);cursor.row+=1
    case 40:xm_stamp(-2);cursor.row+=1
    case:
        ch:=0
        if code>=4 && code<=29 {ch=int(code)-4+97}
        if code>=30 && code<=39 {ch=48+(int(code)-29)%10}
        if code==46 {ch=61}
        if code==51 {ch=59}
        if code>=54 && code<=56 {keys:=",./";ch=int(keys[code-54])}
        if value,ok:=score.type_key(&entry,cursor,order,octave,ch);ok {
            xm_stamp(value)
            if value>=0 {cursor.row+=1}
        }
        xm_bounds()
        return
    }
    entry={}
    xm_bounds()
}

xm_draw :: proc(ctx:rawptr,x,y,w,h:int,color:u32,label:string) {
    b:=(cast(^v.Canvas)ctx)^
    if len(label)==0 {v.rect(b,f32(x),f32(y+36),f32(w),f32(h),color)}
    else {
        face:=p.style.face
        v.run(b,&p.fonts,face,13,f32(x)-v.measure(&p.fonts,face,13,label)*0.5,f32(y+40),label,color)
    }
}

xm_paint :: proc(b:v.Canvas) {
    target:=b
    xm_bounds()
    w:=xm_view()
    pattern:=comp.pattern(&xm,w.order)
    cells:=comp.cells(&xm,pattern)
    visible:=score.Score{orders=xm.orders,lanes=xm.tracks,rows=xm.height[pattern]}
    score.draw_tracker({&target,xm_draw},w,&visible,cells[w.first*xm.tracks:],grid_style())
    for label,i in ([4]string{"ORD","CH","OCT","INS"}) {
        x:=f32(71+142*i)
        value:=([4]int{w.order,bank+1,octave,inst+1})[i]
        buf:=[2]byte{hex[value>>4&15],hex[value&15]}
        panel.label(&p,b,{x-54,18},"<",active_ink())
        panel.label(&p,b,{x-17,18},label,muted_ink())
        panel.label(&p,b,{x+22,18},string(buf[:]),active_ink())
        panel.label(&p,b,{x+54,18},">",active_ink())
    }
    panel.label(&p,b,{56,p.size.y-18},"< Rows",active_ink())
    y:=p.size.y-18
    name:[20]byte
    count:=0
    for c in xm.data[17:37] {
        if c==0 {break}
        name[count]=c if c>=32 && c<127 else '?'
        count+=1
    }
    for count>0 && name[count-1]==' ' {count-=1}
    if p.size.x>=600 {panel.label(&p,b,{207,y},string(name[:count]),p.style.text)}
    if at,row,ok:=xm_playhead();ok {
        pos:=[8]byte{'X','M',' ',hex[at>>4],hex[at&15],':',hex[row>>4],hex[row&15]}
        panel.label(&p,b,{p.size.x-246,y},string(pos[:]),active_ink())
    }
    v.rect(b,p.size.x-185,y-13,91,26,p.style.track)
    panel.label(&p,b,{p.size.x-140,y},"Following" if xm_follows() else "Follow",active_ink() if xm_follows() else muted_ink())
    if p.size.x>=960 {panel.label(&p,b,{p.size.x/2,y},"Tab   Field     Z-M   Note     Del   Clear",muted_ink())}
    panel.label(&p,b,{p.size.x-56,p.size.y-18},"Rows >",active_ink())
}
