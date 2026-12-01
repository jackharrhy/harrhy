//! Pure-Rust WPA 9-ft Pool 8-ball physics, rack/tray geometry, rules state machine,
//! and ghost-ball raycast matching `packages/pool/src/{dimensions,physics,physical-table,rules}.ts`.

use serde::{Deserialize, Serialize};

pub const TABLE_HALF_WIDTH: f32 = 0.635;
pub const TABLE_HALF_LENGTH: f32 = 1.27;
pub const BALL_RADIUS: f32 = 0.028575;
pub const BALL_DIAMETER: f32 = BALL_RADIUS * 2.0;
pub const FELT_Y: f32 = 0.78;
pub const BALL_Y: f32 = FELT_Y + BALL_RADIUS;
pub const RAIL_WIDTH: f32 = 0.16;
pub const RAIL_TOP_Y: f32 = 0.83;
pub const TRAY_FLOOR_Y: f32 = 0.33;
pub const POCKET_WELL_BOTTOM_Y: f32 = 0.68;
pub const FELT_LIP_WIDTH: f32 = 0.012;
pub const CUE_LENGTH: f32 = 1.45;
pub const CUE_RADIUS: f32 = 0.015;
pub const RAIL_CLEARANCE_Y: f32 = 0.85;
pub const CUSHION_DEPTH: f32 = 0.05;
pub const CORNER_MOUTH: f32 = 0.115;
pub const SIDE_MOUTH: f32 = 0.129;
pub const POCKET_OPENING: f32 = CORNER_MOUTH / std::f32::consts::SQRT_2;

pub const MAX_SHOT_SPEED: f32 = 7.5;
pub const SHOT_POWER_EXPONENT: f32 = 1.4;
pub const GRAVITY: f32 = 9.81;
pub const BALL_RESTITUTION: f32 = 0.94;
pub const CUSHION_RESTITUTION: f32 = 0.80;
pub const CLOTH_ROLLING_RESISTANCE: f32 = 0.014;
pub const SLEEP_SPEED_THRESHOLD: f32 = 0.008;
pub const MAX_SUBSTEP_DT: f32 = 1.0 / 240.0;

pub const RACK_IDS: [u8; 15] = [1, 9, 2, 10, 8, 3, 4, 11, 5, 12, 6, 13, 7, 14, 15];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PocketSpec {
    pub x: f32,
    pub z: f32,
    pub radius: f32,
    pub is_side: bool,
}

pub const POCKETS: [PocketSpec; 6] = [
    PocketSpec {
        x: -(TABLE_HALF_WIDTH + 0.0675),
        z: 0.0,
        radius: 0.065,
        is_side: true,
    },
    PocketSpec {
        x: TABLE_HALF_WIDTH + 0.0675,
        z: 0.0,
        radius: 0.065,
        is_side: true,
    },
    PocketSpec {
        x: -(TABLE_HALF_WIDTH + 0.04),
        z: -(TABLE_HALF_LENGTH + 0.04),
        radius: 0.066,
        is_side: false,
    },
    PocketSpec {
        x: TABLE_HALF_WIDTH + 0.04,
        z: -(TABLE_HALF_LENGTH + 0.04),
        radius: 0.066,
        is_side: false,
    },
    PocketSpec {
        x: -(TABLE_HALF_WIDTH + 0.04),
        z: TABLE_HALF_LENGTH + 0.04,
        radius: 0.066,
        is_side: false,
    },
    PocketSpec {
        x: TABLE_HALF_WIDTH + 0.04,
        z: TABLE_HALF_LENGTH + 0.04,
        radius: 0.066,
        is_side: false,
    },
];

#[inline]
pub fn shot_speed(power: f32) -> f32 {
    if !power.is_finite() {
        return 0.0;
    }
    let p = power.clamp(0.0, 1.0);
    5.0 * p.powf(SHOT_POWER_EXPONENT) + 2.5 * (2.0 * p - 1.0).max(0.0).powi(2)
}

#[inline]
pub fn is_over_pocket(x: f32, z: f32, margin: f32) -> bool {
    POCKETS.iter().any(|p| {
        let dx = x - p.x;
        let dz = z - p.z;
        let r = p.radius + margin;
        dx * dx + dz * dz <= r * r
    })
}

/// Return tray 18-slot position `(x, y, z)` in table-local metres.
pub fn stored_ball_position(ball_id: u8) -> [f32; 3] {
    let slot = (ball_id as usize).min(17);
    let col = (slot % 3) as f32 - 1.0;
    let row = (slot / 3) as f32 - 2.5;
    [
        0.65 + col * 0.064,
        TRAY_FLOOR_Y + BALL_RADIUS,
        row * 0.09,
    ]
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum BallStage {
    Table,
    Falling,
    Stored,
}

#[inline]
pub fn identity_quat() -> [f32; 4] {
    [0.0, 0.0, 0.0, 1.0]
}

#[inline]
pub fn quat_mul(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]
}

#[inline]
pub fn quat_normalize(q: [f32; 4]) -> [f32; 4] {
    let len = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if !len.is_finite() || len <= 1e-8 {
        return identity_quat();
    }
    let inv = 1.0 / len;
    [q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv]
}

#[inline]
pub fn quat_rotate_vec3(q: [f32; 4], v: [f32; 3]) -> [f32; 3] {
    let tx = 2.0 * (q[1] * v[2] - q[2] * v[1]);
    let ty = 2.0 * (q[2] * v[0] - q[0] * v[2]);
    let tz = 2.0 * (q[0] * v[1] - q[1] * v[0]);
    [
        v[0] + q[3] * tx + (q[1] * tz - q[2] * ty),
        v[1] + q[3] * ty + (q[2] * tx - q[0] * tz),
        v[2] + q[3] * tz + (q[0] * ty - q[1] * tx),
    ]
}

/// Integrates pure rolling rotation of a sphere of radius `BALL_RADIUS` moving on the XZ felt plane.
#[inline]
pub fn integrate_ball_roll(q: [f32; 4], vx: f32, vz: f32, dt: f32) -> [f32; 4] {
    if !dt.is_finite() || dt <= 0.0 || !vx.is_finite() || !vz.is_finite() {
        return q;
    }
    let speed = vx.hypot(vz);
    if speed <= 1e-6 {
        return q;
    }
    let ax = vz / speed;
    let az = -vx / speed;
    let half_angle = 0.5 * (speed * dt / BALL_RADIUS);
    let s = half_angle.sin();
    let dq = [ax * s, 0.0, az * s, half_angle.cos()];
    quat_normalize(quat_mul(dq, q))
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct PoolBall {
    pub id: u8,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub vx: f32,
    pub vz: f32,
    #[serde(default = "identity_quat")]
    pub q: [f32; 4],
    pub pocketed: bool,
    pub stage: BallStage,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PoolGroup {
    Solid,
    Stripe,
}

impl PoolGroup {
    pub fn of_ball(id: u8) -> Option<Self> {
        match id {
            1..=7 => Some(Self::Solid),
            9..=15 => Some(Self::Stripe),
            _ => None,
        }
    }

    pub fn opposite(self) -> Self {
        match self {
            Self::Solid => Self::Stripe,
            Self::Stripe => Self::Solid,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PoolPhase {
    Waiting,
    Aiming,
    Rolling,
    BallInHand,
    Finished,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShotResult {
    pub first_contact: Option<u8>,
    pub potted: Vec<u8>,
    pub rail_after_contact: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GhostBallHit {
    pub target_ball_id: Option<u8>,
    pub ghost_x: f32,
    pub ghost_z: f32,
    pub target_dir: [f32; 2],
    pub distance: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PoolAimGuide {
    pub cue_x: f32,
    pub cue_z: f32,
    pub ghost_x: f32,
    pub ghost_z: f32,
    pub target_ball_id: Option<u8>,
    pub target_dir: [f32; 2],
    pub cue_tangent_dir: Option<[f32; 2]>,
    pub distance: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PoolCueVisualState {
    pub tip: [f32; 3],
    pub butt: [f32; 3],
    pub axis: [f32; 3],
    pub elevation: f32,
    pub pull: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PoolTableState {
    pub table_id: u32,
    pub house_bot: bool,
    pub phase: PoolPhase,
    pub players: [Option<String>; 2],
    pub turn: usize,
    pub groups: [Option<PoolGroup>; 2],
    pub winner: Option<String>,
    pub message: String,
    pub shot_number: u32,
    pub balls: Vec<PoolBall>,
    pub active_shot: ShotResult,
    pub cue_yaw: f32,
    pub cue_power: f32,
    #[serde(default)]
    pub aim_active: bool,
    #[serde(default)]
    pub strike_anim: f32,
    #[serde(default)]
    pub bot_think_timer: f32,
}

impl Default for PoolTableState {
    fn default() -> Self {
        Self::new(1, false)
    }
}

pub fn create_rack() -> Vec<PoolBall> {
    let mut balls = Vec::with_capacity(16);
    balls.push(PoolBall {
        id: 0,
        x: 0.0,
        y: BALL_Y,
        z: -TABLE_HALF_LENGTH * 0.5,
        vx: 0.0,
        vz: 0.0,
        q: identity_quat(),
        pocketed: false,
        stage: BallStage::Table,
    });

    let spacing = BALL_DIAMETER + 0.0001;
    let row_dz = spacing * 3.0f32.sqrt() * 0.5;
    let mut index = 0usize;
    for row in 0..5 {
        for col in 0..=row {
            let id = RACK_IDS[index];
            index += 1;
            let x = (col as f32 - row as f32 * 0.5) * spacing;
            let z = TABLE_HALF_LENGTH * 0.5 + row as f32 * row_dz;
            balls.push(PoolBall {
                id,
                x,
                y: BALL_Y,
                z,
                vx: 0.0,
                vz: 0.0,
                q: identity_quat(),
                pocketed: false,
                stage: BallStage::Table,
            });
        }
    }
    balls.sort_by_key(|b| b.id);
    balls
}

pub fn can_place_cue_at(balls: &[PoolBall], x: f32, z: f32) -> bool {
    if !x.is_finite() || !z.is_finite() {
        return false;
    }
    if x.abs() > TABLE_HALF_WIDTH - BALL_RADIUS || z.abs() > TABLE_HALF_LENGTH - BALL_RADIUS {
        return false;
    }
    if is_over_pocket(x, z, FELT_LIP_WIDTH) {
        return false;
    }
    balls.iter().all(|b| {
        if b.id == 0 || b.pocketed {
            return true;
        }
        let dx = x - b.x;
        let dz = z - b.z;
        (dx * dx + dz * dz).sqrt() >= BALL_DIAMETER
    })
}

/// Find the nearest valid cue-ball placement to `(preferred_x, preferred_z)`.
pub fn find_nearest_cue_spot(balls: &[PoolBall], preferred_x: f32, preferred_z: f32) -> (f32, f32) {
    let px = if preferred_x.is_finite() {
        preferred_x.clamp(-(TABLE_HALF_WIDTH - BALL_RADIUS), TABLE_HALF_WIDTH - BALL_RADIUS)
    } else {
        0.0
    };
    let pz = if preferred_z.is_finite() {
        preferred_z.clamp(-(TABLE_HALF_LENGTH - BALL_RADIUS), TABLE_HALF_LENGTH - BALL_RADIUS)
    } else {
        -TABLE_HALF_LENGTH * 0.5
    };
    if can_place_cue_at(balls, px, pz) {
        return (px, pz);
    }

    let max_x = TABLE_HALF_WIDTH - BALL_RADIUS;
    let max_z = TABLE_HALF_LENGTH - BALL_RADIUS;
    let step = BALL_RADIUS * 0.5;
    let max_radius = (2.0 * max_x).hypot(2.0 * max_z);
    let mut ring = 1usize;
    loop {
        let r = ring as f32 * step;
        if r > max_radius {
            break;
        }
        let samples = (ring * 12).clamp(12, 72);
        for k in 0..samples {
            let ang = (k as f32 / samples as f32) * std::f32::consts::TAU;
            let cx = px + r * ang.cos();
            let cz = pz + r * ang.sin();
            if can_place_cue_at(balls, cx, cz) {
                return (cx, cz);
            }
        }
        ring += 1;
    }

    // Fine grid fallback across the entire felt bed
    let mut best: Option<(f32, f32, f32)> = None;
    let mut gz = -max_z;
    while gz <= max_z + 1e-5 {
        let mut gx = -max_x;
        while gx <= max_x + 1e-5 {
            if can_place_cue_at(balls, gx, gz) {
                let d2 = (gx - px) * (gx - px) + (gz - pz) * (gz - pz);
                if best.is_none_or(|(_, _, bd2)| d2 < bd2) {
                    best = Some((gx, gz, d2));
                }
            }
            gx += BALL_RADIUS;
        }
        gz += BALL_RADIUS;
    }
    best.map_or((px, pz), |(x, z, _)| (x, z))
}

impl PoolTableState {
    pub fn new(table_id: u32, house_bot: bool) -> Self {
        Self {
            table_id,
            house_bot,
            phase: PoolPhase::Waiting,
            players: [None, None],
            turn: 0,
            groups: [None, None],
            winner: None,
            message: "Waiting for two players.".to_string(),
            shot_number: 0,
            balls: create_rack(),
            active_shot: ShotResult::default(),
            cue_yaw: 0.0,
            cue_power: 0.5,
            aim_active: false,
            strike_anim: 0.0,
            bot_think_timer: 0.85,
        }
    }

    pub fn start_match(&mut self, p0: impl Into<String>, p1: impl Into<String>) -> Result<(), String> {
        let a = p0.into();
        let b = p1.into();
        if a.is_empty() || b.is_empty() || a == b {
            return Err("Two distinct player IDs are required".to_string());
        }
        self.phase = PoolPhase::Aiming;
        self.players = [Some(a.clone()), Some(b)];
        self.turn = 0;
        self.groups = [None, None];
        self.winner = None;
        self.shot_number = 0;
        self.balls = create_rack();
        self.active_shot = ShotResult::default();
        self.cue_yaw = 0.0;
        self.cue_power = 0.5;
        self.aim_active = true;
        self.strike_anim = 0.0;
        self.bot_think_timer = 0.85;
        self.message = format!("{a} to break.");
        Ok(())
    }

    pub fn reset_rack(&mut self) {
        self.balls = create_rack();
        self.groups = [None, None];
        self.winner = None;
        self.shot_number = 0;
        self.active_shot = ShotResult::default();
        self.turn = 0;
        self.cue_yaw = 0.0;
        self.cue_power = 0.5;
        self.strike_anim = 0.0;
        self.bot_think_timer = 0.85;
        if self.players[0].is_some() && self.players[1].is_some() {
            self.phase = PoolPhase::Aiming;
            self.aim_active = true;
            let breaker = self.players[0].as_deref().unwrap_or("Player 1");
            self.message = format!("{breaker} to break.");
        } else {
            self.phase = PoolPhase::Waiting;
            self.aim_active = false;
            self.message = "Waiting for two players.".to_string();
        }
    }

    pub fn place_cue_ball(&mut self, x: f32, z: f32) -> bool {
        self.place_cue(x, z)
    }

    pub fn place_cue(&mut self, x: f32, z: f32) -> bool {
        if !can_place_cue_at(&self.balls, x, z) {
            return false;
        }
        if let Some(cue) = self.balls.iter_mut().find(|b| b.id == 0) {
            cue.x = x;
            cue.y = BALL_Y;
            cue.z = z;
            cue.vx = 0.0;
            cue.vz = 0.0;
            cue.q = identity_quat();
            cue.pocketed = false;
            cue.stage = BallStage::Table;
            if self.phase == PoolPhase::BallInHand {
                self.phase = PoolPhase::Aiming;
                self.aim_active = true;
            }
            return true;
        }
        false
    }

    pub fn shoot(&mut self, yaw: f32, power: f32) -> Result<(), String> {
        if self.phase != PoolPhase::Aiming && self.phase != PoolPhase::BallInHand {
            return Err(format!("Cannot shoot in phase {:?}", self.phase));
        }
        if !yaw.is_finite() || !power.is_finite() || power <= 0.0 {
            return Err("Invalid shot yaw or power".to_string());
        }
        let cue_pos = self
            .balls
            .iter()
            .find(|b| b.id == 0 && !b.pocketed && b.stage == BallStage::Table)
            .map(|b| (b.x, b.z))
            .ok_or_else(|| "Cue ball is pocketed".to_string())?;
        let overlaps_other = self.balls.iter().any(|b| {
            b.id != 0
                && !b.pocketed
                && b.stage == BallStage::Table
                && (cue_pos.0 - b.x).hypot(cue_pos.1 - b.z) < BALL_DIAMETER - 1e-4
        });
        if overlaps_other {
            return Err("Cue ball overlaps another ball".to_string());
        }
        let cue = self
            .balls
            .iter_mut()
            .find(|b| b.id == 0 && !b.pocketed)
            .ok_or_else(|| "Cue ball is pocketed".to_string())?;
        let speed = shot_speed(power);
        cue.vx = yaw.sin() * speed;
        cue.vz = yaw.cos() * speed;
        self.cue_yaw = yaw;
        self.cue_power = power.clamp(0.0, 1.0);
        self.aim_active = false;
        self.strike_anim = 1.0;
        self.active_shot = ShotResult::default();
        self.phase = PoolPhase::Rolling;
        Ok(())
    }

    pub fn any_ball_moving(&self) -> bool {
        self.balls.iter().any(|b| {
            !b.pocketed
                && b.stage == BallStage::Table
                && (b.vx * b.vx + b.vz * b.vz) > SLEEP_SPEED_THRESHOLD * SLEEP_SPEED_THRESHOLD
        })
    }

    pub fn step(&mut self, dt: f32) {
        if !dt.is_finite() || dt <= 0.0 {
            return;
        }
        if self.strike_anim > 0.0 {
            self.strike_anim = (self.strike_anim - dt * 5.0).max(0.0);
        }
        if self.phase != PoolPhase::Rolling {
            return;
        }
        let mut remaining = dt.min(0.25);
        while remaining > 1e-6 {
            let max_speed = self
                .balls
                .iter()
                .filter(|b| !b.pocketed && b.stage == BallStage::Table)
                .map(|b| (b.vx * b.vx + b.vz * b.vz).sqrt())
                .fold(0.0f32, f32::max);
            let h = remaining
                .min(MAX_SUBSTEP_DT)
                .min(BALL_RADIUS / (4.0 * max_speed.max(1.0)));
            self.substep(h);
            remaining -= h;
        }

        if !self.any_ball_moving() {
            for b in &mut self.balls {
                b.vx = 0.0;
                b.vz = 0.0;
            }
            self.resolve_active_shot();
        }
    }

    fn substep(&mut self, h: f32) {
        const SOLVER_ITERATIONS: usize = 6;
        let decel = CLOTH_ROLLING_RESISTANCE * GRAVITY;

        // 1. Integrate + rolling quaternion + pocket capture + rolling resistance
        for b in &mut self.balls {
            if b.pocketed || b.stage != BallStage::Table {
                continue;
            }
            b.x += b.vx * h;
            b.z += b.vz * h;
            b.q = integrate_ball_roll(b.q, b.vx, b.vz, h);

            if is_over_pocket(b.x, b.z, 0.0) {
                Self::capture_ball(b, &mut self.active_shot.potted);
                continue;
            }

            let speed = (b.vx * b.vx + b.vz * b.vz).sqrt();
            if speed <= SLEEP_SPEED_THRESHOLD || speed <= decel * h {
                b.vx = 0.0;
                b.vz = 0.0;
            } else {
                let next_speed = (speed - decel * h).max(0.0) * (1.0 - 0.12 * h);
                let scale = next_speed / speed;
                b.vx *= scale;
                b.vz *= scale;
            }
        }

        // 2. Multi-iteration pairwise sphere-sphere + cushion/pocket-mouth solver
        let n = self.balls.len();
        for _iter in 0..SOLVER_ITERATIONS {
            for i in 0..n {
                if self.balls[i].pocketed || self.balls[i].stage != BallStage::Table {
                    continue;
                }
                for j in (i + 1)..n {
                    if self.balls[j].pocketed || self.balls[j].stage != BallStage::Table {
                        continue;
                    }
                    let dx = self.balls[j].x - self.balls[i].x;
                    let dz = self.balls[j].z - self.balls[i].z;
                    let dist_sq = dx * dx + dz * dz;
                    if dist_sq >= BALL_DIAMETER * BALL_DIAMETER {
                        continue;
                    }
                    let dist = dist_sq.sqrt().max(1e-6);
                    let nx = dx / dist;
                    let nz = dz / dist;

                    // Record cue ball first contact
                    if self.active_shot.first_contact.is_none() {
                        if self.balls[i].id == 0 {
                            self.active_shot.first_contact = Some(self.balls[j].id);
                        } else if self.balls[j].id == 0 {
                            self.active_shot.first_contact = Some(self.balls[i].id);
                        }
                    }

                    // Positional separation
                    let overlap = (BALL_DIAMETER - dist) * 0.5;
                    self.balls[i].x -= nx * overlap;
                    self.balls[i].z -= nz * overlap;
                    self.balls[j].x += nx * overlap;
                    self.balls[j].z += nz * overlap;

                    // Relative velocity along contact normal
                    let rvx = self.balls[j].vx - self.balls[i].vx;
                    let rvz = self.balls[j].vz - self.balls[i].vz;
                    let vn = rvx * nx + rvz * nz;
                    if vn < 0.0 {
                        let imp = -(1.0 + BALL_RESTITUTION) * vn * 0.5;
                        self.balls[i].vx -= imp * nx;
                        self.balls[i].vz -= imp * nz;
                        self.balls[j].vx += imp * nx;
                        self.balls[j].vz += imp * nz;
                    }
                }
            }

            // Cushion + corner-jaw containment with pocket mouth openings, plus pocket capture
            for b in &mut self.balls {
                if b.pocketed || b.stage != BallStage::Table {
                    continue;
                }
                if is_over_pocket(b.x, b.z, 0.0) {
                    Self::capture_ball(b, &mut self.active_shot.potted);
                    continue;
                }
                if resolve_cushion_collisions(b) && self.active_shot.first_contact.is_some() {
                    self.active_shot.rail_after_contact = true;
                }
                if is_over_pocket(b.x, b.z, 0.0) {
                    Self::capture_ball(b, &mut self.active_shot.potted);
                }
            }
        }
    }

    fn capture_ball(b: &mut PoolBall, potted: &mut Vec<u8>) {
        b.pocketed = true;
        b.vx = 0.0;
        b.vz = 0.0;
        b.stage = BallStage::Stored;
        let slot = stored_ball_position(b.id);
        b.x = slot[0];
        b.y = slot[1];
        b.z = slot[2];
        if !potted.contains(&b.id) {
            potted.push(b.id);
        }
    }

    pub fn resolve_active_shot(&mut self) {
        let shot = std::mem::take(&mut self.active_shot);
        self.resolve_shot(&shot);
    }

    /// Exact port of `packages/pool/src/rules.ts::resolveShot`.
    pub fn resolve_shot(&mut self, result: &ShotResult) {
        if self.phase == PoolPhase::Waiting || self.phase == PoolPhase::Finished {
            return;
        }
        let shooter = self.turn;
        let opponent = 1 - shooter;
        let group = self.groups[shooter];

        let was_on_eight = group.is_some_and(|g| {
            !self.balls.iter().any(|b| {
                PoolGroup::of_ball(b.id) == Some(g)
                    && (!b.pocketed || result.potted.contains(&b.id))
            })
        });

        let cue_scratched = result.potted.contains(&0)
            || self.balls.iter().any(|b| b.id == 0 && b.pocketed);

        let foul = if cue_scratched {
            Some("Cue ball scratched.")
        } else if let Some(first) = result.first_contact {
            let wrong_ball = if was_on_eight {
                first != 8
            } else if let Some(g) = group {
                PoolGroup::of_ball(first) != Some(g)
            } else {
                PoolGroup::of_ball(first).is_none()
            };
            if wrong_ball {
                Some("Wrong ball contacted first.")
            } else if !result.rail_after_contact && !result.potted.iter().any(|&id| id != 0) {
                Some("No ball pocketed or rail contacted after first contact.")
            } else {
                None
            }
        } else {
            Some("No object ball contacted.")
        };

        self.shot_number += 1;

        if result.potted.contains(&8) {
            let legal = was_on_eight && foul.is_none();
            self.phase = PoolPhase::Finished;
            let winner_idx = if legal { shooter } else { opponent };
            self.winner = self.players[winner_idx].clone();
            self.message = if legal {
                "Eight ball pocketed legally.".to_string()
            } else {
                "Illegal eight ball: opponent wins.".to_string()
            };
            return;
        }

        if let Some(reason) = foul {
            // Restore cue ball to nearest unobstructed head-spot position on scratch
            if cue_scratched {
                let (spot_x, spot_z) =
                    find_nearest_cue_spot(&self.balls, 0.0, -TABLE_HALF_LENGTH * 0.5);
                if let Some(cue) = self.balls.iter_mut().find(|b| b.id == 0) {
                    cue.pocketed = false;
                    cue.stage = BallStage::Table;
                    cue.x = spot_x;
                    cue.y = BALL_Y;
                    cue.z = spot_z;
                    cue.vx = 0.0;
                    cue.vz = 0.0;
                    cue.q = identity_quat();
                }
            }
            self.turn = opponent;
            self.phase = PoolPhase::BallInHand;
            self.message = format!("{reason} Opponent has ball in hand.");
            return;
        }

        if group.is_none()
            && let Some(assigned) = result.potted.iter().find_map(|&id| PoolGroup::of_ball(id))
        {
            self.groups[shooter] = Some(assigned);
            self.groups[opponent] = Some(assigned.opposite());
        }

        let shooter_group = self.groups[shooter];
        let retained = result.potted.iter().any(|&id| {
            let bg = PoolGroup::of_ball(id);
            bg.is_some() && bg == shooter_group
        });

        self.turn = if retained { shooter } else { opponent };
        self.phase = PoolPhase::Aiming;
        self.message = if retained {
            "Ball pocketed. Shoot again.".to_string()
        } else {
            "Turn passes to opponent.".to_string()
        };
    }

    pub fn ghost_ball_raycast(&self, yaw: f32) -> Option<GhostBallHit> {
        if !yaw.is_finite() {
            return None;
        }
        let cue = self.balls.iter().find(|b| b.id == 0 && !b.pocketed)?;
        if !cue.x.is_finite() || !cue.z.is_finite() {
            return None;
        }
        let dx = yaw.sin();
        let dz = yaw.cos();
        let r2 = BALL_DIAMETER;

        let mut best_t = f32::INFINITY;
        let mut best_ball: Option<&PoolBall> = None;

        for b in &self.balls {
            if b.id == 0 || b.pocketed || b.stage != BallStage::Table {
                continue;
            }
            let ocx = cue.x - b.x;
            let ocz = cue.z - b.z;
            let proj = ocx * dx + ocz * dz;
            let c = ocx * ocx + ocz * ocz - r2 * r2;
            let disc = proj * proj - c;
            if disc < 0.0 {
                continue;
            }
            let t = -proj - disc.sqrt();
            if t > 1e-4 && t < best_t {
                best_t = t;
                best_ball = Some(b);
            }
        }

        if let Some(target) = best_ball {
            let gx = (cue.x + dx * best_t).clamp(-(TABLE_HALF_WIDTH - BALL_RADIUS), TABLE_HALF_WIDTH - BALL_RADIUS);
            let gz = (cue.z + dz * best_t).clamp(-(TABLE_HALF_LENGTH - BALL_RADIUS), TABLE_HALF_LENGTH - BALL_RADIUS);
            let tdx = target.x - gx;
            let tdz = target.z - gz;
            let tlen = (tdx * tdx + tdz * tdz).sqrt().max(1e-6);
            return Some(GhostBallHit {
                target_ball_id: Some(target.id),
                ghost_x: gx,
                ghost_z: gz,
                target_dir: [tdx / tlen, tdz / tlen],
                distance: best_t,
            });
        }

        // Cushion intersection fallback
        let max_x = TABLE_HALF_WIDTH - BALL_RADIUS;
        let max_z = TABLE_HALF_LENGTH - BALL_RADIUS;
        let tx = if dx > 1e-6 {
            (max_x - cue.x) / dx
        } else if dx < -1e-6 {
            (-max_x - cue.x) / dx
        } else {
            f32::INFINITY
        };
        let tz = if dz > 1e-6 {
            (max_z - cue.z) / dz
        } else if dz < -1e-6 {
            (-max_z - cue.z) / dz
        } else {
            f32::INFINITY
        };
        let t_wall = tx.min(tz).max(0.0);
        Some(GhostBallHit {
            target_ball_id: None,
            ghost_x: (cue.x + dx * t_wall).clamp(-max_x, max_x),
            ghost_z: (cue.z + dz * t_wall).clamp(-max_z, max_z),
            target_dir: [dx, dz],
            distance: t_wall,
        })
    }

    /// Computes full aiming guide (cue position, ghost-ball impact point, predicted object-ball
    /// direction, and cue-ball tangent deflection direction) for the given shot yaw.
    pub fn aim_guide(&self, yaw: f32) -> Option<PoolAimGuide> {
        let cue = self
            .balls
            .iter()
            .find(|b| b.id == 0 && !b.pocketed && b.stage == BallStage::Table)?;
        let hit = self.ghost_ball_raycast(yaw)?;
        let dx = yaw.sin();
        let dz = yaw.cos();
        let cue_tangent_dir = if hit.target_ball_id.is_some() {
            let dot = dx * hit.target_dir[0] + dz * hit.target_dir[1];
            let tx = dx - dot * hit.target_dir[0];
            let tz = dz - dot * hit.target_dir[1];
            let tlen = tx.hypot(tz);
            if tlen > 0.06 {
                Some([tx / tlen, tz / tlen])
            } else {
                None
            }
        } else {
            None
        };
        Some(PoolAimGuide {
            cue_x: cue.x,
            cue_z: cue.z,
            ghost_x: hit.ghost_x,
            ghost_z: hit.ghost_z,
            target_ball_id: hit.target_ball_id,
            target_dir: hit.target_dir,
            cue_tangent_dir,
            distance: hit.distance,
        })
    }

    /// Aiming guide for the current `self.cue_yaw`.
    pub fn ghost_hit(&self) -> Option<PoolAimGuide> {
        self.aim_guide(self.cue_yaw)
    }

    /// Computes tapered cue-stick 3D pose with automatic rail-clearance elevation
    /// matching `packages/pool/src/presentation/cue.ts::cuePose`.
    pub fn cue_visual_state(&self) -> Option<PoolCueVisualState> {
        let show = matches!(self.phase, PoolPhase::Aiming | PoolPhase::BallInHand)
            || self.strike_anim > 0.0;
        if !show {
            return None;
        }
        let cue = self
            .balls
            .iter()
            .find(|b| b.id == 0 && !b.pocketed && b.stage == BallStage::Table)?;
        let yaw = if self.cue_yaw.is_finite() {
            self.cue_yaw
        } else {
            0.0
        };
        let dx = yaw.sin();
        let dz = yaw.cos();

        let mut rail_distance = f32::INFINITY;
        for (pos, dir, limit) in [
            (cue.x, -dx, TABLE_HALF_WIDTH),
            (cue.z, -dz, TABLE_HALF_LENGTH),
        ] {
            if dir.abs() > 1e-8 {
                let edge = if dir > 0.0 { limit } else { -limit };
                rail_distance = rail_distance.min((edge - pos) / dir);
            }
        }
        let y = BALL_Y;
        let elevation = (RAIL_CLEARANCE_Y - y)
            .atan2(rail_distance.max(0.005))
            .max(0.11);
        let ce = elevation.cos();
        let se = elevation.sin();
        let axis = [dx * ce, -se, dz * ce];

        let contact = self.strike_anim > 0.0;
        let pull = if contact {
            0.0
        } else {
            self.cue_power.clamp(0.0, 1.0)
        };
        let distance = BALL_RADIUS + if contact { 0.0 } else { 0.018 } + pull * 0.25;
        let tip = [
            cue.x - axis[0] * distance,
            y - axis[1] * distance,
            cue.z - axis[2] * distance,
        ];
        let butt = [
            tip[0] - axis[0] * CUE_LENGTH,
            tip[1] - axis[1] * CUE_LENGTH,
            tip[2] - axis[2] * CUE_LENGTH,
        ];
        Some(PoolCueVisualState {
            tip,
            butt,
            axis,
            elevation,
            pull,
        })
    }

    /// Advances the optional house bot when it is the bot's turn. Returns `true` if the bot shot.
    pub fn step_house_bot(&mut self, dt: f32) -> bool {
        if !self.house_bot || !dt.is_finite() || dt <= 0.0 {
            return false;
        }
        if self.phase != PoolPhase::Aiming && self.phase != PoolPhase::BallInHand {
            return false;
        }
        let current_player = self.players[self.turn].as_deref().unwrap_or("");
        let is_bot_turn = current_player.eq_ignore_ascii_case("House Bot")
            || current_player.eq_ignore_ascii_case("bot");
        if !is_bot_turn {
            return false;
        }

        self.bot_think_timer -= dt;
        if self.bot_think_timer > 0.0 {
            return false;
        }
        self.bot_think_timer = 0.85;

        if self.phase == PoolPhase::BallInHand {
            let (sx, sz) = find_nearest_cue_spot(&self.balls, 0.0, -TABLE_HALF_LENGTH * 0.5);
            self.place_cue(sx, sz);
        }

        let Some(cue) = self
            .balls
            .iter()
            .find(|b| b.id == 0 && !b.pocketed && b.stage == BallStage::Table)
            .copied()
        else {
            return false;
        };

        let my_group = self.groups[self.turn];
        let mut legal_targets: Vec<PoolBall> = self
            .balls
            .iter()
            .copied()
            .filter(|b| {
                !b.pocketed
                    && b.stage == BallStage::Table
                    && b.id != 0
                    && match my_group {
                        Some(g) => PoolGroup::of_ball(b.id) == Some(g),
                        None => b.id != 8,
                    }
            })
            .collect();
        if legal_targets.is_empty()
            && let Some(eight) = self
                .balls
                .iter()
                .copied()
                .find(|b| b.id == 8 && !b.pocketed && b.stage == BallStage::Table)
        {
            legal_targets.push(eight);
        }

        let mut best_shot: Option<(f32, f32, f32)> = None; // (score, yaw, power)
        for target in &legal_targets {
            for pk in &POCKETS {
                let to_pk_x = pk.x - target.x;
                let to_pk_z = pk.z - target.z;
                let pk_dist = to_pk_x.hypot(to_pk_z);
                if pk_dist < 1e-4 {
                    continue;
                }
                let dir_x = to_pk_x / pk_dist;
                let dir_z = to_pk_z / pk_dist;
                let ghost_x = target.x - dir_x * BALL_DIAMETER;
                let ghost_z = target.z - dir_z * BALL_DIAMETER;
                let shot_x = ghost_x - cue.x;
                let shot_z = ghost_z - cue.z;
                let shot_dist = shot_x.hypot(shot_z);
                if shot_dist < 1e-4 {
                    continue;
                }
                let align = (shot_x / shot_dist) * dir_x + (shot_z / shot_dist) * dir_z;
                if align <= 0.25 {
                    continue;
                }
                let yaw = shot_x.atan2(shot_z);
                if let Some(hit) = self.ghost_ball_raycast(yaw)
                    && hit.target_ball_id == Some(target.id)
                {
                    let score = align * 2.0 - (shot_dist + pk_dist) * 0.25;
                    let power = (0.38 + (shot_dist + pk_dist) * 0.18).clamp(0.35, 0.88);
                    if best_shot.is_none_or(|(best_s, _, _)| score > best_s) {
                        best_shot = Some((score, yaw, power));
                    }
                }
            }
        }

        let (yaw, power) = if let Some((_, y, p)) = best_shot {
            (y, p)
        } else if let Some(target) = legal_targets.first() {
            let yaw = (target.x - cue.x).atan2(target.z - cue.z);
            (yaw, 0.72)
        } else {
            (0.0, 0.85)
        };

        self.shoot(yaw, power).is_ok()
    }
}

/// Resolves 2D circle-vs-OBB collisions against the 4 side cushions, 2 end cushions,
/// and 8 corner pocket jaw bridges matching `packages/pool/src/physical-table.ts`.
fn resolve_cushion_collisions(b: &mut PoolBall) -> bool {
    let mut hit_rail = false;
    let side_start = SIDE_MOUTH * 0.5;
    let side_stop = TABLE_HALF_LENGTH - POCKET_OPENING;
    let end_half = TABLE_HALF_WIDTH - POCKET_OPENING;

    // 4 Side cushions: x in [W, W + CUSHION_DEPTH], z in [side_start, side_stop] (mirrored)
    for side in [-1.0f32, 1.0] {
        let x_min = if side > 0.0 {
            TABLE_HALF_WIDTH
        } else {
            -(TABLE_HALF_WIDTH + CUSHION_DEPTH)
        };
        let x_max = if side > 0.0 {
            TABLE_HALF_WIDTH + CUSHION_DEPTH
        } else {
            -TABLE_HALF_WIDTH
        };
        for end in [-1.0f32, 1.0] {
            let (z_min, z_max) = if end > 0.0 {
                (side_start, side_stop)
            } else {
                (-side_stop, -side_start)
            };
            if resolve_circle_aabb(b, x_min, x_max, z_min, z_max) {
                hit_rail = true;
            }
        }
    }

    // 2 End cushions: x in [-end_half, end_half], z in [L, L + CUSHION_DEPTH] (mirrored)
    for end in [-1.0f32, 1.0] {
        let z_min = if end > 0.0 {
            TABLE_HALF_LENGTH
        } else {
            -(TABLE_HALF_LENGTH + CUSHION_DEPTH)
        };
        let z_max = if end > 0.0 {
            TABLE_HALF_LENGTH + CUSHION_DEPTH
        } else {
            -TABLE_HALF_LENGTH
        };
        if resolve_circle_aabb(b, -end_half, end_half, z_min, z_max) {
            hit_rail = true;
        }
    }

    // 8 Corner pocket jaw bridges linking cushion ends into the corner pocket wells
    let jaw_len = 0.085f32;
    let half_depth = CUSHION_DEPTH * 0.5;
    let inv_sqrt2 = std::f32::consts::FRAC_1_SQRT_2;
    for side in [-1.0f32, 1.0] {
        for end in [-1.0f32, 1.0] {
            let angle = side.atan2(end);
            let ux = angle.cos();
            let uz = -angle.sin();
            let vx = angle.sin();
            let vz = angle.cos();
            for along_side in [false, true] {
                let (x, z, out) = if along_side {
                    (TABLE_HALF_WIDTH, side_stop, 1.0f32)
                } else {
                    (end_half, TABLE_HALF_LENGTH, -1.0f32)
                };
                let cx = side * (x + (jaw_len * 0.5 + out * half_depth) * inv_sqrt2);
                let cz = end * (z + (jaw_len * 0.5 - out * half_depth) * inv_sqrt2);
                if resolve_circle_obb(b, cx, cz, half_depth, jaw_len * 0.5, ux, uz, vx, vz) {
                    hit_rail = true;
                }
            }
        }
    }

    // Safety outer table boundary containment for balls inside pocket throats
    let outer_x = TABLE_HALF_WIDTH + 0.09;
    let outer_z = TABLE_HALF_LENGTH + 0.09;
    if b.x < -outer_x {
        b.x = -outer_x;
        if b.vx < 0.0 {
            b.vx = -b.vx * CUSHION_RESTITUTION;
            hit_rail = true;
        }
    } else if b.x > outer_x {
        b.x = outer_x;
        if b.vx > 0.0 {
            b.vx = -b.vx * CUSHION_RESTITUTION;
            hit_rail = true;
        }
    }
    if b.z < -outer_z {
        b.z = -outer_z;
        if b.vz < 0.0 {
            b.vz = -b.vz * CUSHION_RESTITUTION;
            hit_rail = true;
        }
    } else if b.z > outer_z {
        b.z = outer_z;
        if b.vz > 0.0 {
            b.vz = -b.vz * CUSHION_RESTITUTION;
            hit_rail = true;
        }
    }

    hit_rail
}

fn resolve_circle_aabb(b: &mut PoolBall, x_min: f32, x_max: f32, z_min: f32, z_max: f32) -> bool {
    let cx = b.x.clamp(x_min, x_max);
    let cz = b.z.clamp(z_min, z_max);
    let dx = b.x - cx;
    let dz = b.z - cz;
    let dist_sq = dx * dx + dz * dz;
    if dist_sq >= BALL_RADIUS * BALL_RADIUS {
        return false;
    }
    let (nx, nz, pen) = if dist_sq > 1e-12 {
        let dist = dist_sq.sqrt();
        (dx / dist, dz / dist, BALL_RADIUS - dist)
    } else {
        // Center is inside AABB: push out along nearest edge
        let dl = (b.x - x_min).abs();
        let dr = (x_max - b.x).abs();
        let db = (b.z - z_min).abs();
        let dt = (z_max - b.z).abs();
        let m = dl.min(dr).min(db).min(dt);
        if m == dl {
            (-1.0, 0.0, BALL_RADIUS + dl)
        } else if m == dr {
            (1.0, 0.0, BALL_RADIUS + dr)
        } else if m == db {
            (0.0, -1.0, BALL_RADIUS + db)
        } else {
            (0.0, 1.0, BALL_RADIUS + dt)
        }
    };
    b.x += nx * pen;
    b.z += nz * pen;
    let vn = b.vx * nx + b.vz * nz;
    if vn < 0.0 {
        let factor = 1.0 + CUSHION_RESTITUTION;
        b.vx -= factor * vn * nx;
        b.vz -= factor * vn * nz;
    }
    true
}

#[allow(clippy::too_many_arguments)]
fn resolve_circle_obb(
    b: &mut PoolBall,
    cx: f32,
    cz: f32,
    hx: f32,
    hz: f32,
    ux: f32,
    uz: f32,
    vx: f32,
    vz: f32,
) -> bool {
    let rel_x = b.x - cx;
    let rel_z = b.z - cz;
    let lx = rel_x * ux + rel_z * uz;
    let lz = rel_x * vx + rel_z * vz;
    let clx = lx.clamp(-hx, hx);
    let clz = lz.clamp(-hz, hz);
    let dlx = lx - clx;
    let dlz = lz - clz;
    let dist_sq = dlx * dlx + dlz * dlz;
    if dist_sq >= BALL_RADIUS * BALL_RADIUS {
        return false;
    }
    let (nlx, nlz, pen) = if dist_sq > 1e-12 {
        let dist = dist_sq.sqrt();
        (dlx / dist, dlz / dist, BALL_RADIUS - dist)
    } else {
        let dx_edge = hx - lx.abs();
        let dz_edge = hz - lz.abs();
        if dx_edge < dz_edge {
            (if lx >= 0.0 { 1.0 } else { -1.0 }, 0.0, BALL_RADIUS + dx_edge)
        } else {
            (0.0, if lz >= 0.0 { 1.0 } else { -1.0 }, BALL_RADIUS + dz_edge)
        }
    };
    let nx = nlx * ux + nlz * vx;
    let nz = nlx * uz + nlz * vz;
    b.x += nx * pen;
    b.z += nz * pen;
    let vn = b.vx * nx + b.vz * nz;
    if vn < 0.0 {
        let factor = 1.0 + CUSHION_RESTITUTION;
        b.vx -= factor * vn * nx;
        b.vz -= factor * vn * nz;
    }
    true
}
