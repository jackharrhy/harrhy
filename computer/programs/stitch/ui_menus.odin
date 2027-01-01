package stitch

import "computer:pins"
import v "computer:vector"

Menu_Item :: struct { label: string, action: u32 }

draw_rio_menu :: proc(b: v.Canvas, t: ^v.Theme) {
    if !rio_menu_open { return }
    if run_menu { draw_run_menu(b,t); return }
    desk := [?]Menu_Item{
        {"New (Run)",RIO_ACT_NEW},
        {"Layout: Tiles",RIO_ACT_TILES},
        {"Layout: Desk",RIO_ACT_DESK},
        {"Layout: Canvas",RIO_ACT_CANVAS},
        {"Toggle wires",RIO_ROUTING},
        {"Wires / Subway",RIO_STYLE},
        {"Wires / Curved",RIO_STYLE+1},
        {"Wires / Manhattan",RIO_STYLE+2},
        {"Wires / Direct",RIO_STYLE+3},
    }
    pane := [?]Menu_Item{
        {"New (Run)",RIO_ACT_NEW},
        {"Solo / Restore",RIO_ACT_SOLO},
        {"Pause / Resume",RIO_ACT_PAUSE},
        {"Restart",RIO_ACT_RESTART},
        {"Close",RIO_ACT_CLOSE},
        {"Run on...",RIO_ACT_MOVE},
        {"Plug probe...",RIO_ACT_PLUG},
        {"Unplug wire",RIO_ACT_UNPLUG},
    }
    items := desk[:]
    port := u32(0)
    if rio_target_port < u32(len(wins)) && wins[rio_target_port].used {
        port = rio_target_port
        items = pane[:5]
        if stage_b { items = port_has_wire(port) ? pane[:] : pane[:7] }
    }
    w, h := f32(196), 12+f32(len(items))*24
    x, y := rio_x, rio_y
    if x+w > f32(vp_w)-8 { x = max(8,f32(vp_w)-w-8) }
    if y+h > f32(vp_h)-8 { y = max(f32(t.bar_h)+4,f32(vp_h)-h-8) }
    v.rect(b,x+4,y+4,w,h,t.scrim)
    v.rect(b,x,y,w,h,t.bg_surface)
    v.border(b,x,y,w,h,1,t.border_focus)
    push_hit(HIT_MENU_BG,x,y,x+w,y+h)
    y += 6
    for item in items {
        if item.action==RIO_STYLE+u32(wire_style) {v.rect(b,x+w-18,y+9,5,5,t.border_focus)}
        hover := is_hov(HIT_RIO_ACT,item.action,port)
        if hover { v.rect(b,x+4,y,w-8,22,t.bg_control_active) }
        text_run(b,hover ? .Bold : .UI,11,x+12,y+15,item.label,hover ? t.ink_on_accent : t.ink_primary)
        push_hit(HIT_RIO_ACT,x+4,y,x+w-4,y+22,item.action,port)
        y += 24
    }
}

move_reason :: proc(w: ^Window) -> string {
    if w.flags & STITCH_APP_FLAG_FOREIGN != 0 { return "Pinned to source computer" }
    if w.flags & STITCH_APP_FLAG_MOVABLE == 0 { return "Cartridge has no FGS1 checkpoint" }
    if w.paused { return "Resume this window first" }
    if w.flags & STITCH_MOVE_PENDING != 0 { return "Move in progress" }
    return "No compatible CPU node connected"
}

draw_picker :: proc(b: v.Canvas, t: ^v.Theme) {
    if picker >= u32(len(wins)) { return }
    w := &wins[picker]
    if !w.used || !w.visible {
        picker = NO_WINDOW
        return
    }
    destinations: [STITCH_MAX_EXECUTORS]u32
    n := 0
    for i in 0..<len(destinations) {
        if eligible(w,u32(i)) {
            destinations[n] = u32(i)
            n += 1
        }
    }
    width := min(264,f32(vp_w)-12)
    h := 46+32*f32(max(1,n))
    x := max(6,min(w.card_x+w.card_w-width-62,f32(vp_w)-width-6))
    y := max(f32(t.bar_h),min(w.sy+3,f32(vp_h)-h-5))
    v.rect(b,x+4,y+5,width,h,t.scrim)
    v.rect(b,x,y,width,h,t.bg_surface)
    v.border(b,x,y,width,h,1,t.border_focus)
    push_hit(HIT_MENU_BG,x,y,x+width,y+h)
    text_run(b,.Bold,13,x+14,y+23,"Move CPU node",t.ink_primary)
    text_run(b,.Mono,9.5,x+width-36,y+22,"Esc",t.ink_muted)
    y += 34
    if n == 0 {
        text_clip(b,.UI,11.5,x+14,y+20,width-24,move_reason(w),t.ink_secondary)
    }
    for id, index in destinations[:n] {
        digit := [1]u8{'1'+u8(index)}
        hover := is_hov(HIT_DESTINATION,picker,id)
        v.rect(b,x+7,y,width-14,28,hover ? t.bg_control_active : t.bg_control)
        text_run(b,.Mono_Bold,10.5,x+16,y+18,string(digit[:]),hover ? t.ink_on_accent : t.signal_ok)
        text_clip(b,.UI,12,x+36,y+18.5,width-50,host_label(id),hover ? t.ink_on_accent : t.ink_primary)
        push_hit(HIT_DESTINATION,x+7,y,x+width-7,y+28,picker,id)
        y += 32
    }
}

draw_plug_overlay :: proc(b: v.Canvas, t: ^v.Theme, disc: u32) {
    mx, my := lead_tip()
    if cap_kind == CAP_WIRE_DRAG && cap_target < u32(len(wins)) && wins[cap_target].used {
        w := &wins[cap_target]
        y := pin_y(w,wire_drag_pin)
        output:=is_output(cap_target,wire_drag_pin)
        kind:=wire_drag_pin
        if !output && kind!=pins.PROBE {kind,_=pins.port(pin_layout(cap_target),(kind-1)/16)}
        ink:=signal_colour(t,kind,t.wire_copper)
        if kind==pins.MATERIAL {ink=SURFACE_COLOUR}
        if magnet.hit.kind!=0 {
            socket(b,disc,mx,my,12,10,ink,t.bg_desk)
            socket(b,disc,mx,my,7,3,ink,t.bg_desk)
        }
        if output {
            draw_wire(b,t,disc,w.card_x+w.card_w,y,mx,my,"",wire_count,ink)
            q:=surface_query
            if q.mode==.Preview && q.pin!=0 {
                if index,ok:=pins.sampler(wire_drag_pin,q.pin); ok {
                    name:=input_label(q.port,index,q.pin)
                    width:=v.measure(&fonts,.Mono_Bold,12,name)+86
                    x:=min(mx+16,f32(vp_w)-width-4)
                    top:=max(my-38,f32(t.bar_h)+4)
                    v.rect(b,x,top,width,26,t.bg_surface)
                    v.border(b,x,top,width,26,1,t.wire_copper)
                    text_run(b,.Mono,10,x+9,top+17,"SHARED",t.ink_secondary)
                    text_run(b,.Mono_Bold,12,x+65,top+17,name,t.wire_copper)
                }
            }
        } else {
            draw_wire(b,t,disc,mx,my,w.card_x,y,"",wire_count,ink)
        }
    }
    if plug_from >= u32(len(wins)) || !wins[plug_from].used { return }
    msg := "Plug mode: click target window to wire probe (Esc cancels)"
    width := v.measure(&fonts,.Mono_Bold,10,msg)+20
    x, y := (f32(vp_w)-width)*0.5, f32(t.bar_h)+8
    v.rect(b,x+3,y+3,width,22,t.scrim)
    v.rect(b,x,y,width,22,t.bg_surface)
    v.border(b,x,y,width,22,1.5,t.wire_copper)
    text_run(b,.Mono_Bold,10,x+10,y+14.5,msg,t.wire_copper)
    if mx > 1 && my > f32(t.bar_h) {
        v.rect(b,mx-13,my-1,9,2,t.wire_copper)
        v.rect(b,mx+4,my-1,9,2,t.wire_copper)
        v.rect(b,mx-1,my-13,2,9,t.wire_copper)
        v.rect(b,mx-1,my+4,2,9,t.wire_copper)
        v.instance(b,0,disc,mx,my,2.2,0,0,2.2,t.wire_copper)
    }
}

draw_exhibit_notice :: proc(b: v.Canvas, t: ^v.Theme) {
    if exhibit_notice_len == 0 { return }
    notice := string(exhibit_notice[:exhibit_notice_len])
    width := min(max(200,f32(vp_w)-24),v.measure(&fonts,.Mono_Bold,10,notice)+44)
    x := (f32(vp_w)-width)*0.5
    y := f32(t.bar_h)+(plug_from < u32(len(wins)) ? 36 : 8)
    v.rect(b,x+3,y+3,width,24,t.scrim)
    v.rect(b,x,y,width,24,t.bg_surface)
    v.border(b,x,y,width,24,1,t.border_focus)
    v.rect(b,x,y,3,24,t.signal_warn)
    text_clip(b,.Mono_Bold,10,x+11,y+15.5,width-38,notice,t.ink_primary)
    button(b,x+width-24,y+2,22,20,hover_bg(t,HIT_BANNER_CLOSE),0,t.ink_secondary,
           .Bold,"x",10,HIT_BANNER_CLOSE)
}
