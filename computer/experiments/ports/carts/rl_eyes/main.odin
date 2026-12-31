// Adapted from raylib/examples/shapes/shapes_following_eyes.c.
package eyes

import rl "vendor:raylib"

foreign import math "fb_math.o"
@(default_calling_convention="c")
foreign math {
    atan2f :: proc(y, x: f32) -> f32 ---
    sinf :: proc(x: f32) -> f32 ---
    cosf :: proc(x: f32) -> f32 ---
}

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [shapes] - following eyes")
}

eye :: proc "contextless" (center, mouse: rl.Vector2, scale: f32, color: rl.Color) {
    radius, iris := 72*scale, 22*scale
    target := mouse
    if !rl.CheckCollisionPointCircle(mouse, center, radius-iris) {
        delta := mouse - center
        angle := atan2f(delta.y, delta.x)
        target = center + (radius-iris)*rl.Vector2{cosf(angle), sinf(angle)}
    }
    rl.DrawCircleV(center, radius, rl.LIGHTGRAY)
    rl.DrawCircleV(target, iris, color)
    rl.DrawCircleV(target, 9, rl.BLACK)
}

@(export)
raylib_app_tick :: proc "c" () {
    mid := rl.Vector2{f32(rl.GetScreenWidth()), f32(rl.GetScreenHeight())} * 0.5
    scale := min(mid.x/240, mid.y/160)
    offset := rl.Vector2{90*scale, 0}
    mouse := rl.GetMousePosition()
    rl.BeginDrawing()
    rl.ClearBackground(rl.RAYWHITE)
    eye(mid-offset, mouse, scale, rl.BROWN)
    eye(mid+offset, mouse, scale, rl.DARKGREEN)
    rl.EndDrawing()
}
