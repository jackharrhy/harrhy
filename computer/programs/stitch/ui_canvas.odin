package stitch

import "computer:pins"

import v "computer:vector"

// A cubic with horizontal tangents leaves both sockets cleanly. Links that
// turn back run above the cards, with the unplug label on the return leg.
cable :: proc(b:v.Canvas,a,d:[2]f32,ink:u32,weight:f32=2,bend:f32=0) {
    span:=d-a
    arm:=max(12,abs(span.x)*0.46)
    q:=[2]f32{arm,0}
    steps:=clamp(int((abs(span.x)+abs(span.y))*0.055),10,32)
    last:=a
    for j in 1..=steps {
        t:=f32(j)/f32(steps)
        p:=a+span*(t*t*(3-2*t))+q*(3*t*(1-t)*(1-2*t))
        p.x+=3*t*(1-t)*clamp(bend,-arm,arm)
        v.segment(b,last.x,last.y,p.x,p.y,weight,ink)
        last=p
    }
}

// A source fixed to the bezel can be several rows from its destination.
// Keep the vertical run in the gutter and the unplug target on a clear span.
bezel_run :: proc(index:u32,x0,y0,x1,y1:f32,bar:f32) -> (f32,bool) {
    if index>=wire_count || x1-x0<84 || world_count==0 {return 0,false}
    edge:=wires[index]
    if world_socket(edge.from_port)==nil {return 0,false}
    above,below:=f32(vp_h),bar
    blocked,landing:=false,true
    for p in z_order {
        w:=&wins[p]
        if p==edge.from_port || p==edge.to_port || !w.used || !w.visible ||
           w.card_x+w.card_w<=x0 || w.card_x>=x1 || project_hidden(p) {continue}
        top,bottom:=w.card_y-18,w.card_y+w.card_h+18
        if top<max(y0,y1) && bottom>min(y0,y1) {blocked=true}
        if top<y1 && bottom>y1 {landing=false}
        above,below=min(above,top),max(below,bottom)
    }
    if !blocked {return 0,false}
    if landing {return y1,true}
    if above>=bar+10 && (below>f32(vp_h)-10 || y0+y1<=above+below) {return above,true}
    if below<=f32(vp_h)-10 {return below,true}
    return 0,false
}

draw_wire :: proc(b: v.Canvas, t: ^v.Theme, disc: u32, x0,y0,x1,y1: f32, label: string, index: u32, colour:u32=0, weight:f32=2, bend:f32=0) {
    copper := colour==0 ? t.wire_copper : colour
    cx, cy := (x0+x1)*0.5, (y0+y1)*0.5
    if lane,route:=bezel_run(index,x0,y0,x1,y1,f32(t.bar_h));route {
        // Separate rising and falling leads when two lenses share an edge.
        reach:=min((x1-x0)*0.24,44 if lane<y0 else f32(24))
        left,right:=x0+reach,x1-(24 if lane!=y1 else f32(0))
        cable(b,{x0,y0},{left,lane},copper,weight)
        v.segment(b,left,lane,right,lane,weight,copper)
        if lane!=y1 {cable(b,{right,lane},{x1,y1},copper,weight)}
        cx,cy=(left+right)*0.5,lane
    } else if x1>=x0+12 {
        cable(b,{x0,y0},{x1,y1},copper,weight,bend)
    } else {
        if index<wire_count {
            a,z:=&wins[wires[index].from_port],&wins[wires[index].to_port]
            // Prefer the gap between stacked rows over crossing a whole card.
            if a.card_y+a.card_h+22<=z.card_y {cy=(a.card_y+a.card_h+z.card_y)*0.5}
            else if z.card_y+z.card_h+22<=a.card_y {cy=(z.card_y+z.card_h+a.card_y)*0.5}
            else {cy=min(a.card_y,z.card_y)-22}
        } else if abs(y1-y0)<40 { cy=min(y0,y1)-32 }
        cable(b,{x0,y0},{x0+12,cy},copper,weight)
        v.segment(b,x0+12,cy,x1-12,cy,weight,copper)
        cable(b,{x1-12,cy},{x1,y1},copper,weight)
    }
    socket(b,disc,x0,y0,3.5,1.4,copper,t.bg_desk)
    socket(b,disc,x1,y1,3.5,1.4,copper,t.bg_desk)
    if label == "" { return }

    remove := index < wire_count && is_hov(HIT_WIRE_DEL,index)
    if !remove && label=="AUDIO" && cam_zoom<0.8 && index<wire_count {
        push_hit(HIT_WIRE_DEL,cx-10,cy-8,cx+10,cy+8,index)
        return
    }
    text := remove ? "UNPLUG x" : label
    width := v.measure(&fonts,.Mono_Bold,8.5,text)+12
    x, y := cx-width*0.5, cy-8.5
    v.rect(b,x,y,width,17,remove ? t.signal_fault : t.bg_surface)
    v.border(b,x,y,width,17,1,remove ? t.signal_fault : copper)
    text_run(b,.Mono_Bold,8.5,x+6,cy+3,text,remove ? alert_ink(t) : copper)
    if index < wire_count { push_hit(HIT_WIRE_DEL,x,y,cx+width*0.5,cy+8.5,index) }
}

draw_note :: proc(b: v.Canvas, t: ^v.Theme, index: u32) {
    n := &notes[index]
    pos:=display_position(note_location(n^))
    x := (pos.x-cam_x)*cam_zoom
    y := f32(t.bar_h)+(pos.y-cam_y)*cam_zoom
    w, h := n.ww*cam_zoom, n.wh*cam_zoom
    if x+w < 0 || x > f32(vp_w) || y+h < f32(t.bar_h) || y > f32(vp_h) { return }
    editing := edit_note_idx == int(index)
    v.rect(b,x+3,y+3,w,h,t.scrim)
    v.rect(b,x,y,w,h,t.note_bg)
    v.border(b,x,y,w,h,1,editing ? t.border_focus : t.border_idle)
    push_hit(HIT_NOTE_BODY,x,y,x+w-18,y+h,index)
    button(b,x+w-18,y+4,14,14,0,0,t.ink_muted,.Bold,"x",9,HIT_NOTE_CLOSE,index)

    px := clamp(11*cam_zoom,8,15)
    baseline := y+22*clamp(cam_zoom,0.7,1.2)
    width := max(40,w-18)
    rest := string(n.text[:n.len])
    for _ in 0..<5 {
        if len(rest) == 0 || baseline >= y+h-6 { break }
        end := 0
        for end < len(rest) && rest[end] != '\n' { end += 1 }
        fit := v.fit(&fonts,.UI,px,width,rest[:end])
        if fit == 0 && end != 0 { fit = 1 }
        text_clip(b,.UI,px,x+9,baseline,width,rest[:fit],t.ink_primary)
        rest = rest[fit:]
        if len(rest) != 0 && rest[0] == '\n' { rest = rest[1:] }
        baseline += px*1.42
    }
    if editing {
        text_run(b,.Mono,8.5,x+9,y+h-7,"Editing (Enter to save)",t.signal_accent)
    }
}

draw_grid :: proc(b: v.Canvas, t: ^v.Theme, width,height: f32) {
    // Reserve space for labels, note bodies and wires before drawing
    // dots. A very wide or zoomed-out workspace can fill a whole slab.
    reserved := 96 + wire_count*32
    for &n in notes {
        if n.used { reserved += n.len+8 }
    }
    capacity := v.space(b)
    if cam_zoom <= 0 || capacity <= reserved+4 { return }
    step := f32(32*cam_zoom < 20 ? 64 : 32)
    stride := step*cam_zoom
    for (width/stride+2)*(height/stride+2) > f32(capacity-reserved) {
        step *= 2
        stride = step*cam_zoom
    }
    x0 := (f32(i32(cam_x/step))*step-cam_x)*cam_zoom
    y0 := f32(t.bar_h)+(f32(i32(cam_y/step))*step-cam_y)*cam_zoom
    for y := y0; y < height; y += stride {
        if y < f32(t.bar_h) { continue }
        for x := x0; x < width; x += stride {
            if x < 0 { continue }
            v.rect(b,x,y,1.5,1.5,t.bg_dot)
        }
    }
}

draw_slab0 :: proc(b: v.Canvas, t: ^v.Theme) {
    disc := v.unit_disc(b)
    width, height, top := f32(vp_w), f32(vp_h), f32(t.bar_h)
    v.rect(b,0,0,width,height,t.bg_desk)
    push_hit(HIT_DESK_BG,0,top,width,height)
    v.clip(b,0,top,width,height)
    defer v.unclip(b)

    if view == VIEW_CANVAS && !solo_active {
        draw_grid(b,t,width,height)
        draw_canvas_graph(b,t,disc)
        for &n, i in notes {
            if n.used { draw_note(b,t,u32(i)) }
        }
        if shared.board!=0 { draw_peers(b,t) }
    }
    if shared.board==0 && open_win_count() == 0 && !(score.visible && view==VIEW_CANVAS) {
        msg := "Click Run or right-click the desktop to open a cartridge."
        tw := v.measure(&fonts,.UI,12.5,msg)
        text_run(b,.UI,12.5,(width-tw)*0.5,height*0.5,msg,t.ink_muted)
    }
}
