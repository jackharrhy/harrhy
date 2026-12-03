//! 1-to-1 Rust port of `@harrhy/schmovement` (GoldSrc / Quake bhop & surf movement).

use crate::collision::HullTrace;
use crate::Vec3;

#[derive(Clone, Copy, Debug)]
pub struct GoldSrcMovementConfig {
    pub gravity: f32,
    pub stop_speed: f32,
    pub max_speed: f32,
    pub accelerate: f32,
    pub air_accelerate: f32,
    pub friction: f32,
    pub edge_friction: f32,
    pub step_size: f32,
    pub auto_bhop: bool,
    pub limit_bunny_speed: bool,
    pub jump_height: f32,
}

impl Default for GoldSrcMovementConfig {
    fn default() -> Self {
        Self {
            gravity: 800.0,
            stop_speed: 100.0,
            max_speed: 320.0,
            accelerate: 10.0,
            air_accelerate: 10.0,
            friction: 4.0,
            edge_friction: 2.0,
            step_size: 18.0,
            auto_bhop: true,
            limit_bunny_speed: false,
            jump_height: 45.0,
        }
    }
}

impl GoldSrcMovementConfig {
    /// High-air-accel surf & bhop preset (classic GoldSrc surf/KZ feel).
    pub fn surf() -> Self {
        Self {
            air_accelerate: 100.0,
            auto_bhop: true,
            limit_bunny_speed: false,
            ..Self::default()
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct GoldSrcMovementState {
    pub origin: Vec3,
    pub velocity: Vec3,
    pub on_ground: bool,
    pub jump_held: bool,
}

impl GoldSrcMovementState {
    pub fn new(origin: Vec3) -> Self {
        Self {
            origin,
            velocity: Vec3::ZERO,
            on_ground: false,
            jump_held: false,
        }
    }

    pub fn horizontal_speed(&self) -> f32 {
        self.velocity.x.hypot(self.velocity.y)
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct GoldSrcMovementInput {
    pub forward: f32,
    pub side: f32,
    pub yaw: f32,
    pub jump: bool,
    pub speed_scale: f32,
}

fn length2d(v: Vec3) -> f32 {
    v.x.hypot(v.y)
}

fn clip_velocity(velocity: Vec3, normal: Vec3) -> Vec3 {
    let backoff = velocity.dot(normal);
    let mut out = Vec3::new(
        velocity.x - normal.x * backoff,
        velocity.y - normal.y * backoff,
        velocity.z - normal.z * backoff,
    );
    if out.x.abs() < 0.1 {
        out.x = 0.0;
    }
    if out.y.abs() < 0.1 {
        out.y = 0.0;
    }
    if out.z.abs() < 0.1 {
        out.z = 0.0;
    }
    // Prevent float rounding or <0.1 snapping from leaving velocity slightly into the plane,
    // which would otherwise cause fly_move to re-hit the same sloped surf plane at fraction 0.
    let adjust = out.dot(normal);
    if adjust < 1e-3 {
        out = out - normal.scale(adjust - 1e-3);
    }
    out
}

fn accelerate(state: &mut GoldSrcMovementState, wish_dir: Vec3, wish_speed: f32, accel: f32, dt: f32) {
    let add_speed = wish_speed - state.velocity.dot(wish_dir);
    if add_speed <= 0.0 {
        return;
    }
    let accel_speed = add_speed.min(accel * dt * wish_speed);
    state.velocity = state.velocity + wish_dir.scale(accel_speed);
}

fn sanitize_finite(v: f32, fallback: f32) -> f32 {
    if v.is_finite() { v } else { fallback }
}

fn wish_velocity(input: GoldSrcMovementInput, max_speed: f32) -> (Vec3, f32) {
    let fwd_amt = sanitize_finite(input.forward, 0.0).clamp(-1.0, 1.0);
    let side_amt = sanitize_finite(input.side, 0.0).clamp(-1.0, 1.0);
    let yaw = sanitize_finite(input.yaw, 0.0);
    let fx = yaw.cos();
    let fy = yaw.sin();
    let rx = yaw.sin();
    let ry = -yaw.cos();
    let mut x = fx * fwd_amt + rx * side_amt;
    let mut y = fy * fwd_amt + ry * side_amt;
    let mag = x.hypot(y);
    if mag == 0.0 {
        return (Vec3::ZERO, 0.0);
    }
    let scale = mag.min(1.0);
    x /= mag;
    y /= mag;
    (Vec3::new(x, y, 0.0), max_speed * scale)
}

fn fly_move<F: Fn(Vec3, Vec3) -> HullTrace>(
    sweep: &F,
    state: &mut GoldSrcMovementState,
    dt: f32,
) {
    let mut time_left = dt;
    let mut original_vel = state.velocity;
    let primal_vel = state.velocity;
    let mut planes = Vec::with_capacity(5);
    let mut moved_fraction = 0.0;

    for _ in 0..4 {
        if state.velocity == Vec3::ZERO {
            break;
        }
        let end = state.origin + state.velocity.scale(time_left);
        let trace = sweep(state.origin, end);
        if trace.all_solid {
            state.velocity = Vec3::ZERO;
            return;
        }
        if trace.fraction > 0.0 {
            state.origin = trace.end_position;
            original_vel = state.velocity;
            planes.clear();
            moved_fraction += trace.fraction;
        }
        if trace.fraction >= 1.0 {
            break;
        }

        time_left -= time_left * trace.fraction;
        if planes.len() >= 5 {
            state.velocity = Vec3::ZERO;
            break;
        }
        planes.push(trace.plane_normal);

        let mut clipped = None;
        for (i, &plane) in planes.iter().enumerate() {
            let cand = clip_velocity(original_vel, plane);
            if planes
                .iter()
                .enumerate()
                .all(|(j, &p)| j == i || cand.dot(p) >= 0.0)
            {
                clipped = Some(cand);
                break;
            }
        }
        let next_vel = match clipped {
            Some(c) => c,
            None => {
                if planes.len() != 2 {
                    state.velocity = Vec3::ZERO;
                    break;
                }
                let crease = planes[0].cross(planes[1]);
                crease.scale(crease.dot(state.velocity))
            }
        };
        state.velocity = next_vel;
        if state.velocity.dot(primal_vel) <= 0.0 {
            state.velocity = Vec3::ZERO;
            break;
        }
    }
    if moved_fraction == 0.0 {
        state.velocity = Vec3::ZERO;
    }
}

fn apply_friction<F: Fn(Vec3, Vec3) -> HullTrace>(
    sweep: &F,
    state: &mut GoldSrcMovementState,
    config: &GoldSrcMovementConfig,
    dt: f32,
) {
    let speed = length2d(state.velocity);
    if speed < 0.1 {
        return;
    }
    let ahead = Vec3::new(
        state.origin.x + (state.velocity.x / speed) * 16.0,
        state.origin.y + (state.velocity.y / speed) * 16.0,
        state.origin.z,
    );
    let below = Vec3::new(ahead.x, ahead.y, ahead.z - 36.0);
    let edge = sweep(ahead, below).fraction == 1.0;
    let friction = config.friction * if edge { config.edge_friction } else { 1.0 };
    let control = speed.max(config.stop_speed);
    let new_speed = (speed - control * friction * dt).max(0.0);
    let scale = new_speed / speed;
    state.velocity.x *= scale;
    state.velocity.y *= scale;
}

fn walk_move<F: Fn(Vec3, Vec3) -> HullTrace>(
    sweep: &F,
    state: &mut GoldSrcMovementState,
    wish_dir: Vec3,
    wish_speed: f32,
    config: &GoldSrcMovementConfig,
    dt: f32,
) {
    state.velocity.z = 0.0;
    accelerate(state, wish_dir, wish_speed, config.accelerate, dt);
    state.velocity.z = 0.0;
    if length2d(state.velocity) < 1.0 {
        state.velocity = Vec3::ZERO;
        return;
    }

    let direct_end = Vec3::new(
        state.origin.x + state.velocity.x * dt,
        state.origin.y + state.velocity.y * dt,
        state.origin.z,
    );
    let direct_trace = sweep(state.origin, direct_end);
    if direct_trace.fraction == 1.0 {
        state.origin = direct_trace.end_position;
        return;
    }

    let orig_origin = state.origin;
    let orig_vel = state.velocity;
    fly_move(sweep, state, dt);
    let down_origin = state.origin;
    let down_vel = state.velocity;

    state.origin = orig_origin;
    state.velocity = orig_vel;
    let up_trace = sweep(
        state.origin,
        Vec3::new(state.origin.x, state.origin.y, state.origin.z + config.step_size),
    );
    if !up_trace.start_solid && !up_trace.all_solid {
        state.origin = up_trace.end_position;
    }
    fly_move(sweep, state, dt);
    let step_trace = sweep(
        state.origin,
        Vec3::new(state.origin.x, state.origin.y, state.origin.z - config.step_size),
    );
    if step_trace.plane_normal.z < 0.7 {
        state.origin = down_origin;
        state.velocity = down_vel;
        return;
    }
    if !step_trace.start_solid && !step_trace.all_solid {
        state.origin = step_trace.end_position;
    }

    let down_dist = (down_origin.x - orig_origin.x).powi(2) + (down_origin.y - orig_origin.y).powi(2);
    let up_dist = (state.origin.x - orig_origin.x).powi(2) + (state.origin.y - orig_origin.y).powi(2);
    if down_dist > up_dist {
        state.origin = down_origin;
        state.velocity = down_vel;
    } else {
        state.velocity.z = down_vel.z;
    }
}

fn air_move<F: Fn(Vec3, Vec3) -> HullTrace>(
    sweep: &F,
    state: &mut GoldSrcMovementState,
    wish_dir: Vec3,
    wish_speed: f32,
    config: &GoldSrcMovementConfig,
    dt: f32,
) {
    let capped = wish_speed.min(30.0);
    let add_speed = capped - state.velocity.dot(wish_dir);
    if add_speed > 0.0 {
        let accel_speed = add_speed.min(config.air_accelerate * wish_speed * dt);
        state.velocity.x += accel_speed * wish_dir.x;
        state.velocity.y += accel_speed * wish_dir.y;
    }
    fly_move(sweep, state, dt);
}

fn categorize_position<F: Fn(Vec3, Vec3) -> HullTrace>(
    sweep: &F,
    state: &mut GoldSrcMovementState,
) {
    if state.velocity.z > 180.0 {
        state.on_ground = false;
        return;
    }
    let below = Vec3::new(state.origin.x, state.origin.y, state.origin.z - 2.0);
    let trace = sweep(state.origin, below);
    state.on_ground =
        !trace.all_solid && !trace.start_solid && trace.fraction < 1.0 && trace.plane_normal.z >= 0.7;
    if state.on_ground {
        state.origin = trace.end_position;
    }
}

pub fn step_goldsrc_player<F: Fn(Vec3, Vec3) -> HullTrace>(
    sweep: F,
    mut state: GoldSrcMovementState,
    input: GoldSrcMovementInput,
    delta_seconds: f32,
    config: &GoldSrcMovementConfig,
) -> GoldSrcMovementState {
    let input = GoldSrcMovementInput {
        forward: sanitize_finite(input.forward, 0.0),
        side: sanitize_finite(input.side, 0.0),
        yaw: sanitize_finite(input.yaw, 0.0),
        jump: input.jump,
        speed_scale: sanitize_finite(input.speed_scale, 1.0),
    };
    let dt = sanitize_finite(delta_seconds, 0.0).clamp(0.0, 0.05);
    categorize_position(&sweep, &mut state);
    state.velocity.z -= config.gravity * dt * 0.5;

    if input.jump && (config.auto_bhop || !state.jump_held) && state.on_ground {
        let max_bunny = config.max_speed * 1.7;
        let speed = state.velocity.len();
        if config.limit_bunny_speed && speed > max_bunny {
            let scale = (max_bunny / speed) * 0.65;
            state.velocity.x *= scale;
            state.velocity.y *= scale;
        }
        state.on_ground = false;
        state.velocity.z = (2.0 * 800.0 * config.jump_height).sqrt() - config.gravity * dt * 0.5;
    }
    state.jump_held = input.jump;

    let speed_scale = if input.speed_scale > 0.0 {
        input.speed_scale.max(0.1)
    } else {
        1.0
    };
    let (wish_dir, wish_speed) = wish_velocity(input, config.max_speed * speed_scale);
    if state.on_ground {
        state.velocity.z = 0.0;
        apply_friction(&sweep, &mut state, config, dt);
        walk_move(&sweep, &mut state, wish_dir, wish_speed, config, dt);
    } else {
        air_move(&sweep, &mut state, wish_dir, wish_speed, config, dt);
    }

    categorize_position(&sweep, &mut state);
    state.velocity.z -= config.gravity * dt * 0.5;
    if state.on_ground {
        state.velocity.z = 0.0;
    }
    state
}
