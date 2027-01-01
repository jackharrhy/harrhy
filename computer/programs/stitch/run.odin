package stitch

import v "computer:vector"
import "computer:pins"
import "computer:canvas"
import cv "shared:canvas"
import kv "computer:kv3"

// Run uses the host's verified catalogue. The menu never supplies a path.
RIO_LAUNCH :: 12
RIO_PROJECT :: 13
RIO_PREVIOUS :: 14
RIO_NEXT :: 15
RIO_TRACKER :: 16
RIO_FINISH :: 17
RIO_RESOURCES :: 19
RIO_DEVICE :: RIO_STYLE+len(cv.Style)
RIO_CLEAR :: RIO_DEVICE+1
RIO_REVEAL :: RIO_CLEAR+1

project_title :: proc(w:^Window)->string {
    label:=kv.buffer(w.project_label[:])
    kv.append(&label,"Song #")
    kv.integer(&label,w.scope)
    return kv.written(&label)
}

run_count :: proc()->int {return 3+len(rack_presets)+int(catalog_count)+world_count+(len(wins)+1)*int(shared.board!=0)}

place_device :: proc(index:u32) {
    if index>=u32(world_count) {return}
    jack:=&world_io[index]
    app:=canvas.adapter(u32(jack.pin))
    id:=pins.terminal_id(canvas.socket_name(jack),u32(jack.pin))
    if p:=pane_at(id);p!=NO_WINDOW {focus_window(p);fit_canvas_camera();return}
    if app=="" || find_catalog_by_id(app)>=catalog_count {return}
    size:=[2]f32{260,204}
    pos:=[2]f32{cam_x,cam_y}+([2]f32{f32(vp_w),f32(vp_h)-topbar_h()}/cam_zoom-size)*0.5
    left,_,right,bottom:=canvas_bounds()
    if left<=right {pos={right+90,bottom-size.y}}
    start:=shared.used
    if !append_change({u32le(shared.board),canvas.PANE,u32le(id),0,u32le(pins.identity(app)),1}) ||
       !place_pane(id,canvas.ORIGIN,pos,{},true) || !place_pane(id,canvas.BOUNDS,size,{},true) {
        shared.used=start
        full_notice()
    }
}

in_project :: proc(id:u32le,scope:u32)->bool {
    port:=pane_at(u32(id))
    return port!=NO_WINDOW && wins[port].scope==scope
}

close_card :: proc(p:u32) {
    if !is_outlet(p) {close_window(p);return}
    if entered!=0 {visit(0);return}
    if !clear_workspace(wins[p].scope) {full_notice()}
}

clear_workspace :: proc(scope:=u32(0))->(ok:bool) {
    start:=shared.used
    defer {if !ok {shared.used=start}}
    if shared.board==0 {return false}
    for row in shared.rows[:shared.count] {
        c:=row.change
        if scope!=0 && !in_project(c.node,scope) && !(c.kind==canvas.WIRE && in_project(c.property,scope)) {continue}
        switch c.kind {
        case canvas.WIRE: c.kind=canvas.UNWIRE
        case canvas.NOTE: c.kind,c.x,c.y=canvas.DELETE_NOTE,0,0
        case canvas.PANE:
            if c.y==0 {continue}
            c.y=0
        case canvas.VISIBLE: c.x=0
        case: continue
        }
        if !append_change(c) {return false}
    }
    return true
}

run_menu: bool
run_page: int
run_query: [64]u8
run_length: int

matches_query :: proc(s:string) -> bool {
    fold :: proc(c:u8) -> u8 {return c+32 if c>='A' && c<='Z' else c}
    if run_length==0 {return true}
    for at in 0..<len(s)-run_length+1 {
        i:=0
        for i<run_length && fold(s[at+i])==fold(run_query[i]) {i+=1}
        if i==run_length {return true}
    }
    return false
}

Run_Item :: struct {name,kind:string, action,id:u32}

run_item :: proc(index:int) -> (item:Run_Item, show:bool) {
    if index<world_count {
        if entered!=0 {return}
        s:=&world_io[index]
        item={canvas.socket_name(s),"DEVICE",RIO_DEVICE,u32(index)}
        return item,matches_query(item.name) || matches_query(item.kind) || matches_query(canvas.adapter(u32(s.pin)))
    }
    if shared.board!=0 && index-world_count<len(wins) {
        port:=u32(index-world_count)
        if !wins[port].used || !is_outlet(port) {return}
        item={project_title(&wins[port]),"REVEAL",RIO_REVEAL,wins[port].scope}
        return item,matches_query(item.name) || matches_query(item.kind)
    }
    i:=index-world_count-len(wins)*int(shared.board!=0)
    if i==3+len(rack_presets)+int(catalog_count) {
        if entered!=0 {return}
        item={"Clear workspace","SHARED",RIO_CLEAR,0}
    } else if i<2 {
        item={"Cards" if i==0 else "Materials","CANVAS",RIO_TRACKER if i==0 else RIO_FINISH,0}
    } else if i==2+len(rack_presets)+int(catalog_count) {
        item={"Resources","TERMINAL",RIO_RESOURCES,0}
    } else if i<2+len(rack_presets) {
        plan:=rack_presets[i-2].plan
        if !can_open(plan) {return}
        item={plan.title,"PROJECT",RIO_PROJECT,u32(i-2)}
    } else {
        id:=u32(i-2-len(rack_presets))
        a:=&catalog[id]
        for &s in world_io[:world_count] {if catalog_id(id)==canvas.adapter(u32(s.pin)) {return}}
        name:=string(a.title[:a.title_len])
        if name=="" {name=catalog_id(id)}
        kind:="APP"
        if a.flags & (pins.AUDIO_OUT | pins.AUDIO_SINK)!=0 {kind="AUDIO"}
        else if a.flags & pins.BENTO_OUT!=0 {kind="SHADER"}
        else if a.flags & pins.MATERIAL_OUT!=0 {kind="FINISH"}
        else if a.flags & STITCH_APP_FLAG_WANTS_KEYS!=0 {kind="KEYS"}
        else if a.flags & pins.IMAGE_OUT!=0 {kind="IMAGE"}
        item={name,kind,RIO_LAUNCH,id}
        if matches_query(catalog_id(id)) {return item,true}
    }
    return item,matches_query(item.name) || matches_query(item.kind)
}

run_text :: proc(data:[]u8) {
    if terminal.open {terminal_text(data);return}
    for c in data {
        if c>=32 && c<=126 && run_length<len(run_query) {
            run_query[run_length]=c
            run_length+=1
        }
    }
    run_page,dirty=0,true
}

run_rows :: proc() -> int {return max(1,int(f32(vp_h)-rio_y-72)/26)}

run_key :: proc(code:u32) {
    dirty=true
    if terminal.open {terminal_key(code);return}
    switch code {
    case 41: rio_menu_open=false
    case 42: run_length,run_page=max(0,run_length-1),0
    case 75,80: run_page=max(0,run_page-1)
    case 78,79: run_page+=1
    case 40:
        skip:=run_page*run_rows()
        for i in 0..<run_count() {
            item,ok:=run_item(i)
            if !ok {continue}
            if skip==0 {rio_action(item.action,item.id);return}
            skip-=1
        }
    }
}

open_or_focus_run :: proc() {
    rio_menu_open = !(rio_menu_open && run_menu)
    terminal.open=false
    run_menu,run_page,dirty = true,0,true
    run_length=0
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
    case RIO_REVEAL:
        p:=pane_at(index)
        if p!=NO_WINDOW && is_outlet(p) {
            select_view(VIEW_CANVAS)
            visit(index)
            fit_canvas_camera()
        }
    case RIO_DEVICE: place_device(index)
    case RIO_CLEAR:
        before:=shared.used
        if !clear_workspace() {shared.used=before;full_notice()}
    case RIO_RESOURCES:
        terminal.open,rio_menu_open,run_menu=true,true,true
        terminal.length,run_page=0,0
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
            // A first app on an empty personal canvas has room for its
            // requested size. Keep the compact defaults for additional nodes.
            if before==0 && shared.board==0 {
                width,height:=default_size(index)
                room_w:=(f32(vp_w)-64)/cam_zoom
                room_h:=(f32(vp_h)-topbar_h()-96)/cam_zoom
                w.cw=max(w.cw,min(f32(width)+16,room_w))
                w.ch=max(w.ch,min(f32(height)+win_title_h()+6,room_h))
            }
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
    if terminal.open {draw_terminal(b,t);return}
    x,y:=rio_x,rio_y
    width:=min(f32(276),f32(vp_w)-x-6)
    count:=0
    for i in 0..<run_count() {
        if _,ok:=run_item(i); ok {count+=1}
    }
    rows:=run_rows()
    pages:=max(1,(count+rows-1)/rows)
    run_page=clamp(run_page,0,pages-1)
    first:=run_page*rows
    h:=f32(38+26*max(1,min(count-first,rows)))
    if pages>1 {h+=28}
    v.rect(b,x+4,y+5,width,h,t.scrim)
    v.rect(b,x,y,width,h,t.bg_surface)
    v.border(b,x,y,width,h,1,t.border_focus)
    push_hit(HIT_MENU_BG,x,y,x+width,y+h)
    text_run(b,.Bold,13,x+12,y+21,"Run",t.ink_primary)
    query:=string(run_query[:run_length])
    text_clip(b,.Mono,11,x+56,y+21,width-100,"Type to filter" if query=="" else query,
              t.ink_muted if query=="" else t.ink_primary)
    text_run(b,.Mono,10,x+width-37,y+21,"Esc",t.ink_muted)
    y+=30
    if count==0 {text_run(b,.UI,12,x+12,y+17,"No matching applications",t.ink_muted)}
    row:=0
    for i in 0..<run_count() {
        item,ok:=run_item(i)
        if !ok {continue}
        name,kind,action,id:=item.name,item.kind,item.action,item.id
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
