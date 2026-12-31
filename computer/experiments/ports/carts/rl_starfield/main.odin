// Adapted from raylib/examples/shapes/shapes_starfield_effect.c.
package starfield

import rl "vendor:raylib"

stars: [420]rl.Vector3
speed: f32
lines: bool
background: rl.Color

random_star :: proc "contextless" (w, h: i32) -> rl.Vector3 {
    x := rl.GetRandomValue(-w/2, w/2)
    y := rl.GetRandomValue(-h/2, h/2)
    return {f32(x), f32(y), 1}
}

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [shapes] - starfield effect")
    rl.SetRandomSeed(0x46425354)
    background = rl.ColorLerp(rl.DARKBLUE, rl.BLACK, 0.69)
    speed, lines = 10.0/9.0, true
    for &star in stars {
        star = random_star(480, 320)
        star.z = f32(rl.GetRandomValue(1, 100)) / 100
    }
}

@(export)
raylib_app_tick :: proc "c" () {
    w, h := rl.GetScreenWidth(), rl.GetScreenHeight()
    size := rl.Vector2{f32(w), f32(h)}
    center := size * 0.5
    wheel := rl.GetMouseWheelMove()
    if abs(wheel) >= 1 { speed = clamp(speed + 2*wheel/9, 0.1, 2) }
    if rl.IsKeyPressed(.SPACE) { lines = !lines }
    step := rl.GetFrameTime() * speed

    rl.BeginDrawing()
    rl.ClearBackground(background)
    for &star in stars {
        star.z -= step
        p := center + star.xy / star.z
        if star.z <= 0.01 || p.x < 0 || p.y < 0 || p.x > size.x || p.y > size.y {
            star = random_star(w, h)
            p = center + star.xy
        }
        if lines {
            prev := min(star.z + 1.0/32, 1)
            if prev - star.z > 1e-3 {
                rl.DrawLineV(center + star.xy / prev, p, rl.RAYWHITE)
            }
        } else {
            rl.DrawCircleV(p, star.z + 4*(1-star.z), rl.RAYWHITE)
        }
    }

    // Wheel speed is a single digit from 0 to 9.
    PREFIX :: "[WHEEL] Speed: "
    label: [len(PREFIX)+2]u8
    copy(label[:], PREFIX)
    label[len(PREFIX)] = '0' + u8(9*speed/2 + 0.5)
    rl.DrawText(cstring(&label[0]), 10, 10, 10, rl.RAYWHITE)
    mode: cstring = lines ? "[SPACE] Mode: Lines" : "[SPACE] Mode: Circles"
    rl.DrawText(mode, 10, 24, 10, rl.RAYWHITE)
    rl.EndDrawing()
}
