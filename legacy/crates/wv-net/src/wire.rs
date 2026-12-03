//! Binary `NetWire` codec, bounded readers/writers, sparse dirty-bitmask delta helpers,
//! and 980-byte MTU chunking. Pure Rust, zero `tokio`/OS dependencies.

use std::f32::consts::PI;
use std::fmt;
use wv_core::{UNITS_PER_METRE, Vec3};

pub const MAX_PACKET_BYTES: usize = 980;
pub const MAX_WIRE_STRING_BYTES: usize = 512;
pub const MAX_LONG_STRING_BYTES: usize = 512 * 1024;
pub const MAX_CHUNK_ITEMS: usize = 512;

pub const PLAYER_DIRTY_POS: u8 = 1 << 0;
pub const PLAYER_DIRTY_YAW: u8 = 1 << 1;
pub const PLAYER_DIRTY_PITCH: u8 = 1 << 2;
pub const PLAYER_DIRTY_HEALTH: u8 = 1 << 3;
pub const PLAYER_DIRTY_TELEPORT: u8 = 1 << 4;

pub const BAG_DIRTY_POS: u8 = 1 << 0;
pub const BAG_DIRTY_VEL: u8 = 1 << 1;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WireError {
    UnexpectedEof,
    NonFiniteFloat(&'static str),
    InvalidUtf8,
    StringTooLong(usize),
    InvalidVariant(&'static str, u8),
    CountExceedsLimit(&'static str, usize),
    BufferTooLarge(usize),
    ChunkItemTooLarge(usize),
    TrailingBytes(usize),
    InvalidPayload(&'static str),
}

impl fmt::Display for WireError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnexpectedEof => write!(f, "unexpected EOF in NetWire stream"),
            Self::NonFiniteFloat(field) => write!(f, "non-finite float in `{field}`"),
            Self::InvalidUtf8 => write!(f, "invalid UTF-8 string in NetWire stream"),
            Self::StringTooLong(len) => write!(f, "NetWire string length {len} exceeds limit"),
            Self::InvalidVariant(ty, v) => write!(f, "invalid {ty} variant tag {v}"),
            Self::CountExceedsLimit(kind, n) => write!(f, "{kind} count {n} exceeds limit"),
            Self::BufferTooLarge(len) => write!(f, "NetWire buffer length {len} exceeds limit"),
            Self::ChunkItemTooLarge(len) => write!(f, "chunk item length {len} exceeds chunk limit"),
            Self::TrailingBytes(n) => write!(f, "unexpected {n} trailing bytes in NetWire packet"),
            Self::InvalidPayload(kind) => write!(f, "invalid `{kind}` payload in NetWire packet"),
        }
    }
}

impl std::error::Error for WireError {}

#[derive(Clone, Debug, Default)]
pub struct NetWriter {
    buf: Vec<u8>,
}

impl NetWriter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_capacity(cap: usize) -> Self {
        Self {
            buf: Vec::with_capacity(cap),
        }
    }

    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    pub fn into_bytes(self) -> Vec<u8> {
        self.buf
    }

    pub fn as_slice(&self) -> &[u8] {
        &self.buf
    }

    pub fn write_bool(&mut self, v: bool) {
        self.buf.push(u8::from(v));
    }

    pub fn write_u8(&mut self, v: u8) {
        self.buf.push(v);
    }

    pub fn write_i8(&mut self, v: i8) {
        self.buf.push(v as u8);
    }

    pub fn write_u16(&mut self, v: u16) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_i16(&mut self, v: i16) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_u32(&mut self, v: u32) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_u64(&mut self, v: u64) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_f32(&mut self, v: f32) {
        let safe = if v.is_finite() { v } else { 0.0 };
        self.buf.extend_from_slice(&safe.to_le_bytes());
    }

    pub fn write_f64(&mut self, v: f64) {
        let safe = if v.is_finite() { v } else { 0.0 };
        self.buf.extend_from_slice(&safe.to_le_bytes());
    }

    pub fn write_vec3(&mut self, v: Vec3) {
        self.write_f32(v.x);
        self.write_f32(v.y);
        self.write_f32(v.z);
    }

    pub fn write_angle16(&mut self, rad: f32) {
        let wrapped = wrap_angle_rad(if rad.is_finite() { rad } else { 0.0 });
        let q = (wrapped * (32767.0 / PI)).round().clamp(-32767.0, 32767.0) as i16;
        self.write_i16(q);
    }

    /// Encodes velocity in **m/s** (`vel_mps * 100.0`) so high-speed surf (`> 328 qu/s`)
    /// never saturates `i16`. Range is `+-327.67 m/s` (`+-10,485 qu/s` at 32 u/m).
    pub fn write_vel16_mps(&mut self, vel_mps: Vec3) {
        self.write_i16(encode_vel16_axis(vel_mps.x));
        self.write_i16(encode_vel16_axis(vel_mps.y));
        self.write_i16(encode_vel16_axis(vel_mps.z));
    }

    /// Converts world-unit velocity (`qu/s`) to `m/s` and encodes as `Vel16`.
    pub fn write_vel16_units(&mut self, vel_units: Vec3, units_per_metre: f32) {
        let upm = if units_per_metre.is_finite() {
            units_per_metre.max(1.0)
        } else {
            UNITS_PER_METRE
        };
        self.write_vel16_mps(vel_units.scale(1.0 / upm));
    }

    pub fn write_string(&mut self, s: &str) {
        let end = s.floor_char_boundary(MAX_WIRE_STRING_BYTES);
        let bytes = &s.as_bytes()[..end];
        self.write_u16(bytes.len() as u16);
        self.buf.extend_from_slice(bytes);
    }

    pub fn write_long_string(&mut self, s: &str) {
        let end = s.floor_char_boundary(MAX_LONG_STRING_BYTES);
        let bytes = &s.as_bytes()[..end];
        self.write_u32(bytes.len() as u32);
        self.buf.extend_from_slice(bytes);
    }

    pub fn write_raw_bytes(&mut self, bytes: &[u8]) {
        self.buf.extend_from_slice(bytes);
    }
}

pub struct NetReader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> NetReader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, pos: 0 }
    }

    pub fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.pos)
    }

    pub fn position(&self) -> usize {
        self.pos
    }

    pub fn take(&mut self, n: usize) -> Result<&'a [u8], WireError> {
        let end = self
            .pos
            .checked_add(n)
            .ok_or(WireError::UnexpectedEof)?;
        if end > self.bytes.len() {
            return Err(WireError::UnexpectedEof);
        }
        let slice = &self.bytes[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    pub fn read_bool(&mut self) -> Result<bool, WireError> {
        Ok(self.read_u8()? != 0)
    }

    pub fn read_u8(&mut self) -> Result<u8, WireError> {
        Ok(self.take(1)?[0])
    }

    pub fn read_i8(&mut self) -> Result<i8, WireError> {
        Ok(self.read_u8()? as i8)
    }

    pub fn read_u16(&mut self) -> Result<u16, WireError> {
        Ok(u16::from_le_bytes(self.take(2)?.try_into().unwrap()))
    }

    pub fn read_i16(&mut self) -> Result<i16, WireError> {
        Ok(i16::from_le_bytes(self.take(2)?.try_into().unwrap()))
    }

    pub fn read_u32(&mut self) -> Result<u32, WireError> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }

    pub fn read_u64(&mut self) -> Result<u64, WireError> {
        Ok(u64::from_le_bytes(self.take(8)?.try_into().unwrap()))
    }

    pub fn read_f32(&mut self, field: &'static str) -> Result<f32, WireError> {
        let v = f32::from_le_bytes(self.take(4)?.try_into().unwrap());
        if !v.is_finite() {
            return Err(WireError::NonFiniteFloat(field));
        }
        Ok(v)
    }

    pub fn read_f64(&mut self, field: &'static str) -> Result<f64, WireError> {
        let v = f64::from_le_bytes(self.take(8)?.try_into().unwrap());
        if !v.is_finite() {
            return Err(WireError::NonFiniteFloat(field));
        }
        Ok(v)
    }

    pub fn read_vec3(&mut self, field: &'static str) -> Result<Vec3, WireError> {
        Ok(Vec3::new(
            self.read_f32(field)?,
            self.read_f32(field)?,
            self.read_f32(field)?,
        ))
    }

    pub fn read_angle16(&mut self) -> Result<f32, WireError> {
        let q = self.read_i16()?;
        Ok((q as f32) * (PI / 32767.0))
    }

    /// Decodes `Vel16` in **m/s** (`val * 0.01`).
    pub fn read_vel16_mps(&mut self) -> Result<Vec3, WireError> {
        let x = self.read_i16()? as f32 * 0.01;
        let y = self.read_i16()? as f32 * 0.01;
        let z = self.read_i16()? as f32 * 0.01;
        Ok(Vec3::new(x, y, z))
    }

    /// Decodes `Vel16` and converts from `m/s` into world units (`qu/s`).
    pub fn read_vel16_units(&mut self, units_per_metre: f32) -> Result<Vec3, WireError> {
        let upm = if units_per_metre.is_finite() {
            units_per_metre.max(1.0)
        } else {
            UNITS_PER_METRE
        };
        Ok(self.read_vel16_mps()?.scale(upm))
    }

    pub fn read_string(&mut self) -> Result<String, WireError> {
        let len = self.read_u16()? as usize;
        if len > MAX_WIRE_STRING_BYTES {
            return Err(WireError::StringTooLong(len));
        }
        let raw = self.take(len)?;
        std::str::from_utf8(raw)
            .map(ToString::to_string)
            .map_err(|_| WireError::InvalidUtf8)
    }

    pub fn read_long_string(&mut self) -> Result<String, WireError> {
        let len = self.read_u32()? as usize;
        if len > MAX_LONG_STRING_BYTES {
            return Err(WireError::StringTooLong(len));
        }
        let raw = self.take(len)?;
        std::str::from_utf8(raw)
            .map(ToString::to_string)
            .map_err(|_| WireError::InvalidUtf8)
    }
}

#[inline]
fn encode_vel16_axis(v_mps: f32) -> i16 {
    let safe = if v_mps.is_finite() { v_mps } else { 0.0 };
    (safe * 100.0).round().clamp(-32767.0, 32767.0) as i16
}

#[inline]
pub fn wrap_angle_rad(rad: f32) -> f32 {
    if !rad.is_finite() {
        return 0.0;
    }
    let mut a = (rad + PI).rem_euclid(std::f32::consts::TAU) - PI;
    if a < -PI {
        a += std::f32::consts::TAU;
    }
    a
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PlayerNetSnapshot {
    pub pos: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub health: u8,
    pub teleport_seq: u8,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PlayerDelta {
    pub entity_id: u32,
    pub mask: u8,
    pub pos: Option<Vec3>,
    pub yaw: Option<f32>,
    pub pitch: Option<f32>,
    pub health: Option<u8>,
    pub teleport_seq: Option<u8>,
}

impl PlayerDelta {
    pub fn diff(entity_id: u32, prev: Option<&PlayerNetSnapshot>, curr: &PlayerNetSnapshot) -> Option<Self> {
        let mut mask = 0u8;
        let mut pos = None;
        let mut yaw = None;
        let mut pitch = None;
        let mut health = None;
        let mut teleport_seq = None;

        match prev {
            None => {
                mask = PLAYER_DIRTY_POS
                    | PLAYER_DIRTY_YAW
                    | PLAYER_DIRTY_PITCH
                    | PLAYER_DIRTY_HEALTH
                    | PLAYER_DIRTY_TELEPORT;
                pos = Some(curr.pos);
                yaw = Some(curr.yaw);
                pitch = Some(curr.pitch);
                health = Some(curr.health);
                teleport_seq = Some(curr.teleport_seq);
            }
            Some(p) => {
                if (curr.pos - p.pos).len() >= 0.01 * UNITS_PER_METRE {
                    mask |= PLAYER_DIRTY_POS;
                    pos = Some(curr.pos);
                }
                if wrap_angle_rad(curr.yaw - p.yaw).abs() >= 0.01 {
                    mask |= PLAYER_DIRTY_YAW;
                    yaw = Some(curr.yaw);
                }
                if (curr.pitch - p.pitch).abs() >= 0.01 {
                    mask |= PLAYER_DIRTY_PITCH;
                    pitch = Some(curr.pitch);
                }
                if curr.health != p.health {
                    mask |= PLAYER_DIRTY_HEALTH;
                    health = Some(curr.health);
                }
                if curr.teleport_seq != p.teleport_seq {
                    mask |= PLAYER_DIRTY_TELEPORT;
                    teleport_seq = Some(curr.teleport_seq);
                }
            }
        }

        if mask == 0 {
            None
        } else {
            Some(Self {
                entity_id,
                mask,
                pos,
                yaw,
                pitch,
                health,
                teleport_seq,
            })
        }
    }

    pub fn encode(&self, w: &mut NetWriter) {
        w.write_u32(self.entity_id);
        let mut actual_mask = 0u8;
        if self.pos.is_some() {
            actual_mask |= PLAYER_DIRTY_POS;
        }
        if self.yaw.is_some() {
            actual_mask |= PLAYER_DIRTY_YAW;
        }
        if self.pitch.is_some() {
            actual_mask |= PLAYER_DIRTY_PITCH;
        }
        if self.health.is_some() {
            actual_mask |= PLAYER_DIRTY_HEALTH;
        }
        if self.teleport_seq.is_some() {
            actual_mask |= PLAYER_DIRTY_TELEPORT;
        }
        w.write_u8(actual_mask);
        if let Some(p) = self.pos {
            w.write_vec3(p);
        }
        if let Some(y) = self.yaw {
            w.write_angle16(y);
        }
        if let Some(pi) = self.pitch {
            w.write_angle16(pi);
        }
        if let Some(h) = self.health {
            w.write_u8(h);
        }
        if let Some(t) = self.teleport_seq {
            w.write_u8(t);
        }
    }

    pub fn decode(r: &mut NetReader<'_>) -> Result<Self, WireError> {
        let entity_id = r.read_u32()?;
        let mask = r.read_u8()?;
        let pos = if mask & PLAYER_DIRTY_POS != 0 {
            Some(r.read_vec3("player_delta.pos")?)
        } else {
            None
        };
        let yaw = if mask & PLAYER_DIRTY_YAW != 0 {
            Some(r.read_angle16()?)
        } else {
            None
        };
        let pitch = if mask & PLAYER_DIRTY_PITCH != 0 {
            Some(r.read_angle16()?)
        } else {
            None
        };
        let health = if mask & PLAYER_DIRTY_HEALTH != 0 {
            Some(r.read_u8()?)
        } else {
            None
        };
        let teleport_seq = if mask & PLAYER_DIRTY_TELEPORT != 0 {
            Some(r.read_u8()?)
        } else {
            None
        };
        Ok(Self {
            entity_id,
            mask,
            pos,
            yaw,
            pitch,
            health,
            teleport_seq,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BagDelta {
    pub entity_id: u32,
    pub mask: u8,
    pub pos: Option<Vec3>,
    /// Velocity in world units (`qu/s`), encoded on wire as `Vel16` in `m/s`.
    pub vel: Option<Vec3>,
}

impl BagDelta {
    pub fn diff(
        entity_id: u32,
        prev_pos: Option<Vec3>,
        curr_pos: Vec3,
        prev_vel: Option<Vec3>,
        curr_vel: Vec3,
        force_vel_zero: bool,
        units_per_metre: f32,
    ) -> Option<Self> {
        let upm = units_per_metre.max(1.0);
        let mut mask = 0u8;
        let mut pos = None;
        let mut vel = None;

        if prev_pos.is_none_or(|p| (curr_pos - p).len() >= 0.02 * upm) {
            mask |= BAG_DIRTY_POS;
            pos = Some(curr_pos);
        }
        if force_vel_zero {
            mask |= BAG_DIRTY_VEL;
            vel = Some(Vec3::ZERO);
        } else if prev_vel.is_none_or(|v| (curr_vel - v).len() >= 0.05 * upm) {
            mask |= BAG_DIRTY_VEL;
            vel = Some(curr_vel);
        }

        if mask == 0 {
            None
        } else {
            Some(Self {
                entity_id,
                mask,
                pos,
                vel,
            })
        }
    }

    pub fn encode(&self, w: &mut NetWriter, units_per_metre: f32) {
        w.write_u32(self.entity_id);
        let mut actual_mask = 0u8;
        if self.pos.is_some() {
            actual_mask |= BAG_DIRTY_POS;
        }
        if self.vel.is_some() {
            actual_mask |= BAG_DIRTY_VEL;
        }
        w.write_u8(actual_mask);
        if let Some(p) = self.pos {
            w.write_vec3(p);
        }
        if let Some(v) = self.vel {
            w.write_vel16_units(v, units_per_metre);
        }
    }

    pub fn decode(r: &mut NetReader<'_>, units_per_metre: f32) -> Result<Self, WireError> {
        let entity_id = r.read_u32()?;
        let mask = r.read_u8()?;
        let pos = if mask & BAG_DIRTY_POS != 0 {
            Some(r.read_vec3("bag_delta.pos")?)
        } else {
            None
        };
        let vel = if mask & BAG_DIRTY_VEL != 0 {
            Some(r.read_vel16_units(units_per_metre)?)
        } else {
            None
        };
        Ok(Self {
            entity_id,
            mask,
            pos,
            vel,
        })
    }
}

/// Packs serialized items into MTU-bounded chunks (`<= max_bytes`, default `MAX_PACKET_BYTES = 980`).
/// Each item inside a chunk is length-prefixed (`u16`) so `unpack_chunks` recovers exact item blobs.
/// Returns `Err(WireError::ChunkItemTooLarge)` if any item cannot fit (`item.len() > max_bytes - 2` or `> u16::MAX`).
pub fn pack_chunks(items: &[Vec<u8>], max_bytes: usize) -> Result<Vec<Vec<u8>>, WireError> {
    if items.is_empty() {
        return Ok(Vec::new());
    }
    if max_bytes < 2 {
        return Err(WireError::ChunkItemTooLarge(items[0].len()));
    }
    let limit = max_bytes;
    let max_item_len = (limit - 2).min(u16::MAX as usize);
    let mut chunks = Vec::new();
    let mut cur = NetWriter::with_capacity(limit);

    for item in items {
        if item.len() > max_item_len {
            return Err(WireError::ChunkItemTooLarge(item.len()));
        }
        let item_len = item.len();
        let entry_len = 2 + item_len;
        if !cur.is_empty() && cur.len() + entry_len > limit {
            chunks.push(std::mem::take(&mut cur).into_bytes());
        }
        cur.write_u16(item_len as u16);
        cur.write_raw_bytes(item);
        if cur.len() >= limit {
            chunks.push(std::mem::take(&mut cur).into_bytes());
        }
    }
    if !cur.is_empty() {
        chunks.push(cur.into_bytes());
    }
    Ok(chunks)
}

/// Unpacks a chunk produced by `pack_chunks` back into item byte vectors.
pub fn unpack_chunks(chunk: &[u8]) -> Result<Vec<Vec<u8>>, WireError> {
    let mut r = NetReader::new(chunk);
    let mut items = Vec::new();
    while r.remaining() > 0 {
        if items.len() >= MAX_CHUNK_ITEMS {
            return Err(WireError::CountExceedsLimit("chunk_items", items.len()));
        }
        let len = r.read_u16()? as usize;
        let bytes = r.take(len)?;
        items.push(bytes.to_vec());
    }
    Ok(items)
}
