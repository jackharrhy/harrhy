package stitch

import fe "computer:posix"
import "computer:draw"

init_order :: proc() {
    for i in 0..<len(wins) { z_order[i], tile_order[i] = u32(i), u32(i) }
    focused_port = 0
}

start :: proc(h: fe.Host, scene, finishes:string, presets:[]Preset=nil) -> fe.Error {
    caps, _ = fe.display_caps(h)
    vp_w, vp_h, dpr_x100 = caps.display_width, caps.display_height, 200
    if vp_w == 0 || vp_w > 16384 { vp_w = 1280 }
    if vp_h == 0 || vp_h > 16384 { vp_h = 800 }
    stage_b = caps.granted_authority & STITCH_CAP_SURFACE_ROUTE != 0
    files := caps.granted_authority & fe.CAP_FILES != 0
    if !files { return .Unsupported }
    init_ui(h)
    if !fonts.ready { return .Invalid }
    surface_query={}
    output_panel={}
    terminal={}
    naming={}
    shared={}
    pending_score,entered=0,0
    drop_pending=false
    init_music()
    init_fields()
    read_library(finishes)
    if !read_inputs(h) {return .No_Memory}
    rack_presets=presets
    for &preset in presets { read_rack(preset.scene); preset.plan=rack }
    if len(presets)>0 { rack=presets[0].plan }
    build_scene(scene)
    view, tick_count, picker = VIEW_TILES, 0, NO_WINDOW
    show_wires = {false,false,true}
    hosts = {}
    if !extend(&routes,INITIAL_ROUTES) {return .No_Memory}
    if !reserve_windows(project.n) || !reserve_windows(1) { return fe.Error.Overflow }
    for &w in wins { w={} }
    for &g in restored_geom { g={} }
    catalog_count, catalog_expected, boot_spawned = 0, u32(len(catalog)), false
    init_order()
    solo_active, audio_muted, audio_sent_port = false, false, STITCH_AUDIO_MUTE_ALL
    split_x, split_y = 0.5, 0.5
    initial_route_len, exhibit_notice_len, rio_menu_open = 0, 0, false
    cap_kind, cap_handle, cap_epoch, hover_kind = CAP_NONE, 0, 0, HIT_NONE
    control_count, route_count, held_key_count = 0, 0, 0
    cam_x, cam_y, cam_zoom = 0, 0, 0.85
    notes, edit_note_idx = {}, -1
    wire_count, graph_revision, namespace_size = 0, 0, 0
    plug_from, wire_drag_pin, mouse_x, mouse_y = NO_WINDOW, 0, 0, 0
    have_restored_layout = restore_layout(h)
    restoring_bytes=0
    if !have_restored_layout { restored_links=nil; rack_loaded=false; if score.visible { init_music() } }
    if !stage_b && !have_restored_layout {
        for p in u32(0)..<STAGE_A_COUNT {
            init_pane(p)
            sa_gen[p], sa_created[p], sa_pending_destroy[p] = 1, false, false
            spawn_window_at(p,p)
            wins[p].state = STITCH_PORT_LIVE
        }
        focus_window(0)
    }
    dirty, inited = true, true
    return .None
}

stop :: proc() { inited = false }

active_windows :: proc() -> bool {
    for &w in wins {
        if w.used && !w.paused && (w.state == STITCH_PORT_LIVE || w.state == STITCH_PORT_BOOTING) { return true }
    }
    return false
}

frame :: proc(h: fe.Host, rx: [^]u8, n, mods, dt: u32, r: draw.Ring) -> fe.Error {
    if !inited { return .Invalid }
    tick_count += 1
    // Acknowledgments describe the frame before this input batch. Applying
    // them after a new drag can roll the control back and drop its next edit.
    // The initial mount still waits for the catalog and viewport below.
    sync_host_wires_from_vfs(h)
    attached:=shared.board!=0
    if attached {
        for cursor:=u32(fe.RX_HEADER_BYTES);cursor<n; {
            ev:fe.Event
            stitch_next(rx,n,&cursor,&ev) or_return
            if canvas_refresh(rx[:n],&ev) {
                shared.refresh=true
                read_canvas(h)
                break
            }
        }
    }
    shared.frame_us=dt*1_000_000/300
    for cursor := u32(fe.RX_HEADER_BYTES); cursor < n; {
        ev: fe.Event
        stitch_next(rx,n,&cursor,&ev) or_return
        if attached && canvas_refresh(rx[:n],&ev) { continue }
        process_rx(rx[:n],&ev,mods)
    }
    audio_dt:=dt
    if attached {
        advance_presence(r,shared.frame_us) or_return
        // Input and interpolation can wake Stitch between audio ticks.
        shared.audio_fraction+=min(shared.frame_us,50_000)*300
        audio_dt=min(dt,shared.audio_fraction/1_000_000)
        shared.audio_fraction=min(dt*1_000_000,shared.audio_fraction-audio_dt*1_000_000)
    }
    poll_output(h,dt)
    sync_terminal(h,r) or_return
    // Consume the whole event batch before choosing the initial layout.
    // The catalog and shared document route can arrive in either order.
    if shared.material.edited { publish_material() or_return }
    read_canvas(h)
    if shared.binding { restore_links() }
    start_rack()
    restore_cables()
    if catalog_count>=catalog_expected && !boot_spawned && !have_restored_layout {
        spawn_default_workspace()
    }
    if drop_pending { receive_drop(h) }
    poll_target(h)
    publish_fields()
    deliver_score(r) or_return
    sync_panels(h,r) or_return
    sync_fields(h) or_return
    play_music(h,r,audio_dt) or_return
    publish_canvas(r) or_return
    // Put this frame's edits in the authority stream before the print.
    if shared.board!=0 && score.action==29 {
        eject_music(r) or_return
        score.action=0
    }
    refresh_type(h)
    if animate_cube() { dirty = true }
    if !dirty && !active_windows() && !fonts_pending() && control_count == 0 && route_count == 0 {
        return .None
    }
    if fonts_pending() {
        err := upload_fonts(r)
        if err == .Overflow {
            _, sent := draw.tail(r)
            if sent > 0 { dirty = true; return .None }
        }
        if err != .None { return err }
    }
    if project.opening { link_project() }
    compute_window_rects()
    if stage_b { flush_parent(r) or_return }
    else if use_layers() { sync_stage_a_surfaces(r) or_return }
    draw_desktop(r) or_return
    if shared.tracing { trace_cards(r) or_return }
    dirty = false
    return .None
}
