package stitch

import "computer:pins"

HIT_RACK :: 86
Preset :: struct {
    route,scene:string,
    plan:Plan,
}
rack_presets:[]Preset
rack:Plan

select_preset :: proc(path:string) -> bool {
    for preset in rack_presets {
        if path==preset.route { rack=preset.plan; return true }
    }
    return false
}
rack_requested:bool
rack_loaded:bool

// Preset only. Each instrument owns a real child window, controls and checkpoint.
read_rack :: proc(scene:string) {
    original:=project
    build_scene(scene)
    rack,project=project,original
    rack_requested,rack_loaded=false,false
    restored_links=nil
}

audio_pane :: proc(p:u32) -> bool {
    return pin_flags(p)&(pins.AUDIO_OUT|pins.AUDIO_SINK)!=0
}

open_rack :: proc() {
    if rack.n==0 { return }
    rack_requested=true
    dirty=true
}

start_rack :: proc() {
    if !rack_requested || catalog_count<catalog_expected || catalog_count==0 { return }
    rack_requested=false
    view,solo_active=VIEW_CANVAS,false
    if rack_loaded {
        any:=false
        for &w in wins {
            if !w.used || !audio_pane(w.port) { continue }
            any=true
            if w.state==STITCH_PORT_DORMANT { wake_dormant_window(w.port) }
        }
        if any || have_restored_layout { return }
    }
    if rack.n==0 {
        boot_spawned,rack_loaded,dirty=true,true,true
        cam_x,cam_y,cam_zoom=0,0,1
        return
    }
    nodes:=rack.nodes[:rack.n]
    if !assign_ports(nodes,rack.ports) { show_pick("","Rack carts unavailable"); return }
    boot_spawned=true
    // Lay out this project above the current one. Reopening preserves the
    // author's camera, unplugged inputs and moved panes.
    origin:=f32(0)
    for w in wins { if w.used { origin=min(origin,w.cy-720) } }
    width,height,top:=f32(0),f32(0),nodes[0].box.y
    for node,i in nodes {
        port:=rack.ports[i]
        if !wins[port].used { spawn_window_at(port,find_catalog_by_id(node.app)) }
        if !wins[port].used { return }
        w:=&wins[port]
        b:=node.box
        w.cx,w.cy,w.cw,w.ch=b.x,origin+b.y,b.w,b.h
        top=min(top,b.y)
        width,height=max(width,b.x+b.w),max(height,b.y+b.h)
    }
    rack_loaded=true
    vw,vh:=f32(vp_w),f32(vp_h)-topbar_h()
    cam_zoom=clamp(min((vw-76)/width,(vh-80)/height),0.30,1.6)
    cam_x,cam_y=(width-vw/cam_zoom)*0.5,origin+(height+top-vh/cam_zoom)*0.5
    focus_window(rack.ports[0])
    restored_links=take(Cable_Record,rack.e)
    for e,i in rack.edges[:rack.e] {
        a,b:=rack.ports[e.from],rack.ports[e.to]
        restored_links[i]=link_record(a,b,u32(e.socket),e.output)
    }
    dirty=true
}
