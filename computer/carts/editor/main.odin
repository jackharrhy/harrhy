package editor

import fe "computer:posix"
import "computer:draw"
import v "computer:vector"
ascii: [95*24]byte
font_host: fe.Host
theme: v.Theme
viewport:[2]int
features,revision,published,attempted,cooldown,preference_edits:u32
dirty,dragging,clipboard,pasting:bool
warning:string
notice:[1024]byte
notice_n:int

@(export)
fe_cart_init :: proc "c"(h:fe.Host)->fe.Error {
    context=fe.guest_context()
    rows := fe.read_file(h, "/lib/bitmap/spleen", ascii[:]) or_return
    if len(rows) != len(ascii) { return .Invalid }
    caps:=fe.display_caps(h) or_return
    viewport={int(caps.display_width),int(caps.display_height)}
    features=caps.feature_bits
    clipboard=caps.granted_authority&fe.CAP_HOST_INTENT!=0
    v.load_theme(&theme, h, true)
    restore(h) or_return
    scratch:=find_document("")
    if scratch==nil {scratch=new_document("",0) or_return}
    if active==nil {select_document(scratch)}
    return .None
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32)->u32 {
    if schema!=0x31544e42 || cooldown!=0 || active==nil {return 0}
    if index==2 {return revision+preference_edits}
    if index==0 && linked!="" && linked==active.name {return published}
    return 0
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]byte,n:u32,tx:[^]byte,cap:u32)->i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]byte,n,dt:u32,r:draw.Ring)->fe.Error {
    context=fe.guest_context()
    follow(h) or_return
    if cooldown>0 {
        cooldown-=min(dt,cooldown)
        if cooldown==0 {dirty=true}
    }
    next:[len(notice)]byte
    msg,_:=fe.read_file(h,"/mnt/pin/bento",next[:])
    if string(msg)!=string(notice[:notice_n]) {
        notice_n=copy(notice[:],msg)
        dirty=true
    }
    if cooldown==0 && !vim && !pasting {typing=false}
    for at:=u32(fe.RX_HEADER_BYTES);at<n; {
        ev:fe.Event
        fe.next_event(rx[:n],&at,&ev) or_return

        #partial switch ev.tag {
        case .Viewport: viewport={int(ev.u[0]),int(ev.u[1])}; reveal()
        case .Text,.Intent:
            if ev.tag==.Intent && ev.u[0]==2 {start_find();continue}
            if ev.tag==.Intent && ev.u[0]!=1 {continue}
            if finding {find_text(rx[ev.off:][:ev.len]);continue}
            if mode!=.Insert && !pasting {
                for ch in rx[ev.off:][:ev.len] {normal(ch)}
                continue
            }
            before:=revision
            insert(rx[ev.off:][:ev.len],typing)
            typing=typing || revision!=before
        case .Key:
            if ev.u[0]==25 && (ev.u[2]&10!=0 || pasting) {
                pasting=ev.u[1]!=0
                typing=false
                if pasting && mode==.Visual {anchor,caret=selection()}
                if !pasting && mode==.Visual {set_mode(.Normal)}
                continue
            }
            if ev.u[1]==0 {continue}
            warning=""
            if ev.u[2]&10!=0 && (ev.u[0]==6 || ev.u[0]==27) {
                a,b:=selection()
                if a==b || !yank(a,b,false) {continue}
                // FE_INTENT_CLIPBOARD_SET currently accepts at most 256 KiB.
                if !clipboard || b-a>262144 {
                    warning="System copy unavailable. Selection kept in Vim register."
                    dirty=true
                    continue
                }
                draw.intent(r,.Clipboard,doc[a:b]) or_return
                if ev.u[0]==27 {replace(a,b,"")}
                if mode==.Visual {set_mode(.Normal)}
                typing=false
            } else {key(ev.u[0],ev.u[2])}
        case .Pointer: pointer(h,fe.pointer(&ev))
        }
    }
    if cooldown==0 && linked!="" && linked==active.name && revision!=attempted {
        attempted=revision
        if fe.publish(h,"/mnt/pin/edit",doc) {published=revision}
        else {
            warning="Output unavailable. Edit kept locally."
            dirty=true
        }
    }
    if !dirty || min(viewport.x,viewport.y)<=0 {return .None}
    font_host = h
    defer font_host = nil
    paint(r) or_return
    dirty=false
    return .None
}
