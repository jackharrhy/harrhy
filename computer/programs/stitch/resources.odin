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
}

terminal_text :: proc(text:[]byte) {
    if terminal.pending {return}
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
    case 41: rio_menu_open,terminal.open=false,false
    case 42: if !terminal.pending {terminal.length=max(0,terminal.length-1)}
    case 75: run_page-=1
    case 78: run_page+=1
    case 40:
        if terminal.pending {return}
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
    if terminal.pending {
        n:=20+terminal.length
        if !extend(&wire_data,n) {return .No_Memory}
        b:=wire_data[:n]
        put(b,0,canvas.RESOURCE_REQUEST)
        put(b,4,0)
        put(b,8,u32(n-12))
        put(b,12,u32(graph_revision))
        put(b,16,u32(graph_revision>>32))
        copy(b[20:],terminal.input[:terminal.length])
        draw.submit(r,.World_Event,b) or_return
        terminal.pending,terminal.length,terminal.sent=false,0,graph_revision
    }
    return .None
}

draw_terminal :: proc(b:v.Canvas,t:^v.Theme) {
    x,y:=rio_x,rio_y
    w:=min(f32(610),f32(vp_w)-x-8)
    rows:=max(1,min(15,(int(vp_h)-int(y)-170)/25))
    h:=f32(rows*25+153)
    v.rect(b,x+4,y+5,w,h,t.scrim)
    v.rect(b,x,y,w,h,t.bg_surface)
    v.border(b,x,y,w,h,1,t.border_subtle)
    push_hit(HIT_MENU_BG,x,y,x+w,y+h)
    text_run(b,.Bold,15,x+16,y+25,"Resources",t.ink_primary)
    watch:=string(terminal.watch[:terminal.watching])
    text_clip(b,.Mono,11,x+148,y+25,w-225,watch if watch!="" else "/",t.ink_secondary)
    text_run(b,.Mono,10,x+w-42,y+25,"Esc",t.ink_muted)
    v.rect(b,x+1,y+39,w-2,23,t.bg_control)
    text_run(b,.Mono,10,x+16,y+55,"PATH",t.ink_secondary)
    if w>=460 {
        text_run(b,.Mono,10,x+w-275,y+55,"APPLICATION",t.ink_secondary)
        text_run(b,.Mono,10,x+w-156,y+55,"TYPE",t.ink_secondary)
        text_run(b,.Mono,10,x+w-74,y+55,"LINK",t.ink_secondary)
    }
    run_page=max(0,run_page)
    rest:=string(terminal.rows[:terminal.used])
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
