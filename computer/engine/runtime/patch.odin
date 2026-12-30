package simulation

import "engine:archive"
import "computer:vector/faceplate"

midi :: proc(b: ^Board,status,note,velocity: u8) -> bool {
    s := &b.bus
    if !b.powered || !b.connected || s.end+5 > len(b.drive) { return false }
    p := b.drive[s.end:][:5]
    p[0],p[1],p[2],p[3],p[4] = 3,0,status,note,velocity
    s.end += 5
    return true
}

release_notes :: proc() {
    for b in boards {
        b.bus.drag = 0
        if b.bus.held_note != 0 {
            midi(b,0xd5,b.bus.held_note,0)
            b.bus.held_note = 0
        }
    }
}

is_moving_control :: proc(a: ^Actor,part: u32) -> bool {
    if a.flags & archive.PANEL_KEYS != 0 {
        return 8 <= part && part < 8+archive.KEY_COUNT ||
               40 <= part && part < 40+archive.KEY_COUNT
    }
    if a.flags & archive.PANEL_SYNTH != 0 { return part >= 1 && part <= faceplate.Keybed }
    if a.flags & archive.PANEL_SUM != 0 { return part > faceplate.MIX_START && part <= len(faceplate.controls) }
    return a.flags & (archive.PANEL_MIXER|archive.PANEL_FX) != 0 && faceplate.Keybed < part && part <= faceplate.MIX_START
}

key_note :: proc(part: u32) -> u8 {
    whites := [7]u8{0,2,4,5,7,9,11}
    k := u8((part-8)%32)
    return 48+12*(k/7)+whites[k%7]+u8(part >= 40)
}

control_offset :: proc(b: ^Board,a: ^Actor,part: u32) -> Vec {
    if a.flags & archive.PANEL_KEYS != 0 {
        if b.bus.held_note == key_note(part) { return {0,-0.019,0} }
        return {}
    }
    i := int(part-1)
    ctrl := faceplate.controls[i]
    t := f32(faceplate.value(i,b.bus.values[i]))/127
    up := Vec{0,1,0}
    if ctrl.travel > 0 { return up*((t-0.5)*f32(ctrl.travel)) }
    angle := (t-0.5)*4.7
    return Vec{a.axis.z,0,-a.axis.x}*(0.049*sine(angle))+up*(0.049*sine(angle+HALF_PI))
}

drag_panel :: proc(dy: f32) -> bool {
    for b in boards {
        if b.bus.drag == 0 { continue }
        i := int(b.bus.drag-1)
        ctrl := faceplate.controls[i]
        b.bus.position = clamp(b.bus.position-dy*0.65,0,127)
        v := u8(b.bus.position+0.5)
        if v != faceplate.value(i,b.bus.values[i]) && (ctrl.status == 0 || midi(b,ctrl.status,ctrl.parameter,v)) {
            b.bus.values[i] = v+1
        }
        return true
    }
    return false
}

// Use the same owner and offset as the renderer. Nearest cap wins.
touch_panel :: proc(slot: i32,b: ^Board,a: ^Actor,eye,ray: Vec) {
    release_notes()
    best, hit := f32(2.9), u32(0)
    for &m in live_room.meshes {
        if m.owner&65535 != u32(slot)+2 { continue }
        part := m.owner>>16
        moving := is_moving_control(a,part)
        if !moving && part != POWER && !(part >= archive.FIRST_BUTTON && part < archive.FIRST_BUTTON+b.bus.count) { continue }
        lo := vec_at(m.packet,12)
        hi := lo
        for j in 1..<word_at(m.packet,4) {
            p := vec_at(m.packet,12+36*j)
            for x,k in p { lo[k],hi[k] = min(lo[k],x),max(hi[k],x) }
        }
        if moving {
            offset := control_offset(b,a,part)
            if part <= faceplate.Keybed || a.flags & archive.PANEL_SUM != 0 { offset = {}; lo -= Vec{0.066,0.066,0.066}; hi += Vec{0.066,0.066,0.066} }
            lo += offset
            hi += offset
        }
        d := trace_bounds(lo-eye,hi-eye,ray,best)
        if d < best { best,hit = d,part }
    }
    if hit == 0 { return }
    if hit == POWER { bus_key(b,19); return }
    if !is_moving_control(a,hit) { bus_key(b,30+hit-archive.FIRST_BUTTON); return }
    if a.flags & archive.PANEL_KEYS != 0 {
        note := key_note(hit)
        if midi(b,0xd5,note,104) { b.bus.held_note = note }
    } else if b.powered {
        b.bus.drag = hit
        b.bus.position = f32(faceplate.value(int(hit-1),b.bus.values[hit-1]))
    }
}

incoming :: proc(w: ^Actor_World,actor: u32) -> ^Connection {
    for &wire in w.wires {
        if wire.target == actor && wire.bit == archive.PACKET_LINK { return &wire }
    }
    return nil
}

patch_lead :: proc(w: ^Actor_World,actor: u32) -> bool {
    wire := incoming(w,actor)
    if wire == nil { return false }
    if wire.plugged && actor_at(w.actors[actor]).flags & archive.PANEL_KEYS != 0 {
        midi(boards[actor_at(w.actors[actor]).port],0xb0,123,0)
    }
    wire.plugged = !wire.plugged
    return true
}

patch_label: Label

patch_hint :: proc(w: ^Actor_World,actor: u32,b: ^Board) -> cstring {
    if studio_device(actor_at(w.actors[actor])) { return rack_hint(w,actor) }
    wire := incoming(w,actor)
    if wire == nil || !b.powered { return bus_hint(b) }
    patch_label = {}
    put(&patch_label,wire.plugged ? "J Unplug    " : "J Patch    ")
    put(&patch_label,string(bus_hint(b)))
    return cast(cstring)&patch_label.bytes[0]
}
