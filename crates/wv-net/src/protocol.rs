//! `wv-net` wire protocol definitions: version compatibility, capabilities, channels,
//! worst-metric-wins connection quality tiers, `ClientPacket`, and `ServerPacket`.

use crate::wire::{
    BagDelta, NetReader, NetWriter, PlayerDelta, WireError,
};
use serde::{Deserialize, Serialize};
use wv_core::wmap::BrushOp;
use wv_core::{UNITS_PER_METRE, Vec3};

pub const PROTOCOL_COMPAT_VERSION: &str = "0.1";
pub const MAP_VERSION: &str = "1";
pub const INPUT_REDUNDANCY_COUNT: usize = 6;
pub const MAX_DYNAMIC_BAGS_PER_FLUSH: usize = 40;

const MAX_PACKET_COLLECTION: usize = 256;

pub fn minor_compat_key(version: &str) -> &str {
    let mut dots = version.match_indices('.');
    let _ = dots.next();
    if let Some((second_dot, _)) = dots.next() {
        &version[..second_dot]
    } else {
        version
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Capabilities(pub u32);

impl Capabilities {
    pub const NONE: Self = Self(0);
    pub const SKY_CYCLE: Self = Self(1 << 0);
    pub const PROXIMITY_VOICE: Self = Self(1 << 1);
    pub const AUDIO_SFX: Self = Self(1 << 2);
    pub const ALL: Self = Self(Self::SKY_CYCLE.0 | Self::PROXIMITY_VOICE.0 | Self::AUDIO_SFX.0);

    pub const fn intersect(self, other: Self) -> Self {
        Self(self.0 & other.0)
    }

    pub const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) == other.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum Channel {
    Reliable = 0,
    UnreliableOrdered = 1,
}

impl Channel {
    pub fn from_u8(v: u8) -> Result<Self, WireError> {
        match v {
            0 => Ok(Self::Reliable),
            1 => Ok(Self::UnreliableOrdered),
            other => Err(WireError::InvalidVariant("Channel", other)),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum ConnectionQuality {
    ReallyBad = 1,
    Bad = 2,
    NotGreat = 3,
    Good = 4,
    Amazing = 5,
}

impl ConnectionQuality {
    /// Worst-metric-wins tiering for connection quality.
    pub fn classify(rtt_ms: f32, jitter_ms: f32, loss_pct: f32) -> Self {
        let rtt = if rtt_ms.is_finite() { rtt_ms.max(0.0) } else { 9999.0 };
        let jit = if jitter_ms.is_finite() { jitter_ms.max(0.0) } else { 9999.0 };
        let loss = if loss_pct.is_finite() { loss_pct.max(0.0) } else { 100.0 };

        if rtt < 40.0 && jit < 10.0 && loss < 1.0 {
            Self::Amazing
        } else if rtt < 90.0 && jit < 20.0 && loss < 2.0 {
            Self::Good
        } else if rtt < 150.0 && jit < 35.0 && loss < 5.0 {
            Self::NotGreat
        } else if rtt < 220.0 && jit < 60.0 && loss < 10.0 {
            Self::Bad
        } else {
            Self::ReallyBad
        }
    }

    pub fn from_u8(v: u8) -> Result<Self, WireError> {
        match v {
            1 => Ok(Self::ReallyBad),
            2 => Ok(Self::Bad),
            3 => Ok(Self::NotGreat),
            4 => Ok(Self::Good),
            5 => Ok(Self::Amazing),
            other => Err(WireError::InvalidVariant("ConnectionQuality", other)),
        }
    }

    pub const fn bars(self) -> u8 {
        self as u8
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Amazing => "Amazing",
            Self::Good => "Good",
            Self::NotGreat => "Not Great",
            Self::Bad => "Bad",
            Self::ReallyBad => "Really Bad",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum FootAction {
    Juggle = 1,
    Parry = 2,
    Shoot = 3,
    Restart = 4,
    JuggleSwap = 5,
    ShootRelease = 6,
}

impl FootAction {
    pub fn from_u8(v: u8) -> Result<Self, WireError> {
        match v {
            1 => Ok(Self::Juggle),
            2 => Ok(Self::Parry),
            3 => Ok(Self::Shoot),
            4 => Ok(Self::Restart),
            5 => Ok(Self::JuggleSwap),
            6 => Ok(Self::ShootRelease),
            other => Err(WireError::InvalidVariant("FootAction", other)),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct InputTick {
    pub tick: u32,
    pub forward: f32,
    pub side: f32,
    pub jump: bool,
    pub yaw: f32,
    pub pitch: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ClientPacket {
    Handshake {
        client_version: String,
        capabilities: Capabilities,
        map_version: String,
        player_name: String,
    },
    InputBundle {
        inputs: Vec<InputTick>,
    },
    FootAction {
        action: FootAction,
        aim_dir: Vec3,
    },
    Ping {
        seq: u32,
        client_time_s: f64,
    },
    ConsoleCmd(String),
    BrushOp {
        op: BrushOp,
    },
    CoopeditUndo,
    CoopeditRedo,
    EditCursor {
        pos: Vec3,
        active: bool,
    },
    PoolShot {
        table_id: u32,
        angle: f32,
        power: f32,
    },
    PoolPlaceCue {
        table_id: u32,
        x: f32,
        z: f32,
    },
    PoolRerack {
        table_id: u32,
    },
    PoolToggleBot {
        table_id: u32,
    },
}

impl ClientPacket {
    pub fn channel(&self) -> Channel {
        match self {
            Self::Handshake { .. }
            | Self::FootAction { .. }
            | Self::ConsoleCmd(_)
            | Self::BrushOp { .. }
            | Self::CoopeditUndo
            | Self::CoopeditRedo
            | Self::PoolShot { .. }
            | Self::PoolPlaceCue { .. }
            | Self::PoolRerack { .. }
            | Self::PoolToggleBot { .. } => Channel::Reliable,
            Self::InputBundle { .. } | Self::Ping { .. } | Self::EditCursor { .. } => {
                Channel::UnreliableOrdered
            }
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut w = NetWriter::with_capacity(64);
        match self {
            Self::Handshake {
                client_version,
                capabilities,
                map_version,
                player_name,
            } => {
                w.write_u8(1);
                w.write_string(client_version);
                w.write_u32(capabilities.0);
                w.write_string(map_version);
                w.write_string(player_name);
            }
            Self::InputBundle { inputs } => {
                w.write_u8(2);
                let count = inputs.len().min(INPUT_REDUNDANCY_COUNT);
                let start = inputs.len().saturating_sub(count);
                w.write_u8(count as u8);
                for inp in &inputs[start..] {
                    w.write_u32(inp.tick);
                    w.write_f32(inp.forward);
                    w.write_f32(inp.side);
                    w.write_bool(inp.jump);
                    w.write_f32(inp.yaw);
                    w.write_f32(inp.pitch);
                }
            }
            Self::FootAction { action, aim_dir } => {
                w.write_u8(3);
                w.write_u8(*action as u8);
                w.write_vec3(*aim_dir);
            }
            Self::Ping { seq, client_time_s } => {
                w.write_u8(4);
                w.write_u32(*seq);
                w.write_f64(*client_time_s);
            }
            Self::ConsoleCmd(cmd) => {
                w.write_u8(5);
                w.write_string(cmd);
            }
            Self::BrushOp { op } => {
                w.write_u8(6);
                let json = serde_json::to_string(op).unwrap_or_default();
                w.write_long_string(&json);
            }
            Self::CoopeditUndo => {
                w.write_u8(7);
            }
            Self::CoopeditRedo => {
                w.write_u8(8);
            }
            Self::EditCursor { pos, active } => {
                w.write_u8(9);
                w.write_vec3(*pos);
                w.write_bool(*active);
            }
            Self::PoolShot {
                table_id,
                angle,
                power,
            } => {
                w.write_u8(10);
                w.write_u32(*table_id);
                w.write_f32(*angle);
                w.write_f32(*power);
            }
            Self::PoolPlaceCue { table_id, x, z } => {
                w.write_u8(11);
                w.write_u32(*table_id);
                w.write_f32(*x);
                w.write_f32(*z);
            }
            Self::PoolRerack { table_id } => {
                w.write_u8(12);
                w.write_u32(*table_id);
            }
            Self::PoolToggleBot { table_id } => {
                w.write_u8(13);
                w.write_u32(*table_id);
            }
        }
        w.into_bytes()
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, WireError> {
        let mut r = NetReader::new(bytes);
        let tag = r.read_u8()?;
        let pkt = match tag {
            1 => Self::Handshake {
                client_version: r.read_string()?,
                capabilities: Capabilities(r.read_u32()?),
                map_version: r.read_string()?,
                player_name: r.read_string()?,
            },
            2 => {
                let count = r.read_u8()? as usize;
                if count > INPUT_REDUNDANCY_COUNT {
                    return Err(WireError::CountExceedsLimit("input_bundle", count));
                }
                let mut inputs = Vec::with_capacity(count);
                for _ in 0..count {
                    inputs.push(InputTick {
                        tick: r.read_u32()?,
                        forward: r.read_f32("input.forward")?,
                        side: r.read_f32("input.side")?,
                        jump: r.read_bool()?,
                        yaw: r.read_f32("input.yaw")?,
                        pitch: r.read_f32("input.pitch")?,
                    });
                }
                Self::InputBundle { inputs }
            }
            3 => Self::FootAction {
                action: FootAction::from_u8(r.read_u8()?)?,
                aim_dir: r.read_vec3("foot_action.aim_dir")?,
            },
            4 => Self::Ping {
                seq: r.read_u32()?,
                client_time_s: r.read_f64("ping.client_time_s")?,
            },
            5 => Self::ConsoleCmd(r.read_string()?),
            6 => {
                let json = r.read_long_string()?;
                let op: BrushOp = serde_json::from_str(&json)
                    .map_err(|_| WireError::InvalidPayload("BrushOp"))?;
                Self::BrushOp { op }
            }
            7 => Self::CoopeditUndo,
            8 => Self::CoopeditRedo,
            9 => Self::EditCursor {
                pos: r.read_vec3("edit_cursor.pos")?,
                active: r.read_bool()?,
            },
            10 => Self::PoolShot {
                table_id: r.read_u32()?,
                angle: r.read_f32("pool_shot.angle")?,
                power: r.read_f32("pool_shot.power")?,
            },
            11 => Self::PoolPlaceCue {
                table_id: r.read_u32()?,
                x: r.read_f32("pool_place_cue.x")?,
                z: r.read_f32("pool_place_cue.z")?,
            },
            12 => Self::PoolRerack {
                table_id: r.read_u32()?,
            },
            13 => Self::PoolToggleBot {
                table_id: r.read_u32()?,
            },
            other => return Err(WireError::InvalidVariant("ClientPacket", other)),
        };
        if r.remaining() != 0 {
            return Err(WireError::TrailingBytes(r.remaining()));
        }
        Ok(pkt)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum BagNetState {
    World = 0,
    Held = 1,
    Dead = 2,
}

impl BagNetState {
    pub fn from_u8(v: u8) -> Result<Self, WireError> {
        match v {
            0 => Ok(Self::World),
            1 => Ok(Self::Held),
            2 => Ok(Self::Dead),
            other => Err(WireError::InvalidVariant("BagNetState", other)),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlayerSpawnInfo {
    pub peer_id: u32,
    pub pos: Vec3,
    pub yaw: f32,
    pub arch_idx: i8,
    pub is_bot: bool,
    pub health: u8,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BagSpawnInfo {
    pub bag_id: u32,
    pub pos: Vec3,
    pub vel: Vec3,
    pub state: BagNetState,
    pub owner_peer_id: Option<u32>,
    pub combo: u16,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PeerStatEntry {
    pub peer_id: u32,
    pub rtt_ms: f32,
    pub jitter_ms: f32,
    pub loss_pct: f32,
    pub quality: ConnectionQuality,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CvarSyncEntry {
    pub name: String,
    pub value: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OwnerSnapshot {
    pub server_tick: u32,
    pub server_time: f64,
    pub pos: Vec3,
    pub vel: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub grounded: bool,
    pub health: u8,
    pub teleport_seq: u8,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ServerPacket {
    ServerHello {
        server_version: String,
        agreed_caps: Capabilities,
        assigned_peer_id: u32,
        map_name: String,
        mode: String,
        tick_hz: u16,
        units_per_metre: f32,
    },
    RejectVersion {
        server_version: String,
        client_version: String,
        reason: String,
    },
    SyncCvars {
        cvars: Vec<CvarSyncEntry>,
    },
    SpawnWorldBulk {
        players: Vec<PlayerSpawnInfo>,
        bags: Vec<BagSpawnInfo>,
    },
    SpawnPlayer(PlayerSpawnInfo),
    DespawnPlayer {
        peer_id: u32,
    },
    SpawnBag(BagSpawnInfo),
    DespawnBag {
        bag_id: u32,
    },
    OwnerSnapshot(OwnerSnapshot),
    WorldBatch {
        server_tick: u32,
        server_time: f64,
        player_deltas: Vec<PlayerDelta>,
        bag_deltas: Vec<BagDelta>,
    },
    BagOwnership {
        bag_id: u32,
        state: BagNetState,
        owner_peer_id: Option<u32>,
        pos: Vec3,
        vel: Vec3,
        combo: u16,
    },
    PeerStats {
        peers: Vec<PeerStatEntry>,
    },
    Pong {
        seq: u32,
        client_time_s: f64,
        server_time_s: f64,
    },
    BrushOpApplied {
        map_rev: u64,
        op: BrushOp,
        actor_peer_id: u32,
    },
    EditCursor {
        peer_id: u32,
        pos: Vec3,
        active: bool,
    },
    PortalTransition {
        target_map: String,
        target_spawn: Option<String>,
    },
    WmapSync {
        map_rev: u64,
        kv3_text: String,
    },
    PoolStateSync {
        table_id: u32,
        state_json: String,
    },
}

impl ServerPacket {
    pub fn channel(&self) -> Channel {
        match self {
            Self::ServerHello { .. }
            | Self::RejectVersion { .. }
            | Self::SyncCvars { .. }
            | Self::SpawnWorldBulk { .. }
            | Self::SpawnPlayer(_)
            | Self::DespawnPlayer { .. }
            | Self::SpawnBag(_)
            | Self::DespawnBag { .. }
            | Self::BagOwnership { .. }
            | Self::BrushOpApplied { .. }
            | Self::PortalTransition { .. }
            | Self::WmapSync { .. }
            | Self::PoolStateSync { .. } => Channel::Reliable,
            Self::OwnerSnapshot { .. }
            | Self::WorldBatch { .. }
            | Self::PeerStats { .. }
            | Self::Pong { .. }
            | Self::EditCursor { .. } => Channel::UnreliableOrdered,
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        self.encode_with_scale(UNITS_PER_METRE)
    }

    pub fn encode_with_scale(&self, units_per_metre: f32) -> Vec<u8> {
        let mut w = NetWriter::with_capacity(128);
        match self {
            Self::ServerHello {
                server_version,
                agreed_caps,
                assigned_peer_id,
                map_name,
                mode,
                tick_hz,
                units_per_metre,
            } => {
                w.write_u8(1);
                w.write_string(server_version);
                w.write_u32(agreed_caps.0);
                w.write_u32(*assigned_peer_id);
                w.write_string(map_name);
                w.write_string(mode);
                w.write_u16(*tick_hz);
                w.write_f32(*units_per_metre);
            }
            Self::RejectVersion {
                server_version,
                client_version,
                reason,
            } => {
                w.write_u8(2);
                w.write_string(server_version);
                w.write_string(client_version);
                w.write_string(reason);
            }
            Self::SyncCvars { cvars } => {
                w.write_u8(3);
                let n = cvars.len().min(MAX_PACKET_COLLECTION);
                w.write_u16(n as u16);
                for c in &cvars[..n] {
                    w.write_string(&c.name);
                    w.write_string(&c.value);
                }
            }
            Self::SpawnWorldBulk { players, bags } => {
                w.write_u8(4);
                let pn = players.len().min(MAX_PACKET_COLLECTION);
                w.write_u16(pn as u16);
                for p in &players[..pn] {
                    write_player_spawn(&mut w, p);
                }
                let bn = bags.len().min(MAX_PACKET_COLLECTION);
                w.write_u16(bn as u16);
                for b in &bags[..bn] {
                    write_bag_spawn(&mut w, b, units_per_metre);
                }
            }
            Self::SpawnPlayer(p) => {
                w.write_u8(5);
                write_player_spawn(&mut w, p);
            }
            Self::DespawnPlayer { peer_id } => {
                w.write_u8(6);
                w.write_u32(*peer_id);
            }
            Self::SpawnBag(b) => {
                w.write_u8(7);
                write_bag_spawn(&mut w, b, units_per_metre);
            }
            Self::DespawnBag { bag_id } => {
                w.write_u8(8);
                w.write_u32(*bag_id);
            }
            Self::OwnerSnapshot(s) => {
                w.write_u8(9);
                w.write_u32(s.server_tick);
                w.write_f64(s.server_time);
                w.write_vec3(s.pos);
                w.write_vec3(s.vel);
                w.write_angle16(s.yaw);
                w.write_angle16(s.pitch);
                w.write_bool(s.grounded);
                w.write_u8(s.health);
                w.write_u8(s.teleport_seq);
            }
            Self::WorldBatch {
                server_tick,
                server_time,
                player_deltas,
                bag_deltas,
            } => {
                w.write_u8(10);
                w.write_u32(*server_tick);
                w.write_f64(*server_time);
                let pn = player_deltas.len().min(MAX_PACKET_COLLECTION);
                w.write_u16(pn as u16);
                for pd in &player_deltas[..pn] {
                    pd.encode(&mut w);
                }
                let bn = bag_deltas.len().min(MAX_PACKET_COLLECTION);
                w.write_u16(bn as u16);
                for bd in &bag_deltas[..bn] {
                    bd.encode(&mut w, units_per_metre);
                }
            }
            Self::BagOwnership {
                bag_id,
                state,
                owner_peer_id,
                pos,
                vel,
                combo,
            } => {
                w.write_u8(11);
                w.write_u32(*bag_id);
                w.write_u8(*state as u8);
                w.write_u32(owner_peer_id.unwrap_or(0));
                w.write_vec3(*pos);
                w.write_vel16_units(*vel, units_per_metre);
                w.write_u16(*combo);
            }
            Self::PeerStats { peers } => {
                w.write_u8(12);
                let n = peers.len().min(MAX_PACKET_COLLECTION);
                w.write_u16(n as u16);
                for p in &peers[..n] {
                    w.write_u32(p.peer_id);
                    w.write_f32(p.rtt_ms);
                    w.write_f32(p.jitter_ms);
                    w.write_f32(p.loss_pct);
                    w.write_u8(p.quality as u8);
                }
            }
            Self::Pong {
                seq,
                client_time_s,
                server_time_s,
            } => {
                w.write_u8(13);
                w.write_u32(*seq);
                w.write_f64(*client_time_s);
                w.write_f64(*server_time_s);
            }
            Self::BrushOpApplied {
                map_rev,
                op,
                actor_peer_id,
            } => {
                w.write_u8(14);
                w.write_u64(*map_rev);
                w.write_u32(*actor_peer_id);
                let json = serde_json::to_string(op).unwrap_or_default();
                w.write_long_string(&json);
            }
            Self::EditCursor {
                peer_id,
                pos,
                active,
            } => {
                w.write_u8(15);
                w.write_u32(*peer_id);
                w.write_vec3(*pos);
                w.write_bool(*active);
            }
            Self::PortalTransition {
                target_map,
                target_spawn,
            } => {
                w.write_u8(16);
                w.write_string(target_map);
                w.write_bool(target_spawn.is_some());
                if let Some(sp) = target_spawn {
                    w.write_string(sp);
                }
            }
            Self::WmapSync { map_rev, kv3_text } => {
                w.write_u8(17);
                w.write_u64(*map_rev);
                w.write_long_string(kv3_text);
            }
            Self::PoolStateSync {
                table_id,
                state_json,
            } => {
                w.write_u8(18);
                w.write_u32(*table_id);
                w.write_long_string(state_json);
            }
        }
        w.into_bytes()
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, WireError> {
        Self::decode_with_scale(bytes, UNITS_PER_METRE)
    }

    pub fn decode_with_scale(bytes: &[u8], units_per_metre: f32) -> Result<Self, WireError> {
        let mut r = NetReader::new(bytes);
        let tag = r.read_u8()?;
        let pkt = match tag {
            1 => Self::ServerHello {
                server_version: r.read_string()?,
                agreed_caps: Capabilities(r.read_u32()?),
                assigned_peer_id: r.read_u32()?,
                map_name: r.read_string()?,
                mode: r.read_string()?,
                tick_hz: r.read_u16()?,
                units_per_metre: r.read_f32("server_hello.units_per_metre")?,
            },
            2 => Self::RejectVersion {
                server_version: r.read_string()?,
                client_version: r.read_string()?,
                reason: r.read_string()?,
            },
            3 => {
                let n = r.read_u16()? as usize;
                if n > MAX_PACKET_COLLECTION {
                    return Err(WireError::CountExceedsLimit("sync_cvars", n));
                }
                let mut cvars = Vec::with_capacity(n);
                for _ in 0..n {
                    cvars.push(CvarSyncEntry {
                        name: r.read_string()?,
                        value: r.read_string()?,
                    });
                }
                Self::SyncCvars { cvars }
            }
            4 => {
                let pn = r.read_u16()? as usize;
                if pn > MAX_PACKET_COLLECTION {
                    return Err(WireError::CountExceedsLimit("bulk_players", pn));
                }
                let mut players = Vec::with_capacity(pn);
                for _ in 0..pn {
                    players.push(read_player_spawn(&mut r)?);
                }
                let bn = r.read_u16()? as usize;
                if bn > MAX_PACKET_COLLECTION {
                    return Err(WireError::CountExceedsLimit("bulk_bags", bn));
                }
                let mut bags = Vec::with_capacity(bn);
                for _ in 0..bn {
                    bags.push(read_bag_spawn(&mut r, units_per_metre)?);
                }
                Self::SpawnWorldBulk { players, bags }
            }
            5 => Self::SpawnPlayer(read_player_spawn(&mut r)?),
            6 => Self::DespawnPlayer {
                peer_id: r.read_u32()?,
            },
            7 => Self::SpawnBag(read_bag_spawn(&mut r, units_per_metre)?),
            8 => Self::DespawnBag {
                bag_id: r.read_u32()?,
            },
            9 => Self::OwnerSnapshot(OwnerSnapshot {
                server_tick: r.read_u32()?,
                server_time: r.read_f64("owner_snap.server_time")?,
                pos: r.read_vec3("owner_snap.pos")?,
                vel: r.read_vec3("owner_snap.vel")?,
                yaw: r.read_angle16()?,
                pitch: r.read_angle16()?,
                grounded: r.read_bool()?,
                health: r.read_u8()?,
                teleport_seq: r.read_u8()?,
            }),
            10 => {
                let server_tick = r.read_u32()?;
                let server_time = r.read_f64("world_batch.server_time")?;
                let pn = r.read_u16()? as usize;
                if pn > MAX_PACKET_COLLECTION {
                    return Err(WireError::CountExceedsLimit("world_batch.players", pn));
                }
                let mut player_deltas = Vec::with_capacity(pn);
                for _ in 0..pn {
                    player_deltas.push(PlayerDelta::decode(&mut r)?);
                }
                let bn = r.read_u16()? as usize;
                if bn > MAX_PACKET_COLLECTION {
                    return Err(WireError::CountExceedsLimit("world_batch.bags", bn));
                }
                let mut bag_deltas = Vec::with_capacity(bn);
                for _ in 0..bn {
                    bag_deltas.push(BagDelta::decode(&mut r, units_per_metre)?);
                }
                Self::WorldBatch {
                    server_tick,
                    server_time,
                    player_deltas,
                    bag_deltas,
                }
            }
            11 => {
                let bag_id = r.read_u32()?;
                let state = BagNetState::from_u8(r.read_u8()?)?;
                let raw_owner = r.read_u32()?;
                let owner_peer_id = if raw_owner == 0 { None } else { Some(raw_owner) };
                let pos = r.read_vec3("bag_ownership.pos")?;
                let vel = r.read_vel16_units(units_per_metre)?;
                let combo = r.read_u16()?;
                Self::BagOwnership {
                    bag_id,
                    state,
                    owner_peer_id,
                    pos,
                    vel,
                    combo,
                }
            }
            12 => {
                let n = r.read_u16()? as usize;
                if n > MAX_PACKET_COLLECTION {
                    return Err(WireError::CountExceedsLimit("peer_stats", n));
                }
                let mut peers = Vec::with_capacity(n);
                for _ in 0..n {
                    peers.push(PeerStatEntry {
                        peer_id: r.read_u32()?,
                        rtt_ms: r.read_f32("peer_stats.rtt_ms")?,
                        jitter_ms: r.read_f32("peer_stats.jitter_ms")?,
                        loss_pct: r.read_f32("peer_stats.loss_pct")?,
                        quality: ConnectionQuality::from_u8(r.read_u8()?)?,
                    });
                }
                Self::PeerStats { peers }
            }
            13 => Self::Pong {
                seq: r.read_u32()?,
                client_time_s: r.read_f64("pong.client_time_s")?,
                server_time_s: r.read_f64("pong.server_time_s")?,
            },
            14 => {
                let map_rev = r.read_u64()?;
                let actor_peer_id = r.read_u32()?;
                let json = r.read_long_string()?;
                let op: BrushOp = serde_json::from_str(&json)
                    .map_err(|_| WireError::InvalidPayload("BrushOpApplied"))?;
                Self::BrushOpApplied {
                    map_rev,
                    op,
                    actor_peer_id,
                }
            }
            15 => Self::EditCursor {
                peer_id: r.read_u32()?,
                pos: r.read_vec3("server_edit_cursor.pos")?,
                active: r.read_bool()?,
            },
            16 => {
                let target_map = r.read_string()?;
                let has_spawn = r.read_bool()?;
                let target_spawn = if has_spawn {
                    Some(r.read_string()?)
                } else {
                    None
                };
                Self::PortalTransition {
                    target_map,
                    target_spawn,
                }
            }
            17 => Self::WmapSync {
                map_rev: r.read_u64()?,
                kv3_text: r.read_long_string()?,
            },
            18 => Self::PoolStateSync {
                table_id: r.read_u32()?,
                state_json: r.read_long_string()?,
            },
            other => return Err(WireError::InvalidVariant("ServerPacket", other)),
        };
        if r.remaining() != 0 {
            return Err(WireError::TrailingBytes(r.remaining()));
        }
        Ok(pkt)
    }
}

fn write_player_spawn(w: &mut NetWriter, p: &PlayerSpawnInfo) {
    w.write_u32(p.peer_id);
    w.write_vec3(p.pos);
    w.write_angle16(p.yaw);
    w.write_i8(p.arch_idx);
    w.write_bool(p.is_bot);
    w.write_u8(p.health);
}

fn read_player_spawn(r: &mut NetReader<'_>) -> Result<PlayerSpawnInfo, WireError> {
    Ok(PlayerSpawnInfo {
        peer_id: r.read_u32()?,
        pos: r.read_vec3("player_spawn.pos")?,
        yaw: r.read_angle16()?,
        arch_idx: r.read_i8()?,
        is_bot: r.read_bool()?,
        health: r.read_u8()?,
    })
}

fn write_bag_spawn(w: &mut NetWriter, b: &BagSpawnInfo, units_per_metre: f32) {
    w.write_u32(b.bag_id);
    w.write_vec3(b.pos);
    w.write_vel16_units(b.vel, units_per_metre);
    w.write_u8(b.state as u8);
    w.write_u32(b.owner_peer_id.unwrap_or(0));
    w.write_u16(b.combo);
}

fn read_bag_spawn(r: &mut NetReader<'_>, units_per_metre: f32) -> Result<BagSpawnInfo, WireError> {
    let bag_id = r.read_u32()?;
    let pos = r.read_vec3("bag_spawn.pos")?;
    let vel = r.read_vel16_units(units_per_metre)?;
    let state = BagNetState::from_u8(r.read_u8()?)?;
    let raw_owner = r.read_u32()?;
    Ok(BagSpawnInfo {
        bag_id,
        pos,
        vel,
        state,
        owner_peer_id: if raw_owner == 0 { None } else { Some(raw_owner) },
        combo: r.read_u16()?,
    })
}
