//! Client-side GoldSrc `schmovement` prediction, 128-tick history, 6-tick redundant bundles,
//! rewind/replay reconciliation, and `ServerInputQueue`. Pure Rust, WASM-safe.

use crate::protocol::{INPUT_REDUNDANCY_COUNT, InputTick, OwnerSnapshot};
use std::collections::VecDeque;
use wv_core::collision::CollisionWorld;
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_core::{UNITS_PER_METRE, Vec3};

pub const PHYSICS_TICK_HZ: u16 = 100;
pub const PHYSICS_DT: f32 = 1.0 / (PHYSICS_TICK_HZ as f32);
pub const MAX_CMD_HISTORY: usize = 128;
pub const RECONCILE_POS_THRESHOLD_M: f32 = 0.03;
pub const RECONCILE_VEL_THRESHOLD_MPS: f32 = 0.25;
pub const VISUAL_ERROR_HALF_LIFE_S: f32 = 0.045;
pub const VISUAL_ERROR_SNAP_THRESHOLD_M: f32 = 3.0;

pub const MAX_SERVER_INPUT_QUEUE: usize = 16;
pub const MAX_SERVER_STEPS_PER_TICK: usize = 4;
pub const MAX_FUTURE_TICK_JUMP: u32 = 256;

#[inline]
fn seq_gt(a: u32, b: u32) -> bool {
    a != b && a.wrapping_sub(b) < 0x8000_0000
}

#[derive(Clone, Copy, Debug)]
pub struct PredictedCmd {
    pub input: InputTick,
    pub speed_scale: f32,
    pub post_pos: Vec3,
    pub post_vel: Vec3,
    pub post_on_ground: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ReconcileOutcome {
    pub matched_tick: bool,
    pub corrected: bool,
    pub teleported: bool,
    pub pos_error_m: f32,
    pub vel_error_mps: f32,
}

#[derive(Clone, Debug)]
pub struct ClientPredictor {
    pub next_tick: u32,
    pub cmd_history: VecDeque<PredictedCmd>,
    pub sim_state: GoldSrcMovementState,
    pub visual_error: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub health: u8,
    pub last_teleport_seq: u8,
    pub last_acked_tick: Option<u32>,
    pub reconcile_count: u64,
    pub reconcile_max_err_m: f32,
    pub config: GoldSrcMovementConfig,
    pub units_per_metre: f32,
}

impl ClientPredictor {
    pub fn new(origin: Vec3, config: GoldSrcMovementConfig, units_per_metre: f32) -> Self {
        Self {
            next_tick: 1,
            cmd_history: VecDeque::with_capacity(MAX_CMD_HISTORY),
            sim_state: GoldSrcMovementState::new(origin),
            visual_error: Vec3::ZERO,
            yaw: 0.0,
            pitch: 0.0,
            health: 100,
            last_teleport_seq: 0,
            last_acked_tick: None,
            reconcile_count: 0,
            reconcile_max_err_m: 0.0,
            config,
            units_per_metre: units_per_metre.max(1.0),
        }
    }

    pub fn predict_tick(
        &mut self,
        input: GoldSrcMovementInput,
        pitch: f32,
        collision: &CollisionWorld,
    ) -> Vec<InputTick> {
        let tick = self.next_tick;
        self.next_tick = self.next_tick.wrapping_add(1).max(1);
        self.yaw = if input.yaw.is_finite() { input.yaw } else { self.yaw };
        self.pitch = if pitch.is_finite() { pitch } else { self.pitch };

        let speed_scale = if input.speed_scale.is_finite() && input.speed_scale > 0.0 {
            input.speed_scale
        } else {
            1.0
        };
        let clean_input = GoldSrcMovementInput {
            forward: if input.forward.is_finite() { input.forward } else { 0.0 },
            side: if input.side.is_finite() { input.side } else { 0.0 },
            yaw: self.yaw,
            jump: input.jump,
            speed_scale,
        };

        self.sim_state = step_goldsrc_player(
            |a, b| collision.trace_player(a, b),
            self.sim_state,
            clean_input,
            PHYSICS_DT,
            &self.config,
        );

        let wire_tick = InputTick {
            tick,
            forward: clean_input.forward,
            side: clean_input.side,
            jump: clean_input.jump,
            yaw: clean_input.yaw,
            pitch: self.pitch,
        };

        if self.cmd_history.len() >= MAX_CMD_HISTORY {
            self.cmd_history.pop_front();
        }
        self.cmd_history.push_back(PredictedCmd {
            input: wire_tick,
            speed_scale,
            post_pos: self.sim_state.origin,
            post_vel: self.sim_state.velocity,
            post_on_ground: self.sim_state.on_ground,
        });

        self.build_redundant_bundle()
    }

    pub fn build_redundant_bundle(&self) -> Vec<InputTick> {
        let total = self.cmd_history.len();
        let start = total.saturating_sub(INPUT_REDUNDANCY_COUNT);
        self.cmd_history
            .iter()
            .skip(start)
            .map(|c| c.input)
            .collect()
    }

    pub fn reconcile(
        &mut self,
        snap: &OwnerSnapshot,
        collision: &CollisionWorld,
    ) -> ReconcileOutcome {
        self.health = snap.health;
        if !snap.pos.x.is_finite()
            || !snap.pos.y.is_finite()
            || !snap.pos.z.is_finite()
            || !snap.vel.x.is_finite()
            || !snap.vel.y.is_finite()
            || !snap.vel.z.is_finite()
        {
            return ReconcileOutcome::default();
        }
        let upm = if self.units_per_metre.is_finite() {
            self.units_per_metre.max(1.0)
        } else {
            UNITS_PER_METRE
        };

        if snap.teleport_seq != self.last_teleport_seq {
            self.last_teleport_seq = snap.teleport_seq;
            self.last_acked_tick = (snap.server_tick != 0).then_some(snap.server_tick);
            self.cmd_history.clear();
            self.visual_error = Vec3::ZERO;
            self.sim_state.origin = snap.pos;
            self.sim_state.velocity = snap.vel;
            self.sim_state.on_ground = snap.grounded;
            return ReconcileOutcome {
                matched_tick: true,
                corrected: true,
                teleported: true,
                pos_error_m: 0.0,
                vel_error_mps: 0.0,
            };
        }

        let Some(match_idx) = self
            .cmd_history
            .iter()
            .position(|c| c.input.tick == snap.server_tick)
        else {
            if self.cmd_history.is_empty() && snap.server_tick == 0 {
                self.sim_state.origin = snap.pos;
                self.sim_state.velocity = snap.vel;
                self.sim_state.on_ground = snap.grounded;
                return ReconcileOutcome::default();
            }
            if snap.server_tick != 0
                && self
                    .last_acked_tick
                    .is_some_and(|last| snap.server_tick != last && !seq_gt(snap.server_tick, last))
            {
                return ReconcileOutcome::default();
            }
            let pos_error_m = (self.sim_state.origin - snap.pos).len() / upm;
            let vel_error_mps = (self.sim_state.velocity - snap.vel).len() / upm;
            let diverged = pos_error_m > RECONCILE_POS_THRESHOLD_M
                || vel_error_mps > RECONCILE_VEL_THRESHOLD_MPS;
            let stalled_or_desynced =
                if snap.server_tick == 0 || self.last_acked_tick == Some(snap.server_tick) {
                    self.cmd_history.is_empty() || self.cmd_history.len() >= MAX_CMD_HISTORY / 2
                } else {
                    true
                };
            if stalled_or_desynced && diverged {
                self.reconcile_count += 1;
                self.reconcile_max_err_m = self.reconcile_max_err_m.max(pos_error_m);
                let pre_pos = self.sim_state.origin;
                self.sim_state.origin = snap.pos;
                self.sim_state.velocity = snap.vel;
                self.sim_state.on_ground = snap.grounded;
                self.cmd_history.clear();
                if snap.server_tick != 0 {
                    self.last_acked_tick = Some(snap.server_tick);
                }
                let delta = pre_pos - self.sim_state.origin;
                self.visual_error = self.visual_error + delta;
                if self.visual_error.len() / upm > VISUAL_ERROR_SNAP_THRESHOLD_M {
                    self.visual_error = Vec3::ZERO;
                }
                return ReconcileOutcome {
                    matched_tick: false,
                    corrected: true,
                    teleported: false,
                    pos_error_m,
                    vel_error_mps,
                };
            }
            return ReconcileOutcome::default();
        };

        self.last_acked_tick = Some(snap.server_tick);
        let matched = self.cmd_history[match_idx];
        let pos_error_m = (matched.post_pos - snap.pos).len() / upm;
        let vel_error_mps = (matched.post_vel - snap.vel).len() / upm;

        // Drop acknowledged ticks `0..=match_idx`
        for _ in 0..=match_idx {
            self.cmd_history.pop_front();
        }

        if pos_error_m <= RECONCILE_POS_THRESHOLD_M && vel_error_mps <= RECONCILE_VEL_THRESHOLD_MPS
        {
            return ReconcileOutcome {
                matched_tick: true,
                corrected: false,
                teleported: false,
                pos_error_m,
                vel_error_mps,
            };
        }

        self.reconcile_count += 1;
        self.reconcile_max_err_m = self.reconcile_max_err_m.max(pos_error_m);

        let pre_pos = self.sim_state.origin;
        self.sim_state.origin = snap.pos;
        self.sim_state.velocity = snap.vel;
        self.sim_state.on_ground = snap.grounded;

        for cmd in self.cmd_history.iter_mut() {
            let input = GoldSrcMovementInput {
                forward: cmd.input.forward,
                side: cmd.input.side,
                yaw: cmd.input.yaw,
                jump: cmd.input.jump,
                speed_scale: cmd.speed_scale,
            };
            self.sim_state = step_goldsrc_player(
                |a, b| collision.trace_player(a, b),
                self.sim_state,
                input,
                PHYSICS_DT,
                &self.config,
            );
            cmd.post_pos = self.sim_state.origin;
            cmd.post_vel = self.sim_state.velocity;
            cmd.post_on_ground = self.sim_state.on_ground;
        }

        let delta = pre_pos - self.sim_state.origin;
        self.visual_error = self.visual_error + delta;
        if self.visual_error.len() / upm > VISUAL_ERROR_SNAP_THRESHOLD_M {
            self.visual_error = Vec3::ZERO;
        }

        ReconcileOutcome {
            matched_tick: true,
            corrected: true,
            teleported: false,
            pos_error_m,
            vel_error_mps,
        }
    }

    pub fn decay_visual_error(&mut self, render_dt: f32) {
        if !render_dt.is_finite() || render_dt <= 0.0 {
            return;
        }
        let factor = 0.5_f32.powf(render_dt / VISUAL_ERROR_HALF_LIFE_S);
        self.visual_error = self.visual_error.scale(factor);
        if self.visual_error.len() < 1e-4 {
            self.visual_error = Vec3::ZERO;
        }
    }

    pub fn render_origin(&self) -> Vec3 {
        self.sim_state.origin + self.visual_error
    }
}

#[derive(Clone, Debug, Default)]
pub struct ServerInputQueue {
    pub last_server_tick: u32,
    pub highest_enqueued_tick: u32,
    pub queue: VecDeque<InputTick>,
}

impl ServerInputQueue {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push_bundle(&mut self, bundle: &[InputTick]) {
        for &inp in bundle {
            let delta = inp.tick.wrapping_sub(self.last_server_tick);
            if delta == 0 || delta > MAX_FUTURE_TICK_JUMP {
                continue;
            }
            if self.queue.iter().any(|q| q.tick == inp.tick) {
                continue;
            }
            if self.queue.len() >= MAX_SERVER_INPUT_QUEUE {
                let front_delta = self
                    .queue
                    .front()
                    .map_or(0, |q| q.tick.wrapping_sub(self.last_server_tick));
                if delta <= front_delta {
                    continue;
                }
                self.queue.pop_front();
            }
            let insert_idx = self
                .queue
                .partition_point(|q| q.tick.wrapping_sub(self.last_server_tick) < delta);
            self.queue.insert(insert_idx, inp);
        }
        self.highest_enqueued_tick = self
            .queue
            .back()
            .map_or(self.last_server_tick, |q| q.tick);
    }

    pub fn drain_for_tick(&mut self) -> Vec<InputTick> {
        let len = self.queue.len();
        if len == 0 {
            return Vec::new();
        }
        let steps = if len <= 2 {
            1
        } else {
            (len - 1).min(MAX_SERVER_STEPS_PER_TICK)
        };
        let mut out = Vec::with_capacity(steps);
        for _ in 0..steps {
            if let Some(inp) = self.queue.pop_front() {
                if seq_gt(inp.tick, self.last_server_tick) {
                    self.last_server_tick = inp.tick;
                }
                out.push(inp);
            }
        }
        self.highest_enqueued_tick = self
            .queue
            .back()
            .map_or(self.last_server_tick, |q| q.tick);
        out
    }

    pub fn len(&self) -> usize {
        self.queue.len()
    }

    pub fn is_empty(&self) -> bool {
        self.queue.is_empty()
    }
}
