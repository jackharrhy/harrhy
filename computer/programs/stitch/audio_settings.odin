package stitch

import fe "computer:posix"
import kv "computer:kv3"
import v "computer:vector"

// Local output preferences never travel with a patch or checkpoint.
HIT_AUDIO_SETTINGS :: 87
HIT_AUDIO_CONTROL :: 88
PERIOD_QUERY :: max(u32)
OUTPUT_SELECT :: PERIOD_QUERY-1
MIDI_SELECT :: PERIOD_QUERY-2

Device :: struct {kind,id:u32, name:string}
device_bytes:[]u8
devices:[]Device
device_count:int

Audio_Settings :: struct {
    open, pending, rejected: bool,
    actual, rate, low, high, original, underruns: u32,
    selected, request, elapsed: u32,
    output,input,active,connected,messages,flags:u32,
    menu,page,id:u32,
    changing:bool,
}
output_panel: Audio_Settings

poll_output :: proc(h:fe.Host, dt:u32) {
    p:=&output_panel
    if !p.open {return}
    if p.pending {
        read_devices(h,p)
        p.pending,dirty=false,true
        p.request=0
    }
    p.elapsed+=dt
    if p.elapsed>=150 && p.request==0 {p.request=PERIOD_QUERY}
    arg:=p.id if p.request==OUTPUT_SELECT || p.request==MIDI_SELECT else u32(audio_muted)
    if p.request!=0 && queue_ctl(0,STITCH_CTL_AUDIO_FOCUS,import_handle(0),audio_sent_port,arg,p.request) {
        p.pending,p.elapsed=true,0
    }
}

read_devices :: proc(h:fe.Host,p:^Audio_Settings) {
    n,e:=fe.file_size(h,"sys/audio")
    if e!=.None || n<48 {return}
    if int(n)>len(device_bytes) && !extend(&device_bytes,max(int(n),len(device_bytes)*2)) {return}
    data,err:=fe.read_file(h,"sys/audio",device_bytes[:n])
    if err!=.None || len(data)!=int(n) {return}
    old:=p.active
    p.actual,p.rate=word(data,0),word(data,4)
    p.low,p.high=word(data,8),word(data,12)
    p.original,p.underruns=word(data,16),word(data,20)
    p.output,p.input,p.active=word(data,24),word(data,28),word(data,32)
    p.connected,p.messages,p.flags=word(data,36),word(data,40),word(data,44)
    if p.request!=PERIOD_QUERY {
        p.rejected=p.flags&2!=0 || (p.request<MIDI_SELECT && p.request!=p.actual)
    }
    if !p.changing || old!=p.active || p.request<MIDI_SELECT {
        p.selected=p.actual
        p.changing=false
    }
    device_count=0
    for at:=48;at<=len(data)-12; {
        size:=int(word(data,at+8))
        if size<0 || size>len(data)-at-12 {break}
        if device_count==len(devices) && !extend(&devices,max(8,device_count*2)) {break}
        devices[device_count]={word(data,at),word(data,at+4),string(data[at+12:at+12+size])}
        device_count+=1
        at+=12+size
    }
}

output_down :: proc(hit:^Hit)->bool {
    p:=&output_panel
    if hit!=nil && hit.kind==HIT_AUDIO_SETTINGS {
        p^={open=!p.open,request=PERIOD_QUERY}
        rio_menu_open,field_menu,picker=false,0,NO_WINDOW
        dirty=true
        return true
    }
    if !p.open {return false}
    dirty=true
    if hit==nil || hit.kind!=HIT_AUDIO_CONTROL {
        p.open=false
        return true
    }
    if p.menu!=0 && hit.a<7 && hit.a!=1 {p.menu=0; return true}
    switch hit.a {
    case 7,8:
        kind:=hit.a-6
        p.menu=0 if p.menu==kind else kind
        p.page=0
    case 9,10:
        p.request=OUTPUT_SELECT if hit.a==9 else MIDI_SELECT
        p.pending=false
        p.id=hit.b
        p.menu=0
        p.rejected=false
    case 11: p.page=hit.b
    case 1: p.open=false
    case 2: p.selected=p.original; p.changing=true
    case 3: p.pending=false; p.request=p.selected; p.rejected=false
    case 4: audio_muted=!audio_muted; sync_audio_focus()
    case 5,6:
        // Step among standard block sizes, including both device endpoints.
        n:=u32(1)
        for n<p.selected && n<=max(u32)/2 {n*=2}
        if hit.a==5 {n/=2}
        else if n==p.selected && n<=max(u32)/2 {n*=2}
        p.selected=clamp(n,p.low,p.high)
        p.changing=p.selected!=p.actual
        p.rejected=false
    }
    return true
}

draw_output :: proc(b:v.Canvas,t:^v.Theme) {
    p:=&output_panel
    if !p.open {return}
    w:=f32(342)
    live:=p.rate>0 && p.actual>0 && p.high>=p.low && p.low>0
    browser:=p.flags&8!=0
    h:=f32(247 if browser else (383 if live else 108))
    x,y:=f32(vp_w)-w-10,topbar_h()+5
    v.rect(b,x+3,y+4,w,h,t.scrim)
    v.rect(b,x,y,w,h,t.bg_surface)
    v.border(b,x,y,w,h,1,t.border_subtle)
    push_hit(HIT_AUDIO_CONTROL,x,y,x+w,y+h)
    text_run(b,.Bold,14,x+16,y+25,"Audio & MIDI",t.ink_primary)
    button(b,x+w-108,y+9,62,22,hover_bg(t,HIT_AUDIO_CONTROL,4,t.bg_control),t.border_subtle,
        t.ink_primary,.UI,audio_muted ? "Unmute" : "Mute",11,HIT_AUDIO_CONTROL,4)
    button(b,x+w-36,y+9,22,22,hover_bg(t,HIT_AUDIO_CONTROL,1),0,t.ink_secondary,.Bold,"x",12,HIT_AUDIO_CONTROL,1)
    v.rect(b,x+16,y+40,w-32,1,t.border_subtle)
    if !live && !browser {
        text_run(b,.UI,12,x+16,y+66,p.pending ? "Checking output..." : "Buffer size is managed by the host.",t.ink_secondary)
        text_run(b,.Mono,11,x+16,y+88,"Stitch mixer   48000 Hz",t.ink_muted)
        return
    }
    raw:[128]u8
    s:=kv.buffer(raw[:])
    device_selector(b,t,x+16,y+52,1,"Output",p.output)
    text_clip(b,.Mono,11,x+16,y+99,w-32,device_name(1,p.active),t.ink_secondary)
    device_selector(b,t,x+16,y+114,2,"MIDI input",p.input)
    if p.flags&1==0 {kv.append(&s,"Arm MIDI Keys to play")}
    else if p.input==max(u32) {kv.append(&s,"External MIDI off")}
    else if p.flags&4==0 && p.flags&16!=0 {kv.append(&s,"Choose All inputs to enable MIDI")}
    else if p.flags&4==0 {kv.append(&s,"MIDI unavailable")}
    else if p.input!=0 && p.connected==0 {kv.append(&s,"Waiting for selected keyboard")}
    else {
        kv.integer(&s,p.connected)
        kv.append(&s," connected    /    ")
        kv.integer(&s,p.messages)
        kv.append(&s," messages")
    }
    text_run(b,.Mono,11,x+16,y+161,kv.written(&s),t.ink_secondary)
    v.rect(b,x+16,y+174,w-32,1,t.border_subtle)
    if browser {
        s=kv.buffer(raw[:])
        if p.rate>0 {
            kv.integer(&s,p.rate)
            kv.append(&s," Hz   /   Browser-managed buffer")
        } else {kv.append(&s,"Audio starts when a patch plays")}
        text_run(b,.Mono,11,x+16,y+201,kv.written(&s),t.ink_secondary)
        hint:="Device choices saved in this browser"
        if p.flags&32==0 {hint="Browser controls the output device"}
        if p.output!=p.active {hint="Preferred output unavailable. Using fallback."}
        if p.flags&128!=0 {hint="Storage unavailable. Changes last this session."}
        if p.flags&2!=0 {hint="Check device permissions or reconnect and retry."}
        text_run(b,.UI,11.5,x+16,y+225,hint,t.signal_warn if p.flags&130!=0 else t.ink_secondary)
        if p.menu!=0 {device_choices(b,t,x+16,y+12,p)}
        return
    }
    s=kv.buffer(raw[:])
    y+=134
    kv.append(&s,"Active   ")
    kv.integer(&s,p.rate)
    kv.append(&s," Hz    /    ")
    kv.integer(&s,p.actual)
    kv.append(&s," frames")
    text_run(b,.Mono,11.5,x+16,y+62,kv.written(&s),t.ink_primary)
    text_run(b,.Bold,12,x+16,y+96,"Buffer size",t.ink_primary)
    button(b,x+143,y+76,31,30,hover_bg(t,HIT_AUDIO_CONTROL,5,t.bg_control),t.border_subtle,
        t.ink_primary,.Bold,"-",16,HIT_AUDIO_CONTROL,5)
    s=kv.buffer(raw[:])
    kv.integer(&s,p.selected)
    kv.append(&s," frames")
    button(b,x+174,y+76,121,30,t.bg_desk,t.border_subtle,t.ink_primary,.Mono,kv.written(&s),12,HIT_NONE)
    button(b,x+295,y+76,31,30,hover_bg(t,HIT_AUDIO_CONTROL,6,t.bg_control),t.border_subtle,
        t.ink_primary,.Bold,"+",16,HIT_AUDIO_CONTROL,6)
    s=kv.buffer(raw[:])
    hundredths:=u32((u64(p.selected)*100000+u64(p.rate)/2)/u64(p.rate))
    kv.integer(&s,hundredths/100)
    kv.append(&s,".")
    if hundredths%100<10 {kv.append(&s,"0")}
    kv.integer(&s,hundredths%100)
    kv.append(&s," ms per buffer   /   ")
    kv.integer(&s,p.underruns)
    kv.append(&s," underruns")
    text_run(b,.Mono,11,x+16,y+129,kv.written(&s),p.underruns>0 ? t.signal_warn : t.ink_secondary)
    text_run(b,.UI,11.5,x+16,y+155,p.rejected ? "Device unavailable. Check the active settings." : "Smaller buffers respond faster. Increase if audio skips.",p.rejected ? t.signal_warn : t.ink_secondary)
    text_run(b,.UI,11.5,x+16,y+174,p.flags&128!=0 ? "Could not save audio preferences." : "Changing the device can interrupt other apps.",t.signal_warn if p.flags&128!=0 else t.ink_secondary)
    v.rect(b,x+16,y+190,w-32,1,t.border_subtle)
    s=kv.buffer(raw[:])
    kv.append(&s,"Original   ")
    kv.integer(&s,p.original)
    button(b,x+16,y+204,120,29,hover_bg(t,HIT_AUDIO_CONTROL,2,t.bg_control),t.border_subtle,t.ink_primary,.UI,kv.written(&s),12,HIT_AUDIO_CONTROL,2)
    changed:=p.selected!=p.actual
    button(b,x+208,y+204,118,29,changed ? t.bg_control_active : t.bg_control,t.border_subtle,
        changed ? t.ink_on_accent : t.ink_muted,.Bold,changed ? "Apply" : "In use",12,HIT_AUDIO_CONTROL,changed ? 3 : 0)
    if p.menu!=0 {device_choices(b,t,x+16,y-122,p)}
}

device_name :: proc(kind,id:u32)->string {
    if id==0 {return "System default" if kind==1 else "All inputs"}
    if kind==2 && id==max(u32) {return "Off"}
    for item in devices[:device_count] {
        if item.kind==kind && item.id==id {return item.name}
    }
    return "Disconnected"
}

device_selector :: proc(b:v.Canvas,t:^v.Theme,x,y:f32,kind:u32,title:string,id:u32) {
    text_run(b,.Bold,12,x,y+18,title,t.ink_primary)
    v.rect(b,x+86,y,224,28,hover_bg(t,HIT_AUDIO_CONTROL,6+kind,t.bg_control))
    v.border(b,x+86,y,224,28,1,t.border_focus if output_panel.menu==kind else t.border_subtle)
    text_clip(b,.UI,12,x+96,y+18,190,device_name(kind,id),t.ink_primary)
    text_run(b,.Mono,11,x+291,y+18,"v",t.ink_secondary)
    push_hit(HIT_AUDIO_CONTROL,x+86,y,x+310,y+28,kind+6)
}

device_choices :: proc(b:v.Canvas,t:^v.Theme,x,top:f32,p:^Audio_Settings) {
    kind:=p.menu
    y:=top+(82 if kind==1 else 144)
    preset:=int(kind)
    rows:=preset
    for item in devices[:device_count] {if item.kind==kind {rows+=1}}
    // Keep long device lists reachable even in a small desktop.
    size:=max(1,int((f32(vp_h)-y-14)/26)-1)
    page:=min(int(p.page),(rows-1)/size)
    first,last:=page*size,min(rows,(page+1)*size)
    pages:=(rows+size-1)/size
    h:=f32(last-first+int(pages>1))*26+8
    v.rect(b,x+3,y+4,310,h,t.scrim)
    v.rect(b,x,y,310,h,t.bg_surface)
    v.border(b,x,y,310,h,1,t.border_focus)
    push_hit(HIT_AUDIO_CONTROL,x,y,x+310,y+h)
    y+=4
    current:=p.output if kind==1 else p.input
    row:=0
    for i in -preset..<device_count {
        id:=u32(0)
        if i<0 {
            if kind==2 && i== -1 {id=max(u32)}
        } else {
            if devices[i].kind!=kind {continue}
            id=devices[i].id
        }
        row+=1
        if row<=first || row>last {continue}
        if is_hov(HIT_AUDIO_CONTROL,kind+8,id) {v.rect(b,x+4,y,302,26,t.bg_control_hover)}
        if current==id {v.rect(b,x+10,y+10,6,6,t.border_focus)}
        text_clip(b,.UI,12,x+24,y+17,275,device_name(kind,id),t.ink_primary)
        push_hit(HIT_AUDIO_CONTROL,x+4,y,x+306,y+26,kind+8,id)
        y+=26
    }
    if pages>1 {
        text_run(b,.Bold,11,x+24,y+17,"More devices  >",t.ink_primary)
        push_hit(HIT_AUDIO_CONTROL,x+4,y,x+306,y+26,11,u32((page+1)%pages))
    }
}
