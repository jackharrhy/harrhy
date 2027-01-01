// A tick borrows the installed room. Live edits can relocate every table,
// so a game retains an authored ID across ticks and resolves it on use.
package simulation

import cfg "direct:cart/config"

import "engine:archive"

Entity_Kind :: enum u32 {
    Travel = 1, Warp, Pull, Glass, Slide, Lamp, Board, Path, Follow, Current, Workspace,
}
Entity_Event :: enum i32 { Entered, Pulled, Broken, Departing }

// A track borrows the validated path record in the current room bank.
Patch :: struct { patch_source,via,tap: u32 }
Actor :: struct {
    id: u32,
    image_mesh: u32,
    kind: Entity_Kind,
    flags, first, count, port: u32,
    split_from, split_tap: u32, // upstream multiple, zero selects the normalled output
    using primary: Patch,
    returns: [3]Patch,
    visited: bool,
    bay: Vec,
    lifting, lifting_bay: bool,
    next_furniture_slot: int,
    destination: f32,
    lo, hi, axis, offset: Vec,
    rate, low, high, t: f32,
    name, mode, role: cstring,
    track: [^]u8,
    machine: ^Mill_Memory, // stable while the actor table moves
    right: Vec,
    driven, gone, inside, hidden: b32,
}

Connection :: struct {
    source, target, bit: u32,
    name: cstring,
    plugged: b32,
}

Actor_World :: struct {
    scene: Scene,
    actors: []Thing_Id,
    wires: []Connection,
    contacts: ^Contact_Table,
    revision: ^u32,
}

pose_actor :: proc(w: ^Actor_World, a: ^Actor, offset: Vec) {
    w.revision^ += 1
    a.offset = offset
    place_faces(w.scene.faces, w.contacts, a.first, a.count, offset, bool(a.gone))
    refit_contacts(w.scene.faces,a.first,a.count)
}

detach :: proc(w: ^Actor_World, a: ^Actor, event: Entity_Event) {
    a.gone, a.t = true, 1
    pose_actor(w, a, a.offset)
    hooks.interaction(a, event, nil)
}

restore_actors :: proc(w: ^Actor_World, tick: u32, revising: bool) {
    for ref in w.actors {
        a := actor_at(ref)
        if a.kind == .Follow {
            follow(a, &w.scene, w.contacts, tick, nil)
            if a.count > 0 { w.revision^ += 1 }
        } else if revising && !rackable(a) && (a.gone || a.offset != (Vec{})) {
            pose_actor(w, a, a.offset)
        }
    }
}

follow_paths :: proc(w: ^Actor_World, tick: u32, rider: ^Body, moving: ^u32) {
    for ref in w.actors {
        a := actor_at(ref)
        if a.kind != .Follow { continue }
        follow(a, &w.scene, w.contacts, tick, rider)
        if a.count > 0 { w.revision^ += 1 } else { moving^ += 1 }
    }
}

touches :: proc(a: ^Actor, pos, offset: Vec, radius, height: f32) -> bool {
    p := pos-offset
    return p.x+radius > a.lo.x && p.x-radius < a.hi.x &&
           p.z+radius > a.lo.z && p.z-radius < a.hi.z &&
           p.y < a.hi.y && p.y+height > a.lo.y
}

overlaps :: proc(a: ^Actor, player: ^Body, offset: Vec) -> bool {
    return touches(a, player.p, offset, cfg.MOVE_RADIUS, player.duck ? cfg.MOVE_DUCK : cfg.MOVE_STAND)
}

// Boxes are used by gameplay, keycaps and the editor. A parallel ray
// must already lie between the two planes of that axis.
trace_box :: proc(a: ^Actor, origin, ray: Vec, limit: f32) -> f32 {
    local := origin-a.offset
    return trace_bounds(a.lo-local, a.hi-local, ray, limit)
}

trace_bounds :: proc(lo, hi, ray: Vec, limit: f32) -> f32 {
    near, far := f32(0), limit
    for d, i in ray {
        if abs(d) < 0.00001 {
            if lo[i] > 0 || hi[i] < 0 { return limit }
            continue
        }
        x, y := lo[i]/d, hi[i]/d
        near, far = max(near, min(x,y)), min(far, max(x,y))
    }
    return near <= far ? near : limit
}

aim_actor :: proc(w: ^Actor_World, origin, ray: ^Vec) -> i32 {
    best, hit := f32(2.9), i32(-1)
    for ref, i in w.actors {
        a := actor_at(ref)
        if a.gone || (a.kind != .Board && a.kind != .Pull && a.kind != .Glass && a.kind != .Workspace) { continue }
        t := trace_box(a, origin^, ray^, best)
        if a.kind == .Workspace { t,_=image_hit(a,origin^,ray^,best) }
        if a.kind == .Board && boards[a.port].bus.gantry {
            // The bed and the apron are part of the same work station.
            w := &boards[a.port].bus.stock
            r := Vec{f32(w.size.x)*w.basis[0].x,0,f32(w.size.x)*w.basis[0].z}
            depth := w.basis[2]*f32(w.size.y)
            ext := Vec{abs(r.x)+abs(depth.x),0,abs(r.z)+abs(depth.z)}*0.5+Vec{0.13,0.17,0.13}
            t = min(t,trace_bounds(w.origin-ext-origin^,w.origin+ext-origin^,ray^,best))
            bus := &boards[a.port].bus
            for &m in bus.fitted[:bus.seats] {
                // An empty seat remains a target when refitting a removed part.
                center,half := fixture_bounds(bus,&m)
                t = min(t,trace_bounds(center-half-origin^,center+half-origin^,ray^,best))
            }
        }
        if t < best { best, hit = t, i32(i) }
    }
    // Stop just short of the object's own hull.
    wall: Hit
    if hit >= 0 && best > 0.002 && trace(&w.scene, origin^, ray^*(best-0.002), &wall) { return -1 }
    return hit
}

// Evaluate entry before collision response removes the normal velocity.
impact_actors :: proc(w: ^Actor_World, foot, velocity: Vec, radius, height: f32) {
    ahead, behind := foot+velocity*(2*DT), foot-velocity*DT
    for ref in w.actors {
        a := actor_at(ref)
        if a.gone || (a.kind != .Glass && a.kind != .Pull) { continue }
        speed := a.kind == .Glass ? length(velocity) : abs(dot(velocity, a.axis))
        if speed >= a.low && touches(a, ahead, a.offset, radius, height) &&
           !touches(a, behind, a.offset, radius, height) {
            detach(w, a, .Broken)
        }
    }
}

approach :: proc(t, goal, step: f32) -> f32 {
    return t < goal ? min(goal, t+step) : max(goal, t-step)
}

actuate :: proc(w: ^Actor_World, player: ^Body, pulling: i32) {
    actors := w.actors
    for ref in actors {
        a := actor_at(ref)
        a.driven = false
    }
    for wire in w.wires {
        if !wire.plugged || wire.bit >= 32 { continue }
        pins := boards[actor_at(actors[wire.source]).port].lights
        if pins & (1<<wire.bit) != 0 { actor_at(actors[wire.target]).driven = true }
    }
    for ref, i in actors {
        a := actor_at(ref)
        if a.gone { continue }
        if a.kind == .Pull {
            a.driven = i32(i) == pulling
            rate := a.driven ? a.rate : a.high
            t := approach(a.t, a.driven ? 1 : 0, DT*rate)
            if t == a.t { continue }
            a.t = t
            if t >= 1 {
                detach(w, a, .Pulled)
            } else {
                pose_actor(w, a, a.axis*(0.14*t))
            }
        } else if (a.kind == .Slide && a.flags == 0) || a.kind == .Lamp {
            // Sense relative to the closed leaf, independent of its travel.
            if a.kind == .Slide && a.low > 0 {
                height := cfg.MOVE_DUCK if player.duck else cfg.MOVE_STAND
                centre := (a.lo+a.hi)*0.5
                delta := player.p-centre
                distance := delta.x if abs(a.high) == 1 else delta.z
                if a.high == 0 || distance*a.high > 0 {
                    a.driven ||= touches(a, player.p, {}, a.low, height)
                }
            }
            t := approach(a.t, a.driven ? 1 : 0, a.rate*DT)
            if t == a.t { continue }
            if a.kind == .Slide {
                offset := a.axis*(t*t*(3-2*t))
                if t < a.t && overlaps(a, player, offset) { continue }
                pose_actor(w, a, offset)
            }
            a.t = t
        }
    }
}

triggers :: proc(actors: []Thing_Id, player: ^Body, yaw: ^f32, cooldown: ^u32, pending: b32, peer_before: ^Body = nil) {
    if cooldown^ != 0 { cooldown^ -= 1 }
    for ref in actors {
        a := actor_at(ref)
        if a.kind == .Current {
            // Preserve steering across the stream and any faster launch.
            // Duck to drop through it. The ordinary mover resolves contact.
            if !player.duck && touches(a,player.p,{},0,cfg.MOVE_STAND) {
                along := normal(a.axis)
                player.v += along*max(0,dot(a.axis-player.v,along))
                if player.v.y > 0 { player.ground = false }
            }
            continue
        }
        if a.kind != .Travel && a.kind != .Warp { continue }
        // A hosted simulation stays in this room. Each intersecting seat
        // gets its own destination from the authority at publication.
        if a.kind == .Travel && (replication.hosted || peer_before != nil) { continue }
        // Even a suppressed entry consumes its edge until the player leaves.
        inside := overlaps(a, player, a.offset)
        was_inside := bool(a.inside)
        if peer_before == nil {
            a.inside = b32(inside)
        } else {
            // A peer must never consume a different player's crossing.
            was_inside = overlaps(a, peer_before, a.offset)
        }
        if was_inside || !inside || cooldown^ != 0 || pending { continue }
        if a.kind == .Travel {
            if !travel(a) { continue }
        } else {
            hooks.interaction(a, .Departing, player)
            player.p, player.ground = a.axis, false
            if a.flags & 1 != 0 { yaw^ = a.rate }
            if a.flags & 2 == 0 {
                player.v = {}
            } else if length(player.v) < a.low {
                player.v = facing(yaw^)*a.low
            }
        }
        hooks.interaction(a, .Entered, player)
        cooldown^ = 75
    }
}

entity_info :: proc(msg: ^Label, a: ^Actor) {
    names := [?]string{"", "travel", "warp", "pull", "glass", "slide", "lamp", "panel", "path", "follow", "current", "workspace"}
    put(msg, "  ")
    put(msg, names[a.kind])
    switch a.kind {
    case .Board:
        board := boards[a.port]
        put(msg, string(a.name))
        put(msg, "  socket ")
        number(msg,a.port)
        put(msg, board.connected ? "  LEDs " : "  offline ")
        number(msg, board.lights)
    case .Travel:
        put(msg, "  ")
        put(msg, string(a.name))
        put(msg, " ")
        put(msg, string(a.mode))
        put(msg, " ")
        put(msg, string(a.role))
    case .Follow:
        put(msg, a.hidden ? " hidden " : " metres ")
        decimal(msg, a.t)
    case .Pull, .Glass, .Slide, .Lamp:
        put(msg, a.gone ? "  broken " : a.driven ? "  high " : "  low ")
        decimal(msg, a.kind == .Lamp ? a.low+(a.high-a.low)*a.t : a.t)
    case .Warp, .Path, .Current, .Workspace:
    }
}

entity_command :: proc(args: [^]cstring, n: u32) -> b32 {
    if n == 0 { return false }
    v := live_room
    switch string(args[0]) {
    case "power":
        if board_io.controller < 0 || n != 2 { return false }
        state := string(args[1])
        if state != "1" && state != "0" { return false }
        board.powered = state == "1"
        board.lights, board.revision = 0, 0
        release_board()
        console_log(board.powered ? "Panel powered" : "Panel off")
        return true
    case "wire":
        if n != 1 && n != 3 { return false }
        for &wire in v.wires {
            if n == 3 {
                if string(wire.name) != string(args[1]) { continue }
                state := string(args[2])
                if state != "0" && state != "1" { return false }
                if wire.bit == archive.PACKET_LINK {
                    src,dst := actor_at(v.actors[wire.source]),actor_at(v.actors[wire.target])
                    if studio_device(src) && studio_device(dst) {
                        if state == "1" {
                            if !can_patch(v.actors,wire.source+1,wire.target) { return false }
                            unplug(dst)
                            dst.patch_source = wire.source+1
                        } else if dst.patch_source == wire.source+1 { unplug(dst) }
                    }
                }
                wire.plugged = state == "1"
            }
            if wire.bit == archive.PACKET_LINK && studio_device(actor_at(v.actors[wire.target])) {
                wire.plugged = actor_at(v.actors[wire.target]).patch_source == wire.source+1
            }
            msg: Label
            put(&msg, string(wire.name))
            put(&msg, wire.plugged ? " connected" : " unplugged")
            console_log(text(&msg))
            if n == 3 { return true }
        }
        return n == 1
    case "ent":
        if n > 2 { return false }
        for ref in v.actors {
            a := actor_at(ref)
            msg: Label
            number(&msg, a.id)
            if n == 2 && string(args[1]) != text(&msg) { continue }
            entity_info(&msg, a)
            console_log(text(&msg))
            if n == 2 { return true }
        }
        return n == 1
    }
    return false
}
