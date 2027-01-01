package stitch

import v "computer:vector"
import kv "computer:kv3"


draw_resize_handles :: proc(b: v.Canvas, t: ^v.Theme, width,height: f32, count: u32) {
    if solo_active { return }
    top := f32(t.bar_h)
    if view == VIEW_TILES {
        if count < 2 || count > 4 || tile_layout(int(count),width,height-top) != .Split { return }
        gap := tile_gap()
        inset := max(0,gap*0.5-4)
        sx := gap+split_at(width-gap*3,split_x)
        push_hit(HIT_SPLIT_X,sx+inset-2,top,sx+gap-inset+2,height)
        if count >= 3 {
            sy := top+gap+split_at(height-top-gap*3,split_y)
            push_hit(HIT_SPLIT_Y,count == 3 ? sx : 0,sy+inset-2,width,sy+gap-inset+2)
        }
        return
    }

    if focused_port >= u32(len(wins)) { return }
    w := &wins[focused_port]
    if !w.used || !w.visible { return }
    x, y := w.card_x+w.card_w-11, w.card_y+w.card_h-11
    v.clip(b,0,top,width,height)
    v.rect(b,x+2,y+7,7,1.5,t.border_focus)
    v.rect(b,x+7,y+2,1.5,7,t.border_focus)
    v.unclip(b)
}

draw_view_switch :: proc(b: v.Canvas, t: ^v.Theme, right,y: f32) -> f32 {
    widths := [?]f32{42,40,52}
    labels := [?]string{"Tiles","Desk","Canvas"}
    width := widths[0]+widths[1]+widths[2]
    x := right-width
    v.rect(b,x,y,width,20,t.bg_control)
    v.border(b,x,y,width,20,1,t.border_subtle)
    for label, i in labels {
        id := u32(i)
        active := view == id && !solo_active
        bg := active ? t.bg_control_active : hover_bg(t,HIT_VIEW_BTN,id)
        button(b,x,y,widths[i],20,bg,0,active ? t.ink_on_accent : t.ink_secondary,
               active ? .Bold : .UI,label,10,HIT_VIEW_BTN,id)
        x += widths[i]
    }
    return right-width-8
}

// Pack workspace controls from the right, leaving the rest for window tabs.
draw_bar_controls :: proc(b: v.Canvas, t: ^v.Theme, right,y: f32) -> f32 {
    edge, ink := t.border_subtle, t.ink_secondary
    x := right-58
    button(b,x,y,58,20,hover_bg(t,HIT_THEME_BTN),edge,ink,.UI,dark ? "Graphite" : "Bond",10,HIT_THEME_BTN)
    if stage_b {
        x -= 50
        button(b,x,y,44,20,audio_muted ? t.bg_control : hover_bg(t,HIT_MUTE_BTN),edge,
               audio_muted ? t.ink_muted : ink,.UI,audio_muted ? "Muted" : "Mute",10,HIT_MUTE_BTN)
        x -= 56
        button(b,x,y,52,20,output_panel.open ? t.bg_control_active : hover_bg(t,HIT_AUDIO_SETTINGS,0,t.bg_control),edge,
            output_panel.open ? t.ink_on_accent : t.ink_primary,.UI,"Audio",10,HIT_AUDIO_SETTINGS)
    }
    x -= 50
    button(b,x,y,44,20,hover_bg(t,HIT_TYPE,0,t.bg_control),edge,ink,.UI,"Type",10,HIT_TYPE)
    x -= 46
    button(b,x,y,40,20,solo_active ? t.bg_control_active : hover_bg(t,HIT_SOLO_BTN),edge,
           solo_active ? t.ink_on_accent : ink,.UI,"Solo",10,HIT_SOLO_BTN)
    x = draw_view_switch(b,t,x-10,y)
    if stage_b && !solo_active {
        x -= 54
        button(b,x,y,48,20,routing() ? t.bg_control_active : hover_bg(t,HIT_ROUTING),edge,
               routing() ? t.ink_on_accent : ink,.UI,"Wires",10,HIT_ROUTING)
    }
    if view != VIEW_CANVAS || solo_active { return x }

    x -= 50
    button(b,x,y,50,20,hover_bg(t,HIT_ADD_NOTE_BTN,0,t.bg_control),edge,ink,.UI,"+ Note",10,HIT_ADD_NOTE_BTN)
    x -= 38
    button(b,x,y,32,20,hover_bg(t,HIT_FIT_BTN),edge,ink,.UI,"Fit",10,HIT_FIT_BTN)
    x -= 42
    buf: [16]u8
    zoom := kv.buffer(buf[:])
    kv.integer(&zoom,u32(cam_zoom*100+0.5))
    kv.append(&zoom,"%")
    button(b,x,y,36,20,0,0,t.ink_muted,.Mono,kv.written(&zoom),9.5,HIT_NONE)
    if stage_b && x > 200 && project.n>1 && available(project.nodes[:project.n]) {
        x -= 80
        button(b,x,y,74,20,hover_bg(t,HIT_PATCH,0,t.bg_control),edge,ink,.UI,project.title,10,HIT_PATCH)
    }
    if x>250 && shared.board==0 && rack.n>0 && find_catalog_by_id(rack.nodes[0].app)<catalog_count {
        x-=60
        button(b,x,y,54,20,hover_bg(t,HIT_RACK,0,t.bg_control),edge,ink,.UI,"Rack",10,HIT_RACK)
    }
    if stage_b && x>150 {
        x-=68
        button(b,x,y,62,20,hover_bg(t,HIT_MUSIC,0,t.bg_control),edge,ink,.UI,"Music",10,HIT_MUSIC)
    }
    return x-6
}

draw_tabs :: proc(b: v.Canvas, t: ^v.Theme, left,right: f32, count: u32) {
    h := f32(t.bar_h)
    x := left
    width := clamp((right-left)/max(1,f32(count))-4,28,140)
    for &w, i in wins {
        if !w.used { continue }
        if x+width > right+0.1 { break }
        p := u32(i)
        focused := p == focused_port
        if focused {
            v.rect(b,x,3,width,h-6,t.bg_surface)
            v.rect(b,x,h-2.5,width,2,w.paused ? t.signal_warn : t.border_focus)
        } else if is_hov(HIT_TASK_WIN,p) {
            v.rect(b,x,3,width,h-6,t.bg_control)
        }
        if w.paused { v.rect(b,x+6,h*0.5-2.5,5,5,t.signal_warn) }
        title:=window_title(&w)
        face:=v.Face.Bold if focused else v.Face.UI
        room:=width-(20 if w.paused else 10)
        size:=min(10.5,room/max(1,v.measure(&fonts,face,1,title)))
        v.text(b,&fonts,face,max(9,size),x+(15 if w.paused else 5),h*0.65,room,title,
               t.ink_primary if focused else t.ink_secondary)
        push_hit(HIT_TASK_WIN,x,2,x+width,h-2,p)
        x += width+4
    }
}

draw_topbar_slab :: proc(b: v.Canvas, t: ^v.Theme) {
    v.unit_disc(b)
    width, h := f32(vp_w), f32(t.bar_h)
    count := open_win_count()
    v.rect(b,0,0,width,h,t.bg_bar)
    v.rect(b,0,h-1,width,1,t.border_idle)

    x, y := f32(10), (h-20)*0.5
    for row in 0..<3 { v.rect(b,x+2,y+4+f32(row)*5,16,2,t.ink_primary) }
    if shared.board!=0 {
        push_hit(HIT_APPS_BTN,x-4,2,x+24,h-2)
        draw_shared_bar(b,t,width,y)
        if width>=960 {button(b,562,y,52,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"Type",11,HIT_TYPE)}
        button(b,334,y,52,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"Run",11,HIT_APPS_BTN)
        if entered!=0 {button(b,396,y,66,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"< Root",11,HIT_GROUP,NO_WINDOW)}
        else {button(b,396,y,66,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"Cards",11,HIT_MUSIC)}
        button(b,466,y,92,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"Finish",11,HIT_MATERIALS)
        return
    }
    push_hit(HIT_APPS_BTN,x-4,2,x+24,h-2)
    x += 28
    if width < 540 || (view == VIEW_CANVAS && width < 680) {
        // Keep every window reachable when there is only room for one tile.
        digits := "123456789"
        if stage_b {
            button(b,width-60,y,52,20,t.bg_control,t.border_subtle,t.ink_primary,.UI,"Audio",10,HIT_AUDIO_SETTINGS)
            width-=64
        }
        step := min(36,(width-x-4)/max(1,f32(count)))
        for &w,i in wins {
            if !w.used { continue }
            id := u32(i)
            active := id == focused_port
            bg := active ? t.bg_control_active : hover_bg(t,HIT_TASK_WIN,id)
            ink := active ? t.ink_on_accent : t.ink_secondary
            button(b,x,y,step-2,20,bg,t.border_subtle,ink,.Bold,digits[i:i+1] if i<len(digits) else ".",11,HIT_TASK_WIN,id)
            x += step
        }
        return
    }
    button(b,x,y,44,20,hover_bg(t,HIT_APPS_BTN,0,t.bg_control),t.border_subtle,t.ink_primary,
           .Bold,"Run",10.5,HIT_APPS_BTN)
    x += 52
    right := draw_bar_controls(b,t,width-10,y)
    v.rect(b,x,7,1,h-14,t.border_subtle)
    draw_tabs(b,t,x+8,right,count)
}
