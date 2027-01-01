package stitch

import "computer:pins"

import v "computer:vector"

// Only a stationary pane accepts input. The copper package follows the
// very same rectangle used for the leased surface in composite_window.
draw_placement :: proc(b: v.Canvas, t: ^v.Theme, w: ^Window, p: u32) {
    phase := move_fraction(w)
    if phase >= 1 {
        rect := content_rect(w)
        push_hit(HIT_WIN_CONTENT,rect.x,rect.y,rect.x+rect.w,rect.y+rect.h,p)
        return
    }
    if phase <= 0.18 || phase >= 0.82 { return }
    pic := moving_rect(w)
    if pic.w <= 40 || pic.h <= 24 { return }
    v.rect(b,pic.x-5,pic.y-5,pic.w+10,pic.h+16,t.wire_copper)
    cx := pic.x+pic.w*0.5
    for pin in 0..<6 {
        v.rect(b,cx-20+7*f32(pin),pic.y+pic.h+5,4,6,t.ink_on_accent)
    }
    name := host_label(w.to)
    width := v.measure(&fonts,.Bold,13,name)
    if w.sh > 130 && width < w.sw-12 {
        text_run(b,.Bold,13,w.sx+0.5*w.sw-width*0.5,w.sy+0.74*w.sh,name,t.ink_primary)
    }
}

draw_window_status :: proc(b: v.Canvas, t: ^v.Theme, w: ^Window) {
    z:=pane_scale(w.port)
    if w.state == STITCH_PORT_FAULTED {
        text_clip(b,.Mono_Bold,10.5*z,w.sx+12*z,w.sy+26*z,w.sw-24*z,
               "Cartridge faulted (right-click -> Restart)",t.signal_fault)
    } else if w.state == STITCH_PORT_DORMANT && (w.tex_w == 0 || w.tex_h == 0) {
        msg := "Parked pane (click to start)"
        if w.flags & STITCH_DORMANT_REMOTE != 0 {
            msg = "Detached remote pane"
        } else if w.flags & STITCH_DORMANT_HAS_CHECKPOINT != 0 {
            msg = "Frozen snapshot (click to resume)"
        }
        text_clip(b,.UI,12*z,w.sx+14*z,w.sy+28*z,w.sw-28*z,msg,t.ink_secondary)
    }
}

wake_label :: proc(t: ^v.Theme, flags: u32) -> (string, u32) {
    if flags & STITCH_DORMANT_REMOTE != 0 {
        switch probe_status(flags) {
        case STITCH_PROBE_LIVE_REMOTE:    return "Detached / Reattach", t.signal_ok
        case STITCH_PROBE_STOPPED_REMOTE: return "Detached / Relaunch", t.signal_warn
        case STITCH_PROBE_OFFLINE:        return "Detached / Offline", t.ink_muted
        }
        return "Detached / Probing", t.ink_muted
    }
    if flags & STITCH_DORMANT_HAS_CHECKPOINT != 0 { return "Frozen / Resume", t.signal_accent }
    return "Parked / Start", t.ink_secondary
}

owner_label :: proc(t: ^v.Theme, w: ^Window) -> (string, u32) {
    if w.notice != 0 && tick_count-w.notice < 155 { return "Move declined", t.signal_warn }
    if w.flags & STITCH_APP_FLAG_FOREIGN != 0 { return "Pinned", t.ink_muted }
    if w.flags & STITCH_MOVE_PENDING != 0 { return "Moving...", t.ink_secondary }
    return host_label(owner(w.flags)), t.ink_secondary
}

draw_title :: proc(b: v.Canvas, t: ^v.Theme, disc,p: u32, height: f32, bg: u32) {
    w := &wins[p]
    focused := p == focused_port
    ink := focused ? t.ink_secondary : t.ink_muted
    z := pane_scale(p)
    y,h := w.card_y+3*z,height-6*z
    x := w.card_x+w.card_w-25*z
    close_hover := is_hov(HIT_WIN_CLOSE,p)
    button(b,x,y,19*z,h,close_hover ? t.signal_fault : 0,0,close_hover ? alert_ink(t) : ink,
           .Bold,"x",12*z,HIT_WIN_CLOSE,p)

    x -= 21*z
    solo := solo_active && focused
    button(b,x,y,19*z,h,solo ? t.bg_control_active : hover_bg(t,HIT_WIN_SOLO,p),0,
           solo ? t.ink_on_accent : ink,.Mono_Bold,solo ? "-" : "+",12*z,HIT_WIN_SOLO,p)

    if w.card_w>145*z || w.paused {
        x -= 22*z
        button(b,x,y,20*z,h,w.paused ? t.signal_warn : hover_bg(t,HIT_WIN_PAUSE,p),0,
           w.paused ? t.ink_on_accent : ink,.Mono_Bold,w.paused ? ">" : "||",10*z,HIT_WIN_PAUSE,p)
    }

    title := window_title(w)
    if audio_routes[p].selected {
        title="Pattern   /   Samples" if audio_routes[p].reaches_sink else "Pattern   /   Samples disconnected"
    }
    group := bundle(p)
    if group!=nil && view==VIEW_CANVAS && !solo && w.state==STITCH_PORT_LIVE {
        tab:=min(w.card_w,v.measure(&fonts,.Mono,11*z,group.name)+18*z)
        ty:=w.card_y-17*z
        v.rect(b,w.card_x,ty,tab,17*z,t.bg_control)
        text_clip(b,.Mono,11*z,w.card_x+7*z,ty+12*z,tab-12*z,group.name,t.ink_secondary)
        if group.foldable {
            x-=21*z
            button(b,x,y,19*z,h,hover_bg(t,HIT_GROUP,p,t.bg_control),t.border_subtle,
                   ink,.Mono,group.folded ? ">" : "v",10*z,HIT_GROUP,p)
        }
    } else if stage_b && w.card_w > 180*z && w.state == STITCH_PORT_DORMANT {
        name, color := wake_label(t,w.flags)
        width := min(w.card_w*0.48,v.measure(&fonts,.Mono,10*z,name)+16*z)
        x -= width+6*z
        button(b,x,y,width,h,hover_bg(t,HIT_WIN_WAKE,p,t.bg_control),t.border_subtle,
               color,.Mono,name,10*z,HIT_WIN_WAKE,p)
    } else if stage_b && w.card_w > 220*z && owner(w.flags)!=0 && w.flags & (STITCH_APP_FLAG_MOVABLE|STITCH_APP_FLAG_FOREIGN) != 0 {
        name, color := owner_label(t,w)
        width := min(w.card_w*0.38,v.measure(&fonts,.Mono,10*z,name)+18*z)
        x -= width+6*z
        button(b,x,y,width,h,hover_bg(t,HIT_OWNER,p,t.bg_control),t.border_subtle,
               color,.Mono,name,10*z,HIT_OWNER,p)
    }

    push_hit(HIT_WIN_TITLE,w.card_x,w.card_y,x-2*z,w.card_y+height,p)
    size:=min(f32(t.ui_font_px)+2,16)*z
    text_clip(b,focused ? .Bold : .UI,size,w.card_x+9*z,w.card_y+(height+size*0.72)*0.5,
           x-(w.card_x+12*z),title,focused ? t.ink_primary : t.ink_secondary)
}

signal_colour :: proc(t: ^v.Theme, pin, default_ink: u32) -> u32 {
    if pin%16==pins.CLOCK {return v.role_signal(t, .Clock)}
    if pin%16==pins.EVENTS {return v.role_signal(t, .Events)}
    if pin%16==pins.REGISTERS {return v.role_signal(t, .Registers)}
    if pin%16==pins.NOTES {return v.role_signal(t, .Notes)}
    if pin==pins.BENTO {return v.role_signal(t, .Shader)}
    if pin==pins.IMAGE {return v.role_signal(t, .Image)}
    return default_ink
}

draw_pins :: proc(b: v.Canvas, t: ^v.Theme, disc,p: u32) {
    w := &wins[p]
    z := pane_scale(p)
    y := w.card_y+w.card_h*0.5
    left, right := w.card_x, w.card_x+w.card_w
    output := output_pin(p)
    tap := is_hov(HIT_PIN_OUT,p,output)
    if output==pins.AUDIO {
        sends:=pins.outputs(pin_layout(p))
        for i in u32(0)..<pins.count(sends) {
            source,label:=pins.port(sends,i)
            pin:=pins.send(i,source)
            ink:=signal_colour(t,pin,t.wire_copper)
            if signal_path(p,pin)==.Bypass {ink=t.ink_muted}
            selected:=audio_routes[p].selected && i==audio_routes[p].output
            if selected && !audio_routes[p].reaches_sink {ink=t.signal_warn}
            yy:=pin_y(w,pin)
            socket(b,disc,right,yy,is_hov(HIT_PIN_OUT,p,pin) ? 7 : 5,1.8,ink,t.bg_desk)
            width:=f32(8)
            if (pins.count(sends)>1 || pin_flags(p)&pins.IMAGE_OUT!=0) && (selected || z>=0.8 || is_hov(HIT_PIN_OUT,p,pin) || cap_kind==CAP_WIRE_DRAG && cap_target==p && wire_drag_pin==pin) {
                width=v.measure(&fonts,.Bold,11*z,label)+12*z
                v.rect(b,right+7*z,yy-10*z,width,20*z,t.bg_surface)
                text_run(b,.Bold,11*z,right+13*z,yy+4*z,label,ink)
            }
            push_hit(HIT_PIN_OUT,right-8,yy-max(9,10*z),right+width+max(8,7*z),yy+max(9,10*z),p,pin)
        }
    }
    jack:=world_socket(p)
    side:=pins.output(pin_flags(p)&~pins.AUDIO_OUT)
    if (jack==nil || jack.pin==pins.IMAGE) && (side==pins.IMAGE || side==pins.BENTO) {
        yy:=pin_y(w,side)
        colour:=signal_colour(t,side,t.wire_copper)
        socket(b,disc,right,yy,is_hov(HIT_PIN_OUT,p,side) ? 7 : 5,1.8,colour,t.bg_desk)
        push_hit(HIT_PIN_OUT,right-9,yy-10,right+12,yy+10,p,side)
    } else if output==pins.AUDIO || jack!=nil {
        // All sends were drawn above.
    } else if output!=pins.TAP || port_is_slab(p) || plug_from!=NO_WINDOW {
        socket(b,disc,right,y,tap ? 7 : 5,1.8,p==preview_port() ? SURFACE_COLOUR : t.wire_copper,t.bg_desk)
        push_hit(HIT_PIN_OUT,right-8,y-8,right+8,y+8,p,output)
    }
    if p==preview_port() || jack!=nil && jack.pin==pins.IMAGE { return }
    if g:=bundle(p); view==VIEW_CANVAS && g!=nil && g.folded { return }
    layout := pin_layout(p)
    has_input := false
    for i in u32(0)..<pins.count(layout) {
        input := pins.input(layout,i)
        if input == 0 { continue }
        has_input = true
        yy := pin_y(w,input)
        preview := surface_query.mode==.Preview && surface_query.port==p
        hot := is_hov(HIT_PIN_IN,p,input) || cap_kind == CAP_WIRE_DRAG &&
               pins.matches(pin_flags(cap_target),layout,wire_drag_pin,input,pin_layout(cap_target)) &&
               (!preview || surface_query.pin==input)
        source,_:=pins.port(layout,i)
        colour:=signal_colour(t,source,t.border_focus)
        if source==pins.AUDIO {colour=t.wire_copper}
        if editing() && source==pins.MATERIAL {colour=SURFACE_COLOUR}
        push_hit(HIT_PIN_IN,left-8,yy-8,left+8,yy+8,p,input)
        if jack!=nil && pins.count(layout)>1 ||
           pins.signal_output(source) && pins.count(layout)>1 && (z>=0.8 || hot) ||
           editing() && source==pins.MATERIAL {
            label:=input_label(p,i,input)
            width:=v.measure(&fonts,.Bold,11*z,label)+12*z
            v.rect(b,left-width-7*z,yy-11*z,width,21*z,t.bg_surface)
            text_run(b,.Bold,11*z,left-width-z,yy+4*z,label,colour)
            if pins.signal_output(source) || jack!=nil { push_hit(HIT_PIN_IN,left-width-7*z,yy-11*z,left+10,yy+11*z,p,input) }
        } else if hot {
            text_run(b,.Mono_Bold,9*z,left+10*z,yy+3*z,input_label(p,i,input),t.ink_primary)
        }
        socket(b,disc,left,yy,hot ? 7 : 5,2,colour,t.bg_desk)
    }
    if !has_input && (port_is_probe(p) || port_is_slab(p) || plug_from!=NO_WINDOW) {
        probe := is_hov(HIT_PIN_IN,p,STITCH_PIN_PROBE) || port_is_probe(p)
        rim := probe || cap_kind == CAP_WIRE_DRAG ? t.wire_copper : t.border_focus
        socket(b,disc,left,y,probe ? 6 : 4.5,1.8,rim,t.bg_desk)
        push_hit(HIT_PIN_IN,left-8,y-8,left+8,y+8,p,STITCH_PIN_PROBE)
    }
}

draw_window_chrome :: proc(b: v.Canvas, t: ^v.Theme, p: u32) {
    disc := v.unit_disc(b)
    w := &wins[p]
    x, y, width, height := w.card_x, w.card_y, w.card_w, w.card_h
    focused := p == focused_port
    floating := view != VIEW_TILES && !solo_active
    hidden := solo_active && t.flags & 2 != 0
    edge := focused ? t.border_focus : t.border_idle
    stroke := f32(focused ? t.border_focus_px : t.border_idle_px)
    if hidden {
        edge, stroke = t.border_idle, f32(t.border_idle_px)
    } else if plug_from < u32(len(wins)) {
        if plug_from == p {
            edge, stroke = t.wire_copper, 2
        } else if is_hov(HIT_WIN_CONTENT,p) || is_hov(HIT_WIN_TITLE,p) || is_hov(HIT_WIN_PLUG,p) {
            edge, stroke = t.signal_ok, 2
        }
    }

    v.clip(b,0,f32(t.bar_h),f32(vp_w),f32(vp_h))
    defer v.unclip(b)
    if jack:=world_socket(p); jack!=nil && floating && view==VIEW_CANVAS {
        v.rect(b,x,y,width,height,t.bg_win)
        draw_placement(b,t,w,p)
        ink:=signal_colour(t,pins.AUDIO if jack.pin==pins.SPEAKER else pins.IMAGE,t.wire_copper)
        v.rect(b,x,y,width,f32(t.title_h),t.bg_surface)
        label:="IN   /   " if jack.pin==pins.IMAGE else "OUT   /   "
        text_run(b,.Mono_Bold,11,x+9,y+16,label,ink)
        text_clip(b,.Bold,12,x+69,y+16,width-76,w.terminal,t.ink_primary)
        v.border(b,x,y,width,height,1,ink)
        if routing() { draw_pins(b,t,disc,p) }
        return
    }
    if floating { v.rect(b,x+4,y+4,width,height,t.scrim) }
    v.rect(b,x,y,width,height,t.bg_win)
    draw_placement(b,t,w,p)
    draw_window_status(b,t,w)

    title_h := w.sy-w.card_y
    title_bg := focused ? t.bg_title_focus : t.bg_title_idle
    if !hidden {
        v.rect(b,x,y,width,title_h,title_bg)
        v.rect(b,x,y+title_h-1,width,1,t.border_subtle)
    }
    v.border(b,x,y,width,height,stroke,edge)
    if !hidden { draw_title(b,t,disc,p,title_h,title_bg) }
    if floating && view==VIEW_CANVAS && audio_routes[p].path==.Bypass && width>=58 {
        text_run(b,.Mono_Bold,9,x,y-4,"OFF PATH",t.ink_muted)
    }
    if floating {
        push_hit(HIT_WIN_RESIZE,x+width-18,y+height-18,x+width+2,y+height+2,p)
        if view == VIEW_CANVAS && routing() { draw_pins(b,t,disc,p) }
    }
}
