//! EWMA RTT, p95 RTT, RFC 3550-style jitter, packet loss %, and `ConnectionQuality`.

use crate::protocol::ConnectionQuality;
use std::collections::VecDeque;

const MAX_RTT_SAMPLES: usize = 64;
const MAX_DELIVERY_WINDOW: usize = 64;

#[derive(Clone, Debug, Default)]
pub struct NetStats {
    pub rtt_avg_ms: f32,
    pub jitter_ms: f32,
    pub loss_pct: f32,
    pub last_rtt_ms: f32,
    pub reconcile_count: u64,
    pub reconcile_max_err_m: f32,
    has_rtt: bool,
    rtt_samples: VecDeque<f32>,
    delivery_window: VecDeque<bool>,
}

impl NetStats {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn record_rtt(&mut self, rtt_ms: f32) {
        if !rtt_ms.is_finite() || rtt_ms < 0.0 {
            return;
        }
        let sample = rtt_ms.min(10_000.0);
        if !self.has_rtt {
            self.rtt_avg_ms = sample;
            self.jitter_ms = 0.0;
            self.has_rtt = true;
        } else {
            let diff = (sample - self.last_rtt_ms).abs();
            self.jitter_ms += (diff - self.jitter_ms) / 16.0;
            self.rtt_avg_ms += (sample - self.rtt_avg_ms) * 0.125;
        }
        self.last_rtt_ms = sample;
        if self.rtt_samples.len() >= MAX_RTT_SAMPLES {
            self.rtt_samples.pop_front();
        }
        self.rtt_samples.push_back(sample);
    }

    pub fn record_delivery(&mut self, delivered: bool) {
        if self.delivery_window.len() >= MAX_DELIVERY_WINDOW {
            self.delivery_window.pop_front();
        }
        self.delivery_window.push_back(delivered);
        let total = self.delivery_window.len();
        if total > 0 {
            let lost = self.delivery_window.iter().filter(|&&ok| !ok).count();
            self.loss_pct = (lost as f32 * 100.0) / (total as f32);
        }
    }

    pub fn set_loss_pct(&mut self, loss_pct: f32) {
        if loss_pct.is_finite() {
            self.loss_pct = loss_pct.clamp(0.0, 100.0);
        }
    }

    pub fn record_reconcile(&mut self, err_m: f32) {
        self.reconcile_count += 1;
        if err_m.is_finite() {
            self.reconcile_max_err_m = self.reconcile_max_err_m.max(err_m.max(0.0));
        }
    }

    pub fn rtt_p95_ms(&self) -> f32 {
        if self.rtt_samples.is_empty() {
            return self.rtt_avg_ms;
        }
        let mut sorted: Vec<f32> = self.rtt_samples.iter().copied().collect();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let idx = ((sorted.len() as f32) * 0.95).ceil() as usize;
        sorted[idx.saturating_sub(1).min(sorted.len() - 1)]
    }

    pub fn quality(&self) -> ConnectionQuality {
        ConnectionQuality::classify(self.rtt_avg_ms, self.jitter_ms, self.loss_pct)
    }
}
