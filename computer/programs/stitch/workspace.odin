package stitch

import "computer:canvas"

resolve_exhibit_fallback :: proc(a,b: string, c: string = "") -> u32 {
    for id in ([3]string{a,b,c}) {
        if id == "" { continue }
        app := find_catalog_by_id(id)
        if app < catalog_count { return app }
    }
    return max(u32)
}

// Only literal IDs admitted by the exhibit and room switches reach here.
native_board :: proc(id: string, present: bool = true) -> u32 {
    app := find_catalog_by_id(id)
    if present && app < catalog_count { return app }
    n := copy(exhibit_notice[:],id)
    n += copy(exhibit_notice[n:]," runs in the native board simulator. Choose a browser cart below.")
    exhibit_notice_len, dirty = u32(n), true
    open_or_focus_run()
    return max(u32)
}

exhibit_app :: proc(id: string) -> u32 {
    switch id {
    case "adder_4bit", "adder_app", "adder":
        return resolve_exhibit_fallback("adder_4bit","adder")
    case "qubes_bastion", "gb_deck", "doom_deck", "nes_deck", "song_box",
         "oxide_sled", "blendo_deck", "temple_deck":
        return native_board(id)
    case "puredoom":
        return native_board(id,find_catalog_by_id("doom_deck") < catalog_count)
    case "slab", "globe", "probe", "rl_cube", "rl_ball", "rl_eyes", "rl_starfield",
         "rl_palette", "rl_pendulum", "rl_bezier", "rl_keys", "sf_tennis", "harbour",
         "sf_island", "radio", "sf_sound", "docs":
        return find_catalog_by_id(id)
    }
    return resolve_exhibit_fallback("adder_4bit","adder","rl_cube")
}

room_app :: proc(id: string) -> u32 {
    switch id {
    case "slab": return find_catalog_by_id("slab")
    case "globe", "web": return find_catalog_by_id("globe")
    case "bench": return resolve_exhibit_fallback("adder_4bit","adder")
    case "arcade": return resolve_exhibit_fallback("gb_deck","harbour","sf_tennis")
    case "moat": return native_board("qubes_bastion")
    case "reading", "table": return find_catalog_by_id("docs")
    }
    return resolve_exhibit_fallback("adder_4bit","adder","rl_cube")
}

app_port :: proc(app: u32) -> u32 {
    for &w,i in wins {
        if w.used && w.app_idx == app { return u32(i) }
    }
    return NO_WINDOW
}

// Never replace an open program just to fill the exhibit's optional probe.
wire_exhibit :: proc(port: u32) {
    for w in wires[:wire_count] {
        if w.to_port == port && w.to_pin == STITCH_PIN_PROBE { return }
    }
    adder := resolve_exhibit_fallback("adder_4bit","adder")
    if adder >= catalog_count { return }
    src := app_port(adder)
    if src >= u32(len(wins)) {
        src = find_free_port()
        if src >= u32(len(wins)) { return }
        spawn_window_at(src,adder)
    }
    if src != port && wins[src].used { wire_add(src,STITCH_PIN_TAP,port,STITCH_PIN_PROBE) }
}

// Keep external routes closed even when a private catalog is mounted.
apply_exhibit_route :: proc(route: string) -> bool {
    if !stage_b || catalog_count == 0 { return false }
    app: u32
    if len(route) > 9 && route[:9] == "/exhibit/" {
        exhibit_notice_len = 0
        if route[9:]=="run" {open_or_focus_run();return true}
        app = exhibit_app(route[9:])
    } else if len(route) > 6 && route[:6] == "/room/" {
        exhibit_notice_len = 0
        app = room_app(route[6:])
    } else { return false }
    if app >= catalog_count { return true }

    port := app_port(app)
    if port >= u32(len(wins)) {
        port = find_free_port()
        if port >= u32(len(wins)) { full_notice(); return true }
        spawn_window_at(port,app)
    }
    w := &wins[port]
    if !w.used || w.app_idx != app { return true }
    if port_is_slab(port) { wire_exhibit(port) }
    view, solo_active, cam_zoom = VIEW_CANVAS,false,1
    cam_x = w.cx+(w.cw-f32(vp_w))*0.5
    cam_y = w.cy+(w.ch-(f32(vp_h)-topbar_h()))*0.5
    focus_window(port)
    return true
}

spawn_default_workspace :: proc() {
    if !stage_b || boot_spawned || catalog_count == 0 { return }
    boot_spawned = true
    // A catalog is a set of choices. Only explicit startup flags open panes.
    for app,i in catalog[:catalog_count] {
        if app.flags & STITCH_APP_FLAG_DEFAULT_BOOT == 0 {continue}
        launch(u32(i),0)
    }
    if open_win_count()==0 && initial_route_len<=1 {view=VIEW_CANVAS}
    docs:=find_catalog_by_id("docs")
    if initial_route_len > 1 {
        if apply_exhibit_route(string(initial_route[:initial_route_len])) {
            initial_route_len = 0
            return
        }
        if p := app_port(docs); p < u32(len(wins)) { focus_window(p); return }
    }
    focus_window(0)
}

// One pixel across the serializable canvas is the numerical lower bound.
// Fit, manual zoom and checkpoint restore must agree on valid scales.
MIN_CANVAS_ZOOM :: 1.0 / 100000.0

// Run and Fit share the same bounds, including embedded tools without a
// host surface. With a candidate window, return just intersecting obstacles.
canvas_bounds :: proc(candidate:^Window=nil) -> (left,top,right,bottom:f32) {
    include :: proc(l,t,r,b:^f32, w:^Window, x,y,x1,y1:f32) {
        if w!=nil && (w.cx>=x1+48 || w.cy>=y1+48 || w.cx+w.cw+48<=x || w.cy+w.ch+48<=y) {return}
        l^,t^=min(l^,x),min(t^,y)
        r^,b^=max(r^,x1),max(b^,y1)
    }
    left,top,right,bottom=1e9,1e9,-1e9,-1e9
    for &w in wins {
        if w.used && &w!=candidate && world_socket(w.port)==nil {include(&left,&top,&right,&bottom,candidate,w.cx,w.cy,w.cx+w.cw,w.cy+w.ch)}
    }
    if score.visible {
        for p,i in score.pos {
            box:=music_size(i)
            include(&left,&top,&right,&bottom,candidate,p.x,p.y,p.x+box.x,p.y+box.y+(i==0 ? 62 : 0))
        }
        for i in EXTRA..<module_count() {
            u:=extra(i)
            if u.op==0 {continue}
            box:=music_size(i)
            include(&left,&top,&right,&bottom,candidate,u.pos.x,u.pos.y,u.pos.x+box.x,u.pos.y+box.y)
        }
    }
    if editing() {
        w:=&wins[preview_port()]
        if w!=candidate {include(&left,&top,&right,&bottom,candidate,w.cx-180,w.cy,w.cx+w.cw,w.cy+w.ch+210)}
        for f in doc.nodes[2:doc.n] {
            x:=project.origin+f.x
            include(&left,&top,&right,&bottom,candidate,x,f.y-42,x+CARD_WIDTH,f.y+162)
        }
    }
    for &note in notes {
        if note.used {include(&left,&top,&right,&bottom,candidate,note.wx,note.wy,note.wx+note.ww,note.wy+note.wh)}
    }
    return
}

// Pinned devices are in screen space, outside the scrollable graph.
canvas_area :: proc() -> Rect {
    width,height:=f32(vp_w),max(1,f32(vp_h)-topbar_h())
    if shared.board==0 || world_count==0 {return {0,0,width,height}}
    b:=canvas.bezel(world_io[:world_count],world_layout,width,height,win_title_h())
    return {b.x,b.y,b.z,b.w}
}

frame_graph :: proc(x,y,w,h,margin,max_zoom:f32) {
    a:=canvas_area()
    cam_zoom=clamp(min(max(1,a.w-margin)/w,max(1,a.h-margin)/h),MIN_CANVAS_ZOOM,max_zoom)
    cam_x=x+w*0.5-(a.x+a.w*0.5)/cam_zoom
    cam_y=y+h*0.5-(a.y+a.h*0.5)/cam_zoom
    dirty=true
}

fit_canvas_camera :: proc() {
    left,top,right,bottom:=canvas_bounds()
    dirty = true
    if left > right { cam_x, cam_y, cam_zoom = 0,0,1; return }
    frame_graph(left,top,max(200,right-left),max(160,bottom-top),48,1.15)
}

free_note :: proc() -> int {
    for &note,i in notes {
        if !note.used && (shared.board==0 || !shared.previous[i].used) { return i }
    }
    i:=len(notes)
    n:=max(4,2*i)
    if shared.board!=0 && !extend(&shared.previous,n) { return -1 }
    if !extend(&notes,n) { return -1 }
    return i
}

add_note :: proc(wx,wy: f32, txt: string, accent: u32, edit: bool) {
    i:=free_note()
    if i<0 { return }
    note:=&notes[i]
    note^={used=true, wx=wx, wy=wy, ww=260, wh=112, accent_idx=accent}
    if shared.board!=0 {
        note.creator,note.serial=shared.seat,shared.next_note
        shared.next_note+=1
    }
    note.len = u32(copy(note.text[:MAX_NOTE_TEXT-1],txt))
    if edit { edit_note_idx = i }
    dirty = true
}

layout_card :: proc(w: ^Window, b: Rect, title, border: f32, minimum: f32 = 48) {
    w.card_x, w.card_y, w.card_w, w.card_h = b.x,b.y,b.w,b.h
    w.sx, w.sy = b.x+border,b.y+title
    w.sw, w.sh = max(minimum,b.w-border*2), max(minimum,b.h-title-border)
    w.visible = true
}

// If the split would overlap its neighbour, use one row or column.
// Below that size the task bar still switches between open programs.
Tile_Layout :: enum { Split, Row, Column, Focus }
tile_layout :: proc(count: int, width, height: f32) -> Tile_Layout {
    gap := tile_gap()
    if count <= 1 { return .Split }
    cols := max(2,(count+1)/2)
    rows := count > 2 ? 2 : 1
    min_w := f32(cols)*80+f32(cols+1)*gap
    min_h := f32(rows)*80+f32(rows+1)*gap
    if width >= min_w && height >= min_h { return .Split }
    line := f32(count)*80+f32(count+1)*gap
    if width >= line { return .Row }
    if height >= line { return .Column }
    return .Focus
}

split_at :: proc(span, ratio: f32) -> f32 {
    return clamp(span*ratio,80,span-80)
}

tile_rect :: proc(i,count: int, width,height: f32) -> Rect {
    gap := tile_gap()
    b := Rect{gap,topbar_h()+gap,width-2*gap,height-2*gap}
    switch tile_layout(count,width,height) {
    case .Row:
        b.w = (width-gap*f32(count+1))/f32(count)
        b.x += f32(i)*(b.w+gap)
        return b
    case .Column:
        b.h = (height-gap*f32(count+1))/f32(count)
        b.y += f32(i)*(b.h+gap)
        return b
    case .Focus: return b
    case .Split:
    }
    if count > 4 {
        cols := (count+1)/2
        b.w = (width-gap*f32(cols+1))/f32(cols)
        b.h = (height-3*gap)*0.5
        b.x += f32(i%cols)*(b.w+gap)
        b.y += f32(i/cols)*(b.h+gap)
    } else if count > 1 {
        // For three panes the first spans the full left column.
        available := width-3*gap
        left := split_at(available,split_x)
        if i == 0 || (count == 4 && i == 2) { b.w = left }
        else { b.x = 2*gap+left; b.w = available-left }
        if count == 4 || (count == 3 && i != 0) {
            usable := height-3*gap
            top := split_at(usable,split_y)
            if i < 2 { b.h = top }
            else { b.y = topbar_h()+2*gap+top; b.h = usable-top }
        }
    }
    return b
}

compute_window_rects :: proc() {
    top := topbar_h()
    width, height := f32(vp_w), max(1,f32(vp_h)-top)
    title, border := win_title_h(), win_border()
    for &w in wins { w.visible = false }
    if solo_active && focused_port < u32(len(wins)) && wins[focused_port].used {
        t := active_theme()
        if t.flags & 2 != 0 { title = 0 }
        layout_card(&wins[focused_port],{0,top,width,height},title,f32(t.border_idle_px),1)
        return
    }
    if view == VIEW_TILES {
        active := active_ports
        count := 0
        for p in tile_order {
            if wins[p].used { active[count] = p; count += 1 }
        }
        only_focus := tile_layout(count,width,height) == .Focus
        for p,i in active[:count] {
            if only_focus && p != focused_port { continue }
            layout_card(&wins[p],tile_rect(i,count,width,height),title,border,1)
        }
        return
    }
    if view==VIEW_CANVAS && shared.board!=0 {canvas.bezel(world_io[:world_count],world_layout,width,height,title)}
    for &w in wins {
        if !w.used { continue }
        if view == VIEW_CANVAS && project_hidden(w.port) { w.visible=false; continue }
        if view == VIEW_DESK {
            b := Rect{w.fx,max(top,w.fy),max(WIN_MIN_W,w.fw),max(WIN_MIN_H,w.fh)}
            layout_card(&w,b,title,border)
        } else {
            if i:=world_terminal(w.port); i>=0 {
                b:=world_layout[i].box
                layout_card(&w,{b[0],top+b[1],b[2],b[3]},title,border,1)
                continue
            }
            pos:=display_pane(w.port,{w.cx,w.cy})
            b := Rect{(pos.x-cam_x)*cam_zoom,top+(pos.y-cam_y)*cam_zoom,w.cw*cam_zoom,w.ch*cam_zoom}
            layout_card(&w,b,title*clamp(cam_zoom,0.75,1.25),border,32)
            w.visible = b.x+b.w > 0 && b.x < width && b.y+b.h > top && b.y < f32(vp_h)
        }
    }
}
