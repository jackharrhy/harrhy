// Adapted from raylib/examples/shapes/shapes_colors_palette.c.
package palette

import rl "vendor:raylib"

Swatch :: struct {
    color: rl.Color,
    name:  cstring,
}

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [shapes] - colors palette")
}

@(export)
raylib_app_tick :: proc "c" () {
    swatches := [?]Swatch{
        {rl.DARKGRAY, "DARKGRAY"}, {rl.MAROON, "MAROON"}, {rl.ORANGE, "ORANGE"},
        {rl.DARKGREEN, "DARKGREEN"}, {rl.DARKBLUE, "DARKBLUE"}, {rl.DARKPURPLE, "DARKPURPLE"},
        {rl.DARKBROWN, "DARKBROWN"}, {rl.GRAY, "GRAY"}, {rl.RED, "RED"}, {rl.GOLD, "GOLD"},
        {rl.LIME, "LIME"}, {rl.BLUE, "BLUE"}, {rl.VIOLET, "VIOLET"}, {rl.BROWN, "BROWN"},
        {rl.LIGHTGRAY, "LIGHTGRAY"}, {rl.PINK, "PINK"}, {rl.YELLOW, "YELLOW"},
        {rl.GREEN, "GREEN"}, {rl.SKYBLUE, "SKYBLUE"}, {rl.PURPLE, "PURPLE"}, {rl.BEIGE, "BEIGE"},
    }
    mouse := rl.GetMousePosition()
    show_all := rl.IsKeyDown(.SPACE)
    w, h := rl.GetScreenWidth(), rl.GetScreenHeight()
    sx, sy := f32(w)/480, f32(h)/320

    rl.BeginDrawing()
    rl.ClearBackground(rl.RAYWHITE)
    rl.DrawText("raylib colors palette", 12, 14, 20, rl.BLACK)
    rl.DrawText("hold SPACE to see all colors", w-178, h-18, 10, rl.GRAY)
    for swatch, i in swatches {
        r := rl.Rectangle{f32(11 + i%7*66)*sx, f32(44 + i/7*82)*sy, 62*sx, 74*sy}
        hot := rl.CheckCollisionPointRec(mouse, r)
        rl.DrawRectangleRec(r, rl.Fade(swatch.color, hot ? 0.6 : 1.0))
        if !show_all && !hot { continue }
        tw := rl.MeasureText(swatch.name, 10)
        x := max(i32(r.x)+1, i32(r.x + (r.width-f32(tw))*0.5))
        rl.DrawRectangle(i32(r.x), i32(r.y+r.height-20), i32(r.width), 16, rl.BLACK)
        rl.DrawRectangleLinesEx(r, 4, rl.Fade(rl.BLACK, 0.3))
        rl.DrawText(swatch.name, x, i32(r.y+r.height-17), 10, swatch.color)
    }
    rl.EndDrawing()
}
