//! 60-frame sliding-window motion smoothness probe (`ok` / `rough` / `HICCUP`).

use std::collections::{BTreeMap, VecDeque};
use wv_core::{UNITS_PER_METRE, Vec3};

pub const SMOOTHNESS_WINDOW_SIZE: usize = 60;
pub const MOVING_SPEED_MPS: f32 = 1.2;
pub const STALE_STEP_RATIO: f32 = 0.08;
pub const SPIKE_STEP_RATIO: f32 = 2.6;
pub const SPIKE_MIN_STEP_M: f32 = 0.08;

#[derive(Clone, Debug, PartialEq)]
pub struct ProbeMetrics {
    pub moving: u32,
    pub stale: u32,
    pub spikes: u32,
    pub hiccup_pct: f32,
    pub max_step_m: f32,
    pub status: &'static str,
}

impl Default for ProbeMetrics {
    fn default() -> Self {
        Self {
            moving: 0,
            stale: 0,
            spikes: 0,
            hiccup_pct: 0.0,
            max_step_m: 0.0,
            status: "ok",
        }
    }
}

#[derive(Clone, Debug, Default)]
struct TrackedEntity {
    prev_pos_m: Option<Vec3>,
    steps_m: VecDeque<f32>,
    moving: u32,
    stale: u32,
    spikes: u32,
    max_step_m: f32,
}

#[derive(Clone, Debug, Default)]
pub struct SmoothnessProbe {
    tracked: BTreeMap<String, TrackedEntity>,
}

impl SmoothnessProbe {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&mut self) {
        self.tracked.clear();
    }

    /// Records a frame position in world units (`qu`), converting to metres with `units_per_metre`.
    pub fn record_units(&mut self, key: &str, pos_units: Vec3, delta_s: f32, units_per_metre: f32) {
        let upm = if units_per_metre.is_finite() {
            units_per_metre.max(1.0)
        } else {
            UNITS_PER_METRE
        };
        self.record_meters(key, pos_units.scale(1.0 / upm), delta_s);
    }

    /// Records a frame position in metres.
    pub fn record_meters(&mut self, key: &str, pos_m: Vec3, delta_s: f32) {
        if !delta_s.is_finite()
            || delta_s <= 0.0001
            || !pos_m.x.is_finite()
            || !pos_m.y.is_finite()
            || !pos_m.z.is_finite()
        {
            return;
        }
        let entry = self.tracked.entry(key.to_string()).or_default();
        let Some(prev) = entry.prev_pos_m else {
            entry.prev_pos_m = Some(pos_m);
            return;
        };
        entry.prev_pos_m = Some(pos_m);

        let step = (pos_m - prev).len();
        if entry.steps_m.len() >= SMOOTHNESS_WINDOW_SIZE {
            entry.steps_m.pop_front();
        }
        entry.steps_m.push_back(step);

        let avg_step = if entry.steps_m.is_empty() {
            step
        } else {
            entry.steps_m.iter().sum::<f32>() / (entry.steps_m.len() as f32)
        };
        let speed = step / delta_s;
        let avg_speed = avg_step / delta_s;

        if speed >= MOVING_SPEED_MPS || avg_speed >= MOVING_SPEED_MPS {
            entry.moving += 1;
            entry.max_step_m = entry.max_step_m.max(step);
            if avg_step > 0.005 {
                if step < avg_step * STALE_STEP_RATIO {
                    entry.stale += 1;
                } else if step > avg_step * SPIKE_STEP_RATIO && step > SPIKE_MIN_STEP_M {
                    entry.spikes += 1;
                }
            }
        }
    }

    pub fn metrics(&self, key: &str) -> ProbeMetrics {
        let Some(entry) = self.tracked.get(key) else {
            return ProbeMetrics::default();
        };
        let hiccup_pct = if entry.moving == 0 {
            0.0
        } else {
            ((entry.stale + entry.spikes) as f32 * 100.0) / (entry.moving as f32)
        };
        let status = classify_hiccup(hiccup_pct);
        ProbeMetrics {
            moving: entry.moving,
            stale: entry.stale,
            spikes: entry.spikes,
            hiccup_pct,
            max_step_m: entry.max_step_m,
            status,
        }
    }

    pub fn overall_hiccup_pct(&self) -> f32 {
        let mut total_moving = 0u32;
        let mut total_hiccups = 0u32;
        for entry in self.tracked.values() {
            total_moving += entry.moving;
            total_hiccups += entry.stale + entry.spikes;
        }
        if total_moving == 0 {
            0.0
        } else {
            (total_hiccups as f32 * 100.0) / (total_moving as f32)
        }
    }

    pub fn format_report(&self) -> String {
        let mut lines = Vec::with_capacity(self.tracked.len());
        for key in self.tracked.keys() {
            let m = self.metrics(key);
            lines.push(format!(
                "{key}: {} (moving={} stale={} spikes={} hiccup={:.1}% max={:.3}m)",
                m.status, m.moving, m.stale, m.spikes, m.hiccup_pct, m.max_step_m
            ));
        }
        lines.join("\n")
    }
}

pub const fn classify_hiccup(hiccup_pct: f32) -> &'static str {
    if hiccup_pct < 2.0 {
        "ok"
    } else if hiccup_pct < 8.0 {
        "rough"
    } else {
        "HICCUP"
    }
}
