// The cartridge chooses the eye, response and shadow grid. A host sees
// the resulting camera, controls and optional GPU work in submission order.
package simulation

import layout "engine:layout"

import cfg "direct:cart/config"

import "core:math"
import "core:math/linalg"
import "computer:draw"

Grade :: layout.Grade
Sky :: layout.Sky
grade_override := i32(-1)
import "engine:archive"

GRADE_IMAGE :: 1+u32(archive.Resource.Grade)

active_grade :: proc() -> u32 {
    if board_io.grade >= 0 { return u32(board_io.grade) }
    return grade_override < 0 ? room_grade : u32(grade_override)
}

sky_colour :: proc() -> u32 {
    return board_io.sky == 0 ? sky_radiance : cfg.skies[board_io.sky-1].sun
}

room_light :: proc() -> ^[14]f32 {
    if in_document() { return &preview.optics }
    return &cfg.room_optics[room]
}

sky_direction :: proc() -> ^Vec {
    if board_io.sky != 0 { return &cfg.skies[board_io.sky-1].direction }
    return cast(^Vec)&room_light()[11]
}

SSIL :: 0
SSAO :: 1
GLOW :: 2

Lens :: struct {
    fov, sensitivity, adapt: f32,
    response: [6]f32,
    effects: [3]bool,
    shadows, zooming, msaa: bool,
    zoom: f32,
}

lens := Lens{
    fov=95, sensitivity=0.0023, adapt=1,
    response={0.65, 2.5, 0.85, 38, 2, 5},
    effects={true,true,true}, shadows=true, msaa=true,
}

Exposure :: struct {
    sampling: bool,
    epoch, sample: u32,
}

exposure := Exposure{epoch=1}
projection_edge: u32

camera_init :: proc (edge, live_bytes: u32) {
    // Leave three quarters of the offer for colour, panes and live edits.
    session.zoom_target = hooks.zoom
    projection_edge = 2048
    for projection_edge > edge || projection_edge*projection_edge > live_bytes/16 {
        projection_edge /= 2
    }
}

view_angle :: proc() -> f32 { return lens.zoom > 0 ? lens.zoom : lens.fov }

update_zoom :: proc(elapsed: u32) {
    if !lens.zooming && lens.zoom == 0 { return }
    target := lens.zooming ? session.zoom_target : lens.fov
    current := view_angle()
    lens.zoom = current+(target-current)*clamp(f32(elapsed)/300*16, 0, 1)
    if abs(lens.zoom-target) < 0.05 { lens.zoom = lens.zooming ? target : 0 }
}

look_gain :: proc() -> f32 {
    if !lens.zooming { return lens.sensitivity }
    a, b := view_angle()*PI/360, lens.fov*PI/360
    ratio := (sine(a)*sine(b+HALF_PI))/(sine(a+HALF_PI)*sine(b))
    return lens.sensitivity*clamp(ratio, 0.08, 1)
}

focal :: proc() -> f32 {
    a := view_angle()*PI/360
    return session.height*0.5*sine(a+HALF_PI)/sine(a)
}

player_eye :: proc() -> Vec {
    h := player.duck ? cfg.MOVE_EYE*(cfg.MOVE_DUCK/cfg.MOVE_STAND) : cfg.MOVE_EYE
    return player.p+Vec{0,h,0}
}

player_gaze :: proc() -> Vec {
    return Vec{0,sine(session.pitch),0}+facing(session.heading)*sine(session.pitch+HALF_PI)
}

sees_panel :: proc() -> bool {
    s := &session
    if s.display==0 || s.panel_w <= 0 { return false }
    ray, eye := player_gaze(), player_eye()
    if ray.z >= -0.01 { return false }
    t := (s.panel.z-eye.z)/ray.z
    if t < 0 || t > 6 { return false }
    p := eye+ray*t-s.panel
    return abs(p.x) <= s.panel_w/2 && abs(p.y) <= s.panel_h/2
}

camera_pose :: proc(v: ^Room_View) -> (cam: draw.Camera, fraction: f32) {
    s := &session
    cam = {pos=player_eye(), yaw=s.heading, pitch=s.pitch, fov_deg=view_angle(), near_z=0.065, far_z=1800}
    predict_camera(&cam)
    if ride_camera != nil { ride_camera(&cam) }
    if board_io.focused && board_io.inspecting && board_io.controller >= 0 {
        a := actor_at(v.actors[board_io.controller])
        cam.pos = panel_eye(a, s.width, s.height)
        cam.yaw, cam.pitch, cam.fov_deg = a.rate, 0, 60
    }
    if s.using_screen && s.width > 0 && s.height > 0 {
        fraction = 0.95*min(1, (s.panel_w/s.panel_h)*s.height/s.width)
        cam.pos = s.panel
        cam.pos.z += s.panel_w*s.height/(2*0.57735027*s.width*fraction)
        cam.yaw, cam.pitch, cam.fov_deg = 0, 0, 60
        if workspace.focus!=0 {
            for ref in v.actors {
                a:=actor_at(ref)
                if a.id==workspace.focus {face_camera(&cam,image_face(a),cam.pos.z-s.panel.z);break}
            }
        }
    }
    if s.editing {
        if in_document() { studio_view(&cam.pos, &cam.yaw, &cam.pitch) }
        else { edit_view(&cam.pos, &cam.yaw, &cam.pitch) }
    }
    return
}

// A forced map setting wins. Otherwise the board can override the map
// until a console write clears that override.
effect_on :: proc(i: u32) -> bool {
    value := room_light()[8+i]
    if abs(value) == 2 { return value > 0 }
    if board_io.effects[i] >= 0 { return board_io.effects[i] != 0 }
    return value < 0 ? lens.effects[i] : value > 0
}

// Track the eye in a 64 m square. Stepping by 16 texels preserves the
// sample grid while allowing small movements to reuse the same pass.
shadow_grid :: proc(p: ^draw.Projection, edge, revision: u32, axis, eye: Vec) -> bool {
    if edge < 256 || dot(axis,axis) < 0.5 { return false }
    right := Vec{}+normal(linalg.cross(Vec{0,1,0}, axis))
    rows := [3]Vec{right, linalg.cross(axis,right), axis}
    p^ = {edge=edge, layers=CAST_LAYER, revision=revision}
    for row, i in rows {
        step: f32 = i == 2 ? 8 : (64/f32(edge))*16
        centre := math.floor(dot(row,eye)/step+0.5)*step
        scale: f32 = i == 2 ? -1.0/512 : 1.0/32
        for x, k in row { p.transform[4*k+i] = x*scale }
        p.transform[12+i] = (i == 2 ? 0.5 : 0)-centre*scale
    }
    p.transform[15] = 1
    return true
}

// Advance metering at 15 Hz even when presentations are skipped. Each
// return from screen focus starts a fresh history on the same clock.
meter :: proc(state: ^Exposure, clock: u32, active: bool) {
    if active && !state.sampling {
        state.epoch += 1
        if state.epoch == 0 { state.epoch = 1 }
        state.sample = clock
    }
    if active && clock-state.sample >= 20 { state.sample = clock }
    state.sampling = active
}

submit_view :: proc(r: draw.Ring, cam: ^draw.Camera, fraction: f32) -> bool {
    s := &session
    if draw.camera(r,cam) != .None ||
       draw.ui(r,.Relative_Pointer,f32(int(bool(s.looking) || picker.id!=0))) != .None ||
       draw.ui(r,.Display_Focus,fraction) != .None { return false }
    if s.using_screen {
        exposure.sampling = false
        return true
    }
    sky := room_light()
    active := sky[1] != 0 && lens.adapt != 0 && s.width >= 16 && s.height >= 16
    meter(&exposure, view_clock, active)
    work := draw.View_Work{meter=active, epoch=exposure.epoch, sample=exposure.sample, clock=view_clock}
    args := &work.response
    args[0] = sky[0]
    for v, i in lens.response { args[1+i] = sky[2+i] >= 0 ? sky[2+i] : v }
    args[1] = active ? max(0.1,args[1]) : 0
    args[2] = max(args[1],args[2])
    args[4] = clamp(args[4],5,95)
    args[5] = clamp(args[5],0.2,50)
    args[6] = clamp(args[6],0.5,45)
    args[7] = 1.0/300
    grid: draw.Projection
    if lens.shadows && shadow_grid(&grid,projection_edge,s.revision+moving_revision,sky_direction()^,cam.pos) {
        work.projection = &grid
    }
    ao, bounce, glow := effect_on(SSAO), effect_on(SSIL), effect_on(GLOW)
    depth: [8]f32
    if (lightmap_mode == 0 || lightmap_mode == 2) && (ao || bounce || glow) {
        a := cam.fov_deg*PI/360
        depth = {cam.near_z, cam.far_z, sine(a)/sine(a+HALF_PI),
                 ao ? 1.35 : 0, bounce ? 4.5 : 0, glow ? 0.26 : 0, 0.08, 0.92}
        work.depth = &depth
    }
    if active_grade() != 0 { work.grade = GRADE_IMAGE }
    return draw.view_work(r,&work) == .None
}

// Local display input lives outside the replay journal. Only the camera
// borrows this pose. Collision, possession and FBS1 use the committed body.
Forecast :: struct {
    dx,dy:i32,
    held,changed,units,behind:u32,
}
forecast: Forecast

predict_camera :: proc(cam:^draw.Camera) {
    if picker.id!=0 || !replication.journal || (hooks.frozen() && !session.spectating) || board_io.focused || session.using_screen || session.editing ||
       (mounted!=nil && mounted(work_seat)) { return }
    if forecast.units==0 && forecast.dx==0 && forecast.dy==0 { return }
    gain:=look_gain()
    cam.yaw=wrap(cam.yaw-f32(forecast.dx)*gain)
    cam.pitch=clamp(cam.pitch-f32(forecast.dy)*gain,-1.5,1.5)
    if forecast.units==0 { return }
    keys:=session.keys
    controls:=[7]int{26,22,4,7,44,6,224}
    for key,i in controls {
        if forecast.changed & (1<<uint(i))!=0 { keys[key]=u8((forecast.held>>uint(i))&1) }
    }
    world:=frame_world()
    body:=player
    cmd:=movement_input(&keys,cam.yaw,cam.pitch)
    cmd.fly=session.noclip || session.spectating || session.sky_only
    // Interpolate the fractional 100 Hz movement step at display time.
    for units:=min(forecast.units,3+substep);units>0; {
        before:=body.p
        movement_step(&body,cmd,&world.scene)
        advance:=min(units,3)
        cam.pos+=(body.p-before)*(f32(advance)/3)
        units-=advance
    }
}
