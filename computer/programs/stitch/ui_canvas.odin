package stitch

import "computer:pins"

import v "computer:vector"

import cv "shared:canvas"

wire_style:cv.Style
RIO_STYLE :: 20

// The hit corridor follows the same segments as the visible cable.
stroke_path :: proc(b:v.Canvas, route:cv.Path, ink:u32, weight:f32) -> (nearest:cv.Point, dist:f32) {
    pointer:=cv.Point{mouse_x,mouse_y}
    dist=1e9
    last:=route.points[0]
    for i in 1..<route.count {
        mid:=route.points[i]
        a,z:=mid,mid
        if i+1<route.count {a,z=cv.corner(route.points[i-1],mid,route.points[i+1],wire_style)}
        steps:=0
        if a!=z {steps=6 if wire_style==.Curved else 1}
        for j in 0..=steps {
            q:=a
            if j>0 {
                f:=f32(j)/f32(steps)
                q=(1-f)*(1-f)*a+2*f*(1-f)*mid+f*f*z
            }
            if q==last {continue}
            if d:=cv.distance(pointer,last,q);d<dist {dist,nearest=d,pointer}
            v.segment(b,last.x,last.y,q.x,q.y,weight,ink)
            last=q
        }
    }
    return
}

// Test the straight runs before beveling their corners. Candidate lanes
// come from card boundaries, so routes follow the layout at every zoom.
clear_path :: proc(path:cv.Path,src,dst:u32) -> bool {
    for p in z_order {
        w:=&wins[p]
        if !w.used || !w.visible || project_hidden(p) {continue}
        for j in 1..<path.count {
            if j==1 && p==src || j==path.count-1 && p==dst {continue}
            a,b:=path.points[j-1],path.points[j]
            if min(a.x,b.x)<w.card_x+w.card_w+6 && max(a.x,b.x)>w.card_x-6 &&
               min(a.y,b.y)<w.card_y+w.card_h+6 && max(a.y,b.y)>w.card_y-6 {return false}
        }
    }
    return true
}

wire_path :: proc(src,dst:u32,a,b:cv.Point,bend:f32) -> cv.Path {
    back:=b.x<a.x+12
    lane:=(a.y+b.y)*0.5
    if back && abs(b.y-a.y)<40 {lane=min(a.y,b.y)-32}
    best:=cv.route(a,b,wire_style,back,lane,20,bend)
    if src==NO_WINDOW || !back && wire_style==.Direct || clear_path(best,src,dst) {return best}
    score:=f32(1e9)
    for p in z_order {
        w:=&wins[p]
        if !w.used || !w.visible || project_hidden(p) {continue}
        for y in ([2]f32{w.card_y-15,w.card_y+w.card_h+15}) {
            if y<topbar_h()+4 || y>f32(vp_h)-4 {continue}
            cost:=abs(y-a.y)+abs(y-b.y)+0.1*abs(y-lane)
            if cost>=score {continue}
            for reach in ([3]f32{20,12,36}) {
                line:=cv.route(a,b,wire_style,true,y,reach)
                if clear_path(line,src,dst) {best,score=line,cost;break}
            }
        }
    }
    return best
}

draw_wire :: proc(b: v.Canvas, t: ^v.Theme, disc: u32, x0,y0,x1,y1: f32, label: string, index: u32, colour:u32=0, weight:f32=2, bend:f32=0) {
    copper := colour==0 ? t.wire_copper : colour
    src,dst:=u32(NO_WINDOW),u32(NO_WINDOW)
    if index<wire_count {
        src,dst=wires[index].from_port,wires[index].to_port
    } else if index==wire_count && cap_kind==CAP_WIRE_DRAG {
        if magnet.hit.kind==HIT_PIN_IN {src,dst=cap_target,magnet.hit.a}
        if magnet.hit.kind==HIT_PIN_OUT {src,dst=magnet.hit.a,cap_target}
    }
    line:=wire_path(src,dst,{x0,y0},{x1,y1},bend)
    if index<wire_count {_,_=stroke_path(b,line,t.bg_desk,weight+5)}
    near,d:=stroke_path(b,line,copper,weight)
    if label=="" || index>=wire_count || cap_kind!=CAP_NONE {return}
    // Only a visible button unplugs. Keep the action still as the pointer
    // crosses its bounds instead of chasing the pointer along the cable.
    active:=is_hov(HIT_WIRE_DEL,index)
    if !active && (d>6 || min(cv.length(near-[2]f32{x0,y0}),cv.length(near-[2]f32{x1,y1}))<20) {return}
    if active {near=unplug_at} else {unplug_at=near}
    width:=v.measure(&fonts,.Mono_Bold,10,label)+34
    x,y:=near.x-width*0.5,near.y-10
    v.rect(b,x,y,width,20,t.bg_surface)
    v.border(b,x,y,width,20,1,copper)
    text_run(b,.Mono_Bold,10,x+7,y+14,label,copper)
    text_run(b,.Bold,12,x+width-18,y+14,"x",t.signal_fault)
    push_hit(HIT_WIRE_DEL,x,y,x+width,y+20,index)
}

unplug_at:cv.Point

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
    reserved := 96 + wire_count*(60 if wire_style==.Curved else 20)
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
