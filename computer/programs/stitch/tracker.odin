package stitch

import v "computer:vector"
import pattern "computer:pattern"

import "shared:studio"
import "shared:graph"

NOTE_INK :: u32(0xff5ea5f7)
LINE_INK :: u32(0xffe5cf42)
letters := [?]string{"A","B","C","D"}
waveforms := [?]string{"Triangle","Saw","Square","Pulse"}
cards := [?]string{"Song","Instrument","Performance"}
// Shared canvas chrome for signal processors and material operators.
node_card :: proc(b:v.Canvas,t:^v.Theme,x,y,width,height:f32,ink:u32,title:string,selected:bool,kind,id:u32) {
    z:=cam_zoom
    v.rect(b,x,y,width,height,t.bg_surface)
    v.rect(b,x,y,width,28*z,t.bg_control)
    v.rect(b,x,y,4*z,28*z,ink)
    v.border(b,x,y,width,height,1,selected ? ink : t.border_subtle)
    text_clip(b,.Bold,13*z,x+12*z,y+19*z,width-42*z,title,t.ink_primary)
    push_hit(kind,x,y,x+width,y+height,id)
}

digits :: proc(b:v.Canvas,x,y:f32,n:int,c:u32,count:=2) {
    buf:[3]u8
    value:=n
    for i:=2;i>=0;i-=1 { buf[i]=48+u8(value%10); value/=10 }
    text_run(b,.Mono,12*cam_zoom,x,y,string(buf[3-count:]),c)
}

deck_button :: proc(b:v.Canvas,t:^v.Theme,x,y,w:f32,label:string,id:int,on:=false) {
    z:=cam_zoom
    bg:=on ? t.bg_control_active : hover_bg(t,HIT_DECK,u32(id),t.bg_control)
    button(b,x,y,w*z,23*z,bg,t.border_subtle,on ? t.ink_on_accent : t.ink_primary,.Bold,label,11*z,HIT_DECK,u32(id))
}

Card_View :: struct { b:v.Canvas, t:^v.Theme, x:f32 }
card_read :: proc(row,lane:int)->pattern.Cell {
    note:=score.live.song.patterns[score.pattern][row][lane]
    return {note+48 if note!=0 else pattern.EMPTY,pattern.EMPTY,pattern.EMPTY}
}
card_row :: proc(ctx:rawptr,at:pattern.Point,row:int,active:bool) {
    target:=cast(^Card_View)ctx
    b,t,x,z:=target.b,target.t,target.x,cam_zoom
    if row%4==0 || active {v.rect(b,x+6*z,at.y,326*z,23*z,t.bg_control_active if active else t.bg_control)}
    digits(b,x+15*z,at.y+16*z,row,t.ink_on_accent if active else t.ink_secondary)
}
card_cell :: proc(ctx:rawptr,at:pattern.Point,row,lane:int,c:pattern.Cell,active:bool) {
    target:=cast(^Card_View)ctx
    b,t,z:=target.b,target.t,cam_zoom
    push_hit(HIT_NOTE_CELL,at.x,at.y,at.x+68*z,at.y+23*z,u32(row),u32(lane))
    if is_hov(HIT_NOTE_CELL,u32(row),u32(lane)) {v.border(b,at.x,at.y,68*z,23*z,1,NOTE_INK)}
    buf:[3]byte
    ink:=t.ink_on_accent if active else (t.ink_muted if c.note==pattern.EMPTY else NOTE_INK)
    text_run(b,.Mono_Bold,12*z,at.x+20*z,at.y+16*z,pattern.pitch_label(c.note,&buf),ink)
}

tracker_grid :: proc(b:v.Canvas,t:^v.Theme,x,y:f32) {
    z:=cam_zoom
    song:=&score.live.song
    deck_button(b,t,x+12*z,y+38*z,54,score.running ? "Pause" : "Play",0,score.running)
    deck_button(b,t,x+70*z,y+38*z,46,"Stop",1)
    deck_button(b,t,x+125*z,y+38*z,22,"-",2)
    digits(b,x+153*z,y+54*z,int(song.bpm),t.ink_primary,3)
    text_run(b,.Mono,10*z,x+179*z,y+54*z,"BPM",t.ink_secondary)
    deck_button(b,t,x+201*z,y+38*z,22,"+",3)
    deck_button(b,t,x+231*z,y+38*z,22,"-",4)
    text_run(b,.Mono,10*z,x+258*z,y+54*z,"OCT",t.ink_secondary)
    digits(b,x+282*z,y+54*z,score.octave,t.ink_primary,1)
    deck_button(b,t,x+296*z,y+38*z,22,"+",5)
    for i in 0..<4 {
        deck_button(b,t,x+(12+32*f32(i))*z,y+72*z,29,letters[i],6+i,i==score.pattern)
        deck_button(b,t,x+(197+32*f32(i))*z,y+72*z,29,letters[song.order[i]],10+i,score.player.row/16==i)
        text_run(b,.Mono_Bold,11*z,x+(track_center(i)-3.5)*z,y+119*z,letters[i],NOTE_INK)
    }
    text_run(b,.Mono,10*z,x+151*z,y+87*z,"ORDER",t.ink_secondary)
    layout:=pattern.Layout{{x+(track_center(0)-34)*z,y+128*z},{69*z,24*z},16,4,.Tracker}
    hot:=score.running && song.order[score.player.row/16]==u8(score.pattern)
    target:=Card_View{b,t,x}
    pattern.table({layout,0,score.player.row%16 if hot else -1,card_read,card_row,card_cell},&target)
    for label,i in letters {
        cx:=x+track_center(i)*z
        text_run(b,.Mono_Bold,12*z,cx-3.5*z,y+539*z,label,NOTE_INK)
        v.rect(b,cx-z,y+544*z,2*z,14*z,NOTE_INK)
    }
    text_run(b,.UI,11*z,x+180*z,y+19*z,"Click note / scroll pitch",t.ink_secondary)
}

jack_ink :: proc(t:^v.Theme, port:graph.Port) -> u32 {
    switch port.kind {
    case .Notes: return v.role_signal(t, .Notes)
    case .Events: return v.role_signal(t, .Events)
    case .Registers: return v.role_signal(t, .Registers)
    case .Scalar: return field_ink[.Value]
    case .Colour: return field_ink[.Colour]
    case .Clock,.Audio,.Invalid,.Vector,.Surface,.Pair,.Image,.Bento,.Mask,.Probe: return t.wire_copper
    }
    return t.wire_copper
}

music_link :: proc(b:v.Canvas,t:^v.Theme,disc:u32,src,dst:int) {
    ax,ay:=music_pin(true,src)
    bx,by:=music_pin(false,dst)
    if src<4 {
        draw_track_lead(b,t,src,ax,ay,bx,by)
        return
    }
    draw_wire(b,t,disc,ax,ay,bx,by,"",max(u32),jack_ink(t,module_port(true,src)),bend=f32(int(src%4)-2)*6*cam_zoom)
}

draw_music :: proc(b:v.Canvas,t:^v.Theme,disc:u32) {
    z:=cam_zoom
    p:=&score.live
    ins:=&p.instrument
    linked:=music_live(score.destination)

    for title,i in studio.RACK {
        x,y:=music_pos(i)
        size:=music_size(i)*z
        ink:=i<5 ? NOTE_INK : LINE_INK
        if i==studio.FOLLOWER || i==studio.LIGHT { ink=field_ink[.Value] }
        node_card(b,t,x,y,size.x,size.y,ink,title,i==score.selection,HIT_TRACK,u32(i))
        switch i {
        case 0: tracker_grid(b,t,x,y)
        case studio.FOLLOWER:
            text_run(b,.UI,13*z,x+16*z,y+58*z,"Audio",LINE_INK)
            text_run(b,.UI,13*z,x+132*z,y+58*z,"Level",ink)
            route:=score.route
            route.dimmer,route.trim=studio.ENV_OUT+1,100
            v.rect(b,x+16*z,y+84*z,154*z,7*z,t.bg_control)
            v.rect(b,x+16*z,y+84*z,154*z*studio.level(route,score.player.peak),7*z,ink)
        case studio.LIGHT:
            text_run(b,.UI,13*z,x+16*z,y+58*z,"Level",ink)
            text_run(b,.UI,13*z,x+16*z,y+95*z,"Colour",field_ink[.Colour])
            col:=t.signal_accent
            if score.route.tint!=0 {
                for f in doc.nodes[:doc.n] { if f.id==score.route.tint { col=f.row[4]|0xff000000; break } }
            }
            v.rect(b,x+98*z,y+48*z,70*z,49*z,t.bg_control)
            v.rect(b,x+98*z,y+48*z,70*z*studio.level(score.route,score.player.peak),49*z,col)
            by:=y+131*z
            v.rect(b,x+18*z,by,112*z,6*z,t.bg_control)
            v.rect(b,x+18*z,by,1.12*f32(score.route.trim)*z,6*z,ink)
            digits(b,x+140*z,by+7*z,int(score.route.trim),t.ink_secondary,3)
            push_hit(HIT_FADER,x+18*z,by-8*z,x+130*z,by+14*z,u32(i))
        case 8:
            for name,k in cards { deck_button(b,t,x+(12+106*f32(k))*z,y+44*z,100,name,18+k,score.card==k) }
            if shared.board!=0 {
                deck_button(b,t,x+340*z,y+44*z,116,shared.full ? "Tray full" : "Eject card",29,shared.full)
                for action_label,k in ([3]string{"+ Voice","+ Low pass","+ Echo"}) {
                    button(b,x+(522+128*f32(k))*z,y+44*z,115*z,23*z,t.bg_control,0,NOTE_INK if k==0 else LINE_INK,.Bold,action_label,11*z,HIT_UNIT_ADD,u32(k+1))
                }
                continue
            }
            s:=&score.shelf[score.card]
            deck_button(b,t,x+340*z,y+44*z,28,"<",21)
            deck_button(b,t,x+486*z,y+44*z,28,">",22)
            label:[24]byte
            n:=card_number(label[:],s.index+int(s.count>0))
            n+=copy(label[n:]," / ")
            n+=card_number(label[n:],s.count)
            text_run(b,.Mono,12*z,x+378*z,y+60*z,string(label[:n]),t.ink_primary)
            deck_button(b,t,x+532*z,y+44*z,62,"Save",25)
            deck_button(b,t,x+600*z,y+44*z,62,"Load",26)
            deck_button(b,t,x+668*z,y+44*z,62,"New",27)
            deck_button(b,t,x+752*z,y+44*z,90,"Take card",29)
            deck_button(b,t,x+848*z,y+44*z,62,"Stow",30)
            text_run(b,.UI,12*z,x+143*z,y+19*z,score.status,t.ink_primary)
        case:
            value:=p.gain
            by:=y+89*z
            if i<5 {
                deck_button(b,t,x+19*z,y+42*z,146,waveforms[ins.shape[i-1]],13+i)
                value=ins.level[i-1]
            } else if i<7 {
                text_run(b,.UI,13*z,x+20*z,y+58*z,i==5 ? "Cutoff" : "Feedback",t.ink_primary)
                value=i==5 ? ins.cutoff : ins.feedback
            } else {
                for k in 0..<2 {
                    yy:=y+(54+37*f32(k))*z
                    text_run(b,.Mono_Bold,12*z,x+17*z,yy+4*z,k==0 ? "L" : "R",LINE_INK)
                    v.rect(b,x+36*z,yy-4*z,130*z,8*z,t.bg_control)
                    v.rect(b,x+36*z,yy-4*z,min(130,score.player.peak[6+k]*380)*z,8*z,LINE_INK)
                }
                by=y+121*z
                if linked {deck_button(b,t,x+16*z,y+139*z,153,"Unplug monitors",28,true)}
                else {deck_button(b,t,x+16*z,y+139*z,153,"Patch audio",31,tracker_output()!=NO_WINDOW)}
            }
            v.rect(b,x+18*z,by,112*z,6*z,t.bg_control)
            v.rect(b,x+18*z,by,1.12*f32(value)*z,6*z,ink)
            digits(b,x+140*z,by+7*z,int(value),t.ink_secondary,3)
            push_hit(HIT_FADER,x+18*z,by-8*z,x+130*z,by+14*z,u32(i))
            if i<7 { v.rect(b,x,y+size.y-2*z,min(186,score.player.peak[i-1]*660)*z,2*z,LINE_INK) }
        }
    }
    draw_units(b,t,disc)
    for output in ([2]bool{false,true}) {
        for k:=0;k<EXTRA_JACK+module_count()-EXTRA;k+=1 {
            port:=module_port(output,k)
            if port.kind==.Invalid { continue }
            x,y:=music_pin(output,k)
            colour:=jack_ink(t,port)
            kind:=output ? u32(HIT_JACK) : u32(HIT_RETURN)
            if !output && (cap_kind==CAP_LINK || cap_kind==CAP_AUDIO) && !can_patch(drag_source(),port) { colour=t.border_subtle }
            socket(b,disc,x,y,is_hov(kind,u32(k)) ? 8 : 6,2,colour,t.bg_desk)
            push_hit(kind,x-11,y-11,x+11,y+11,u32(k))
        }
    }
    tx,ty:=music_pos(7)
    if shared.board==0 { text_run(b,.UI,11*z,tx,ty+202*z,linked ? "Playing through the room" : "Drag Stereo to an audio input",LINE_INK)
    text_run(b,.UI,11*z,tx,ty+220*z,"Click an input to clear it.",t.ink_secondary) }
    if cap_kind==CAP_AUDIO {
        mx,my:=lead_tip()
        x,y:=music_pin(true,drag.i)
        if drag.i<4 { draw_track_lead(b,t,drag.i,x,y,mx,my) }
        else { draw_wire(b,t,disc,x,y,mx,my,"",max(u32),jack_ink(t,drag_source())) }
    }
}

// Tracker jacks face down. Keep the four return runs parallel outside
// the grid, with a desk-coloured gap wherever two leads cross.
draw_track_lead :: proc(b:v.Canvas,t:^v.Theme,i:int,ax,ay,bx,by:f32) {
    z:=cam_zoom
    left,_:=music_pos(0)
    bottom:=ay+(52-11*f32(i))*z
    side:=left+(410-15*f32(i))*z
    // For a voice in a later column, run below the first column and
    // rise just before the target. A straight lead would hide behind it.
    if bx>left+525*z { side=bx-(44+11*f32(i))*z }
    else if bx<left { side=left-(68-15*f32(i))*z }
    else if bx<side { side=bx-16*z }
    for stroke in ([2]f32{5,2}) {
        r:=stroke*0.5
        c:=stroke==2 ? NOTE_INK : t.bg_desk
        v.rect(b,ax-r,ay+6,stroke,bottom-ay-6+r,c)
        v.rect(b,min(ax,side)-r,bottom-r,abs(side-ax)+stroke,stroke,c)
        v.rect(b,side-r,min(bottom,by)-r,stroke,abs(bottom-by)+stroke,c)
        v.rect(b,min(side,bx)-r,by-r,abs(bx-side)+stroke,stroke,c)
    }
}
