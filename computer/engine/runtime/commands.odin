// Variables, completion and control commands share the same live settings.
package simulation

import cfg "direct:cart/config"

probe_flat, depth_receiver: f32
grain_table := f32(1)
shadow_filter := f32(4)
hud := f32(1)

variables :: proc() -> [23]Variable {
    return {
        {"r_probe_flat", &probe_flat, 0, 6},
        {"r_depth_receiver", &depth_receiver, 0, 1},
        {"r_grain_table", &grain_table, 0, 2},
        {"r_shadow_filter", &shadow_filter, 0, 4},
        {"r_screenlight", &screen_light, 0, 1},
        {"r_shadowperiod", &shadow_period, 1, 60},
        {"r_visibility", &visibility_mode, 0, 1},
        {"fov", &lens.fov, 40, 130},
        {"sensitivity", &lens.sensitivity, 0.0001, 0.05},
        {"volume_master", &volume, 0, 1.5},
        {"volume_ambient", &bus_gain[.AMBIENT], 0, 1.5},
        {"volume_sfx", &bus_gain[.SFX], 0, 1.5},
        {"volume_music", &bus_gain[.MUSIC], 0, 1.5},
        {"volume_ui", &bus_gain[.UI], 0, 1.5},
        {"cl_drawhud", &hud, 0, 1},
        {"r_simple_env", &simple_env_maps, 0, 1},
        {"r_photoadapt", &lens.adapt, 0, 1},
        {"r_photoadapt_min", &lens.response[0], 0.1, 1000000},
        {"r_photoadapt_max", &lens.response[1], 0, 1000000},
        {"r_photoadapt_rate", &lens.response[2], 0, 1000000},
        {"r_photoadapt_target", &lens.response[3], 5, 95},
        {"r_photoadapt_bright_pct", &lens.response[4], 0.2, 50},
        {"r_photoadapt_min_lum", &lens.response[5], 0.5, 45},
    }
}

set_angles :: proc(yaw, tilt: cstring) -> bool {
    x,y: f32
    if !parse_number(string(yaw),&x) || !parse_number(string(tilt),&y) || abs(x)>360 || abs(y)>85 {
        return false
    }
    session.heading, session.pitch = wrap(x*(PI/180)), y*(PI/180)
    return true
}

list_maps :: proc() {
    msg: Label
    for i in 0..<room_count {
        name := string(room_name(i))
        if msg.n+len(name)>48 { console_log(text(&msg)); msg.n = 0 }
        put(&msg, i == room ? "*" : " ")
        put(&msg, name)
        put(&msg, " ")
    }
    console_log(text(&msg))
}

find_grade :: proc(name: string) -> i32 {
    for grade,i in cfg.grades {
        if grade.name == name { return i32(i) }
    }
    return -1
}

render_option :: proc(args: []cstring) -> bool {
    if len(args)>2 { return false }
    name := string(args[0])
    if name == "lut" || name == "r_lut" {
        if len(args) == 2 {
            i := i32(-1)
            if string(args[1]) != "map" {
                i = find_grade(string(args[1]))
                if i < 0 { return false }
            }
            grade_override, board_io.grade = i, -1
        } else if name == "lut" {
            next := active_grade()+1
            grade_override, board_io.grade = i32(next % len(cfg.grades)), -1
        }
        msg: Label
        put(&msg,"r_lut ")
        put(&msg,cfg.grades[active_grade()].name)
        console_log(text(&msg))
        return true
    }
    i := u32(name == "r_ssil" ? SSIL : name == "r_ssao" ? SSAO : GLOW)
    shadow, msaa := name == "r_shadows", name == "r_msaa"
    if len(args) == 2 {
        value := string(args[1])
        if value != "1" && value != "0" { return false }
        if shadow { lens.shadows = value == "1" }
        else if msaa { lens.msaa = value == "1" }
        else { lens.effects[i], board_io.effects[i] = value == "1", -1 }
    }
    enabled := shadow ? lens.shadows : effect_on(i)
    if msaa { enabled = lens.msaa }
    msg: Label
    put(&msg, name)
    put(&msg, enabled ? " = 1" : " = 0")
    console_log(text(&msg))
    return true
}

pending_document: [32]byte

switch_room :: proc(id: string, mode: cstring = "") -> bool {
    if index := find_room(id); index >= 0 && index < cfg.ROOM_COUNT {
        pending_document = {}
        return request_room(index,mode,"",false)
    }
    if preview == nil || len(id) == 0 || len(id) >= len(pending_document) || unsaved() { return false }
    if !request_room(i32(room),mode,"",false) { return false }
    pending_document = {}
    copy(pending_document[:],id)
    return true
}

lightmap_mode: u32
graphics_debug: bool

engine_command :: proc(args: []cstring) -> bool {
    n := len(args)
    msg: Label
    switch string(args[0]) {
    case "r_shadowview":
        if n!=2 { return false }
        mode:=string(args[1])
        if len(mode)!=1 || mode[0]<'0' || mode[0]>'6' { return false }
        shadow_view=u32(mode[0]-'0')
        drawer.dirty=true
        return true
    case "r_shadowfreeze":
        if n!=2 || (string(args[1])!="0" && string(args[1])!="1") { return false }
        shadow_freeze=string(args[1])=="1"
        return true
    case "r_shadowstats":
        shadow_title(&msg)
        console_log(text(&msg))
        return true
    case "r_debug":
        if n != 2 || (string(args[1])!="0" && string(args[1])!="1") { return false }
        graphics_debug = string(args[1])=="1"
        return true
    case "r_lightmap":
        if n != 2 { return false }
        value := string(args[1])
        if len(value)!=1 || value[0]<'0' || value[0]>'4' { return false }
        lightmap_mode = u32(value[0]-'0')
        return true
    case "r_shadows","r_msaa","r_ssao","r_ssil","r_glow","lut","r_lut":
        return render_option(args)
    case "respawn":
        if n != 1 { return false }
        hooks.respawn()
    case "status":
        if n != 1 { return false }
        put(&msg,cfg.GAME_TITLE)
        put(&msg," / ")
        put(&msg,string(room_name(room)))
        put(&msg,"   tick ")
        number(&msg,session.steps)
        hooks.status(&msg)
        console_log(text(&msg))
        msg.n = 0
        number(&msg,face_count)
        put(&msg," collision faces   fov ")
        decimal(&msg,lens.fov)
        console_log(text(&msg))
    case "goto":
        if n == 1 { list_landmarks(); return true }
        if n != 2 || string(args[1]) == "" { return false }
        m, ok := start_for("landmark",string(args[1]),0)
        if !ok { console_log("Unknown landmark. Type goto for a list."); return true }
        player.p, player.v, player.ground = m.centre, {}, false
        player.p.y = m.floor
        session.heading, session.pitch = m.yaw, 0
    case "map":
        if n == 1 { list_maps(); return true }
        if n > 3 { return false }
        return switch_room(string(args[1]), n == 3 ? args[2] : "")
    case "getpos":
        if n != 1 { return false }
        put(&msg,"setpos")
        for x in player.p { put(&msg," "); decimal(&msg,x) }
        put(&msg," ")
        decimal(&msg,session.heading*(180/PI))
        put(&msg," ")
        decimal(&msg,session.pitch*(180/PI))
        console_log(text(&msg))
    case "noclip":
        if n != 1 { return false }
        player.v = {}
        session.noclip = !session.noclip
        console_log(session.noclip ? "Noclip on" : "Noclip off")
    case "setpos":
        if n != 4 && n != 6 { return false }
        p: Vec
        for &x,i in p { if !parse_number(string(args[i+1]),&x) { return false } }
        if n == 6 && !set_angles(args[4],args[5]) { return false }
        player.p, player.v, player.ground = p, {}, false
    case "angles":
        return n == 3 && set_angles(args[1],args[2])
    case:
        raw := raw_data(args)
        if in_document() ? studio_command(raw,u32(n)) : edit_command(raw,u32(n)) { return true }
        return bool(entity_command(raw,u32(n)))
    }
    return true
}
