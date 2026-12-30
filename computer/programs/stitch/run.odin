package stitch

import v "computer:vector"

// Run uses the host's verified catalogue. The menu never supplies a path.
RIO_LAUNCH :: 12
RIO_PROJECT :: 13
RIO_PREVIOUS :: 14
RIO_NEXT :: 15
RIO_TRACKER :: 16
RIO_FINISH :: 17

run_menu: bool
run_page: int

open_or_focus_run :: proc() {
    rio_menu_open = !(rio_menu_open && run_menu)
    run_menu,run_page,dirty = true,0,true
    rio_x,rio_y = 12,topbar_h()+4
    picker=NO_WINDOW
}

can_open :: proc(plan:Plan) -> bool {
    if plan.n==0 {return false}
    for node in plan.nodes[:plan.n] {
        if find_catalog_by_id(node.app)>=catalog_count {return false}
    }
    return true
}

run_action :: proc(action,index:u32) {
    switch action {
    case RIO_PREVIOUS, RIO_NEXT:
        run_page+=1 if action==RIO_NEXT else -1
        rio_menu_open=true
    case RIO_TRACKER: select_view(VIEW_CANVAS); open_music()
    case RIO_FINISH: select_view(VIEW_CANVAS); open_materials()
    case RIO_PROJECT:
        if index>=u32(len(rack_presets)) {return}
        plan:=rack_presets[index].plan
        if !can_open(plan) {return}
        if rack.title!=plan.title {rack_loaded=false}
        rack=plan
        open_rack()
    case RIO_LAUNCH:
        if index>=catalog_count {return}
        before:=open_win_count()
        launch(index,0)
        if view==VIEW_CANVAS && open_win_count()>before && focused_port<u32(len(wins)) {
            w:=&wins[focused_port]
            w.cx=cam_x+(f32(vp_w)/cam_zoom-w.cw)*0.5
            height:=(f32(vp_h)-topbar_h())/cam_zoom
            w.cy=cam_y+(height-w.ch)*0.5
            for {
                left,_,right,bottom:=canvas_bounds(w)
                if left>right {break}
                w.cy=bottom+48
            }
            cam_y=max(cam_y,w.cy+w.ch+48-height)
        }
    }
    dirty=true
}

draw_run_menu :: proc(b:v.Canvas,t:^v.Theme) {
    x,y:=rio_x,rio_y
    width:=min(f32(276),f32(vp_w)-x-6)
    count:=2+int(catalog_count)
    for preset in rack_presets { if can_open(preset.plan) {count+=1} }
    rows:=max(1,int(f32(vp_h)-y-72)/26)
    pages:=(count+rows-1)/rows
    run_page=clamp(run_page,0,pages-1)
    first:=run_page*rows
    h:=f32(38+26*min(count-first,rows))
    if pages>1 {h+=28}
    v.rect(b,x+4,y+5,width,h,t.scrim)
    v.rect(b,x,y,width,h,t.bg_surface)
    v.border(b,x,y,width,h,1,t.border_focus)
    push_hit(HIT_MENU_BG,x,y,x+width,y+h)
    text_run(b,.Bold,13,x+12,y+21,"Run",t.ink_primary)
    text_run(b,.Mono,10,x+width-37,y+21,"Esc",t.ink_muted)
    y+=30
    row:=0
    for i in 0..<2+len(rack_presets)+int(catalog_count) {
        name,kind: string
        action,id:u32
        if i<2 {
            name,kind="Tracker" if i==0 else "Materials","CANVAS"
            action=RIO_TRACKER if i==0 else RIO_FINISH
        }
        else if i<2+len(rack_presets) {
            plan:=rack_presets[i-2].plan
            if !can_open(plan) {continue}
            name,kind,action,id=plan.title,"PROJECT",RIO_PROJECT,u32(i-2)
        } else {
            id=u32(i-2-len(rack_presets))
            a:=&catalog[id]
            name,kind,action=string(a.title[:a.title_len]),"CART",RIO_LAUNCH
            if name=="" {name=catalog_id(id)}
        }
        row+=1
        if row<=first {continue}
        if row>first+rows {break}
        hover:=is_hov(HIT_RIO_ACT,action,id)
        if hover {v.rect(b,x+4,y,width-8,25,t.bg_control_active)}
        text_clip(b,.UI,12,x+12,y+17,width-92,name,hover ? t.ink_on_accent : t.ink_primary)
        text_run(b,.Mono,9,x+width-65,y+17,kind,hover ? t.ink_on_accent : t.ink_muted)
        push_hit(HIT_RIO_ACT,x+4,y,x+width-4,y+25,action,id)
        y+=26
    }
    if run_page>0 {
        text_run(b,.UI,12,x+12,y+17,"Previous",t.ink_primary)
        push_hit(HIT_RIO_ACT,x,y,x+width/2,y+26,RIO_PREVIOUS,0)
    }
    if run_page+1<pages {
        text_run(b,.UI,12,x+width-50,y+17,"Next",t.ink_primary)
        push_hit(HIT_RIO_ACT,x+width/2,y,x+width,y+26,RIO_NEXT,0)
    }
}
