// Adapted from raylib/examples/shapes/shapes_double_pendulum.c.
package pendulum

import rl "vendor:raylib"

foreign import math "fb_math.o"
@(default_calling_convention="c")
foreign math {
    sinf :: proc(x: f32) -> f32 ---
    cosf :: proc(x: f32) -> f32 ---
}

STEPS :: 30
G :: f32(9.81)
M1 :: f32(0.2)
M2 :: f32(0.1)
LENGTH :: f32(1.5)
PIXELS :: 90
PI :: f32(3.141592653589793)

pivot, angle, velocity: rl.Vector2
trail: [240]rl.Vector2
head, count: int

joint :: proc "contextless" (theta: f32) -> rl.Vector2 {
    return PIXELS * rl.Vector2{sinf(theta), cosf(theta)}
}

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [shapes] - double pendulum")
    pivot = {240, 130}
    radians: f32 = PI / 180
    angle = {radians*170, 0}
    velocity = {}
    head, count = 0, 1
    trail[0] = joint(angle.x) + joint(angle.y) + pivot
}

integrate :: proc "contextless" (dt: f32) {
    delta := angle.x - angle.y
    s, c := sinf(delta), cosf(delta)
    sq := velocity * velocity
    mass: f32 = M1 + M2
    denom := LENGTH * (2*M1 + M2 - M2*cosf(2*delta))

    a := -G*(2*M1 + M2)*sinf(angle.x) -
         M2*G*sinf(angle.x - 2*angle.y) -
         2*s*M2*(sq.y*LENGTH + sq.x*LENGTH*c)
    b := 2*s*(sq.x*LENGTH*mass + G*mass*cosf(angle.x) + sq.y*LENGTH*M2*c)
    acceleration := rl.Vector2{a, b} / denom
    angle += velocity*dt + 0.5*acceleration*(dt*dt)
    velocity += acceleration*dt
}

rod :: proc "contextless" (origin: rl.Vector2, theta: f32) {
    degrees: f32 = 180 / PI
    rl.DrawRectanglePro({origin.x, origin.y, PIXELS, 10}, {0, 5}, 90-degrees*theta, rl.RAYWHITE)
}

@(export)
raylib_app_tick :: proc "c" () {
    if rl.IsWindowResized() {
        next := rl.Vector2{f32(rl.GetScreenWidth())/2, f32(rl.GetScreenHeight())/2 - 30}
        for &p in trail { p += next - pivot }
        pivot = next
    }
    dt := rl.GetFrameTime() / STEPS
    for _ in 0..<STEPS { integrate(dt) }

    first := joint(angle.x)
    head = (head + 1) % len(trail)
    trail[head] = first + joint(angle.y) + pivot
    count = min(count + 1, len(trail))

    rl.BeginDrawing()
    rl.ClearBackground(rl.BLACK)
    alpha: f32 = 1
    for i in 1..<count {
        old := (head + len(trail) - i) % len(trail)
        next := (old + 1) % len(trail)
        rl.DrawLineEx(trail[old], trail[next], 3, rl.Fade(rl.RED, alpha))
        alpha *= 0.99
    }
    rl.DrawCircleV(trail[head], 1.5, rl.RED)
    rod(pivot, angle.x)
    rod(pivot + first, angle.y)
    rl.EndDrawing()
}
