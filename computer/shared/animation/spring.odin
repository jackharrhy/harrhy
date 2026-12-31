package animation

// Scalar port of Daniel Holden's simple_spring_damper_exact (spring.h)
// and fast_negexpf (common.h), Motion-Matching 57b7250. See Holden.LICENSE.
Spring :: struct {
    value, velocity: f32,
}

// Advances by dt seconds. A nonpositive step leaves the spring alone.
// A nonpositive half-life snaps to the goal and clears velocity on the next step.
follow :: proc(s: ^Spring, goal, half_life, dt: f32) {
    if dt <= 0 {return}
    if half_life <= 0 {s^={goal,0};return}
    rate := 1.38629436 / (half_life + 1e-5)
    t := rate * dt
    decay := 1 / (1 + t + 0.48*t*t + 0.235*t*t*t)
    error := s.value - goal
    j := s.velocity + rate*error
    s.value = goal + decay*(error + j*dt)
    s.velocity = decay*(s.velocity - j*t)
}
