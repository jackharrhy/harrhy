// Adapted from raylib/examples/shapes/shapes_lines_bezier.c.
package bezier

import rl "vendor:raylib"

points: [2]rl.Vector2
viewport: rl.Vector2
dragging: int

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [shapes] - lines bezier")
    viewport = {480, 320}
    points = {{36, 56}, {444, 284}}
    dragging = -1
}

@(export)
raylib_app_tick :: proc "c" () {
    if rl.IsWindowResized() {
        size := rl.Vector2{f32(rl.GetScreenWidth()), f32(rl.GetScreenHeight())}
        for &p in points { p *= size / viewport }
        viewport = size
    }

    mouse := rl.GetMousePosition()
    down := rl.IsMouseButtonDown(.LEFT)
    if dragging < 0 && down {
        for p, i in points {
            if rl.CheckCollisionPointCircle(mouse, p, 14) {
                dragging = i
                break
            }
        }
    }
    if dragging >= 0 {
        points[dragging] = mouse
        if !down || rl.IsMouseButtonReleased(.LEFT) { dragging = -1 }
    }

    rl.BeginDrawing()
    rl.ClearBackground(rl.RAYWHITE)
    rl.DrawText("MOVE START-END POINTS WITH MOUSE", 14, 14, 10, rl.GRAY)
    rl.DrawLineBezier(points[0], points[1], 4, rl.BLUE)
    for p, i in points {
        hot := rl.CheckCollisionPointCircle(mouse, p, 14)
        rl.DrawCircleV(p, hot ? 12 : 8, i == dragging ? rl.RED : rl.BLUE)
    }
    rl.EndDrawing()
}
