package steps

import pattern "computer:pattern"
import binding "computer:controls"
import cp "computer:checkpoint"
import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"


p:panel.Panel
CELLS :: binding.BANKS*64
fields:[CELLS+1]binding.Field
snapshot:[CELLS]byte
selected,cue,revision:u32
banks :: [binding.BANKS]string{"A","B","C","D"}
launch_labels := [binding.BANKS]string{"Queue A","Queue B","Queue C","Queue D"}
now_labels := [binding.BANKS]string{"Live A","Live B","Live C","Live D"}
next_labels := [binding.BANKS]string{"Next A","Next B","Next C","Next D"}

sync_cells :: proc() {
    dirty:=false
    for &value,i in snapshot {
        cell:=byte(fields[i].value&3)
        if value!=cell {value=cell;dirty=true}
    }
    if dirty {revision+=1}
    cue=fields[CELLS].value
}

schema := [?]cp.Field{{1,.Bytes,CELLS+1,0}}
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    data: [CELLS+1]byte
    if cp.load(h,&schema,&data)<=0 {
        // Short sound check, with space to add a second part.
        data[0],data[6],data[12]=1,2,3
        data[18],data[26]=1,2
        data[32],data[40]=1,2
        data[52],data[60]=3,2
    }
    for &field,k in fields[:CELLS] {
        name:=[4]byte{'g','A'+u8(k/64),'a'+u8(k%64/16),'a'+u8(k%16)}
        field=binding.integer(string(name[:]),i32(data[k]&3))
    }
    selected=0
    revision=1
    fields[CELLS]=binding.integer("bar_launch",i32(data[CELLS]&3))
    sync_cells()
    p.custom=fields[:]
    p.on_apply=sync_cells
    return panel.init(&p,h,{enabled=true,knobs={0,0,0}})
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32) -> u32 {
    context=fe.guest_context()
    if schema==panel.FIELD_SCHEMA {return panel.parameter(&p,index)}
    if schema!=audio.PATCH_SCHEMA { return 0 }
    switch index {
    case 0: return audio.CHECKPOINT_ASSET | 256
    case 2: return revision
    case 3: return cue
    }
    return 0
}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]u8,cap:u32) -> i32 {
    context=fe.guest_context()
    data:[CELLS+1]byte
    copy(data[:],snapshot[:])
    data[CELLS]=byte(binding.destination(cue))
    return cp.save(out,cap,schema[:],data[:])
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32) -> i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring) -> fe.Error {
    context=fe.guest_context()
    return panel.frame(&p,h,rx,n,r,press,paint,refresh)
}

refresh :: proc(h:fe.Host) {
    panel.monitor(&p,h)
    // A local grid has no journal to retire the request after the downbeat.
    if cue&binding.CUE_REQUEST!=0 && binding.playing(cue,bar())==binding.destination(cue) {
        cue=binding.destination(cue)
    }
}

bar :: proc()->u32 {return (max(p.phase&65535,1)-1)/16}
live :: proc()->u32 {return p.phase>>16 if p.phase!=0 else binding.destination(cue)}
strip :: proc()->f32 {return p.size.y-52}


origin :: panel.Point{55,31}
pitch :: proc()->panel.Point { return (p.size-origin-panel.Point{10,62})/panel.Point{16,4} }

layout :: proc()->pattern.Layout {return {origin,pitch(),16,4,.Grid}}

press :: proc(at:panel.Point) {
    if at.y>=strip() {
        unit:=p.size.x/8
        if at.x>=0 && at.x<4*unit {
            selected=u32(at.x/unit)
        } else if at.x>=6*unit {
            next:=selected
            if next==binding.destination(cue) {next=live()}
            request:=binding.queue(cue,next,bar(),p.phase!=0) | binding.CUE_REQUEST
            binding.edit(&fields[CELLS],p.gesture,request)
            cue=request
        }
        return
    }
    row,lane,_,_,ok:=pattern.pick(layout(),at)
    if !ok {return}
    f:=&fields[int(selected)*64+16*lane+row]
    binding.edit(f,p.gesture,(f.value+1)%4)
    sync_cells()
}

paint :: proc(b:v.Canvas) {
    l:=layout()
    d:=l.spacing
    labels:=[4]string{"P1","P2","WAV","NSE"}
    colors:=[4]u32{
        v.role_channel(&p.theme,0),
        v.role_channel(&p.theme,1),
        v.role_channel(&p.theme,2),
        v.role_channel(&p.theme,3),
    }
    live_ink:=p.theme.signal_ok
    queued_ink:=p.theme.signal_warn
    beat_bg:=v.surface_beat(&p.theme)
    for j in 0..<4 {
        panel.label(&p,b,{27,origin.y+(f32(j)+0.5)*d.y},labels[j],colors[j])
    }
    for i in 0..<16 {
        x:=pattern.position(l,i,0).x
        active:=p.phase!=0 && ((p.phase&65535)-1)%16==u32(i)
        v.rect(b,x+2,12,d.x-4,8,live_ink if active else p.style.track)
        for color,j in colors {
            y:=pattern.position(l,i,j).y
            value:=fields[int(selected)*64+j*16+i].value&3
            bg:=beat_bg if i%4==0 else p.style.track
            v.rect(b,x+2,y+2,d.x-4,d.y-4,color if value!=0 else bg)
            if value>0 {
                v.rect(b,x+5,y+(4-f32(value))*d.y/4-2,d.x-10,4,p.style.paper)
            }
        }
    }
    unit:=p.size.x/8
    y:=strip()
    current,next:=live(),binding.destination(cue)
    for name,i in banks {
        x:=unit*f32(i)
        chosen:=u32(i)==selected
        v.rect(b,x+3,y,unit-6,44,p.style.text if chosen else p.style.track)
        panel.label(&p,b,{x+unit/2,y+20},name,p.style.paper if chosen else p.style.text)
        if u32(i)==current || u32(i)==next {
            v.rect(b,x+3,y+39,unit-6,5,live_ink if u32(i)==current else queued_ink)
        }
    }
    waiting:=next!=current
    panel.label(&p,b,{5*unit,y+22},next_labels[next] if waiting else now_labels[current],queued_ink if waiting else live_ink)
    v.rect(b,unit*6,y,unit*2-6,44,p.style.track)
    action:=launch_labels[selected] if selected!=next else ("Cancel" if waiting else "Playing")
    panel.label(&p,b,{7*unit-3,y+22},action,queued_ink if waiting && selected==next else p.style.text)
}
