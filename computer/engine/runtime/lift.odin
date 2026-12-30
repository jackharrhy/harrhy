// A lift_landing is a sliding brush. Its sill defines the height. A car only
// moves after all its own gates close, using the same pose as its hull.
package simulation

import "engine:archive"

lift_part :: proc(a: ^Actor, part: u32) -> bool {
    return a.kind == .Slide && a.flags == part
}

lift_landing :: proc(gate,car: ^Actor) -> bool {
    return lift_part(gate,archive.LIFT_GATE) && string(gate.name) == string(car.name)
}

on_platform :: proc(car: ^Actor,p: Vec,radius: f32) -> bool {
    if car.high != 0 {
        d := p-(car.hi+car.lo)*0.5
        if d.x*d.x+d.z*d.z > car.high*car.high { return false }
    }
    return abs(p.y-radius-car.hi.y-car.offset.y) < 0.09 &&
           p.x >= car.lo.x && p.x <= car.hi.x && p.z >= car.lo.z && p.z <= car.hi.z
}

lift_hint: Label

// Five bytes to the car computer. The request stays asserted through boot
// until the selector returns it. No motor command is synthesized here.
lift_sensors :: proc(actors: []Thing_Id,wires: []Connection) {
    for wire in wires {
        if wire.bit != archive.LIFT_BUS || !wire.plugged { continue }
        car := actor_at(actors[wire.target])
        b := boards[actor_at(actors[wire.source]).port]
        s := &b.bus
        if !b.powered || s.end+7 > len(b.drive) { continue }
        here: u8
        stops: u16
        for ref in actors {
            gate := actor_at(ref)
            if !lift_landing(gate,car) { continue }
            stops |= 1<<u16(gate.low)
            if abs(gate.lo.y-car.hi.y-car.offset.y) < 0.001 { here = u8(gate.low) }
        }
        if s.request == s.selected { s.request = 0 }
        packet := [7]u8{5,0,0x4c,here,s.request,u8(stops),u8(stops>>8)}
        copy(b.drive[s.end:],packet[:])
        s.end += 7
    }
}

pointed_contact :: proc(panel: ^Actor,stops: u16) -> u8 {
    ray := player_gaze()
    denom := dot(ray,panel.axis)
    if denom > -0.001 { return 0 }
    plane := (panel.lo+panel.hi)*0.5+panel.offset+panel.axis*0.111
    delta := player_eye()-plane
    t := -dot(delta,panel.axis)/denom
    if t < 0 || t > 3.5 { return 0 }
    hit := delta+ray*t
    if abs(hit.y+0.23) > 0.17 { return 0 }
    x := hit.x*panel.axis.z-hit.z*panel.axis.x
    for i in u16(1)..=9 {
        if stops & (1<<i) != 0 && abs(x-f32(archive.contact_x(stops,i))) < 0.17 { return u8(i) }
    }
    return 0
}

// Key zero only queries the HUD. Keys and physical contacts go through
// the exact same switch bank, including calls from the other landings.
lift_action :: proc(actors: []Thing_Id,key: u32) -> cstring {
    if session.editing || session.using_screen || session.spectating || board_io.focused { return nil }
    for wire in live_room.wires {
        if wire.bit != archive.LIFT_BUS { continue }
        car,panel := actor_at(actors[wire.target]),actor_at(actors[wire.source])
        b := boards[panel.port]
        riding := on_platform(car,player.p,0)
        stops: u16
        near: ^Actor
        for ref in actors {
            gate := actor_at(ref)
            if !lift_landing(gate,car) { continue }
            stops |= 1<<u16(gate.low)
            mid := (gate.hi+gate.lo)*0.5
            if abs(player.p.y-gate.lo.y) < 1 && length(Vec{player.p.x-mid.x,0,player.p.z-mid.z}) <= 2.55 { near = gate }
        }
        if !riding && near == nil { continue }
        if !wire.plugged || !b.connected || !b.powered {
            if key == 0 { return "Lift   Controller offline" }
            return nil
        }
        if !riding {
            if key == 8 { b.bus.request = u8(near.low); return "Lift" }
            if key == 0 { return near.t >= 1 ? "Lift   Step inside" : "E   Call lift" }
            continue
        }
        hit := pointed_contact(panel,stops)
        if key == 0 {
            lift_hint = {}
            if hit != 0 {
                put(&lift_hint,"E   Select floor ")
                number(&lift_hint,u32(hit))
            } else {
                put(&lift_hint,"Lift   Select floor")
                for i in u32(1)..=9 {
                    if stops & (1<<i) != 0 { put(&lift_hint,"  "); number(&lift_hint,i) }
                }
            }
            return cast(cstring)&lift_hint.bytes[0]
        }
        if key >= 30 && key <= 38 && stops & (1<<(key-29)) != 0 { hit = u8(key-29) }
        else if key != 8 { continue }
        if hit != 0 { b.bus.request = hit; return "Lift" }
    }
    return nil
}

lift_tick :: proc(w: ^Actor_World,rider: ^Body) {
    for wire in w.wires {
        if wire.bit != archive.LIFT_BUS { continue }
        car,panel := actor_at(w.actors[wire.target]),actor_at(w.actors[wire.source])
        panel.offset = car.offset
        b := boards[panel.port]
        if !wire.plugged || !b.connected || !b.powered || b.bus.selected == 0 { continue }
        valid := false
        for ref in w.actors {
            gate := actor_at(ref)
            if lift_landing(gate,car) && u8(gate.low) == b.bus.selected {
                car.destination = clamp(gate.lo.y-car.hi.y,0,car.axis.y)
                valid = true
                break
            }
        }
        if !valid { continue }
        moving := car.offset.y != car.destination
        sealed := true
        for ref in w.actors {
            gate := actor_at(ref)
            if !lift_landing(gate,car) { continue }
            open := !moving && abs(gate.lo.y-car.hi.y-car.offset.y) < 0.001
            if !open && gate.t > 0 {
                open = (rider != nil && overlaps(gate,rider,{})) || hooks.platform_blocked(gate)
            }
            speed := gate.rate/max(0.01,length(gate.axis))
            t := approach(gate.t,open ? 1 : 0,DT*speed)
            if t != gate.t {
                gate.t = t
                pose_actor(w,gate,gate.axis*(t*t*(3-2*t)))
            }
            sealed &&= t == 0
        }
        if !moving || !sealed { continue }
        y := approach(car.offset.y,car.destination,car.rate*DT)
        dy := y-car.offset.y
        if rider != nil && on_platform(car,rider.p,0) && rider.v.y <= 0 { rider.p.y += dy }
        hooks.platform_move(car,dy)
        pose_actor(w,car,{0,y,0})
        panel.offset = car.offset
    }
}
