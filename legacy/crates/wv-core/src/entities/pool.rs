//! Pure-Rust WPA 9-ft Pool 8-ball physics, rack/tray geometry, rules state machine,
//! and ghost-ball raycast matching `packages/pool/src/{dimensions,physics,physical-table,rules}.ts`.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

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
pub const FELT_LIP_DROP: f32 = 0.006;
pub const RETURN_CHANNEL_WIDTH: f32 = 0.09;
pub const CUE_CONTACT_SECS: f32 = 0.040;
pub const SOUND_COOLDOWN_SECS: f32 = 0.050;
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

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ReturnChuteSpec {
    pub pocket_idx: usize,
    pub start: [f32; 3],
    pub end: [f32; 3],
}

/// Exact 6 converging internal return chutes matching `packages/pool/src/physical-table.ts`.
pub fn return_chutes() -> [ReturnChuteSpec; 6] {
    let mut out = [ReturnChuteSpec {
        pocket_idx: 0,
        start: [0.0; 3],
        end: [0.0; 3],
    }; 6];
    for (i, pk) in POCKETS.iter().enumerate() {
        let dist = pk.x.hypot(pk.z).max(1e-5);
        out[i] = ReturnChuteSpec {
            pocket_idx: i,
            start: [pk.x, 0.60, pk.z],
            end: [(pk.x / dist) * 0.21, 0.55, (pk.z / dist) * 0.21],
        };
    }
    out
}

#[inline]
pub fn closest_pocket(x: f32, z: f32) -> (usize, f32) {
    let mut best_idx = 0usize;
    let mut best_d2 = f32::INFINITY;
    for (i, p) in POCKETS.iter().enumerate() {
        let dx = x - p.x;
        let dz = z - p.z;
        let d2 = dx * dx + dz * dz;
        if d2 < best_d2 {
            best_d2 = d2;
            best_idx = i;
        }
    }
    (best_idx, best_d2.sqrt())
}

#[inline]
pub fn is_in_return_tray(x: f32, y: f32, z: f32) -> bool {
    (0.55..=0.75).contains(&x)
        && (-0.30..=0.30).contains(&z)
        && (TRAY_FLOOR_Y..=TRAY_FLOOR_Y + 2.5 * BALL_RADIUS).contains(&y)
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
    Return,
    Stored,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PoolAudioEvent {
    CueStrike {
        power: f32,
        speed: f32,
    },
    BallImpact {
        speed: f32,
        pair: (u8, u8),
        pos: [f32; 3],
    },
    RailImpact {
        speed: f32,
        ball_id: u8,
        pos: [f32; 3],
    },
    PocketDrop {
        speed: f32,
        ball_id: u8,
        pos: [f32; 3],
    },
    ReturnFloor {
        speed: f32,
        ball_id: u8,
        pos: [f32; 3],
    },
    ReturnDrop {
        speed: f32,
        ball_id: u8,
        pos: [f32; 3],
    },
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
    #[serde(default)]
    pub vy: f32,
    pub vz: f32,
    #[serde(default = "identity_quat")]
    pub q: [f32; 4],
    pub pocketed: bool,
    pub stage: BallStage,
    #[serde(default)]
    pub chute_pocket: u8,
    #[serde(default)]
    pub return_hit_floor: bool,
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
    pub strike_power: f32,
    #[serde(default)]
    pub bot_think_timer: f32,
    #[serde(skip)]
    pub sim_time: f32,
    #[serde(skip)]
    pub felt_roll_speed: f32,
    #[serde(skip)]
    pub return_roll_speed: f32,
    #[serde(skip)]
    pub audio_events: Vec<PoolAudioEvent>,
    #[serde(skip)]
    pub sound_cooldowns: HashMap<(u8, u8), f32>,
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
        vy: 0.0,
        vz: 0.0,
        q: identity_quat(),
        pocketed: false,
        stage: BallStage::Table,
        chute_pocket: 0,
        return_hit_floor: false,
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
                vy: 0.0,
                vz: 0.0,
                q: identity_quat(),
                pocketed: false,
                stage: BallStage::Table,
                chute_pocket: 0,
                return_hit_floor: false,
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
            cue_power: 0.0,
            aim_active: false,
            strike_anim: 0.0,
            strike_power: 0.0,
            bot_think_timer: 0.85,
            sim_time: 0.0,
            felt_roll_speed: 0.0,
            return_roll_speed: 0.0,
            audio_events: Vec::new(),
            sound_cooldowns: HashMap::new(),
        }
    }

    pub fn drain_audio_events(&mut self) -> Vec<PoolAudioEvent> {
        std::mem::take(&mut self.audio_events)
    }

    fn emit_audio_with_cooldown(&mut self, key: (u8, u8), event: PoolAudioEvent) {
        if let Some(&last) = self.sound_cooldowns.get(&key)
            && self.sim_time - last < SOUND_COOLDOWN_SECS
        {
            return;
        }
        self.sound_cooldowns.insert(key, self.sim_time);
        self.audio_events.push(event);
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
        self.cue_power = 0.0;
        self.aim_active = true;
        self.strike_anim = 0.0;
        self.strike_power = 0.0;
        self.bot_think_timer = 0.85;
        self.felt_roll_speed = 0.0;
        self.return_roll_speed = 0.0;
        self.sound_cooldowns.clear();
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
        self.cue_power = 0.0;
        self.strike_anim = 0.0;
        self.strike_power = 0.0;
        self.bot_think_timer = 0.85;
        self.felt_roll_speed = 0.0;
        self.return_roll_speed = 0.0;
        self.sound_cooldowns.clear();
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
            cue.vy = 0.0;
            cue.vz = 0.0;
            cue.q = identity_quat();
            cue.pocketed = false;
            cue.stage = BallStage::Table;
            cue.return_hit_floor = false;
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
        let clamped_power = power.clamp(0.0, 1.0);
        let speed = shot_speed(clamped_power);
        cue.vx = yaw.sin() * speed;
        cue.vy = 0.0;
        cue.vz = yaw.cos() * speed;
        self.cue_yaw = yaw;
        self.cue_power = clamped_power;
        self.strike_power = clamped_power;
        self.aim_active = false;
        self.strike_anim = 1.0;
        self.active_shot = ShotResult::default();
        self.phase = PoolPhase::Rolling;
        self.audio_events.push(PoolAudioEvent::CueStrike {
            power: clamped_power,
            speed,
        });
        Ok(())
    }

    pub fn any_ball_moving(&self) -> bool {
        self.balls.iter().any(|b| {
            !b.pocketed
                && (b.stage == BallStage::Falling
                    || (b.stage == BallStage::Table
                        && (b.vx * b.vx + b.vz * b.vz)
                            > SLEEP_SPEED_THRESHOLD * SLEEP_SPEED_THRESHOLD))
        })
    }

    pub fn any_return_ball_active(&self) -> bool {
        self.balls
            .iter()
            .any(|b| matches!(b.stage, BallStage::Falling | BallStage::Return))
    }

    pub fn step(&mut self, dt: f32) {
        if !dt.is_finite() || dt <= 0.0 {
            return;
        }
        self.sim_time += dt;
        if self.strike_anim > 0.0 {
            self.strike_anim = (self.strike_anim - dt / CUE_CONTACT_SECS).max(0.0);
        }

        let need_sim = self.phase == PoolPhase::Rolling || self.any_return_ball_active();
        if !need_sim {
            self.felt_roll_speed = 0.0;
            self.return_roll_speed = 0.0;
            return;
        }

        let mut remaining = dt.min(0.25);
        while remaining > 1e-6 {
            let max_speed = self
                .balls
                .iter()
                .filter(|b| b.stage != BallStage::Stored)
                .map(|b| (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz).sqrt())
                .fold(0.0f32, f32::max);
            let h = remaining
                .min(MAX_SUBSTEP_DT)
                .min(BALL_RADIUS / (4.0 * max_speed.max(1.0)));
            self.substep(h);
            remaining -= h;
        }

        if self.phase == PoolPhase::Rolling && !self.any_ball_moving() {
            for b in &mut self.balls {
                if !b.pocketed && b.stage == BallStage::Table {
                    b.vx = 0.0;
                    b.vy = 0.0;
                    b.vz = 0.0;
                }
            }
            self.resolve_active_shot();
        }

        // Track continuous rolling levels for audio loops (felt-roll.wav & rolling-loop.wav)
        let mut felt_max = 0.0f32;
        let mut ret_max = 0.0f32;
        for b in &self.balls {
            let spd = b.vx.hypot(b.vz);
            match b.stage {
                BallStage::Table if !b.pocketed => felt_max = felt_max.max(spd),
                BallStage::Return => ret_max = ret_max.max(spd),
                _ => {}
            }
        }
        self.felt_roll_speed = felt_max;
        self.return_roll_speed = ret_max;
    }

    fn substep(&mut self, h: f32) {
        const SOLVER_ITERATIONS: usize = 6;
        let decel = CLOTH_ROLLING_RESISTANCE * GRAVITY;
        let chutes = return_chutes();
        let mut pending_audio: Vec<((u8, u8), PoolAudioEvent)> = Vec::new();

        // 1. Integrate balls across all 4 stages: Table -> Falling -> Return -> Stored
        for b in &mut self.balls {
            match b.stage {
                BallStage::Stored => continue,
                BallStage::Table => {
                    if b.pocketed {
                        continue;
                    }
                    // Beveled 12mm felt lip slope into nearby pocket
                    let (pk_idx, pk_dist) = closest_pocket(b.x, b.z);
                    let pk = POCKETS[pk_idx];
                    if pk_dist <= pk.radius && b.y <= BALL_Y + 0.002 {
                        b.stage = BallStage::Falling;
                        b.chute_pocket = pk_idx as u8;
                        b.return_hit_floor = false;
                        b.vx *= 0.45;
                        b.vz *= 0.45;
                        b.vy = b.vy.min(-0.18);
                        continue;
                    } else if pk_dist < pk.radius + FELT_LIP_WIDTH && pk_dist > 1e-5 {
                        let t = 1.0 - (pk_dist - pk.radius) / FELT_LIP_WIDTH;
                        b.y = BALL_Y - FELT_LIP_DROP * t * t;
                        let slope_accel = GRAVITY * (2.0 * FELT_LIP_DROP * t / FELT_LIP_WIDTH);
                        b.vx += ((pk.x - b.x) / pk_dist) * slope_accel * h;
                        b.vz += ((pk.z - b.z) / pk_dist) * slope_accel * h;
                    } else {
                        b.y = BALL_Y;
                        b.vy = 0.0;
                    }

                    b.x += b.vx * h;
                    b.z += b.vz * h;
                    b.q = integrate_ball_roll(b.q, b.vx, b.vz, h);

                    let (pk_idx2, pk_dist2) = closest_pocket(b.x, b.z);
                    if pk_dist2 <= POCKETS[pk_idx2].radius && b.y <= BALL_Y + 0.002 {
                        b.stage = BallStage::Falling;
                        b.chute_pocket = pk_idx2 as u8;
                        b.return_hit_floor = false;
                        b.vx *= 0.45;
                        b.vz *= 0.45;
                        b.vy = b.vy.min(-0.18);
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
                BallStage::Falling => {
                    b.vy -= GRAVITY * h;
                    b.x += b.vx * h;
                    b.y += b.vy * h;
                    b.z += b.vz * h;
                    b.q = integrate_ball_roll(b.q, b.vx, b.vz, h);

                    // Cylindrical pocket well wall containment (leather restitution = 0.05)
                    let pk = POCKETS[(b.chute_pocket as usize).min(POCKETS.len() - 1)];
                    let dx = b.x - pk.x;
                    let dz = b.z - pk.z;
                    let d = dx.hypot(dz);
                    let max_r = (pk.radius - BALL_RADIUS * 0.45).max(0.015);
                    if d > max_r && d > 1e-6 {
                        let nx = dx / d;
                        let nz = dz / d;
                        b.x = pk.x + nx * max_r;
                        b.z = pk.z + nz * max_r;
                        let vn = b.vx * nx + b.vz * nz;
                        if vn > 0.0 {
                            b.vx -= 1.05 * vn * nx;
                            b.vz -= 1.05 * vn * nz;
                        }
                    }

                    // Glancing recovery if ball climbs back onto felt outside pocket
                    if !b.pocketed
                        && !is_over_pocket(b.x, b.z, 0.0)
                        && b.y >= BALL_Y - 0.005
                        && b.vy >= 0.0
                    {
                        b.y = BALL_Y;
                        b.vy = 0.0;
                        b.stage = BallStage::Table;
                        continue;
                    }

                    // Crossed below felt bed: mark pocketed & enter Return chute stage
                    if b.y < FELT_Y - BALL_RADIUS {
                        if !b.pocketed {
                            b.pocketed = true;
                            if !self.active_shot.potted.contains(&b.id) {
                                self.active_shot.potted.push(b.id);
                            }
                            let drop_spd = b.vy.abs().hypot(b.vx.hypot(b.vz)).max(0.65);
                            pending_audio.push((
                                (b.id, 251),
                                PoolAudioEvent::PocketDrop {
                                    speed: drop_spd,
                                    ball_id: b.id,
                                    pos: [b.x, b.y, b.z],
                                },
                            ));
                        }
                        b.stage = BallStage::Return;
                        b.return_hit_floor = false;
                    }
                }
                BallStage::Return => {
                    step_return_ball(b, &chutes, h, &mut pending_audio);
                }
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
                        let impact_speed = -vn;
                        let imp = -(1.0 + BALL_RESTITUTION) * vn * 0.5;
                        self.balls[i].vx -= imp * nx;
                        self.balls[i].vz -= imp * nz;
                        self.balls[j].vx += imp * nx;
                        self.balls[j].vz += imp * nz;

                        if impact_speed >= 0.04 {
                            let a = self.balls[i].id.min(self.balls[j].id);
                            let bb = self.balls[i].id.max(self.balls[j].id);
                            let mid = [
                                0.5 * (self.balls[i].x + self.balls[j].x),
                                0.5 * (self.balls[i].y + self.balls[j].y),
                                0.5 * (self.balls[i].z + self.balls[j].z),
                            ];
                            pending_audio.push((
                                (a, bb),
                                PoolAudioEvent::BallImpact {
                                    speed: impact_speed,
                                    pair: (a, bb),
                                    pos: mid,
                                },
                            ));
                        }
                    }
                }
            }

            // Cushion + corner-jaw containment with pocket mouth openings
            for b in &mut self.balls {
                if b.pocketed || b.stage != BallStage::Table {
                    continue;
                }
                let (pk_idx, pk_dist) = closest_pocket(b.x, b.z);
                if pk_dist <= POCKETS[pk_idx].radius {
                    b.stage = BallStage::Falling;
                    b.chute_pocket = pk_idx as u8;
                    b.return_hit_floor = false;
                    b.vx *= 0.45;
                    b.vz *= 0.45;
                    b.vy = b.vy.min(-0.18);
                    continue;
                }
                let pre_spd = b.vx.hypot(b.vz);
                if resolve_cushion_collisions(b) {
                    if self.active_shot.first_contact.is_some() {
                        self.active_shot.rail_after_contact = true;
                    }
                    if pre_spd >= 0.04 {
                        pending_audio.push((
                            (b.id, 250),
                            PoolAudioEvent::RailImpact {
                                speed: pre_spd,
                                ball_id: b.id,
                                pos: [b.x, b.y, b.z],
                            },
                        ));
                    }
                }
                let (pk_idx2, pk_dist2) = closest_pocket(b.x, b.z);
                if pk_dist2 <= POCKETS[pk_idx2].radius {
                    b.stage = BallStage::Falling;
                    b.chute_pocket = pk_idx2 as u8;
                    b.return_hit_floor = false;
                    b.vx *= 0.45;
                    b.vz *= 0.45;
                    b.vy = b.vy.min(-0.18);
                }
            }
        }

        // 3. Pairwise ball-ball collision inside the +X return tray so stored/returning balls stack cleanly
        for i in 0..n {
            if !matches!(self.balls[i].stage, BallStage::Return | BallStage::Stored) {
                continue;
            }
            if !is_in_return_tray(self.balls[i].x, self.balls[i].y, self.balls[i].z) {
                continue;
            }
            for j in (i + 1)..n {
                if !matches!(self.balls[j].stage, BallStage::Return | BallStage::Stored) {
                    continue;
                }
                if !is_in_return_tray(self.balls[j].x, self.balls[j].y, self.balls[j].z) {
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
                let overlap = (BALL_DIAMETER - dist) * 0.5;
                self.balls[i].x = (self.balls[i].x - nx * overlap).clamp(0.55 + BALL_RADIUS, 0.75 - BALL_RADIUS);
                self.balls[i].z = (self.balls[i].z - nz * overlap).clamp(-0.29 + BALL_RADIUS, 0.29 - BALL_RADIUS);
                self.balls[j].x = (self.balls[j].x + nx * overlap).clamp(0.55 + BALL_RADIUS, 0.75 - BALL_RADIUS);
                self.balls[j].z = (self.balls[j].z + nz * overlap).clamp(-0.29 + BALL_RADIUS, 0.29 - BALL_RADIUS);

                let rvx = self.balls[j].vx - self.balls[i].vx;
                let rvz = self.balls[j].vz - self.balls[i].vz;
                let vn = rvx * nx + rvz * nz;
                if vn < 0.0 {
                    let imp = -(1.0 + 0.35) * vn * 0.5;
                    self.balls[i].vx -= imp * nx;
                    self.balls[i].vz -= imp * nz;
                    self.balls[j].vx += imp * nx;
                    self.balls[j].vz += imp * nz;
                    if -vn >= 0.08 {
                        let a = self.balls[i].id.min(self.balls[j].id);
                        let bb = self.balls[i].id.max(self.balls[j].id);
                        pending_audio.push((
                            (a, bb),
                            PoolAudioEvent::BallImpact {
                                speed: (-vn).min(2.0),
                                pair: (a, bb),
                                pos: [self.balls[i].x, self.balls[i].y, self.balls[i].z],
                            },
                        ));
                    }
                }
            }
        }

        for (key, ev) in pending_audio {
            self.emit_audio_with_cooldown(key, ev);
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
                    cue.vy = 0.0;
                    cue.vz = 0.0;
                    cue.q = identity_quat();
                    cue.return_hit_floor = false;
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
            // 40ms quadratic follow-through: progress = 1 - strike_anim, pull = strike_power * (1 - progress)^2
            let rem = self.strike_anim.clamp(0.0, 1.0);
            self.strike_power.clamp(0.0, 1.0) * rem * rem
        } else {
            self.cue_power.clamp(0.0, 1.0)
        };
        let touching = contact && self.strike_anim <= 0.05;
        let distance = BALL_RADIUS + if touching { 0.0 } else { 0.018 } + pull * 0.25;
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
        // Compute planned shot so Moss's live cue stick aims & pulls back visibly during think time
        if let Some((plan_yaw, plan_power)) = self.plan_house_bot_shot() {
            let blend = 1.0 - (-12.0 * dt).exp();
            let mut diff = plan_yaw - self.cue_yaw;
            while diff > std::f32::consts::PI {
                diff -= std::f32::consts::TAU;
            }
            while diff < -std::f32::consts::PI {
                diff += std::f32::consts::TAU;
            }
            self.cue_yaw += diff * blend;
            let pull_t = ((0.55 - self.bot_think_timer) / 0.55).clamp(0.0, 1.0);
            self.cue_power = plan_power * pull_t;
            self.aim_active = true;
        }
        if self.bot_think_timer > 0.0 {
            return false;
        }
        self.bot_think_timer = 0.85;

        if self.phase == PoolPhase::BallInHand {
            let (sx, sz) = find_nearest_cue_spot(&self.balls, 0.0, -TABLE_HALF_LENGTH * 0.5);
            self.place_cue(sx, sz);
        }

        let (yaw, power) = self.plan_house_bot_shot().unwrap_or((0.0, 0.85));
        self.shoot(yaw, power).is_ok()
    }

    fn plan_house_bot_shot(&self) -> Option<(f32, f32)> {
        let cue = self
            .balls
            .iter()
            .find(|b| b.id == 0 && !b.pocketed && b.stage == BallStage::Table)
            .copied()?;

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

        if let Some((_, y, p)) = best_shot {
            Some((y, p))
        } else if let Some(target) = legal_targets.first() {
            let yaw = (target.x - cue.x).atan2(target.z - cue.z);
            Some((yaw, 0.72))
        } else {
            Some((0.0, 0.85))
        }
    }
}

/// Simulates a pocketed ball dropping onto its rubber boot, rolling down one of the 6 converging
/// internal return chutes, dropping onto the wide sloped receiving floor, and settling smoothly
/// in the `+X` ball-return tray (`floorY = 0.33`).
fn step_return_ball(
    b: &mut PoolBall,
    chutes: &[ReturnChuteSpec; 6],
    h: f32,
    pending_audio: &mut Vec<((u8, u8), PoolAudioEvent)>,
) {
    let chute = chutes[(b.chute_pocket as usize).min(chutes.len() - 1)];
    b.vy -= GRAVITY * h;
    b.x += b.vx * h;
    b.y += b.vy * h;
    b.z += b.vz * h;
    b.q = integrate_ball_roll(b.q, b.vx, b.vz, h);

    // Determine which segment of the internal return path the ball is currently in:
    // Segment A: Pocket boot & converging chute (`start -> end`, y: 0.60 -> 0.55)
    // Segment B: Wide receiving floor (`[-0.30, 0.465] -> [0.58, 0.395]`)
    // Segment C: `+X` return tray (`x: 0.55..0.75, z: -0.30..0.30, floorY: 0.33`)
    let cx = chute.end[0] - chute.start[0];
    let cz = chute.end[2] - chute.start[2];
    let clen = cx.hypot(cz).max(1e-5);
    let ux = cx / clen;
    let uz = cz / clen;
    let proj = (b.x - chute.start[0]) * ux + (b.z - chute.start[2]) * uz;
    let on_chute = !b.return_hit_floor && proj <= clen + 0.02 && b.y >= 0.52;

    if on_chute {
        let t = (proj / clen).clamp(0.0, 1.0);
        let chute_y = chute.start[1] + (chute.end[1] - chute.start[1]) * t;
        let floor_y = chute_y + BALL_RADIUS;

        // Lateral containment inside 0.09m chute channel
        let rx = -uz;
        let rz = ux;
        let lat = (b.x - chute.start[0]) * rx + (b.z - chute.start[2]) * rz;
        let max_lat = (RETURN_CHANNEL_WIDTH * 0.5 - BALL_RADIUS).max(0.01);
        if lat.abs() > max_lat {
            let sign = lat.signum();
            let push = lat - sign * max_lat;
            b.x -= rx * push;
            b.z -= rz * push;
            let vlat = b.vx * rx + b.vz * rz;
            if vlat * sign > 0.0 {
                b.vx -= 1.25 * vlat * rx;
                b.vz -= 1.25 * vlat * rz;
            }
        }

        if b.y <= floor_y {
            let impact = -b.vy;
            b.y = floor_y;
            if impact > 0.25 {
                pending_audio.push((
                    (b.id, 253),
                    PoolAudioEvent::ReturnDrop {
                        speed: impact.min(3.0),
                        ball_id: b.id,
                        pos: [b.x, b.y, b.z],
                    },
                ));
            }
            b.vy = (impact * 0.12).max(0.0);
            // Gravity component along sloped chute toward table center
            let slope_accel = 1.65;
            b.vx += ux * slope_accel * h;
            b.vz += uz * slope_accel * h;
            // Gentle damping
            let damp = (1.0 - 0.65 * h).max(0.0);
            b.vx *= damp;
            b.vz *= damp;
        }
        return;
    }

    // Segment B: Wide receiving floor (`x: -0.30..0.58, z: -0.25..0.25, y: 0.465 -> 0.395`)
    if b.x < 0.56 {
        let tx = ((b.x - (-0.30)) / (0.58 - (-0.30))).clamp(0.0, 1.0);
        let rec_y = 0.465 + (0.395 - 0.465) * tx;
        let floor_y = rec_y + BALL_RADIUS;

        // Keep within 0.50m wide receiving floor
        let max_z = 0.25 - BALL_RADIUS;
        if b.z.abs() > max_z {
            b.z = b.z.clamp(-max_z, max_z);
            b.vz = -b.vz * 0.25;
        }
        if b.x < -0.30 + BALL_RADIUS {
            b.x = -0.30 + BALL_RADIUS;
            if b.vx < 0.0 {
                b.vx = -b.vx * 0.2;
            }
        }

        if b.y <= floor_y {
            let impact = -b.vy;
            b.y = floor_y;
            if !b.return_hit_floor {
                b.return_hit_floor = true;
                pending_audio.push((
                    (b.id, 252),
                    PoolAudioEvent::ReturnFloor {
                        speed: impact.clamp(0.75, 3.5),
                        ball_id: b.id,
                        pos: [b.x, b.y, b.z],
                    },
                ));
            }
            b.vy = (impact * 0.10).max(0.0);
            // Roll toward +X return tray
            b.vx += 1.45 * h;
            // Gentle steering toward tray z slot so balls spread cleanly across tray
            let slot = stored_ball_position(b.id);
            b.vz += (slot[2] - b.z) * 1.2 * h;
            let damp = (1.0 - 0.55 * h).max(0.0);
            b.vx *= damp;
            b.vz *= damp;
        }
        return;
    }

    // Segment C: +X return tray (`x: 0.55..0.75, z: -0.30..0.30, floorY = TRAY_FLOOR_Y = 0.33`)
    let floor_y = TRAY_FLOOR_Y + BALL_RADIUS;
    if b.y <= floor_y {
        let impact = -b.vy;
        b.y = floor_y;
        if impact > 0.22 {
            pending_audio.push((
                (b.id, 253),
                PoolAudioEvent::ReturnDrop {
                    speed: impact.min(2.5),
                    ball_id: b.id,
                    pos: [b.x, b.y, b.z],
                },
            ));
        }
        b.vy = 0.0;
        let damp = (1.0 - 3.2 * h).max(0.0);
        b.vx *= damp;
        b.vz *= damp;
    }

    // Tray wall bounds
    let min_x = 0.55 + BALL_RADIUS;
    let max_x = 0.75 - BALL_RADIUS;
    let max_z = 0.29 - BALL_RADIUS;
    if b.x < min_x {
        b.x = min_x;
        b.vx = b.vx.abs() * 0.25;
    } else if b.x > max_x {
        b.x = max_x;
        b.vx = -b.vx.abs() * 0.25;
    }
    if b.z < -max_z {
        b.z = -max_z;
        b.vz = b.vz.abs() * 0.25;
    } else if b.z > max_z {
        b.z = max_z;
        b.vz = -b.vz.abs() * 0.25;
    }

    let spd = b.vx.hypot(b.vz);
    if is_in_return_tray(b.x, b.y, b.z) && (b.y - floor_y).abs() < 0.004 && spd < 0.045 {
        b.vx = 0.0;
        b.vy = 0.0;
        b.vz = 0.0;
        b.y = floor_y;
        b.stage = BallStage::Stored;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_stage_ball_drop_falling_return_stored_and_audio_events() {
        let mut tbl = PoolTableState::new(1, false);
        tbl.start_match("p1", "p2").unwrap();

        // Position ball 1 right at the +X side pocket lip and drive it in
        if let Some(b1) = tbl.balls.iter_mut().find(|b| b.id == 1) {
            b1.x = TABLE_HALF_WIDTH - 0.02;
            b1.z = 0.0;
            b1.vx = 1.6;
            b1.vz = 0.0;
        }
        // Keep cue ball stationary so turn resolves while ball 1 is still rolling down the chute
        tbl.phase = PoolPhase::Rolling;
        tbl.active_shot.first_contact = Some(1);

        let mut saw_falling = false;
        let mut saw_return = false;
        let mut saw_stored = false;
        let mut saw_pocket_audio = false;
        let mut saw_floor_audio = false;
        let mut saw_return_roll_speed = false;

        for _ in 0..450 {
            tbl.step(1.0 / 60.0);
            for ev in tbl.drain_audio_events() {
                match ev {
                    PoolAudioEvent::PocketDrop { ball_id: 1, .. } => saw_pocket_audio = true,
                    PoolAudioEvent::ReturnFloor { ball_id: 1, .. } => saw_floor_audio = true,
                    _ => {}
                }
            }
            if tbl.return_roll_speed > 0.05 {
                saw_return_roll_speed = true;
            }
            let b1 = tbl.balls.iter().find(|b| b.id == 1).unwrap();
            match b1.stage {
                BallStage::Falling => saw_falling = true,
                BallStage::Return => saw_return = true,
                BallStage::Stored => {
                    saw_stored = true;
                    break;
                }
                BallStage::Table => {}
            }
        }

        assert!(saw_falling, "ball must transition Table -> Falling");
        assert!(saw_return, "ball must transition Falling -> Return");
        assert!(saw_stored, "ball must transition Return -> Stored in +X tray");
        assert!(saw_pocket_audio, "must emit PocketDrop audio event");
        assert!(saw_floor_audio, "must emit ReturnFloor audio event");
        assert!(saw_return_roll_speed, "must track continuous return_roll_speed");

        let b1 = tbl.balls.iter().find(|b| b.id == 1).unwrap();
        assert!(is_in_return_tray(b1.x, b1.y, b1.z));
        assert!((b1.y - (TRAY_FLOOR_Y + BALL_RADIUS)).abs() < 0.005);
    }

    #[test]
    fn audio_event_cooldown_enforces_50ms_per_pair() {
        let mut tbl = PoolTableState::new(1, false);
        tbl.sim_time = 1.0;
        let ev = PoolAudioEvent::BallImpact {
            speed: 2.0,
            pair: (0, 1),
            pos: [0.0, BALL_Y, 0.0],
        };
        tbl.emit_audio_with_cooldown((0, 1), ev);
        tbl.sim_time = 1.02; // 20ms later -> suppressed
        tbl.emit_audio_with_cooldown((0, 1), ev);
        assert_eq!(tbl.audio_events.len(), 1);

        tbl.sim_time = 1.06; // 60ms later -> emitted
        tbl.emit_audio_with_cooldown((0, 1), ev);
        assert_eq!(tbl.audio_events.len(), 2);
    }

    #[test]
    fn cue_contact_follow_through_is_40ms_quadratic() {
        let mut tbl = PoolTableState::new(1, false);
        tbl.start_match("p1", "p2").unwrap();
        tbl.shoot(0.0, 0.8).unwrap();
        assert_eq!(tbl.strike_anim, 1.0);
        let vis0 = tbl.cue_visual_state().unwrap();
        assert!((vis0.pull - 0.8).abs() < 1e-3);

        // At 20ms (halfway through 40ms), pull = 0.8 * (0.5)^2 = 0.2
        tbl.step(0.020);
        let vis_mid = tbl.cue_visual_state().unwrap();
        assert!((vis_mid.pull - 0.2).abs() < 0.03);

        // After 45ms, strike_anim is 0 and cue hides while balls roll
        tbl.step(0.025);
        assert_eq!(tbl.strike_anim, 0.0);
        assert!(tbl.cue_visual_state().is_none());
    }
}
