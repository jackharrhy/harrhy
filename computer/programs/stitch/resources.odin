package stitch

import "computer:canvas"
import "computer:draw"
import "computer:pins"
import fe "computer:posix"
import v "computer:vector"

// Run and the namespace prompt share focus, text input and dismissal.
terminal: struct {
    open, pending: bool,
    input, rows, result: []byte,
    length, used, received: int,
    seen, sent: u64,
    watch: []byte,
    watching: int,
    cable: u32,
    cable_revision: u64,
    patch: string,
}

HIT_ROOM_AUDIO :: 91
HIT_ROOM_CUT :: 92
SEND_PAIR :: "/dev/mix /net/to/room/audio"
LISTEN_PAIR :: "/mnt/room/audio /dev/speakers"
ROOM_AUDIO :: [2]string{SEND_PAIR, LISTEN_PAIR}

// Keep a user's half-typed terminal command separate from a cable gesture.
room_audio_down :: proc(hit: ^Hit) -> bool {
    terminal.cable=0
    if !terminal.open || !rio_menu_open || hit==nil ||
       (hit.kind!=HIT_ROOM_AUDIO && hit.kind!=HIT_ROOM_CUT) {return false}
    if terminal.pending || terminal.patch!="" {return true}
    terminal.cable_revision=terminal.seen
    terminal.cable=1+hit.a
    dirty=true
    return true
}

room_audio_up :: proc(x,y:f32) {
    cable:=terminal.cable-1
    terminal.cable,dirty=0,true
    if !terminal.open || !rio_menu_open || terminal.pending || terminal.seen!=terminal.cable_revision {return}
    hit:=find_top_hit(x,y)
    if hit==nil || hit.a/3!=cable/3 {return}
    if hit.kind==HIT_ROOM_CUT && cable%3==2 {
        terminal.patch="disconnect "+SEND_PAIR if cable<3 else "disconnect "+LISTEN_PAIR
    } else if hit.kind==HIT_ROOM_AUDIO && cable%3<2 && hit.a%3!=cable%3 {
        terminal.patch="connect "+SEND_PAIR if cable<3 else "connect "+LISTEN_PAIR
    } else {return}
}

terminal_text :: proc(text:[]byte) {
    if terminal.pending || terminal.patch!="" {return}
    for c in text {
        if c<32 || c>126 {continue}
        if terminal.length==len(terminal.input) && !extend(&terminal.input,max(128,2*terminal.length)) {return}
        terminal.input[terminal.length]=c
        terminal.length+=1
    }
    dirty=true
}

terminal_key :: proc(code:u32) {
    switch code {
    case 41: rio_menu_open,terminal.open,terminal.cable=false,false,0
    case 42: if !terminal.pending {terminal.length=max(0,terminal.length-1)}
    case 75: run_page-=1
    case 78: run_page+=1
    case 40:
        if terminal.pending || terminal.patch!="" {return}
        command:=string(terminal.input[:terminal.length])
        op,arg:=pins.split(command,' ')
        if op=="watch" {
            if !extend(&terminal.watch,len(arg)) {return}
            copy(terminal.watch,arg)
            terminal.watching,terminal.length,run_page=len(arg),0,0
        } else if op=="help" {
            msg:="open  read  changed  close  stat  write /env/key value [revision]"
            if !extend(&terminal.result,len(msg)) {return}
            terminal.received=copy(terminal.result,msg)
            terminal.length=0
        } else if op=="run" {
            id:=find_catalog_by_id(arg)
            if id<catalog_count {
                rio_menu_open,terminal.open=false,false
                run_action(RIO_LAUNCH,id)
            }
        } else if command!="" {
            terminal.pending=true
        }
    }
}

sync_terminal :: proc(h:fe.Host,r:draw.Ring) -> fe.Error {
    if !terminal.open || !rio_menu_open {return .None}
    if terminal.seen!=graph_revision {
        if int(namespace_size)>len(terminal.rows) && !extend(&terminal.rows,max(int(namespace_size),len(terminal.rows)*2)) {return .No_Memory}
        terminal.used=0
        if namespace_size!=0 {
            data,err:=fe.read_file(h,"sys/namespace",terminal.rows)
            if err!=.None || len(data)!=int(namespace_size) {return .None}
            terminal.used=len(data)
        }
        if n,ok:=fe.file_size(h,"sys/reply");ok==.None && n>0 {
            if !extend(&terminal.result,int(n)) {return .No_Memory}
            data,err:=fe.read_file(h,"sys/reply",terminal.result)
            if err==.None {terminal.received=len(data)}
        }
        terminal.seen,dirty=graph_revision,true
    }
    if terminal.pending || terminal.patch!="" {
        command:=string(terminal.input[:terminal.length])
        revision:=graph_revision
        if terminal.patch!="" {
            revision=terminal.cable_revision
            command=terminal.patch
        }
        n:=20+len(command)
        if !extend(&wire_data,n) {return .No_Memory}
        b:=wire_data[:n]
        put(b,0,canvas.RESOURCE_REQUEST)
        put(b,4,0)
        put(b,8,u32(n-12))
        put(b,12,u32(revision))
        put(b,16,u32(revision>>32))
        copy(b[20:],command)
        draw.submit(r,.World_Event,b) or_return
        if terminal.patch=="" {terminal.pending,terminal.length=false,0}
        terminal.sent,terminal.patch,terminal.cable=revision,"",0
    }
    return .None
}

draw_terminal :: proc(b:v.Canvas,t:^v.Theme) {
    x,y:=rio_x,rio_y
    w:=min(f32(610),f32(vp_w)-x-8)
    audio: [2][2]bool
    rest:=string(terminal.rows[:terminal.used])
    for rest!="" {
        line,tail:=pins.split(rest,'\n')
        rest=tail
        path,data:=pins.split(line,'\t')
        _,meta:=pins.split(data,'\t')
        kind,method:=pins.split(meta,'\t')
        if kind!="Audio" {continue}
        for pair,i in ROOM_AUDIO {
            src,dst:=pins.split(pair,' ')
            if path==src {audio[i][0]=true;audio[i][1]=method=="Stream"}
            if path==dst && i==0 {audio[i][0]=true}
        }
    }
    panel:=60 if audio[0][0] && w>=360 && f32(vp_h)-y>=260 else 0
    rows:=max(1,min(15,(int(vp_h)-int(y)-170-panel)/25))
    h:=f32(rows*25+153+panel)
    v.rect(b,x+4,y+5,w,h,t.scrim)
    v.rect(b,x,y,w,h,t.bg_surface)
    v.border(b,x,y,w,h,1,t.border_subtle)
    push_hit(HIT_MENU_BG,x,y,x+w,y+h)
    text_run(b,.Bold,15,x+16,y+25,"Resources",t.ink_primary)
    watch:=string(terminal.watch[:terminal.watching])
    text_clip(b,.Mono,11,x+148,y+25,w-225,watch if watch!="" else "/",t.ink_secondary)
    text_run(b,.Mono,10,x+w-42,y+25,"Esc",t.ink_muted)
    if panel!=0 {
        disc:=v.unit_disc(b)
        for route,i in audio {
            left,right:=x+124,x+w-124
            cy:=y+49+f32(i)*27
            ink:=t.wire_copper if route[0] else t.ink_muted
            text_run(b,.UI,12,x+16,cy+4,"Local mix" if i==0 else "Room feed",t.ink_primary)
            text_run(b,.UI,12,right+18,cy+4,"Broadcast" if i==0 else "Speakers",t.ink_primary)
            key:=3*u32(i)
            if route[1] {
                draw_wire(b,t,disc,left,cy,right,cy,"",max(u32),ink)
                cx:=x+w/2
                v.rect(b,cx-29,cy-10,58,20,t.bg_control)
                text_run(b,.UI,11,cx-19,cy+4,"Unplug",t.ink_primary)
                push_hit(HIT_ROOM_CUT,cx-29,cy-10,cx+29,cy+10,key+2)
            } else if route[0] && terminal.cable==key+1 {
                draw_wire(b,t,disc,left,cy,mouse_x,mouse_y,"",max(u32),ink)
            } else if route[0] && terminal.cable==key+2 {
                draw_wire(b,t,disc,mouse_x,mouse_y,right,cy,"",max(u32),ink)
            } else {
                text_run(b,.UI,11,x+w/2-36,cy+4,"Drag to link" if route[0] else "No source",t.ink_muted)
            }
            for px,j in ([2]f32{left,right}) {
                socket(b,disc,px,cy,6,3,ink,t.bg_surface)
                if route[0] && !route[1] {push_hit(HIT_ROOM_AUDIO,px-16,cy-13,px+16,cy+13,key+u32(j))}
            }
        }
        y+=f32(panel)
        h-=f32(panel)
    }
    v.rect(b,x+1,y+39,w-2,23,t.bg_control)
    text_run(b,.Mono,10,x+16,y+55,"PATH",t.ink_secondary)
    if w>=460 {
        text_run(b,.Mono,10,x+w-275,y+55,"APPLICATION",t.ink_secondary)
        text_run(b,.Mono,10,x+w-156,y+55,"TYPE",t.ink_secondary)
        text_run(b,.Mono,10,x+w-74,y+55,"LINK",t.ink_secondary)
    }
    run_page=max(0,run_page)
    rest=string(terminal.rows[:terminal.used])
    index:=0
    for rest!="" {
        line,tail:=pins.split(rest,'\n')
        rest=tail
        path,data:=pins.split(line,'\t')
        if len(watch)>len(path) || watch!=path[:len(watch)] {continue}
        row:=index-rows*run_page
        index+=1
        if row<0 || row>=rows {continue}
        app,meta:=pins.split(data,'\t')
        kind,method:=pins.split(meta,'\t')
        live:=method!="None"
        base:=y+80+25*f32(row)
        ink:=t.ink_secondary
        if kind=="Audio" {ink=0xff58adff}
        else if kind=="Image" {ink=0xffd9d959}
        else if kind=="Bento" {ink=0xfffa9eba}
        if live {v.rect(b,x+2,base-16,3,21,ink)}
        text_clip(b,.Mono,12,x+16,base,w-302 if w>=460 else w-26,path,t.ink_primary)
        if w>=460 {
            text_clip(b,.UI,12,x+w-275,base,110,app,t.ink_secondary)
            text_run(b,.Mono,11,x+w-156,base,kind,ink)
            text_run(b,.Mono,10,x+w-74,base,("Doc" if method=="Document" else method) if live else "idle",ink if live else t.ink_muted)
        }
    }
    if run_page>0 && run_page*rows>=index {run_page=max(0,(index-1)/rows);terminal.seen=0}
    if index==0 {text_run(b,.UI,12,x+16,y+85,"No endpoints in this view",t.ink_muted)}
    base:=y+h-83
    v.rect(b,x+1,base,w-2,1,t.border_subtle)
    line:=string(terminal.result[:terminal.received])
    if terminal.sent==graph_revision && terminal.sent!=0 {line="Waiting for host"}
    text_clip(b,.Mono,11,x+16,base+20,w-32,line if line!="" else "Live namespace   /proc   /mnt",t.ink_secondary)
    v.rect(b,x+12,base+29,w-24,26,t.bg_control)
    text_run(b,.Mono,13,x+19,base+47,">",t.ink_primary)
    start:=max(0,terminal.length-int((w-60)/8))
    text_clip(b,.Mono,12,x+36,base+47,w-52,string(terminal.input[start:terminal.length]),t.ink_primary)
    text_clip(b,.Mono,10,x+16,base+72,w-32,"ls  cat  watch  bind  unbind  connect  disconnect  run  help",t.ink_muted)
}
