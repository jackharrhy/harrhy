//! Snapshot `InterpolationBuffer` (clock-offset lerp + idle gap hold + shortest-arc yaw)
//! and `BagDeadReckoning` (Z-up ballistic extrapolation + smooth transition blend).

use crate::wire::wrap_angle_rad;
use std::collections::VecDeque;
use wv_core::{UNITS_PER_METRE, Vec3};

pub const CLOCK_OFFSET_LERP: f64 = 0.05;
pub const CLOCK_OFFSET_SNAP_S: f64 = 0.25;
pub const PLAYER_INTERP_DELAY_S: f64 = 0.10;
pub const PLAYER_UPDATE_INTERVAL_S: f64 = 1.0 / 30.0;
pub const BAG_INTERP_DELAY_S: f64 = 0.06;
pub const BAG_UPDATE_INTERVAL_S: f64 = 1.0 / 50.0;

pub const MAX_EXTRAPOLATE_S: f64 = 0.14;
pub const BAG_BLEND_HALF_LIFE_S: f32 = 0.045;
pub const BAG_SNAP_THRESHOLD_M: f32 = 3.0;
pub const BAG_DR_GRAVITY_MPS2: f32 = 9.8;
pub const BAG_DR_VZ_THRESHOLD_MPS: f32 = 0.5;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InterpSample {
    pub timestamp: f64,
    pub pos: Vec3,
    pub vel: Vec3,
    pub yaw: f32,
    pub pitch: f32,
}

#[derive(Clone, Debug)]
pub struct InterpolationBuffer {
    pub interp_delay_s: f64,
    pub update_interval_s: f64,
    samples: VecDeque<InterpSample>,
    last_server_time: Option<f64>,
    clock_offset_s: Option<f64>,
}

impl InterpolationBuffer {
    pub fn new(interp_delay_s: f64, update_interval_s: f64) -> Self {
        Self {
            interp_delay_s: interp_delay_s.max(0.0),
            update_interval_s: update_interval_s.max(1e-4),
            samples: VecDeque::with_capacity(32),
            last_server_time: None,
            clock_offset_s: None,
        }
    }

    pub fn for_remote_player() -> Self {
        Self::new(PLAYER_INTERP_DELAY_S, PLAYER_UPDATE_INTERVAL_S)
    }

    pub fn for_dynamic_body() -> Self {
        Self::new(BAG_INTERP_DELAY_S, BAG_UPDATE_INTERVAL_S)
    }

    pub fn clear(&mut self) {
        self.samples.clear();
        self.last_server_time = None;
        self.clock_offset_s = None;
    }

    pub fn len(&self) -> usize {
        self.samples.len()
    }

    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    pub fn oldest(&self) -> Option<&InterpSample> {
        self.samples.front()
    }

    pub fn newest(&self) -> Option<&InterpSample> {
        self.samples.back()
    }

    pub fn add_server_sample(
        &mut self,
        pos: Vec3,
        vel: Vec3,
        yaw: f32,
        pitch: f32,
        server_time: f64,
        local_recv_time: f64,
    ) {
        if !server_time.is_finite()
            || !local_recv_time.is_finite()
            || !vec3_is_finite(pos)
            || !vec3_is_finite(vel)
        {
            return;
        }
        if self
            .last_server_time
            .is_some_and(|prev| server_time <= prev)
        {
            return;
        }
        self.last_server_time = Some(server_time);

        let measured = local_recv_time - server_time;
        let offset = match self.clock_offset_s {
            None => measured,
            Some(prev) if (measured - prev).abs() > CLOCK_OFFSET_SNAP_S => measured,
            Some(prev) => prev + (measured - prev) * CLOCK_OFFSET_LERP,
        };
        self.clock_offset_s = Some(offset);

        let mut mapped_time = server_time + offset;
        if let Some(last) = self.samples.back() {
            if mapped_time <= last.timestamp {
                mapped_time = last.timestamp + 0.0001;
            }
            // Idle pause guard: insert hold sample before large gap so resting entities stay steady.
            if mapped_time - last.timestamp > 2.0 * self.update_interval_s + 0.1 {
                let hold_time = mapped_time - self.update_interval_s;
                if hold_time > last.timestamp {
                    let hold = InterpSample {
                        timestamp: hold_time,
                        ..*last
                    };
                    self.samples.push_back(hold);
                }
            }
        }

        if self.samples.len() >= 64 {
            self.samples.pop_front();
        }
        self.samples.push_back(InterpSample {
            timestamp: mapped_time,
            pos,
            vel,
            yaw: wrap_angle_rad(yaw),
            pitch: if pitch.is_finite() { pitch } else { 0.0 },
        });
    }

    pub fn query(&mut self, local_now_s: f64) -> Option<InterpSample> {
        if self.samples.is_empty() || !local_now_s.is_finite() {
            return None;
        }
        let render_time = local_now_s - self.interp_delay_s;

        // Cull samples strictly older than the left bracket of `render_time`.
        while self.samples.len() >= 2 && self.samples[1].timestamp <= render_time {
            self.samples.pop_front();
        }

        if self.samples.len() == 1 || render_time <= self.samples[0].timestamp {
            let s = self.samples[0];
            return Some(InterpSample {
                timestamp: render_time,
                ..s
            });
        }

        let last = *self.samples.back()?;
        if render_time >= last.timestamp {
            return Some(InterpSample {
                timestamp: render_time,
                ..last
            });
        }

        // Find pair bracketing `render_time`
        for i in 0..(self.samples.len() - 1) {
            let a = self.samples[i];
            let b = self.samples[i + 1];
            if render_time >= a.timestamp && render_time <= b.timestamp {
                let span = (b.timestamp - a.timestamp).max(1e-6);
                let t = ((render_time - a.timestamp) / span).clamp(0.0, 1.0) as f32;
                return Some(InterpSample {
                    timestamp: render_time,
                    pos: lerp_vec3(a.pos, b.pos, t),
                    vel: lerp_vec3(a.vel, b.vel, t),
                    yaw: lerp_angle(a.yaw, b.yaw, t),
                    pitch: lerp_f32(a.pitch, b.pitch, t),
                });
            }
        }

        Some(last)
    }
}

#[derive(Clone, Debug)]
pub struct BagDeadReckoning {
    pub buffer: InterpolationBuffer,
    launch_pos: Vec3,
    launch_vel: Vec3,
    launch_time_s: f64,
    using_launch_dr: bool,
    blend_error: Vec3,
    last_render_pos: Option<Vec3>,
}

impl Default for BagDeadReckoning {
    fn default() -> Self {
        Self::new()
    }
}

impl BagDeadReckoning {
    pub fn new() -> Self {
        Self {
            buffer: InterpolationBuffer::for_dynamic_body(),
            launch_pos: Vec3::ZERO,
            launch_vel: Vec3::ZERO,
            launch_time_s: 0.0,
            using_launch_dr: false,
            blend_error: Vec3::ZERO,
            last_render_pos: None,
        }
    }

    pub fn on_ownership_world(&mut self, pos: Vec3, vel: Vec3, now_s: f64) {
        if !vec3_is_finite(pos) || !vec3_is_finite(vel) || !now_s.is_finite() {
            return;
        }
        self.buffer.clear();
        self.launch_pos = pos;
        self.launch_vel = vel;
        self.launch_time_s = now_s;
        self.using_launch_dr = true;
        self.blend_error = Vec3::ZERO;
        self.last_render_pos = Some(pos);
    }

    pub fn on_snap(&mut self, pos: Vec3) {
        if !vec3_is_finite(pos) {
            return;
        }
        self.buffer.clear();
        self.using_launch_dr = false;
        self.blend_error = Vec3::ZERO;
        self.last_render_pos = Some(pos);
    }

    pub fn add_sample(
        &mut self,
        pos: Vec3,
        vel: Vec3,
        server_time: f64,
        local_recv_time: f64,
    ) {
        self.buffer
            .add_server_sample(pos, vel, 0.0, 0.0, server_time, local_recv_time);
    }

    /// Ballistic step in Z-up `wv-core` coordinates: applies `-9.8 m/s^2` Z gravity
    /// only when `|vz| > 0.5 m/s` so ground-rolling bags do not sink through the floor.
    pub fn ballistic_step(
        origin: Vec3,
        vel: Vec3,
        dt_s: f64,
        units_per_metre: f32,
    ) -> (Vec3, Vec3) {
        let safe_origin = if vec3_is_finite(origin) {
            origin
        } else {
            Vec3::ZERO
        };
        let safe_vel = if vec3_is_finite(vel) {
            vel
        } else {
            Vec3::ZERO
        };
        let upm = if units_per_metre.is_finite() {
            units_per_metre.max(1.0)
        } else {
            UNITS_PER_METRE
        };
        let dt = if dt_s.is_finite() {
            dt_s.clamp(0.0, MAX_EXTRAPOLATE_S) as f32
        } else {
            0.0
        };
        let vz_mps = safe_vel.z.abs() / upm;
        let gravity_z = if vz_mps > BAG_DR_VZ_THRESHOLD_MPS {
            -BAG_DR_GRAVITY_MPS2 * upm
        } else {
            0.0
        };
        let next_pos = Vec3::new(
            safe_origin.x + safe_vel.x * dt,
            safe_origin.y + safe_vel.y * dt,
            safe_origin.z + safe_vel.z * dt + 0.5 * gravity_z * dt * dt,
        );
        let next_vel = Vec3::new(safe_vel.x, safe_vel.y, safe_vel.z + gravity_z * dt);
        if vec3_is_finite(next_pos) && vec3_is_finite(next_vel) {
            (next_pos, next_vel)
        } else {
            (safe_origin, Vec3::ZERO)
        }
    }

    pub fn sample(
        &mut self,
        local_now_s: f64,
        render_dt: f32,
        units_per_metre: f32,
    ) -> Option<(Vec3, Vec3)> {
        if !local_now_s.is_finite() {
            return None;
        }
        let upm = if units_per_metre.is_finite() {
            units_per_metre.max(1.0)
        } else {
            UNITS_PER_METRE
        };
        if render_dt.is_finite() && render_dt > 0.0 {
            let decay = 0.5_f32.powf(render_dt / BAG_BLEND_HALF_LIFE_S);
            self.blend_error = self.blend_error.scale(decay);
            if self.blend_error.len() < 1e-4 {
                self.blend_error = Vec3::ZERO;
            }
        }

        let render_time = local_now_s - self.buffer.interp_delay_s;
        let oldest_time = self.buffer.oldest().map(|s| s.timestamp);
        let newest_sample = self.buffer.newest().copied();

        if self.buffer.len() < 2 || oldest_time.is_some_and(|ot| render_time < ot) {
            if self.using_launch_dr {
                let elapsed = (local_now_s - self.launch_time_s).max(0.0);
                let (pos, vel) = Self::ballistic_step(self.launch_pos, self.launch_vel, elapsed, upm);
                self.last_render_pos = Some(pos);
                return Some((pos + self.blend_error, vel));
            }
            if let Some(newest) = newest_sample {
                self.last_render_pos = Some(newest.pos);
                return Some((newest.pos + self.blend_error, newest.vel));
            }
            return None;
        }

        if self.using_launch_dr {
            // Transition smoothly from launch DR to snapshot interpolation
            self.using_launch_dr = false;
            if let (Some(prev_pos), Some(sampled)) = (self.last_render_pos, self.buffer.query(local_now_s)) {
                let err = prev_pos - sampled.pos;
                if err.len() / upm <= BAG_SNAP_THRESHOLD_M {
                    self.blend_error = err;
                } else {
                    self.blend_error = Vec3::ZERO;
                }
                self.last_render_pos = Some(sampled.pos);
                return Some((sampled.pos + self.blend_error, sampled.vel));
            }
        }

        if let Some(newest) = newest_sample
            && render_time > newest.timestamp
        {
            let overshoot = render_time - newest.timestamp;
            let newest_speed_mps = newest.vel.len() / upm;
            if overshoot >= 0.25 && newest_speed_mps < 0.25 {
                self.buffer.clear();
                self.last_render_pos = Some(newest.pos);
                return Some((newest.pos + self.blend_error, Vec3::ZERO));
            }
            let (pos, vel) = Self::ballistic_step(newest.pos, newest.vel, overshoot, upm);
            self.last_render_pos = Some(pos);
            return Some((pos + self.blend_error, vel));
        }

        let sampled = self.buffer.query(local_now_s)?;
        self.last_render_pos = Some(sampled.pos);
        Some((sampled.pos + self.blend_error, sampled.vel))
    }
}

#[inline]
fn vec3_is_finite(v: Vec3) -> bool {
    v.x.is_finite() && v.y.is_finite() && v.z.is_finite()
}

#[inline]
fn lerp_f32(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

#[inline]
fn lerp_vec3(a: Vec3, b: Vec3, t: f32) -> Vec3 {
    Vec3::new(
        lerp_f32(a.x, b.x, t),
        lerp_f32(a.y, b.y, t),
        lerp_f32(a.z, b.z, t),
    )
}

#[inline]
pub fn lerp_angle(a: f32, b: f32, t: f32) -> f32 {
    let d = wrap_angle_rad(b - a);
    wrap_angle_rad(a + d * t)
}
