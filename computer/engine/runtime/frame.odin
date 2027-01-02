// A cartridge owns one clock. Resource uploads may defer
// presentation. The board still gets one event on every committed tick.
package simulation

import cfg "direct:cart/config"
import "computer:draw"
import fe "computer:posix"

// Local fields shared with the room loader.
Session :: struct {
    keys: [256]u8,
    panel: Vec,
    pixel_ratio, texture_edge, panel_h: f32,
    width, height, heading, pitch, zoom_target, panel_w: f32,
    noclip, spectating, looking, using_screen, sky_only, editing: b32,
    display: draw.Image_Input,
    workspace: bool,
    steps, gate_cooldown, path_ticks, revision: u32,
}

session: Session
consume_key: proc(id,key:u32) -> bool
mounted: proc(id:u32) -> bool
ride_camera: proc(cam:^draw.Camera)
// A program may take over the surface between rounds or before the first tick.
Intermission :: struct {
    visible: bool,
    input: proc(e: ^Input_Event) -> bool,
    draw: proc(h: fe.Host, r: draw.Ring) -> fe.Error,
}
intermission: Intermission
// A shared game consumes one ordered input per frame. Publish before
// presentation so even upload-only frames have a simulation result.
Replication :: struct {
    bound, journal, hosted, visitor: bool,
    control: proc(e: ^Input_Event),
    receive: proc(h: fe.Host) -> bool,
    publish: proc(r: draw.Ring) -> bool,
    switch_view: proc(),
    carry_pose: proc(owner: u32) -> (Vec,Vec,f32),
}
replication: Replication
player: Body
prompt: cstring = ""
prompt_storage: Label
max_batch: u32
changed, pending_room: b32
next_room := i32(-1)
room, room_count: u32

foreign import cart "footbag.o"
@(default_calling_convention="c")
foreign cart {
    instances_left :: proc(r: draw.Ring) -> u32 ---
}

finish_overlay: proc(h:fe.Host,r:draw.Ring) -> fe.Error
view_clock, moving_revision: u32
substep: u32

reset_controls :: proc() {
    session.keys = {}
    session.looking, session.using_screen = false, false
    session.pitch, session.gate_cooldown = 0, 0
    lens.zooming, lens.zoom = false, 0
}

fell_from_world :: proc(body: ^Body, home: Vec) -> bool { return body.p.y < home.y-510 }

simulate :: proc(input: Move_Cmd) {
    s := &session
    if s.using_screen || s.editing { return }
    s.steps += 1
    cmd := input
    s.heading, s.pitch = cmd.yaw, cmd.pitch
    cmd.fly = s.sky_only || s.noclip || s.spectating
    if (s.noclip || s.spectating) && !s.looking && !s.sky_only { cmd.flight_speed = 0 }
    w := frame_world()
    rider := s.noclip || s.spectating ? nil : &player
    lift_tick(&w,rider)
    s.path_ticks += 1
    follow_paths(&w,s.path_ticks,rider,&moving_revision)
    board_step(&w,&player,s.keys[8] != 0)
    before := player
    if s.spectating || (!hooks.frozen() && (mounted==nil || !mounted(1))) { movement_step(&player,cmd,&w.scene) }
    if !hooks.frozen() { move_scrap(&w.scene); step_cords(w.actors) }
    if s.sky_only { return }
    hooks.step(&w, &before)
    if !s.spectating && fell_from_world(&player, spawn_point) { hooks.respawn() }
    if !s.spectating && !hooks.frozen() && (mounted==nil || !mounted(1)) {
        triggers(w.actors,&player,&s.heading,&s.gate_cooldown,next_room >= 0)
    }
}

// RX durations are in 300 Hz units. Keep the remainder across frame and
// room boundaries. A paused screen consumes time without queuing movement.
advance :: proc(elapsed: u32) {
    update_zoom(elapsed)
    view_clock += elapsed
    substep += elapsed
    for substep >= 3 {
        simulate(movement_input(&session.keys, session.heading, session.pitch))
        coat_sample()
        substep -= 3
    }
}

// A document can replace its room during this call. No room pointer may
// outlive the current stage.
advance_world :: proc(h: fe.Host, elapsed: u32) -> bool {
    if in_document() {
        committed := document_tick(h,session.editing)
        studio_frame(elapsed)
        if pending_room && committed {
            if !hooks.room(false) { return false }
            pending_room = false
        }
    } else {
        world_flush(h)
    }
    if drawer.startup[0] != 0 && !resume_commands() { return false }
    advance(elapsed)
    return true
}

@(export)
fe_cart_frame :: proc "c" (h: fe.Host, rx: [^]u8, n, elapsed: u32, r: draw.Ring) -> fe.Error {
    context = fe.guest_context()
    if replication.receive != nil && !replication.bound {
        _,err := fe.file_size(h,"mnt/net/input")
        if err != .None && err != .Not_Found { return .Invalid }
        replication.bound = true
        replication.journal = err == .None
    }
    if workspace_rig.inspect!=nil && !replication.journal && workspace.focus!=0 {
        local_control(h)
    }
    sample_board(h)
    if replication.receive != nil && !replication.receive(h) { return .Invalid }
    // Keep local review tools in sync with the session. Only the authority
    // decides whether to accept a write. A new grant requires a fresh join.
    if replication.journal && !replication.visitor {
        if _,err := fe.file_size(h,"mnt/net/visitor"); err == .None {
            replication.visitor = true
            if review.composing { end_note() }
            review.walking,review.pending = false,false
        }
    }
    fe.each_event(rx[:n], route_input) or_return
    submit_note(h)
    if intermission.visible { return intermission.draw(h, r) }
    if !advance_world(h,elapsed) { return .Overflow }
    if replication.publish != nil && !replication.publish(r) { return .Overflow }
    forecast={}
    if replication.journal {
        data: [24]byte
        if read_chunks(h,"mnt/net/forecast",data[:])==len(data) {
            p:=raw_data(data[:])
            forecast={i32(word_at(p)),i32(word_at(p,4)),word_at(p,8),word_at(p,12),min(elapsed,word_at(p,16)),word_at(p,20)}
        }
    }
    // Retain visibility and instance selection until install_world publishes a new room.
    v := &live_room
    status, err := upload_frame(h,r,v,elapsed,len(upload))
    if err != .None { return err }
    if status == .Upload_Only {
        if drive_board(r) != 0 { return .Overflow }
        if !device_audio && audio_camera_valid { return frame_sound(h,r,elapsed,&audio_camera,upload[:]) }
        return .None
    }

    // Uploads prepare device state even when this view is superseded.
    if forecast.behind>0 && !changed && audio_camera_valid {
        if drive_board(r)!=0 { return .Overflow }
        return .None
    }
    if changed { drawer.dirty = true }
    changed = false
    if replication.switch_view != nil { replication.switch_view() }
    defer if replication.switch_view != nil { replication.switch_view() }
    screen := workspace_screen(v.actors)
    if !bind_workspace_rig(screen) {return .Overflow}
    // A live scene can supply current, camera-independent instances even
    // when a focused desktop replaces the entire first-person view.
    previous_group:=group_set.bounds
    group_set.count=0
    group_set.bounds={}
    if workspace_rig.prepare!=nil {
        optics_count=0
        if !workspace_rig.prepare(r,screen) {return .Overflow}
        if previous_group.half!={} && previous_group!=group_set.bounds {shadow_touch(previous_group)}
        if group_set.count!=0 {shadow_touch(group_set.bounds)}
        optics_ready=true
    }
    prior_panel,prior_width,prior_height,prior_focus:=session.panel,session.panel_w,session.panel_h,session.using_screen
    defer { session.panel,session.panel_w,session.panel_h,session.using_screen=prior_panel,prior_width,prior_height,prior_focus }
    if screen!=nil && workspace.focus==screen.id {
        face:=image_face(screen)
        span:=[2]f32{length(face.right),length(face.down)}
        session.panel,session.panel_w,session.panel_h,session.using_screen=screen_center(screen),span.x,span.y,true
    }
    typing := bool(drawer.open) || bool(review.composing) || bool(inspector.open) || bool(board_io.focused) || bool(session.using_screen)
    if draw.ui(r,.Text_Input,f32(int(typing))) != .None { return .Overflow }
    before_view := draw.mark(r)
    prompt_world := frame_world()
    hint := board_prompt(&prompt_world,game_hint)
    if finish_ticks>0 {
        hint = cast(cstring)&finish_label.bytes[0]
        finish_ticks -= 1
    }
    if review.saved>0 { hint="Note saved"; review.saved-=1 }
    else if review.walking && !session.editing {
        hint="N  Note    Shift+E  Return"
        if replication.journal && in_document() { hint="N Note   Arrows move   Shift vertical   Alt resize   Ctrl+S save" }
        else if in_document() { hint="N  Note    Q  Tools    Shift+E  Return" }
    }
    brush_hint: Label
    if brush_tool.mode!=0 {
        put(&brush_hint,coat_tools[brush_tool.mode-1])
        put(&brush_hint,"   ")
        number(&brush_hint,u32(brush_tool.radius*100+0.5))
        put(&brush_hint," cm    Q  Brush settings    Scroll  Size    Esc  Done")
        hint=cast(cstring)&brush_hint.bytes[0]
    }
    if string(prompt) != string(hint) {
        // Dynamic equipment labels reuse scratch text even when the width is unchanged.
        prompt_storage = {}
        put(&prompt_storage,string(hint))
        prompt_storage.bytes[len(prompt_storage.bytes)-1] = 0
        prompt = cast(cstring)&prompt_storage.bytes[0]
        drawer.dirty = true
    }
    cam, fraction := camera_pose(v)
    if !workspace_view(r,screen,&cam,fraction) { return .Overflow }
    ensure_material_fallbacks(r) or_return
    if show_acoustics {
        audio_camera_valid,audio_camera=true,cam
        prepare_acoustics(h,cam.pos,elapsed,cam.yaw)
        if drive_board(r)!=0 || !draw_acoustics(r,&cam) { return .Overflow }
        if drawer.open && !draw_console(r) { return .Overflow }
        if !device_audio { return frame_sound(h,r,elapsed,&cam,upload[:]) }
        return .None
    }
    if session.using_screen && rig_active && !optics_camera_pass(r,v,nil) {return .Overflow}
    if !session.using_screen {
        if !collect_scene_lights(v) { return .No_Memory }
        previous := sun_cache
        if !sun_view(r,v,cam.pos) { return .Overflow }
        // Publish the offscreen pass before the game uploads dynamic
        // meshes. The validator freezes geometry after the first pass.
        if previous != sun_cache {
            for &dirty in v.dirty { dirty = 0 }
            if drive_board(r) != 0 { return .Overflow }
            if device_audio { return .None }
            return frame_sound(h,r,elapsed,&cam,upload[:])
        }
        build_sheet_arrays(r) or_return
        step_radiosity(r, v) or_return
        if !optics_camera_pass(r,v,&cam) { return .Overflow }
        if !render_shadow_atlas(r, v, &cam) { return .Overflow }
        update_irradiance_vol(r, v, cam.pos) or_return
        update_spill(r, v) or_return
        if !update_reflections(r, v, cam.pos) { return .Overflow }
        if !publish_scene_lights(r, &cam, session.width/max(session.height,1)) { return .Overflow }
        prepare_gpu_cull(r, v, &cam, session.width/max(session.height,1)) or_return
    }
    if workspace_rig.prepare==nil {optics_count=0}
    recording := optics_recording && !session.using_screen && workspace_rig.prepare==nil
    optics_recording = false
    if !submit_view(r,&cam,fraction) || !draw_room(r,v,&cam,upload[:]) { return .Overflow }
    pick_camera,pick_aspect=cam,session.width/session.height
    for &dirty in v.dirty { dirty = 0 }
    if drive_board(r) != 0 { return .Overflow }

    overlay := picker.id==0 && !session.editing && !drawer.open && hud != 0
    optics_recording = recording
    if !session.using_screen && group_set.count!=0 && !group_draw(r,0,0,group_set.mesh,cfg.GROUPED_PROGRAM,scene_options({})) {return .Overflow}
    if !session.using_screen && !hooks.draw(r,&cam,overlay) { return .Overflow }
    optics_recording = false
    if workspace_rig.prepare==nil && !optics_save() { return .Overflow }
    if !session.using_screen && !optics_projector_pass(r, v) { return .Overflow }
    if in_document() && (session.editing || picker.id!=0) && !drawer.open && studio_draw(r) != 0 { return .Overflow }
    if (picker.id!=0 || (brush_tool.mode!=0 && !drawer.open && !session.editing)) && finish_overlay!=nil { finish_overlay(h,r) or_return }
    audio_camera_valid = true
    prepare_acoustics(h,cam.pos,elapsed,cam.yaw)
    if !draw_console(r) { return .Overflow }
    audio_camera = cam
    if !device_audio { frame_sound(h,r,elapsed,&cam,upload[:]) or_return }
    transfers := draw.mark(r)
    if screens_dirty() {
        u:=Transfers{host=h,ring=r}
        upload_screens(&u) or_return
    }
    upload_workpieces(r,v) or_return
    draw.promote_transfers(r,before_view,transfers)
    return .None
}

device_audio: bool
audio_camera: draw.Camera
audio_camera_valid: bool

// The host serializes pulls with world edits. Studio sockets advance together,
// retaining the one-block delay on feedback edges. Mills stay on game time.
@(export)
fe_audio_block :: proc "c" (tx: [^]u8, capacity: u32) -> i32 {
    return draw.audio_block(tx,capacity,render_audio_block)
}

render_audio_block :: proc "contextless" (r: draw.Ring) -> fe.Error {
    context = fe.guest_context()
    device_audio = true
    for ref in live_room.actors {
        a := actor_at(ref)
        if studio_device(a) { sample_socket(nil,boards[a.port]) }
    }
    route_packets(nil,live_room.actors,nil,true)
    for ref in live_room.actors {
        a := actor_at(ref)
        if studio_device(a) && drive_socket(r,boards[a.port]) != 0 { return .Overflow }
    }
    return frame_sound(nil,r,5,&audio_camera,upload[:])
}
