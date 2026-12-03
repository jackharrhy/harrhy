//! High-level `NetClient` driving `ClientPredictor`, remote player & entity interpolation,
//! `SmoothnessProbe`, reliable action sending, and ping/stats tracking. WASM-safe.

use crate::interpolation::{BagDeadReckoning, InterpolationBuffer};
use crate::prediction::{ClientPredictor, ReconcileOutcome};
use crate::probe::SmoothnessProbe;
use crate::protocol::{
    BagNetState, Capabilities, ClientPacket, CvarSyncEntry, FootAction, MAP_VERSION,
    PROTOCOL_COMPAT_VERSION, PeerStatEntry, ServerPacket,
};
use crate::stats::NetStats;
use crate::transport::ClientTransport;
use std::collections::HashMap;
use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::entities::pool::PoolTableState;
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput};
use wv_core::wmap::{BrushOp, WorldMap};
use wv_core::{UNITS_PER_METRE, Vec3};

const EDIT_CURSOR_INTERVAL_S: f64 = 1.0 / 15.0;

#[derive(Clone, Debug)]
pub struct RemoteEditCursor {
    pub peer_id: u32,
    pub pos: Vec3,
    pub active: bool,
    pub color: [f32; 3],
    pub last_seen_s: f64,
}

pub fn peer_cursor_color(peer_id: u32) -> [f32; 3] {
    const PALETTE: [[f32; 3]; 8] = [
        [0.28, 0.85, 1.0],
        [1.0, 0.56, 0.24],
        [0.42, 0.96, 0.58],
        [0.98, 0.36, 0.72],
        [1.0, 0.88, 0.28],
        [0.64, 0.52, 1.0],
        [0.32, 0.94, 0.86],
        [1.0, 0.44, 0.38],
    ];
    PALETTE[(peer_id as usize) % PALETTE.len()]
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ClientConnectionState {
    Disconnected,
    Connecting,
    Connected,
    Rejected(String),
}

#[derive(Clone, Debug)]
pub struct RemotePlayerState {
    pub peer_id: u32,
    pub pos: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub health: u8,
    pub arch_idx: i8,
    pub is_bot: bool,
    pub teleport_seq: u8,
    pub interp: InterpolationBuffer,
}

#[derive(Clone, Debug)]
pub struct ReplicatedBagState {
    pub bag_id: u32,
    pub state: BagNetState,
    pub owner_peer_id: Option<u32>,
    pub pos: Vec3,
    pub vel: Vec3,
    pub combo: u16,
    pub dr: BagDeadReckoning,
}

pub struct NetClient {
    pub state: ClientConnectionState,
    pub local_peer_id: Option<u32>,
    pub agreed_caps: Capabilities,
    pub map_name: String,
    pub mode: String,
    pub units_per_metre: f32,
    pub predictor: ClientPredictor,
    pub remote_players: HashMap<u32, RemotePlayerState>,
    pub bags: HashMap<u32, ReplicatedBagState>,
    pub cvars: HashMap<String, String>,
    pub peer_stats: HashMap<u32, PeerStatEntry>,
    pub wmap: Option<WorldMap>,
    pub wmap_rev: u64,
    pub wmap_dirty: bool,
    pub applied_brush_ops: Vec<(u64, BrushOp, u32)>,
    pub remote_cursors: HashMap<u32, RemoteEditCursor>,
    pub pending_pool_syncs: Vec<PoolTableState>,
    pending_portal: Option<(String, Option<String>)>,
    pub probe: SmoothnessProbe,
    pub stats: NetStats,
    pub last_reconcile: ReconcileOutcome,
    ping_seq: u32,
    last_ping_sent_s: f64,
    last_cursor_sent_s: f64,
    last_cursor_active: bool,
    pending_pings: HashMap<u32, f64>,
}

impl NetClient {
    pub fn new(config: GoldSrcMovementConfig, units_per_metre: f32) -> Self {
        let upm = units_per_metre.max(1.0);
        Self {
            state: ClientConnectionState::Disconnected,
            local_peer_id: None,
            agreed_caps: Capabilities::NONE,
            map_name: String::new(),
            mode: String::new(),
            units_per_metre: upm,
            predictor: ClientPredictor::new(Vec3::ZERO, config, upm),
            remote_players: HashMap::new(),
            bags: HashMap::new(),
            cvars: HashMap::new(),
            peer_stats: HashMap::new(),
            wmap: None,
            wmap_rev: 0,
            wmap_dirty: false,
            applied_brush_ops: Vec::new(),
            remote_cursors: HashMap::new(),
            pending_pool_syncs: Vec::new(),
            pending_portal: None,
            probe: SmoothnessProbe::new(),
            stats: NetStats::new(),
            last_reconcile: ReconcileOutcome::default(),
            ping_seq: 1,
            last_ping_sent_s: -10.0,
            last_cursor_sent_s: -10.0,
            last_cursor_active: false,
            pending_pings: HashMap::new(),
        }
    }

    pub fn connect_handshake<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        player_name: &str,
        now_s: f64,
    ) -> Result<(), String> {
        self.state = ClientConnectionState::Connecting;
        let pkt = ClientPacket::Handshake {
            client_version: PROTOCOL_COMPAT_VERSION.to_string(),
            capabilities: Capabilities::ALL,
            map_version: MAP_VERSION.to_string(),
            player_name: player_name.to_string(),
        };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn step_input_tick<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        input: GoldSrcMovementInput,
        pitch: f32,
        collision: &CollisionWorld,
        now_s: f64,
    ) -> Result<(), String> {
        let bundle = self.predictor.predict_tick(input, pitch, collision);
        if self.state != ClientConnectionState::Connected {
            return Ok(());
        }
        let pkt = ClientPacket::InputBundle { inputs: bundle };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_action<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        action: FootAction,
        aim_dir: Vec3,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::FootAction { action, aim_dir };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_console_cmd<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        cmd: &str,
        now_s: f64,
    ) -> Result<(), String> {
        let pkt = ClientPacket::ConsoleCmd(cmd.to_string());
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_brush_op<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        op: BrushOp,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::BrushOp { op };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_coopedit_undo<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::CoopeditUndo;
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_coopedit_redo<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::CoopeditRedo;
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_pool_shot<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        table_id: u32,
        angle: f32,
        power: f32,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::PoolShot {
            table_id,
            angle,
            power,
        };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_pool_place_cue<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        table_id: u32,
        x: f32,
        z: f32,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::PoolPlaceCue { table_id, x, z };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_pool_rerack<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        table_id: u32,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::PoolRerack { table_id };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn send_pool_toggle_bot<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        table_id: u32,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let pkt = ClientPacket::PoolToggleBot { table_id };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn take_pool_syncs(&mut self) -> Vec<PoolTableState> {
        std::mem::take(&mut self.pending_pool_syncs)
    }

    pub fn apply_pool_syncs(&mut self, ecs: &mut EcsWorld) -> bool {
        if self.pending_pool_syncs.is_empty() {
            return false;
        }
        let syncs = std::mem::take(&mut self.pending_pool_syncs);
        let mut applied = false;
        for incoming in syncs {
            for (_, state) in ecs.world.query_mut::<&mut PoolTableState>() {
                if state.table_id == incoming.table_id {
                    *state = incoming;
                    applied = true;
                    break;
                }
            }
        }
        applied
    }

    /// Sends the local 3D coopedit cursor position (rate-limited to 15 Hz, sending immediately on active toggle).
    pub fn send_edit_cursor<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        pos: Vec3,
        active: bool,
        now_s: f64,
    ) -> Result<(), String> {
        if self.state != ClientConnectionState::Connected {
            return Err("not connected".to_string());
        }
        let toggled = active != self.last_cursor_active;
        if !toggled && (now_s - self.last_cursor_sent_s) < EDIT_CURSOR_INTERVAL_S {
            return Ok(());
        }
        self.last_cursor_sent_s = now_s;
        self.last_cursor_active = active;
        let pkt = ClientPacket::EditCursor { pos, active };
        transport.send(pkt.channel(), pkt.encode(), now_s)
    }

    pub fn take_portal_transition(&mut self) -> Option<(String, Option<String>)> {
        self.pending_portal.take()
    }

    pub fn take_wmap_dirty(&mut self) -> bool {
        std::mem::take(&mut self.wmap_dirty)
    }

    pub fn take_applied_brush_ops(&mut self) -> Vec<(u64, BrushOp, u32)> {
        std::mem::take(&mut self.applied_brush_ops)
    }

    pub fn remote_cursor_list(&self) -> Vec<(u32, Vec3, [f32; 3])> {
        let mut out: Vec<(u32, Vec3, [f32; 3])> = self
            .remote_cursors
            .values()
            .filter(|c| c.active)
            .map(|c| (c.peer_id, c.pos, c.color))
            .collect();
        out.sort_by_key(|(peer_id, _, _)| *peer_id);
        out
    }

    pub fn poll<T: ClientTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        collision: &CollisionWorld,
        now_s: f64,
        render_dt: f32,
    ) {
        transport.tick(now_s);
        let frames = transport.poll_recv(now_s);
        for (_channel, bytes) in frames {
            if let Ok(pkt) = ServerPacket::decode_with_scale(&bytes, self.units_per_metre) {
                self.handle_packet(pkt, collision, now_s);
            }
        }

        if !transport.is_connected() && self.state == ClientConnectionState::Connected {
            self.state = ClientConnectionState::Disconnected;
        }

        // Send periodic ping at 2 Hz for accurate RTT/jitter measurement
        if self.state == ClientConnectionState::Connected && now_s - self.last_ping_sent_s >= 0.5 {
            self.last_ping_sent_s = now_s;
            let seq = self.ping_seq;
            self.ping_seq = self.ping_seq.wrapping_add(1).max(1);
            self.pending_pings.insert(seq, now_s);
            if self.pending_pings.len() > 32 {
                let cutoff = seq.saturating_sub(32);
                self.pending_pings.retain(|&k, _| k >= cutoff);
            }
            let ping = ClientPacket::Ping {
                seq,
                client_time_s: now_s,
            };
            let _ = transport.send(ping.channel(), ping.encode(), now_s);
        }

        let t_stats = transport.stats();
        if t_stats.rtt_ms > 0.0 && self.stats.last_rtt_ms == 0.0 {
            self.stats.record_rtt(t_stats.rtt_ms);
        }
        if t_stats.loss_pct > 0.0 {
            self.stats.set_loss_pct(t_stats.loss_pct);
        }
        self.stats.reconcile_count = self.predictor.reconcile_count;
        self.stats.reconcile_max_err_m = self.predictor.reconcile_max_err_m;

        // Smooth visual error decay & entity interpolation
        self.predictor.decay_visual_error(render_dt);
        let local_render = self.predictor.render_origin();
        self.probe
            .record_units("local", local_render, render_dt, self.units_per_metre);

        for (&peer_id, rp) in &mut self.remote_players {
            if let Some(sample) = rp.interp.query(now_s) {
                rp.pos = sample.pos;
                rp.yaw = sample.yaw;
                rp.pitch = sample.pitch;
            }
            self.probe.record_units(
                &format!("p:{peer_id}"),
                rp.pos,
                render_dt,
                self.units_per_metre,
            );
        }

        for (&bag_id, bag) in &mut self.bags {
            match bag.state {
                BagNetState::World => {
                    if let Some((pos, vel)) = bag.dr.sample(now_s, render_dt, self.units_per_metre)
                    {
                        bag.pos = pos;
                        bag.vel = vel;
                    }
                }
                BagNetState::Held => {
                    if let Some(owner_id) = bag.owner_peer_id {
                        let owner_pose = if Some(owner_id) == self.local_peer_id {
                            Some((self.predictor.render_origin(), self.predictor.yaw))
                        } else {
                            self.remote_players.get(&owner_id).map(|p| (p.pos, p.yaw))
                        };
                        if let Some((opos, oyaw)) = owner_pose {
                            let fwd = Vec3::new(oyaw.cos(), oyaw.sin(), 0.0);
                            bag.pos = opos
                                + fwd.scale(1.55 * self.units_per_metre)
                                + Vec3::new(0.0, 0.0, 0.85 * self.units_per_metre);
                            bag.vel = Vec3::ZERO;
                        }
                    }
                }
                BagNetState::Dead => {}
            }
            self.probe.record_units(
                &format!("bag:{bag_id}"),
                bag.pos,
                render_dt,
                self.units_per_metre,
            );
        }
    }

    fn handle_packet(&mut self, pkt: ServerPacket, collision: &CollisionWorld, now_s: f64) {
        match pkt {
            ServerPacket::ServerHello {
                agreed_caps,
                assigned_peer_id,
                map_name,
                mode,
                units_per_metre,
                ..
            } => {
                self.state = ClientConnectionState::Connected;
                self.local_peer_id = Some(assigned_peer_id);
                self.agreed_caps = agreed_caps;
                self.map_name = map_name;
                self.mode = mode;
                if units_per_metre.is_finite() && units_per_metre >= 1.0 {
                    self.units_per_metre = units_per_metre;
                    self.predictor.units_per_metre = units_per_metre;
                }
            }
            ServerPacket::RejectVersion { reason, .. } => {
                self.state = ClientConnectionState::Rejected(reason);
            }
            ServerPacket::SyncCvars { cvars } => {
                for CvarSyncEntry { name, value } in cvars {
                    self.cvars.insert(name, value);
                }
            }
            ServerPacket::SpawnWorldBulk { players, bags } => {
                for p in players {
                    self.spawn_player_info(p, now_s);
                }
                for b in bags {
                    self.spawn_bag_info(b, now_s);
                }
            }
            ServerPacket::SpawnPlayer(p) => {
                self.spawn_player_info(p, now_s);
            }
            ServerPacket::DespawnPlayer { peer_id } => {
                self.remote_players.remove(&peer_id);
                self.remote_cursors.remove(&peer_id);
            }
            ServerPacket::SpawnBag(b) => {
                self.spawn_bag_info(b, now_s);
            }
            ServerPacket::DespawnBag { bag_id } => {
                self.bags.remove(&bag_id);
            }
            ServerPacket::OwnerSnapshot(snap) => {
                self.last_reconcile = self.predictor.reconcile(&snap, collision);
            }
            ServerPacket::WorldBatch {
                server_time,
                player_deltas,
                bag_deltas,
                ..
            } => {
                for pd in player_deltas {
                    if Some(pd.entity_id) == self.local_peer_id {
                        continue;
                    }
                    if let Some(rp) = self.remote_players.get_mut(&pd.entity_id) {
                        let next_pos = pd.pos.unwrap_or(rp.pos);
                        let next_yaw = pd.yaw.unwrap_or(rp.yaw);
                        let next_pitch = pd.pitch.unwrap_or(rp.pitch);
                        if let Some(h) = pd.health {
                            rp.health = h;
                        }
                        if let Some(ts) = pd.teleport_seq
                            && ts != rp.teleport_seq
                        {
                            rp.teleport_seq = ts;
                            rp.interp.clear();
                            rp.pos = next_pos;
                            rp.yaw = next_yaw;
                            rp.pitch = next_pitch;
                        }
                        rp.interp.add_server_sample(
                            next_pos,
                            Vec3::ZERO,
                            next_yaw,
                            next_pitch,
                            server_time,
                            now_s,
                        );
                    }
                }
                for bd in bag_deltas {
                    if let Some(bag) = self.bags.get_mut(&bd.entity_id)
                        && bag.state == BagNetState::World
                    {
                        let next_pos = bd.pos.unwrap_or(bag.pos);
                        let next_vel = bd.vel.unwrap_or(bag.vel);
                        bag.dr.add_sample(next_pos, next_vel, server_time, now_s);
                    }
                }
            }
            ServerPacket::BagOwnership {
                bag_id,
                state,
                owner_peer_id,
                pos,
                vel,
                combo,
            } => {
                let entry = self.bags.entry(bag_id).or_insert_with(|| ReplicatedBagState {
                    bag_id,
                    state,
                    owner_peer_id,
                    pos,
                    vel,
                    combo,
                    dr: BagDeadReckoning::new(),
                });
                entry.state = state;
                entry.owner_peer_id = owner_peer_id;
                entry.pos = pos;
                entry.vel = vel;
                entry.combo = combo;
                if state == BagNetState::World {
                    entry.dr.on_ownership_world(pos, vel, now_s);
                } else {
                    entry.dr.on_snap(pos);
                }
            }
            ServerPacket::PeerStats { peers } => {
                self.peer_stats.clear();
                for p in peers {
                    self.peer_stats.insert(p.peer_id, p);
                }
            }
            ServerPacket::Pong {
                seq,
                client_time_s,
                ..
            } => {
                let sent_at = self.pending_pings.remove(&seq).unwrap_or(client_time_s);
                let rtt_ms = ((now_s - sent_at).max(0.0) * 1000.0) as f32;
                self.stats.record_rtt(rtt_ms);
            }
            ServerPacket::BrushOpApplied {
                map_rev,
                op,
                actor_peer_id,
            } => {
                if let Some(wmap) = self.wmap.as_mut() {
                    let _ = wmap.apply_op(&op);
                    self.wmap_dirty = true;
                }
                self.wmap_rev = map_rev;
                self.applied_brush_ops.push((map_rev, op, actor_peer_id));
            }
            ServerPacket::EditCursor {
                peer_id,
                pos,
                active,
            } => {
                if Some(peer_id) == self.local_peer_id {
                    return;
                }
                if active {
                    self.remote_cursors.insert(
                        peer_id,
                        RemoteEditCursor {
                            peer_id,
                            pos,
                            active: true,
                            color: peer_cursor_color(peer_id),
                            last_seen_s: now_s,
                        },
                    );
                } else {
                    self.remote_cursors.remove(&peer_id);
                }
            }
            ServerPacket::PortalTransition {
                target_map,
                target_spawn,
            } => {
                self.pending_portal = Some((target_map, target_spawn));
            }
            ServerPacket::WmapSync { map_rev, kv3_text } => {
                if let Ok(parsed) = WorldMap::from_kv3_str(&kv3_text) {
                    self.map_name = parsed.name.clone();
                    self.wmap = Some(parsed);
                    self.wmap_rev = map_rev;
                    self.wmap_dirty = true;
                }
            }
            ServerPacket::PoolStateSync {
                table_id,
                state_json,
            } => {
                if let Ok(mut parsed) = serde_json::from_str::<PoolTableState>(&state_json) {
                    parsed.table_id = table_id;
                    self.pending_pool_syncs.push(parsed);
                }
            }
        }
    }

    fn spawn_player_info(&mut self, p: crate::protocol::PlayerSpawnInfo, now_s: f64) {
        if Some(p.peer_id) == self.local_peer_id {
            self.predictor.sim_state.origin = p.pos;
            self.predictor.sim_state.velocity = Vec3::ZERO;
            self.predictor.yaw = p.yaw;
            self.predictor.health = p.health;
            self.predictor.cmd_history.clear();
            self.predictor.last_acked_tick = None;
            self.predictor.visual_error = Vec3::ZERO;
            return;
        }
        let mut interp = InterpolationBuffer::for_remote_player();
        interp.add_server_sample(p.pos, Vec3::ZERO, p.yaw, 0.0, now_s, now_s);
        self.remote_players.insert(
            p.peer_id,
            RemotePlayerState {
                peer_id: p.peer_id,
                pos: p.pos,
                yaw: p.yaw,
                pitch: 0.0,
                health: p.health,
                arch_idx: p.arch_idx,
                is_bot: p.is_bot,
                teleport_seq: 0,
                interp,
            },
        );
    }

    fn spawn_bag_info(&mut self, b: crate::protocol::BagSpawnInfo, now_s: f64) {
        let mut dr = BagDeadReckoning::new();
        if b.state == BagNetState::World {
            dr.on_ownership_world(b.pos, b.vel, now_s);
        } else {
            dr.on_snap(b.pos);
        }
        self.bags.insert(
            b.bag_id,
            ReplicatedBagState {
                bag_id: b.bag_id,
                state: b.state,
                owner_peer_id: b.owner_peer_id,
                pos: b.pos,
                vel: b.vel,
                combo: b.combo,
                dr,
            },
        );
    }
}

pub fn default_units_per_metre() -> f32 {
    UNITS_PER_METRE
}
