// Adapted from raylib/examples/core/core_input_keys.c.
package keys

import rl "vendor:raylib"

position: rl.Vector2
RADIUS :: 36

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [core] - input keys")
    position = {240, 160}
}

@(export)
raylib_app_tick :: proc "c" () {
    if rl.IsKeyDown(.RIGHT) || rl.IsKeyDown(.D) { position.x += 2.5 }
    if rl.IsKeyDown(.LEFT)  || rl.IsKeyDown(.A) { position.x -= 2.5 }
    if rl.IsKeyDown(.UP)    || rl.IsKeyDown(.W) { position.y -= 2.5 }
    if rl.IsKeyDown(.DOWN)  || rl.IsKeyDown(.S) { position.y += 2.5 }

    position.x = min(max(position.x, RADIUS), f32(rl.GetScreenWidth()) - RADIUS)
    position.y = min(max(position.y, RADIUS), f32(rl.GetScreenHeight()) - RADIUS)

    rl.BeginDrawing()
    rl.ClearBackground(rl.RAYWHITE)
    rl.DrawText("Move the ball with arrow keys or WASD", 12, 12, 10, rl.DARKGRAY)
    rl.DrawCircleV(position, RADIUS, rl.MAROON)
    rl.EndDrawing()
}
