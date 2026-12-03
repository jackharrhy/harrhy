//! Deterministic binary Demo Recorder, Player, FreeCamRig, and Catmull-Rom SplineCamera.
//! Pure Rust, bit-exact encode/decode roundtrip, `wasm32`-compatible.

use crate::{UNITS_PER_METRE, Vec3};
use serde::{Deserialize, Serialize};

pub const DEMO_MAGIC: &[u8; 8] = b"WVDEMO01";
pub const DEMO_FORMAT_VERSION: u16 = 1;
/// 10 metres in GoldSrc Z-up Quake units (`320.0` units -> `102_400.0` units^2).
pub const TELEPORT_SNAP_DIST_UNITS: f32 = 10.0 * UNITS_PER_METRE;
pub const TELEPORT_SNAP_DIST_SQ: f32 = TELEPORT_SNAP_DIST_UNITS * TELEPORT_SNAP_DIST_UNITS;

const MAX_PLAYERS_PER_FRAME: usize = 256;
const MAX_BAGS_PER_FRAME: usize = 2048;
const MAX_EVENTS_PER_FRAME: usize = 1024;
const MAX_INPUTS_PER_FRAME: usize = 256;
const MAX_STRING_BYTES: usize = 4096;

pub const PLAYER_FLAG_DEAD: u8 = 1 << 0;
pub const PLAYER_FLAG_GOD: u8 = 1 << 1;
pub const PLAYER_FLAG_BOT: u8 = 1 << 2;
pub const PLAYER_FLAG_AIMING: u8 = 1 << 3;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DemoHeader {
    pub map_name: String,
    pub app_version: String,
    pub record_hz: f32,
    pub frame_count: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlayerFrame {
    pub peer_id: u32,
    pub pos: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub health: u8,
    pub flags: u8,
    pub arch_idx: i8,
    pub combo: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct BagFrame {
    pub net_id: u16,
    pub pos: Vec3,
    pub vel: Vec3,
    pub state: u8,
    pub owner_id: u32,
    pub is_dyn: bool,
    pub combo: u16,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DemoEvent {
    pub kind: String,
    pub actor_id: u32,
    pub pos: Vec3,
    pub target: Vec3,
    pub value: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct DemoInputFrame {
    pub peer_id: u32,
    pub tick: u32,
    pub forward: f32,
    pub side: f32,
    pub yaw: f32,
    pub pitch: f32,
    pub jump: bool,
    pub action_bits: u8,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DemoFrame {
    pub time: f32,
    pub sky_time: f32,
    pub players: Vec<PlayerFrame>,
    pub bags: Vec<BagFrame>,
    pub events: Vec<DemoEvent>,
    pub inputs: Vec<DemoInputFrame>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DemoRecording {
    pub header: DemoHeader,
    pub frames: Vec<DemoFrame>,
}

impl DemoRecording {
    pub fn new(map_name: impl Into<String>, app_version: impl Into<String>, record_hz: f32) -> Self {
        Self {
            header: DemoHeader {
                map_name: map_name.into(),
                app_version: app_version.into(),
                record_hz,
                frame_count: 0,
            },
            frames: Vec::new(),
        }
    }

    pub fn duration(&self) -> f32 {
        match (self.frames.first(), self.frames.last()) {
            (Some(a), Some(b)) => (b.time - a.time).max(0.0),
            _ => 0.0,
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(256 + self.frames.len() * 128);
        out.extend_from_slice(DEMO_MAGIC);
        out.extend_from_slice(&DEMO_FORMAT_VERSION.to_le_bytes());
        write_str(&mut out, &self.header.map_name);
        write_str(&mut out, &self.header.app_version);
        out.extend_from_slice(&self.header.record_hz.to_le_bytes());
        let frame_count = self.frames.len() as u32;
        out.extend_from_slice(&frame_count.to_le_bytes());

        for frame in &self.frames {
            out.extend_from_slice(&frame.time.to_le_bytes());
            out.extend_from_slice(&frame.sky_time.to_le_bytes());

            out.extend_from_slice(&(frame.players.len() as u16).to_le_bytes());
            for p in &frame.players {
                out.extend_from_slice(&p.peer_id.to_le_bytes());
                write_vec3(&mut out, p.pos);
                out.extend_from_slice(&p.yaw.to_le_bytes());
                out.extend_from_slice(&p.pitch.to_le_bytes());
                out.push(p.health);
                out.push(p.flags);
                out.push(p.arch_idx as u8);
                out.extend_from_slice(&p.combo.to_le_bytes());
            }

            out.extend_from_slice(&(frame.bags.len() as u16).to_le_bytes());
            for b in &frame.bags {
                out.extend_from_slice(&b.net_id.to_le_bytes());
                write_vec3(&mut out, b.pos);
                write_vec3(&mut out, b.vel);
                out.push(b.state);
                out.extend_from_slice(&b.owner_id.to_le_bytes());
                out.push(u8::from(b.is_dyn));
                out.extend_from_slice(&b.combo.to_le_bytes());
            }

            out.extend_from_slice(&(frame.events.len() as u16).to_le_bytes());
            for e in &frame.events {
                write_str(&mut out, &e.kind);
                out.extend_from_slice(&e.actor_id.to_le_bytes());
                write_vec3(&mut out, e.pos);
                write_vec3(&mut out, e.target);
                out.extend_from_slice(&e.value.to_le_bytes());
            }

            out.extend_from_slice(&(frame.inputs.len() as u16).to_le_bytes());
            for inp in &frame.inputs {
                out.extend_from_slice(&inp.peer_id.to_le_bytes());
                out.extend_from_slice(&inp.tick.to_le_bytes());
                out.extend_from_slice(&inp.forward.to_le_bytes());
                out.extend_from_slice(&inp.side.to_le_bytes());
                out.extend_from_slice(&inp.yaw.to_le_bytes());
                out.extend_from_slice(&inp.pitch.to_le_bytes());
                out.push(u8::from(inp.jump));
                out.push(inp.action_bits);
            }
        }
        out
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        let mut r = Reader { bytes, pos: 0 };
        let magic = r.take(8)?;
        if magic != DEMO_MAGIC {
            return Err("invalid demo magic (expected WVDEMO01)".to_string());
        }
        let version = r.read_u16()?;
        if version != DEMO_FORMAT_VERSION {
            return Err(format!("unsupported demo version {version}"));
        }
        let map_name = r.read_str()?;
        let app_version = r.read_str()?;
        let record_hz = r.read_f32()?;
        if !record_hz.is_finite() || record_hz <= 0.0 {
            return Err("invalid demo record_hz".to_string());
        }
        let frame_count = r.read_u32()? as usize;

        // Minimum serialized frame size is 16 bytes (time + sky_time + 4 u16 counts).
        if frame_count.saturating_mul(16) > bytes.len().saturating_sub(r.pos) {
            return Err("truncated demo: header frame_count exceeds remaining bytes".to_string());
        }

        let mut frames = Vec::with_capacity(frame_count);
        for _ in 0..frame_count {
            let time = r.read_f32()?;
            let sky_time = r.read_f32()?;
            if !time.is_finite() || !sky_time.is_finite() {
                return Err("corrupted non-finite frame timestamp".to_string());
            }

            let player_n = r.read_u16()? as usize;
            if player_n > MAX_PLAYERS_PER_FRAME {
                return Err("corrupted demo: player count exceeds limit".to_string());
            }
            let mut players = Vec::with_capacity(player_n);
            for _ in 0..player_n {
                players.push(PlayerFrame {
                    peer_id: r.read_u32()?,
                    pos: r.read_finite_vec3("player.pos")?,
                    yaw: r.read_finite_f32("player.yaw")?,
                    pitch: r.read_finite_f32("player.pitch")?,
                    health: r.read_u8()?,
                    flags: r.read_u8()?,
                    arch_idx: r.read_u8()? as i8,
                    combo: r.read_u16()?,
                });
            }

            let bag_n = r.read_u16()? as usize;
            if bag_n > MAX_BAGS_PER_FRAME {
                return Err("corrupted demo: bag count exceeds limit".to_string());
            }
            let mut bags = Vec::with_capacity(bag_n);
            for _ in 0..bag_n {
                bags.push(BagFrame {
                    net_id: r.read_u16()?,
                    pos: r.read_finite_vec3("bag.pos")?,
                    vel: r.read_finite_vec3("bag.vel")?,
                    state: r.read_u8()?,
                    owner_id: r.read_u32()?,
                    is_dyn: r.read_u8()? != 0,
                    combo: r.read_u16()?,
                });
            }

            let event_n = r.read_u16()? as usize;
            if event_n > MAX_EVENTS_PER_FRAME {
                return Err("corrupted demo: event count exceeds limit".to_string());
            }
            let mut events = Vec::with_capacity(event_n);
            for _ in 0..event_n {
                events.push(DemoEvent {
                    kind: r.read_str()?,
                    actor_id: r.read_u32()?,
                    pos: r.read_finite_vec3("event.pos")?,
                    target: r.read_finite_vec3("event.target")?,
                    value: r.read_finite_f32("event.value")?,
                });
            }

            let input_n = r.read_u16()? as usize;
            if input_n > MAX_INPUTS_PER_FRAME {
                return Err("corrupted demo: input count exceeds limit".to_string());
            }
            let mut inputs = Vec::with_capacity(input_n);
            for _ in 0..input_n {
                inputs.push(DemoInputFrame {
                    peer_id: r.read_u32()?,
                    tick: r.read_u32()?,
                    forward: r.read_finite_f32("input.forward")?,
                    side: r.read_finite_f32("input.side")?,
                    yaw: r.read_finite_f32("input.yaw")?,
                    pitch: r.read_finite_f32("input.pitch")?,
                    jump: r.read_u8()? != 0,
                    action_bits: r.read_u8()?,
                });
            }

            frames.push(DemoFrame {
                time,
                sky_time,
                players,
                bags,
                events,
                inputs,
            });
        }

        if r.pos != bytes.len() {
            return Err(format!(
                "corrupted demo: {} unexpected trailing bytes",
                bytes.len() - r.pos
            ));
        }

        Ok(Self {
            header: DemoHeader {
                map_name,
                app_version,
                record_hz,
                frame_count: frames.len() as u32,
            },
            frames,
        })
    }
}

fn write_vec3(out: &mut Vec<u8>, v: Vec3) {
    out.extend_from_slice(&v.x.to_le_bytes());
    out.extend_from_slice(&v.y.to_le_bytes());
    out.extend_from_slice(&v.z.to_le_bytes());
}

fn write_str(out: &mut Vec<u8>, s: &str) {
    let end = s.floor_char_boundary(MAX_STRING_BYTES);
    let b = &s.as_bytes()[..end];
    let len = b.len() as u16;
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(b);
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self
            .pos
            .checked_add(n)
            .ok_or_else(|| "demo offset overflow".to_string())?;
        if end > self.bytes.len() {
            return Err("unexpected EOF in demo stream".to_string());
        }
        let slice = &self.bytes[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn read_u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }

    fn read_u16(&mut self) -> Result<u16, String> {
        Ok(u16::from_le_bytes(self.take(2)?.try_into().unwrap()))
    }

    fn read_u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }

    fn read_f32(&mut self) -> Result<f32, String> {
        Ok(f32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }

    fn read_finite_f32(&mut self, field: &str) -> Result<f32, String> {
        let v = self.read_f32()?;
        if !v.is_finite() {
            return Err(format!("corrupted non-finite float in {field}"));
        }
        Ok(v)
    }

    fn read_finite_vec3(&mut self, field: &str) -> Result<Vec3, String> {
        Ok(Vec3::new(
            self.read_finite_f32(field)?,
            self.read_finite_f32(field)?,
            self.read_finite_f32(field)?,
        ))
    }

    fn read_str(&mut self) -> Result<String, String> {
        let len = self.read_u16()? as usize;
        if len > MAX_STRING_BYTES {
            return Err("demo string exceeds max length".to_string());
        }
        let raw = self.take(len)?;
        std::str::from_utf8(raw)
            .map(ToString::to_string)
            .map_err(|e| format!("invalid UTF-8 string in demo: {e}"))
    }
}

#[derive(Default)]
pub struct DemoRecorder {
    active: Option<DemoRecording>,
    last_sample_time: Option<f32>,
}

impl DemoRecorder {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_recording(&self) -> bool {
        self.active.is_some()
    }

    pub fn start(
        &mut self,
        map_name: impl Into<String>,
        app_version: impl Into<String>,
        record_hz: f32,
    ) {
        self.active = Some(DemoRecording::new(map_name, app_version, record_hz.max(1.0)));
        self.last_sample_time = None;
    }

    pub fn push_frame(&mut self, frame: DemoFrame) -> bool {
        let Some(rec) = self.active.as_mut() else {
            return false;
        };
        let min_step = 1.0 / rec.header.record_hz.max(1.0);
        if let Some(prev) = self.last_sample_time
            && frame.time - prev + 1e-5 < min_step
        {
            return false;
        }
        self.last_sample_time = Some(frame.time);
        rec.frames.push(frame);
        rec.header.frame_count = rec.frames.len() as u32;
        true
    }

    pub fn stop(&mut self) -> Option<DemoRecording> {
        self.last_sample_time = None;
        self.active.take().map(|mut rec| {
            rec.header.frame_count = rec.frames.len() as u32;
            rec
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct SampledDemoFrame {
    pub time: f32,
    pub sky_time: f32,
    pub players: Vec<PlayerFrame>,
    pub bags: Vec<BagFrame>,
    pub frame_index: usize,
}

pub struct DemoPlayer {
    pub recording: DemoRecording,
    pub current_time: f32,
    pub playback_speed: f32,
    pub paused: bool,
    pub looping: bool,
    pub trim_in: f32,
    pub trim_out: f32,
}

impl DemoPlayer {
    pub fn new(recording: DemoRecording) -> Self {
        let start = recording.frames.first().map(|f| f.time).unwrap_or(0.0);
        let end = recording.frames.last().map(|f| f.time).unwrap_or(start);
        Self {
            recording,
            current_time: start,
            playback_speed: 1.0,
            paused: false,
            looping: true,
            trim_in: start,
            trim_out: end,
        }
    }

    pub fn set_speed(&mut self, speed: f32) {
        if !speed.is_finite() {
            return;
        }
        self.playback_speed = speed.clamp(0.25, 2.0);
    }

    pub fn set_trim(&mut self, trim_in: f32, trim_out: f32) {
        if !trim_in.is_finite() || !trim_out.is_finite() {
            return;
        }
        let min_t = self.recording.frames.first().map(|f| f.time).unwrap_or(0.0);
        let max_t = self.recording.frames.last().map(|f| f.time).unwrap_or(min_t);
        self.trim_in = trim_in.clamp(min_t, max_t);
        self.trim_out = trim_out.clamp(self.trim_in, max_t);
        self.current_time = self.current_time.clamp(self.trim_in, self.trim_out);
    }

    pub fn seek_time(&mut self, t: f32) {
        if !t.is_finite() {
            return;
        }
        self.sanitize_trim();
        self.current_time = t.clamp(self.trim_in, self.trim_out);
    }

    fn sanitize_trim(&mut self) {
        if !self.trim_in.is_finite() {
            self.trim_in = self.recording.frames.first().map(|f| f.time).unwrap_or(0.0);
        }
        if !self.trim_out.is_finite() {
            self.trim_out = self
                .recording
                .frames
                .last()
                .map(|f| f.time)
                .unwrap_or(self.trim_in);
        }
        if self.trim_out < self.trim_in {
            self.trim_out = self.trim_in;
        }
    }

    pub fn step(&mut self, dt: f32) -> Option<SampledDemoFrame> {
        self.sanitize_trim();
        if !self.current_time.is_finite() {
            self.current_time = self.trim_in;
        }
        if !dt.is_finite() {
            return self.sample_at(self.current_time);
        }
        if !self.paused && dt > 0.0 && self.trim_out > self.trim_in {
            let speed = if self.playback_speed.is_finite() {
                self.playback_speed.clamp(0.0, 100.0)
            } else {
                1.0
            };
            let advance = (dt as f64) * (speed as f64);
            if self.looping {
                let span = ((self.trim_out - self.trim_in) as f64).max(1e-5);
                let offset = (self.current_time - self.trim_in) as f64 + advance;
                let wrapped = if offset.is_finite() {
                    offset.rem_euclid(span)
                } else {
                    0.0
                };
                self.current_time = (self.trim_in as f64 + wrapped) as f32;
            } else {
                let next = (self.current_time as f64 + advance).min(self.trim_out as f64);
                self.current_time = next as f32;
                if self.current_time >= self.trim_out {
                    self.current_time = self.trim_out;
                    self.paused = true;
                }
            }
        }
        self.sample_at(self.current_time)
    }

    /// Binary-searches frames and interpolates with a `10m` teleport snap guard + wrapped `sky_time`.
    pub fn sample_at(&self, t: f32) -> Option<SampledDemoFrame> {
        if !t.is_finite() {
            return None;
        }
        let frames = &self.recording.frames;
        if frames.is_empty() {
            return None;
        }
        if frames.len() == 1 || t <= frames[0].time {
            let f = &frames[0];
            return Some(SampledDemoFrame {
                time: f.time,
                sky_time: f.sky_time,
                players: f.players.clone(),
                bags: f.bags.clone(),
                frame_index: 0,
            });
        }
        let last_idx = frames.len() - 1;
        if t >= frames[last_idx].time {
            let f = &frames[last_idx];
            return Some(SampledDemoFrame {
                time: f.time,
                sky_time: f.sky_time,
                players: f.players.clone(),
                bags: f.bags.clone(),
                frame_index: last_idx,
            });
        }

        // First index whose `time > t`, so pair is `[idx - 1, idx]`.
        let right = frames.partition_point(|f| f.time <= t);
        let left = right.saturating_sub(1);
        let a = &frames[left];
        let b = &frames[right];
        let span = (b.time - a.time).max(1e-6);
        let u = ((t - a.time) / span).clamp(0.0, 1.0);

        let sky_time = wrap_lerp01(a.sky_time, b.sky_time, u);

        let players = a
            .players
            .iter()
            .map(|pa| {
                if let Some(pb) = b.players.iter().find(|x| x.peer_id == pa.peer_id) {
                    let delta = pb.pos - pa.pos;
                    if delta.dot(delta) > TELEPORT_SNAP_DIST_SQ {
                        if u >= 0.5 { *pb } else { *pa }
                    } else {
                        PlayerFrame {
                            peer_id: pa.peer_id,
                            pos: lerp_vec3(pa.pos, pb.pos, u),
                            yaw: lerp_angle(pa.yaw, pb.yaw, u),
                            pitch: lerp_f32(pa.pitch, pb.pitch, u),
                            health: if u >= 0.5 { pb.health } else { pa.health },
                            flags: if u >= 0.5 { pb.flags } else { pa.flags },
                            arch_idx: if u >= 0.5 { pb.arch_idx } else { pa.arch_idx },
                            combo: if u >= 0.5 { pb.combo } else { pa.combo },
                        }
                    }
                } else {
                    *pa
                }
            })
            .collect();

        let bags = a
            .bags
            .iter()
            .map(|ba| {
                if let Some(bb) = b.bags.iter().find(|x| x.net_id == ba.net_id) {
                    let delta = bb.pos - ba.pos;
                    if delta.dot(delta) > TELEPORT_SNAP_DIST_SQ {
                        if u >= 0.5 { *bb } else { *ba }
                    } else {
                        BagFrame {
                            net_id: ba.net_id,
                            pos: lerp_vec3(ba.pos, bb.pos, u),
                            vel: lerp_vec3(ba.vel, bb.vel, u),
                            state: if u >= 0.5 { bb.state } else { ba.state },
                            owner_id: if u >= 0.5 { bb.owner_id } else { ba.owner_id },
                            is_dyn: if u >= 0.5 { bb.is_dyn } else { ba.is_dyn },
                            combo: if u >= 0.5 { bb.combo } else { ba.combo },
                        }
                    }
                } else {
                    *ba
                }
            })
            .collect();

        Some(SampledDemoFrame {
            time: t,
            sky_time,
            players,
            bags,
            frame_index: left,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FreeCamRig {
    pub pos: Vec3,
    pub velocity: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub roll: f32,
    pub fov_deg: f32,
    pub speed: f32,
    pub smooth: f32,
}

impl Default for FreeCamRig {
    fn default() -> Self {
        Self {
            pos: Vec3::new(0.0, 0.0, 64.0),
            velocity: Vec3::ZERO,
            yaw: 0.0,
            pitch: 0.0,
            roll: 0.0,
            fov_deg: 74.0,
            speed: 16.0 * UNITS_PER_METRE,
            smooth: 0.0,
        }
    }
}

impl FreeCamRig {
    pub fn reset_lens(&mut self) {
        self.roll = 0.0;
        self.fov_deg = 74.0;
    }

    pub fn adjust_fov(&mut self, delta_deg: f32) {
        self.fov_deg = (self.fov_deg + delta_deg).clamp(15.0, 135.0);
    }

    pub fn adjust_speed(&mut self, mult: f32) {
        self.speed = (self.speed * mult).clamp(UNITS_PER_METRE, 160.0 * UNITS_PER_METRE);
    }

    pub fn step(
        &mut self,
        dt: f32,
        move_input: Vec3,
        look_delta: (f32, f32),
        roll_input: f32,
        boost: bool,
        crawl: bool,
    ) {
        if !dt.is_finite() || dt <= 0.0 {
            return;
        }
        let dt = dt.clamp(0.0, 0.1);
        if !self.pos.x.is_finite() || !self.pos.y.is_finite() || !self.pos.z.is_finite() {
            self.pos = Vec3::ZERO;
        }
        if !self.velocity.x.is_finite()
            || !self.velocity.y.is_finite()
            || !self.velocity.z.is_finite()
        {
            self.velocity = Vec3::ZERO;
        }
        if !self.yaw.is_finite() {
            self.yaw = 0.0;
        }
        if !self.pitch.is_finite() {
            self.pitch = 0.0;
        }
        if !self.roll.is_finite() {
            self.roll = 0.0;
        }
        if !self.speed.is_finite() {
            self.speed = 16.0 * UNITS_PER_METRE;
        }
        if !self.smooth.is_finite() {
            self.smooth = 0.0;
        }

        let look_x = if look_delta.0.is_finite() { look_delta.0 } else { 0.0 };
        let look_y = if look_delta.1.is_finite() { look_delta.1 } else { 0.0 };
        let roll_in = if roll_input.is_finite() { roll_input } else { 0.0 };
        let move_in = Vec3::new(
            if move_input.x.is_finite() { move_input.x } else { 0.0 },
            if move_input.y.is_finite() { move_input.y } else { 0.0 },
            if move_input.z.is_finite() { move_input.z } else { 0.0 },
        );

        let max_pitch = 89.0f32.to_radians();
        self.yaw -= look_x;
        self.pitch = (self.pitch - look_y).clamp(-max_pitch, max_pitch);
        self.roll += roll_in * 55.0f32.to_radians() * dt;

        let cp = self.pitch.cos();
        let fwd = Vec3::new(self.yaw.cos() * cp, self.yaw.sin() * cp, self.pitch.sin()).normalize();
        let right = Vec3::new(self.yaw.sin(), -self.yaw.cos(), 0.0).normalize();
        let up = right.cross(fwd).normalize();

        let mult = if boost {
            2.5
        } else if crawl {
            0.25
        } else {
            1.0
        };
        let wish_dir =
            (fwd.scale(move_in.x) + right.scale(move_in.y) + up.scale(move_in.z))
                .normalize();
        let target_vel = wish_dir.scale(self.speed * mult);

        let s = self.smooth.clamp(0.0, 0.95);
        if s <= 1e-4 {
            self.velocity = target_vel;
        } else {
            let move_rate = lerp_f32(16.0, 2.2, s);
            let alpha = 1.0 - (-move_rate * dt).exp();
            self.velocity = lerp_vec3(self.velocity, target_vel, alpha);
        }
        self.pos = self.pos + self.velocity.scale(dt);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct CameraKeyframe {
    pub time: f32,
    pub pos: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub roll: f32,
    pub fov_deg: f32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SplineCamera {
    pub keyframes: Vec<CameraKeyframe>,
}

impl SplineCamera {
    pub fn add_keyframe(&mut self, kf: CameraKeyframe) {
        self.keyframes.push(kf);
        self.keyframes
            .sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    }

    pub fn evaluate(&self, t: f32) -> Option<CameraKeyframe> {
        if !t.is_finite() {
            return None;
        }
        let n = self.keyframes.len();
        if n == 0 {
            return None;
        }
        if n == 1 || t <= self.keyframes[0].time {
            return Some(self.keyframes[0]);
        }
        if t >= self.keyframes[n - 1].time {
            return Some(self.keyframes[n - 1]);
        }

        let i2 = self.keyframes.partition_point(|k| k.time <= t).min(n - 1);
        let i1 = i2.saturating_sub(1);
        let i0 = i1.saturating_sub(1);
        let i3 = (i2 + 1).min(n - 1);

        let k0 = &self.keyframes[i0];
        let k1 = &self.keyframes[i1];
        let k2 = &self.keyframes[i2];
        let k3 = &self.keyframes[i3];

        let span = (k2.time - k1.time).max(1e-6);
        let u = ((t - k1.time) / span).clamp(0.0, 1.0);

        // Unwrap yaw relative to k1 so Catmull-Rom never jumps across +-PI.
        let y0 = k1.yaw + angle_diff(k1.yaw, k0.yaw);
        let y1 = k1.yaw;
        let y2 = y1 + angle_diff(y1, k2.yaw);
        let y3 = y2 + angle_diff(y2, k3.yaw);

        Some(CameraKeyframe {
            time: t,
            pos: catmull_rom_vec3(k0.pos, k1.pos, k2.pos, k3.pos, u),
            yaw: catmull_rom_f32(y0, y1, y2, y3, u),
            pitch: catmull_rom_f32(k0.pitch, k1.pitch, k2.pitch, k3.pitch, u),
            roll: catmull_rom_f32(k0.roll, k1.roll, k2.roll, k3.roll, u),
            fov_deg: catmull_rom_f32(k0.fov_deg, k1.fov_deg, k2.fov_deg, k3.fov_deg, u)
                .clamp(15.0, 135.0),
        })
    }
}

#[inline]
fn lerp_f32(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

#[inline]
fn lerp_vec3(a: Vec3, b: Vec3, t: f32) -> Vec3 {
    Vec3::new(lerp_f32(a.x, b.x, t), lerp_f32(a.y, b.y, t), lerp_f32(a.z, b.z, t))
}

#[inline]
fn angle_diff(from: f32, to: f32) -> f32 {
    let mut d = (to - from) % std::f32::consts::TAU;
    if d > std::f32::consts::PI {
        d -= std::f32::consts::TAU;
    } else if d < -std::f32::consts::PI {
        d += std::f32::consts::TAU;
    }
    d
}

#[inline]
fn lerp_angle(a: f32, b: f32, t: f32) -> f32 {
    a + angle_diff(a, b) * t
}

#[inline]
fn wrap_lerp01(a: f32, b: f32, t: f32) -> f32 {
    let mut d = (b - a).rem_euclid(1.0);
    if d > 0.5 {
        d -= 1.0;
    }
    (a + d * t).rem_euclid(1.0)
}

#[inline]
fn catmull_rom_f32(p0: f32, p1: f32, p2: f32, p3: f32, t: f32) -> f32 {
    let t2 = t * t;
    let t3 = t2 * t;
    0.5 * ((2.0 * p1)
        + (-p0 + p2) * t
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3)
}

#[inline]
fn catmull_rom_vec3(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: f32) -> Vec3 {
    Vec3::new(
        catmull_rom_f32(p0.x, p1.x, p2.x, p3.x, t),
        catmull_rom_f32(p0.y, p1.y, p2.y, p3.y, t),
        catmull_rom_f32(p0.z, p1.z, p2.z, p3.z, t),
    )
}
