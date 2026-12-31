// Adapted from raylib/examples/shapes/shapes_bouncing_ball.c.
package ball

import rl "vendor:raylib"
import fe "footbag:posix"
import state "footbag:checkpoint"
import le "core:encoding/endian"

RADIUS :: 16
HOME :: rl.Vector2{480, 320}
position, speed, viewport: rl.Vector2
gravity, paused: bool
blink: u32

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [shapes] - bouncing ball")
    viewport = HOME
    position = HOME / 2
    speed = {3.5, 2.8}
    gravity, paused, blink = true, false, 0
}

remap :: proc "contextless" (x, from, to: f32) -> f32 {
    if from <= 2*RADIUS { return to/2 }
    return RADIUS + (x-RADIUS)*(to-2*RADIUS)/(from-2*RADIUS)
}

@(export)
raylib_app_tick :: proc "c" () {
    w, h := rl.GetScreenWidth(), rl.GetScreenHeight()
    size := rl.Vector2{f32(w), f32(h)}
    if size != viewport {
        if viewport.x > 32 && viewport.y > 32 {
            for &p, i in position { p = remap(p, viewport[i], size[i]) }
        }
        viewport = size
    }

    if rl.IsKeyPressed(.G) { gravity = !gravity }
    if rl.IsKeyPressed(.SPACE) { paused = !paused }
    if paused {
        blink = (blink + 1) % 60
    } else {
        position += speed
        if gravity { speed.y += 0.16 }
        bounce := rl.Vector2{1, 0.95}
        for &p, i in position {
            if p >= size[i] - RADIUS {
                p = size[i] - RADIUS
                speed[i] = -abs(speed[i]) * bounce[i]
            } else if p <= RADIUS {
                p = RADIUS
                speed[i] = abs(speed[i]) * bounce[i]
            }
        }
    }

    rl.BeginDrawing()
    rl.ClearBackground(rl.RAYWHITE)
    rl.DrawCircleV(position, RADIUS, rl.MAROON)
    rl.DrawText("PRESS SPACE TO PAUSE BALL MOVEMENT", 10, h-18, 10, rl.GRAY)
    if gravity {
        rl.DrawText("GRAVITY: ON (Press G to disable)", 10, h-32, 10, rl.DARKGREEN)
    } else {
        rl.DrawText("GRAVITY: OFF (Press G to enable)", 10, h-32, 10, rl.RED)
    }
    if paused && blink >= 30 {
        rl.DrawText("PAUSED", (w-rl.MeasureText("PAUSED", 20))/2, h/2-10, 20, rl.GRAY)
    }
    rl.EndDrawing()
}

// Remap only on a real resize. A round trip through HOME loses position bits.
FIELDS :: [?]state.Field{{1, .F32, 2, 0}, {2, .F32, 2, 8}, {3, .U32, 5, 16}, {4, .U32, 2, 36}}
Payload :: [44]u8

@(export)
fe_cart_checkpoint :: proc "c" (out: [^]u8, cap: u32) -> i32 {
    fields := FIELDS
    p: Payload
    for x, i in position {
        le.put_f32(p[4*i:], .Little, x)
        le.put_u32(p[36+4*i:], .Little, u32(viewport[i]))
        le.put_f32(p[8+4*i:], .Little, speed[i])
    }
    le.put_u32(p[16:], .Little, u32(gravity))
    le.put_u32(p[20:], .Little, u32(paused))
    le.put_u32(p[24:], .Little, blink)
    le.put_u64(p[28:], .Little, state.clock())
    return state.save(out, cap, fields[:], p[:])
}

@(export)
raylib_app_resume :: proc "c" (host: fe.Host) -> i32 {
    fields := FIELDS
    bounds: rl.Vector2
    p: Payload
    n := state.load(host, &fields, &p)
    if n <= 0 { return n }
    pos, vel: rl.Vector2
    for i in 0..<2 {
        pos[i], _ = le.get_f32(p[4*i:], .Little)
        vel[i], _ = le.get_f32(p[8+4*i:], .Little)
        extent, _ := le.get_u32(p[36+4*i:], .Little)
        if extent == 0 || extent > u32(max(i32)) { return state.INVALID }
        bounds[i] = f32(extent)
        lo, hi := min(RADIUS, bounds[i]-RADIUS), max(RADIUS, bounds[i]-RADIUS)
        if !(pos[i] >= lo && pos[i] <= hi && abs(vel[i]) <= 64) {
            return state.INVALID
        }
    }
    g, _ := le.get_u32(p[16:], .Little)
    pause, _ := le.get_u32(p[20:], .Little)
    frame, _ := le.get_u32(p[24:], .Little)
    time, _ := le.get_u64(p[28:], .Little)
    if g > 1 || pause > 1 || frame >= 60 || time%5 != 0 || state.restore_clock(time) != 0 {
        return state.INVALID
    }
    position, speed, viewport = pos, vel, bounds
    gravity, paused, blink = g == 1, pause == 1, frame
    return 0
}
