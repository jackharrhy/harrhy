package simulation

import "computer:draw"
import fe "computer:posix"
import "engine:mapdata"

// Bound once by the cart entry point. Each guest owns its own runtime.
Hooks :: struct {
    modes: []cstring,
    zoom: f32,
    options: proc(options: mapdata.Options) -> bool,
    upload: proc(h: fe.Host, r: draw.Ring) -> bool,
    room: proc(fresh: bool) -> bool,
    reset: proc(portal: bool),
    respawn: proc(),
    frozen: proc() -> bool,
    cancel: proc(),
    status: proc(msg: ^Label),
    platform_blocked: proc(gate: ^Actor) -> bool,
    platform_move: proc(car: ^Actor,dy: f32),
    interaction: proc(a: ^Actor, event: Entity_Event, traveller: ^Body),
    verb: proc(i: u32) -> cstring,
    command: proc(i: u32, args: []cstring) -> bool,
    input: proc(key, pressed, released: u32),
    step: proc(w: ^Actor_World, before: ^Body),
    mix: proc(dst: [][2]f32),
    draw: proc(r: draw.Ring, cam: ^draw.Camera, overlay: bool) -> bool,
}

hooks: Hooks
