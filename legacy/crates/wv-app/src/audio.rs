//! Native Pool Audio Engine powered by `rodio` + the 9 archived WAV recordings
//! from `assets/world/audio/pool/`, implementing the exact `packages/pool/src/audio/mix.ts`
//! velocity→gain/pitch curves, alternating samples, distance attenuation, and continuous
//! felt/cabinet rolling loops.
//!
//! Fails silently/gracefully in headless `--snap`, CI, or wasm32 environments with no audio output.

use wv_core::entities::pool::PoolAudioEvent;

pub const WAV_IMPACT: &[u8] = include_bytes!("../../../assets/world/audio/pool/impact.wav");
pub const WAV_IMPACT_DRY: &[u8] = include_bytes!("../../../assets/world/audio/pool/impact-dry.wav");
pub const WAV_CUE: &[u8] = include_bytes!("../../../assets/world/audio/pool/cue.wav");
pub const WAV_CUE_CLOTH: &[u8] = include_bytes!("../../../assets/world/audio/pool/cue-cloth.wav");
pub const WAV_FELT: &[u8] = include_bytes!("../../../assets/world/audio/pool/felt.wav");
pub const WAV_POCKET: &[u8] = include_bytes!("../../../assets/world/audio/pool/pocket.wav");
pub const WAV_RETURN: &[u8] = include_bytes!("../../../assets/world/audio/pool/return.wav");
pub const WAV_FELT_ROLL: &[u8] = include_bytes!("../../../assets/world/audio/pool/felt-roll.wav");
pub const WAV_RETURN_ROLL: &[u8] =
    include_bytes!("../../../assets/world/audio/pool/rolling-loop.wav");

const MASTER_GAIN: f32 = 0.65;
#[cfg(not(target_arch = "wasm32"))]
const MAX_IMPACT_VOICES: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ImpactMix {
    pub gain: f32,
    pub rate: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RollingMix {
    pub gain: f32,
    pub rate: f32,
}

/// Distance attenuation matching `apps/world/app/audio-mix.ts`:
/// `1 / (1 + 1.3 * (clamp(distance, 1, 30) - 1))`.
#[inline]
pub fn distance_attenuation(distance_m: f32) -> f32 {
    if !distance_m.is_finite() {
        return 1.0;
    }
    let d = distance_m.clamp(1.0, 30.0);
    1.0 / (1.0 + 1.3 * (d - 1.0))
}

/// Computes velocity→gain/pitch curve matching `packages/pool/src/audio/mix.ts`.
pub fn compute_impact_mix(event: PoolAudioEvent, distance_m: f32, jitter_seed: u32) -> Option<ImpactMix> {
    let raw_speed = match event {
        PoolAudioEvent::CueStrike { speed, .. }
        | PoolAudioEvent::BallImpact { speed, .. }
        | PoolAudioEvent::RailImpact { speed, .. }
        | PoolAudioEvent::PocketDrop { speed, .. }
        | PoolAudioEvent::ReturnFloor { speed, .. }
        | PoolAudioEvent::ReturnDrop { speed, .. } => speed,
    };
    if !raw_speed.is_finite() || raw_speed < 0.035 {
        return None;
    }
    let s = raw_speed.clamp(0.0, 6.0);
    let (scale, base_rate, is_ball, is_cue) = match event {
        PoolAudioEvent::CueStrike { .. } => (0.65, 0.97, false, true),
        PoolAudioEvent::BallImpact { .. } => (0.80, 0.97, true, false),
        PoolAudioEvent::RailImpact { .. } => (0.24, 1.08, false, false),
        PoolAudioEvent::PocketDrop { .. } => (0.38, 0.62, false, false),
        PoolAudioEvent::ReturnFloor { .. } => (0.48, 0.52, false, false),
        PoolAudioEvent::ReturnDrop { .. } => (0.028, 0.72, false, false),
    };

    let base_gain = if is_ball {
        scale * ((s - 0.035) / 4.0).clamp(0.0, 1.0).powf(1.5)
    } else {
        scale * (1.0 - (-s * 0.75).exp())
    };

    // Deterministic lightweight ±5% gain jitter and ±4% / ±2.5% pitch jitter
    let h1 = ((jitter_seed.wrapping_mul(1664525).wrapping_add(1013904223)) >> 16) as f32 / 65535.0;
    let h2 = ((jitter_seed.wrapping_mul(22695477).wrapping_add(1)) >> 16) as f32 / 65535.0;
    let gain_jitter = 1.0 + (h1 * 2.0 - 1.0) * 0.05;
    let rate_jitter_amp = if is_cue { 0.04 } else { 0.025 };
    let rate_jitter = 1.0 + (h2 * 2.0 - 1.0) * rate_jitter_amp;

    let att = distance_attenuation(distance_m);
    let gain = (base_gain * gain_jitter * att * MASTER_GAIN).clamp(0.0, 1.0);
    if gain <= 1e-4 {
        return None;
    }
    let rate = ((base_rate + s.min(5.0) * 0.035) * rate_jitter).clamp(0.4, 2.0);
    Some(ImpactMix { gain, rate })
}

/// Computes continuous rolling loop gain and pitch rate matching `packages/pool/src/audio/mix.ts`.
pub fn compute_rolling_mix(speed: f32, cabinet: bool, distance_m: f32) -> RollingMix {
    if !speed.is_finite() || speed <= 0.045 {
        return RollingMix {
            gain: 0.0,
            rate: 0.75,
        };
    }
    let scale = if cabinet { 0.12 } else { 0.075 };
    let att = distance_attenuation(distance_m);
    let gain = ((speed / 1.5).min(1.0).powf(0.8) * scale * att * MASTER_GAIN).clamp(0.0, 1.0);
    let rate = (0.75 + speed * 0.2).clamp(0.75, 1.5);
    RollingMix { gain, rate }
}

#[cfg(not(target_arch = "wasm32"))]
struct NativeBackend {
    _stream: rodio::OutputStream,
    handle: rodio::OutputStreamHandle,
    impact_sinks: Vec<rodio::Sink>,
    felt_loop: Option<rodio::Sink>,
    return_loop: Option<rodio::Sink>,
}

#[cfg(not(target_arch = "wasm32"))]
impl NativeBackend {
    fn try_init() -> Option<Self> {
        if cfg!(test) || std::env::var_os("WV_HEADLESS").is_some() {
            return None;
        }
        let (stream, handle) = rodio::OutputStream::try_default().ok()?;
        let felt_loop = Self::make_loop_sink(&handle, WAV_FELT_ROLL);
        let return_loop = Self::make_loop_sink(&handle, WAV_RETURN_ROLL);
        Some(Self {
            _stream: stream,
            handle,
            impact_sinks: Vec::with_capacity(MAX_IMPACT_VOICES),
            felt_loop,
            return_loop,
        })
    }

    fn make_loop_sink(handle: &rodio::OutputStreamHandle, wav_bytes: &'static [u8]) -> Option<rodio::Sink> {
        use rodio::Source;
        let sink = rodio::Sink::try_new(handle).ok()?;
        let dec = rodio::Decoder::new_wav(std::io::Cursor::new(wav_bytes)).ok()?;
        sink.append(dec.repeat_infinite());
        sink.set_volume(0.0);
        Some(sink)
    }

    fn play_oneshot(&mut self, wav_bytes: &'static [u8], mix: ImpactMix) {
        self.impact_sinks.retain(|s| !s.empty());
        if self.impact_sinks.len() >= MAX_IMPACT_VOICES {
            if let Some(oldest) = self.impact_sinks.first() {
                oldest.stop();
            }
            self.impact_sinks.remove(0);
        }
        if let Ok(sink) = rodio::Sink::try_new(&self.handle)
            && let Ok(dec) = rodio::Decoder::new_wav(std::io::Cursor::new(wav_bytes))
        {
            sink.set_speed(mix.rate);
            sink.set_volume(mix.gain);
            sink.append(dec);
            self.impact_sinks.push(sink);
        }
    }

    fn update_loops(&mut self, felt: RollingMix, ret: RollingMix) {
        if let Some(s) = &self.felt_loop {
            s.set_volume(felt.gain);
            s.set_speed(felt.rate);
        }
        if let Some(s) = &self.return_loop {
            s.set_volume(ret.gain);
            s.set_speed(ret.rate);
        }
    }

    fn silence_loops(&mut self) {
        if let Some(s) = &self.felt_loop {
            s.set_volume(0.0);
        }
        if let Some(s) = &self.return_loop {
            s.set_volume(0.0);
        }
    }
}

pub struct PoolAudioEngine {
    pub enabled: bool,
    cue_toggle: bool,
    impact_toggle: bool,
    jitter_counter: u32,
    #[cfg(not(target_arch = "wasm32"))]
    backend: Option<NativeBackend>,
    #[cfg(not(target_arch = "wasm32"))]
    init_attempted: bool,
}

impl Default for PoolAudioEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl PoolAudioEngine {
    pub fn new() -> Self {
        Self {
            enabled: true,
            cue_toggle: false,
            impact_toggle: false,
            jitter_counter: 1,
            #[cfg(not(target_arch = "wasm32"))]
            backend: None,
            #[cfg(not(target_arch = "wasm32"))]
            init_attempted: false,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn ensure_backend(&mut self) {
        if !self.init_attempted {
            self.init_attempted = true;
            self.backend = NativeBackend::try_init();
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        #[cfg(not(target_arch = "wasm32"))]
        if !enabled
            && let Some(ref mut b) = self.backend
        {
            b.silence_loops();
        }
    }

    pub fn toggle(&mut self) -> bool {
        let next = !self.enabled;
        self.set_enabled(next);
        next
    }

    pub fn play_event(&mut self, event: PoolAudioEvent, distance_m: f32) {
        if !self.enabled {
            return;
        }
        self.jitter_counter = self.jitter_counter.wrapping_add(1);
        let Some(mix) = compute_impact_mix(event, distance_m, self.jitter_counter) else {
            return;
        };
        let wav_bytes = match event {
            PoolAudioEvent::CueStrike { .. } => {
                self.cue_toggle = !self.cue_toggle;
                if self.cue_toggle { WAV_CUE } else { WAV_CUE_CLOTH }
            }
            PoolAudioEvent::BallImpact { .. } => {
                self.impact_toggle = !self.impact_toggle;
                if self.impact_toggle {
                    WAV_IMPACT
                } else {
                    WAV_IMPACT_DRY
                }
            }
            PoolAudioEvent::RailImpact { .. } => WAV_FELT,
            PoolAudioEvent::PocketDrop { .. } | PoolAudioEvent::ReturnFloor { .. } => WAV_POCKET,
            PoolAudioEvent::ReturnDrop { .. } => WAV_RETURN,
        };
        #[cfg(not(target_arch = "wasm32"))]
        {
            self.ensure_backend();
            if let Some(ref mut b) = self.backend {
                b.play_oneshot(wav_bytes, mix);
            }
        }
        #[cfg(target_arch = "wasm32")]
        let _ = (wav_bytes, mix);
    }

    pub fn update_rolling(&mut self, felt_speed: f32, return_speed: f32, distance_m: f32) {
        #[cfg(not(target_arch = "wasm32"))]
        {
            if !self.enabled {
                if let Some(ref mut b) = self.backend {
                    b.silence_loops();
                }
                return;
            }
            let felt = compute_rolling_mix(felt_speed, false, distance_m);
            let ret = compute_rolling_mix(return_speed, true, distance_m);
            if felt.gain > 0.0 || ret.gain > 0.0 {
                self.ensure_backend();
            }
            if let Some(ref mut b) = self.backend {
                b.update_loops(felt, ret);
            }
        }
        #[cfg(target_arch = "wasm32")]
        let _ = (felt_speed, return_speed, distance_m);
    }
}
