//! Headless authoritative 100 Hz `AuthoritativeWorld` simulation driving `wv_core::EcsWorld`,
//! `ServerInputQueue`, 30 Hz `OwnerSnapshot` + MTU-chunked `WorldBatch`, and 1 Hz `PeerStats`. WASM-safe.

use crate::prediction::{PHYSICS_DT, PHYSICS_TICK_HZ, ServerInputQueue};
use crate::protocol::{
    Capabilities, ClientPacket, ConnectionQuality, CvarSyncEntry, FootAction, MAP_VERSION,
    PROTOCOL_COMPAT_VERSION, PeerStatEntry, PlayerSpawnInfo, ServerPacket, minor_compat_key,
};
use crate::transport::{ServerTransport, TransportEvent};
use crate::wire::{BagDelta, MAX_PACKET_BYTES, PlayerDelta, PlayerNetSnapshot};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use wv_core::collision::{CollisionWorld, PLAYER_HULL_MAXS, PLAYER_HULL_MINS};
use wv_core::ecs::{
    EcsWorld, PlayerMovement, PlayerPawn, SpawnKind, SpawnPoint, Transform, TriggerKind,
    TriggerVolume, Velocity,
};
use wv_core::entities::pool::{PoolPhase, PoolTableState};
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput, step_goldsrc_player};
use wv_core::wmap::{BrushOp, CoopeditHistory, WorldMap};
use wv_core::{UNITS_PER_METRE, Vec3};

const SNAPSHOT_INTERVAL_S: f64 = 1.0 / 30.0;
const PEER_STATS_INTERVAL_S: f64 = 1.0;
const KEYFRAME_FLUSH_INTERVAL: u32 = 12;
const PORTAL_COOLDOWN_S: f64 = 1.5;

#[derive(Clone, Debug)]
struct ServerPeer {
    conn_id: u32,
    peer_id: u32,
    name: String,
    entity: hecs::Entity,
    input_queue: ServerInputQueue,
    ready: bool,
    caps: Capabilities,
    pitch: f32,
    teleport_seq: u8,
    has_synced: bool,
    last_synced: Option<PlayerNetSnapshot>,
    prev_dead: bool,
    portal_cooldown_until_s: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PeerTelemetry {
    pub peer_id: u32,
    pub name: String,
    pub rtt_ms: f32,
    pub jitter_ms: f32,
    pub loss_pct: f32,
    pub quality: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ServerHealthTelemetry {
    pub map: String,
    pub mode: String,
    pub tick_hz: u16,
    pub tick_avg_ms: f32,
    pub tick_max_ms: f32,
    pub uptime_s: f64,
    pub humans: usize,
    pub bots: usize,
    pub bags: usize,
    pub rss_mb: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NetHealthTelemetry {
    pub rtt_avg_ms: f32,
    pub rtt_p95_ms: f32,
    pub jitter_avg_ms: f32,
    pub loss_avg_pct: f32,
    pub reconcile_count: u64,
    pub reconcile_max_err_m: f32,
    pub smoothness_hiccup_pct: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TelemetrySnapshot {
    pub server_health: ServerHealthTelemetry,
    pub net_health: NetHealthTelemetry,
    pub peers: Vec<PeerTelemetry>,
}

pub struct AuthoritativeWorld {
    pub ecs: EcsWorld,
    pub collision: CollisionWorld,
    pub wmap: Option<WorldMap>,
    pub wmap_rev: u64,
    pub coopedit_history: CoopeditHistory,
    pub map_name: String,
    pub mode: String,
    pub move_config: GoldSrcMovementConfig,
    pub server_version: String,
    pub server_caps: Capabilities,
    pub server_tick: u32,
    pub server_time_s: f64,
    spawns: Vec<(Vec3, f32)>,
    next_spawn_idx: usize,
    next_peer_id: u32,
    peers: HashMap<u32, ServerPeer>,
    flush_seq: u32,
    snapshot_accum_s: f64,
    stats_accum_s: f64,
    tick_durations_ms: VecDeque<f32>,
    latest_peer_stats: Vec<PeerTelemetry>,
}

impl AuthoritativeWorld {
    pub fn new(
        map_name: impl Into<String>,
        mode: impl Into<String>,
        ecs: EcsWorld,
        collision: CollisionWorld,
    ) -> Self {
        let mut spawns = Vec::new();
        for (_, (tf, sp)) in ecs.world.query::<(&Transform, &SpawnPoint)>().iter() {
            if matches!(sp.kind, SpawnKind::Player) {
                let mut pos = tf.position;
                if collision.trace_player(pos, pos).start_solid {
                    let probe_start = Vec3::new(pos.x, pos.y, pos.z - PLAYER_HULL_MINS.z + 2.0);
                    let probe_end = Vec3::new(pos.x, pos.y, pos.z - PLAYER_HULL_MINS.z - 72.0);
                    let tr = collision.trace_player(probe_start, probe_end);
                    if !tr.start_solid && !tr.all_solid && tr.fraction < 1.0 {
                        pos = tr.end_position;
                    } else {
                        pos = Vec3::new(pos.x, pos.y, pos.z - PLAYER_HULL_MINS.z);
                    }
                }
                spawns.push((pos, sp.yaw));
            }
        }
        if spawns.is_empty() {
            spawns.push((Vec3::new(0.0, 0.0, 64.0), 0.0));
        }

        Self {
            ecs,
            collision,
            wmap: None,
            wmap_rev: 0,
            coopedit_history: CoopeditHistory::new(),
            map_name: map_name.into(),
            mode: mode.into(),
            move_config: GoldSrcMovementConfig::surf(),
            server_version: PROTOCOL_COMPAT_VERSION.to_string(),
            server_caps: Capabilities::ALL,
            server_tick: 0,
            server_time_s: 0.0,
            spawns,
            next_spawn_idx: 0,
            next_peer_id: 1,
            peers: HashMap::new(),
            flush_seq: 0,
            snapshot_accum_s: 0.0,
            stats_accum_s: 0.0,
            tick_durations_ms: VecDeque::with_capacity(120),
            latest_peer_stats: Vec::new(),
        }
    }

    /// Builds an authoritative simulation world directly from a `.wmap` room,
    /// populating its `CollisionWorld` and `EcsWorld` (spawns, portals, lights, Pool, Chess, Burger).
    pub fn from_wmap(map: WorldMap, mode: impl Into<String>) -> Self {
        let mut ecs = EcsWorld::new();
        map.populate_ecs(&mut ecs);
        let collision = map.to_collision_world();
        let mut world = Self::new(map.name.clone(), mode, ecs, collision);
        world.wmap = Some(map);
        world.wmap_rev = 1;
        world
    }

    pub fn human_count(&self) -> usize {
        self.peers.values().filter(|p| p.ready).count()
    }

    pub fn bot_count(&self) -> usize {
        self.ecs
            .world
            .query::<&PlayerPawn>()
            .iter()
            .filter(|(_, p)| p.is_bot)
            .count()
    }

    pub fn bag_count(&self) -> usize {
        0
    }

    pub fn peer_caps(&self, conn_id: u32) -> Option<Capabilities> {
        self.peers.get(&conn_id).map(|p| p.caps)
    }

    pub fn record_tick_duration_ms(&mut self, ms: f32) {
        if !ms.is_finite() || ms < 0.0 {
            return;
        }
        if self.tick_durations_ms.len() >= 120 {
            self.tick_durations_ms.pop_front();
        }
        self.tick_durations_ms.push_back(ms);
    }

    pub fn telemetry_snapshot(&self, uptime_s: f64, rss_mb: f64) -> TelemetrySnapshot {
        let tick_avg_ms = if self.tick_durations_ms.is_empty() {
            0.0
        } else {
            self.tick_durations_ms.iter().sum::<f32>() / (self.tick_durations_ms.len() as f32)
        };
        let tick_max_ms = self
            .tick_durations_ms
            .iter()
            .copied()
            .fold(0.0f32, f32::max);

        let peer_count = self.latest_peer_stats.len();
        let (rtt_avg_ms, rtt_p95_ms, jitter_avg_ms, loss_avg_pct) = if peer_count == 0 {
            (0.0, 0.0, 0.0, 0.0)
        } else {
            let mut rtts: Vec<f32> = self.latest_peer_stats.iter().map(|p| p.rtt_ms).collect();
            rtts.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let rtt_avg = rtts.iter().sum::<f32>() / (peer_count as f32);
            let p95_idx = ((peer_count as f32 * 0.95).ceil() as usize)
                .saturating_sub(1)
                .min(peer_count - 1);
            let jit_avg = self
                .latest_peer_stats
                .iter()
                .map(|p| p.jitter_ms)
                .sum::<f32>()
                / (peer_count as f32);
            let loss_avg = self
                .latest_peer_stats
                .iter()
                .map(|p| p.loss_pct)
                .sum::<f32>()
                / (peer_count as f32);
            (rtt_avg, rtts[p95_idx], jit_avg, loss_avg)
        };

        TelemetrySnapshot {
            server_health: ServerHealthTelemetry {
                map: self.map_name.clone(),
                mode: self.mode.clone(),
                tick_hz: PHYSICS_TICK_HZ,
                tick_avg_ms,
                tick_max_ms,
                uptime_s,
                humans: self.human_count(),
                bots: self.bot_count(),
                bags: self.bag_count(),
                rss_mb,
            },
            net_health: NetHealthTelemetry {
                rtt_avg_ms,
                rtt_p95_ms,
                jitter_avg_ms,
                loss_avg_pct,
                reconcile_count: 0,
                reconcile_max_err_m: 0.0,
                smoothness_hiccup_pct: 0.0,
            },
            peers: self.latest_peer_stats.clone(),
        }
    }

    pub fn step_tick<T: ServerTransport + ?Sized>(
        &mut self,
        dt: f32,
        transport: &mut T,
        now_s: f64,
    ) {
        transport.tick(now_s);
        let events = transport.poll_events(now_s);
        for ev in events {
            match ev {
                TransportEvent::Connected { .. } => {}
                TransportEvent::Packet {
                    conn_id,
                    payload,
                    ..
                } => {
                    if let Ok(pkt) = ClientPacket::decode(&payload) {
                        self.handle_client_packet(conn_id, pkt, transport, now_s);
                    }
                }
                TransportEvent::Disconnected { conn_id, .. } => {
                    self.remove_peer(conn_id, transport, now_s);
                }
            }
        }

        self.server_tick = self.server_tick.wrapping_add(1);
        self.server_time_s += dt as f64;
        let upm = self.ecs.units_per_metre.max(1.0);

        // 1. Drain player input queues and step GoldSrc schmovement
        let conn_ids: Vec<u32> = self.peers.keys().copied().collect();
        for conn_id in conn_ids {
            let (entity, drained) = {
                let Some(peer) = self.peers.get_mut(&conn_id) else {
                    continue;
                };
                if !peer.ready {
                    continue;
                }
                (peer.entity, peer.input_queue.drain_for_tick())
            };

            if drained.is_empty() {
                continue;
            }
            let mut last_yaw = None;
            let mut last_pitch = None;
            if let Ok(mut mov) = self.ecs.world.get::<&mut PlayerMovement>(entity) {
                for inp in drained {
                    mov.0 = step_goldsrc_player(
                        |a, b| self.collision.trace_player(a, b),
                        mov.0,
                        GoldSrcMovementInput {
                            forward: inp.forward,
                            side: inp.side,
                            yaw: inp.yaw,
                            jump: inp.jump,
                            speed_scale: 1.0,
                        },
                        PHYSICS_DT,
                        &self.move_config,
                    );
                    last_yaw = Some(inp.yaw);
                    last_pitch = Some(inp.pitch);
                }
                let origin = mov.0.origin;
                let velocity = mov.0.velocity;
                drop(mov);
                if let Ok(mut tf) = self.ecs.world.get::<&mut Transform>(entity) {
                    tf.position = origin;
                    if let Some(y) = last_yaw {
                        tf.yaw = y;
                    }
                }
                if let Ok(mut vel) = self.ecs.world.get::<&mut Velocity>(entity) {
                    vel.linear = velocity;
                }
                if let (Some(peer), Some(p)) = (self.peers.get_mut(&conn_id), last_pitch) {
                    peer.pitch = p;
                }
            }
        }

        // 2. Step ECS gameplay entities (Pool tables, Chess metadata) and house bots
        let rolling_before: Vec<(u32, bool)> = self
            .ecs
            .world
            .query::<&PoolTableState>()
            .iter()
            .map(|(_, st)| (st.table_id, st.phase == PoolPhase::Rolling))
            .collect();
        self.ecs.step_entities(dt, &self.collision);
        let mut sync_tables: Vec<(u32, String)> = Vec::new();
        for (_, state) in self.ecs.world.query_mut::<&mut PoolTableState>() {
            let was_rolling = rolling_before
                .iter()
                .find(|(id, _)| *id == state.table_id)
                .map(|(_, r)| *r)
                .unwrap_or(false);
            let settled = was_rolling && state.phase != PoolPhase::Rolling;
            let bot_shot = state.house_bot && state.step_house_bot(dt);
            if (settled || bot_shot)
                && let Ok(state_json) = serde_json::to_string(state)
            {
                sync_tables.push((state.table_id, state_json));
            }
        }
        for (table_id, state_json) in sync_tables {
            self.broadcast_pool_state_sync(table_id, state_json, transport, now_s);
        }
        self.check_respawns(transport, now_s);
        self.check_portals(transport, now_s);

        // 5. 30 Hz OwnerSnapshot + MTU-chunked WorldBatch
        self.snapshot_accum_s += dt as f64;
        if self.snapshot_accum_s >= SNAPSHOT_INTERVAL_S {
            self.snapshot_accum_s -= SNAPSHOT_INTERVAL_S;
            self.flush_snapshots(transport, now_s, upm);
        }

        // 6. 1 Hz PeerStats
        self.stats_accum_s += dt as f64;
        if self.stats_accum_s >= PEER_STATS_INTERVAL_S {
            self.stats_accum_s -= PEER_STATS_INTERVAL_S;
            self.flush_peer_stats(transport, now_s);
        }
    }

    fn next_spawn(&mut self) -> (Vec3, f32) {
        let sp = self.spawns[self.next_spawn_idx % self.spawns.len()];
        self.next_spawn_idx = self.next_spawn_idx.wrapping_add(1);
        sp
    }

    fn handle_client_packet<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        pkt: ClientPacket,
        transport: &mut T,
        now_s: f64,
    ) {
        match pkt {
            ClientPacket::Handshake {
                client_version,
                capabilities,
                map_version,
                player_name,
            } => {
                if minor_compat_key(&client_version) != minor_compat_key(&self.server_version)
                    || map_version != MAP_VERSION
                {
                    let rej = ServerPacket::RejectVersion {
                        server_version: self.server_version.clone(),
                        client_version,
                        reason: format!(
                            "protocol/map version mismatch (expected {} / map {})",
                            self.server_version, MAP_VERSION
                        ),
                    };
                    let _ = transport.send_to(
                        conn_id,
                        rej.channel(),
                        rej.encode_with_scale(self.ecs.units_per_metre),
                        now_s,
                    );
                    transport.disconnect(conn_id, "version mismatch");
                    return;
                }

                if self.peers.contains_key(&conn_id) {
                    return;
                }

                let peer_id = self.next_peer_id;
                self.next_peer_id = self.next_peer_id.wrapping_add(1).max(1);
                let agreed_caps = self.server_caps.intersect(capabilities);
                let (spawn_pos, spawn_yaw) = self.next_spawn();
                let entity = self.ecs.spawn_player(peer_id, spawn_pos, spawn_yaw, false);

                let hello = ServerPacket::ServerHello {
                    server_version: self.server_version.clone(),
                    agreed_caps,
                    assigned_peer_id: peer_id,
                    map_name: self.map_name.clone(),
                    mode: self.mode.clone(),
                    tick_hz: PHYSICS_TICK_HZ,
                    units_per_metre: self.ecs.units_per_metre,
                };
                let _ = transport.send_to(
                    conn_id,
                    hello.channel(),
                    hello.encode_with_scale(self.ecs.units_per_metre),
                    now_s,
                );

                let cvars = ServerPacket::SyncCvars {
                    cvars: vec![
                        CvarSyncEntry {
                            name: "sv_airaccelerate".into(),
                            value: format!("{}", self.move_config.air_accelerate),
                        },
                        CvarSyncEntry {
                            name: "sv_gamemode".into(),
                            value: self.mode.clone(),
                        },
                    ],
                };
                let _ = transport.send_to(
                    conn_id,
                    cvars.channel(),
                    cvars.encode_with_scale(self.ecs.units_per_metre),
                    now_s,
                );

                let join_spawn = PlayerSpawnInfo {
                    peer_id,
                    pos: spawn_pos,
                    yaw: spawn_yaw,
                    arch_idx: 0,
                    is_bot: false,
                    health: 100,
                };
                let spawn_pkt = ServerPacket::SpawnPlayer(join_spawn.clone());
                let spawn_bytes = spawn_pkt.encode_with_scale(self.ecs.units_per_metre);

                // Send joining peer its own spawn first, then existing world bulk
                let _ = transport.send_to(conn_id, spawn_pkt.channel(), spawn_bytes.clone(), now_s);
                let bulk = self.build_world_bulk(peer_id);
                let _ = transport.send_to(
                    conn_id,
                    bulk.channel(),
                    bulk.encode_with_scale(self.ecs.units_per_metre),
                    now_s,
                );
                if let Some(wmap) = &self.wmap {
                    let sync = ServerPacket::WmapSync {
                        map_rev: self.wmap_rev,
                        kv3_text: wmap.to_kv3_string(),
                    };
                    let _ = transport.send_to(
                        conn_id,
                        sync.channel(),
                        sync.encode_with_scale(self.ecs.units_per_metre),
                        now_s,
                    );
                }
                for (_, pool_state) in self.ecs.world.query::<&PoolTableState>().iter() {
                    if let Ok(state_json) = serde_json::to_string(pool_state) {
                        let pkt = ServerPacket::PoolStateSync {
                            table_id: pool_state.table_id,
                            state_json,
                        };
                        let _ = transport.send_to(
                            conn_id,
                            pkt.channel(),
                            pkt.encode_with_scale(self.ecs.units_per_metre),
                            now_s,
                        );
                    }
                }

                // Broadcast new player to existing ready peers
                for (&other_conn, other) in &self.peers {
                    if other.ready {
                        let _ = transport.send_to(
                            other_conn,
                            spawn_pkt.channel(),
                            spawn_bytes.clone(),
                            now_s,
                        );
                    }
                }

                self.peers.insert(
                    conn_id,
                    ServerPeer {
                        conn_id,
                        peer_id,
                        name: if player_name.is_empty() {
                            format!("player-{peer_id}")
                        } else {
                            player_name
                        },
                        entity,
                        input_queue: ServerInputQueue::new(),
                        ready: true,
                        caps: agreed_caps,
                        pitch: 0.0,
                        teleport_seq: 0,
                        has_synced: false,
                        last_synced: None,
                        prev_dead: false,
                        portal_cooldown_until_s: 0.0,
                    },
                );
            }
            ClientPacket::InputBundle { inputs } => {
                if let Some(peer) = self.peers.get_mut(&conn_id) {
                    peer.input_queue.push_bundle(&inputs);
                }
            }
            ClientPacket::FootAction { action, aim_dir } => {
                self.handle_foot_action(conn_id, action, aim_dir, transport, now_s);
            }
            ClientPacket::Ping { seq, client_time_s } => {
                let pong = ServerPacket::Pong {
                    seq,
                    client_time_s,
                    server_time_s: self.server_time_s,
                };
                let _ = transport.send_to(
                    conn_id,
                    pong.channel(),
                    pong.encode_with_scale(self.ecs.units_per_metre),
                    now_s,
                );
            }
            ClientPacket::ConsoleCmd(_) => {}
            ClientPacket::BrushOp { op } => {
                self.handle_brush_op(conn_id, op, transport, now_s);
            }
            ClientPacket::CoopeditUndo => {
                self.handle_coopedit_undo(conn_id, transport, now_s);
            }
            ClientPacket::CoopeditRedo => {
                self.handle_coopedit_redo(conn_id, transport, now_s);
            }
            ClientPacket::EditCursor { pos, active } => {
                self.handle_edit_cursor(conn_id, pos, active, transport, now_s);
            }
            ClientPacket::PoolShot {
                table_id,
                angle,
                power,
            } => {
                self.handle_pool_shot(conn_id, table_id, angle, power, transport, now_s);
            }
            ClientPacket::PoolPlaceCue { table_id, x, z } => {
                self.handle_pool_place_cue(conn_id, table_id, x, z, transport, now_s);
            }
            ClientPacket::PoolRerack { table_id } => {
                self.handle_pool_rerack(conn_id, table_id, transport, now_s);
            }
            ClientPacket::PoolToggleBot { table_id } => {
                self.handle_pool_toggle_bot(conn_id, table_id, transport, now_s);
            }
        }
    }

    fn handle_pool_shot<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        table_id: u32,
        angle: f32,
        power: f32,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some(peer_name) = self
            .peers
            .get(&conn_id)
            .filter(|p| p.ready)
            .map(|p| p.name.clone())
        else {
            return;
        };
        let mut synced = None;
        for (_, state) in self.ecs.world.query_mut::<&mut PoolTableState>() {
            if state.table_id != table_id {
                continue;
            }
            if state.phase == PoolPhase::Waiting || state.phase == PoolPhase::Finished {
                let p0 = if peer_name.eq_ignore_ascii_case("House Bot") {
                    "Player 1".to_string()
                } else {
                    peer_name.clone()
                };
                let p1 = if state.house_bot {
                    "House Bot".to_string()
                } else {
                    "Player 2".to_string()
                };
                let _ = state.start_match(p0, p1);
            }
            if state.shoot(angle, power).is_ok()
                && let Ok(json) = serde_json::to_string(state)
            {
                synced = Some(json);
            }
            break;
        }
        if let Some(state_json) = synced {
            self.broadcast_pool_state_sync(table_id, state_json, transport, now_s);
        }
    }

    fn handle_pool_place_cue<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        table_id: u32,
        x: f32,
        z: f32,
        transport: &mut T,
        now_s: f64,
    ) {
        if !self.peers.get(&conn_id).is_some_and(|p| p.ready) {
            return;
        }
        let mut synced = None;
        for (_, state) in self.ecs.world.query_mut::<&mut PoolTableState>() {
            if state.table_id != table_id {
                continue;
            }
            if state.place_cue_ball(x, z)
                && let Ok(json) = serde_json::to_string(state)
            {
                synced = Some(json);
            }
            break;
        }
        if let Some(state_json) = synced {
            self.broadcast_pool_state_sync(table_id, state_json, transport, now_s);
        }
    }

    fn handle_pool_rerack<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        table_id: u32,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some(peer_name) = self
            .peers
            .get(&conn_id)
            .filter(|p| p.ready)
            .map(|p| p.name.clone())
        else {
            return;
        };
        let mut synced = None;
        for (_, state) in self.ecs.world.query_mut::<&mut PoolTableState>() {
            if state.table_id != table_id {
                continue;
            }
            if state.players[0].is_none() || state.players[1].is_none() {
                let p0 = if peer_name.eq_ignore_ascii_case("House Bot") {
                    "Player 1".to_string()
                } else {
                    peer_name.clone()
                };
                let p1 = if state.house_bot {
                    "House Bot".to_string()
                } else {
                    "Player 2".to_string()
                };
                let _ = state.start_match(p0, p1);
            } else {
                state.reset_rack();
            }
            if let Ok(json) = serde_json::to_string(state) {
                synced = Some(json);
            }
            break;
        }
        if let Some(state_json) = synced {
            self.broadcast_pool_state_sync(table_id, state_json, transport, now_s);
        }
    }

    fn handle_pool_toggle_bot<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        table_id: u32,
        transport: &mut T,
        now_s: f64,
    ) {
        if !self.peers.get(&conn_id).is_some_and(|p| p.ready) {
            return;
        }
        let mut synced = None;
        for (_, state) in self.ecs.world.query_mut::<&mut PoolTableState>() {
            if state.table_id != table_id {
                continue;
            }
            state.house_bot = !state.house_bot;
            if state.house_bot {
                state.players[1] = Some("House Bot".to_string());
                state.bot_think_timer = 0.85;
            } else if state.players[1].as_deref() == Some("House Bot") {
                state.players[1] = Some("Player 2".to_string());
            }
            if let Ok(json) = serde_json::to_string(state) {
                synced = Some(json);
            }
            break;
        }
        if let Some(state_json) = synced {
            self.broadcast_pool_state_sync(table_id, state_json, transport, now_s);
        }
    }

    fn broadcast_pool_state_sync<T: ServerTransport + ?Sized>(
        &self,
        table_id: u32,
        state_json: String,
        transport: &mut T,
        now_s: f64,
    ) {
        let pkt = ServerPacket::PoolStateSync {
            table_id,
            state_json,
        };
        let ch = pkt.channel();
        let bytes = pkt.encode_with_scale(self.ecs.units_per_metre);
        for (&peer_conn, peer) in &self.peers {
            if peer.ready {
                let _ = transport.send_to(peer_conn, ch, bytes.clone(), now_s);
            }
        }
    }

    fn handle_brush_op<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        op: BrushOp,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some(actor_peer_id) = self
            .peers
            .get(&conn_id)
            .filter(|p| p.ready)
            .map(|p| p.peer_id)
        else {
            return;
        };
        let Some(wmap) = self.wmap.as_mut() else {
            return;
        };
        if self.coopedit_history.apply(wmap, op.clone()).is_ok() {
            self.collision = wmap.to_collision_world();
            self.wmap_rev = self.wmap_rev.wrapping_add(1);
            self.broadcast_brush_op_applied(actor_peer_id, op, transport, now_s);
        }
    }

    fn handle_coopedit_undo<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some(actor_peer_id) = self
            .peers
            .get(&conn_id)
            .filter(|p| p.ready)
            .map(|p| p.peer_id)
        else {
            return;
        };
        let Some(wmap) = self.wmap.as_mut() else {
            return;
        };
        if let Ok(Some(applied_op)) = self.coopedit_history.undo(wmap) {
            self.collision = wmap.to_collision_world();
            self.wmap_rev = self.wmap_rev.wrapping_add(1);
            self.broadcast_brush_op_applied(actor_peer_id, applied_op, transport, now_s);
        }
    }

    fn handle_coopedit_redo<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some(actor_peer_id) = self
            .peers
            .get(&conn_id)
            .filter(|p| p.ready)
            .map(|p| p.peer_id)
        else {
            return;
        };
        let Some(wmap) = self.wmap.as_mut() else {
            return;
        };
        if let Ok(Some(applied_op)) = self.coopedit_history.redo(wmap) {
            self.collision = wmap.to_collision_world();
            self.wmap_rev = self.wmap_rev.wrapping_add(1);
            self.broadcast_brush_op_applied(actor_peer_id, applied_op, transport, now_s);
        }
    }

    fn broadcast_brush_op_applied<T: ServerTransport + ?Sized>(
        &self,
        actor_peer_id: u32,
        op: BrushOp,
        transport: &mut T,
        now_s: f64,
    ) {
        let pkt = ServerPacket::BrushOpApplied {
            map_rev: self.wmap_rev,
            op,
            actor_peer_id,
        };
        let ch = pkt.channel();
        let bytes = pkt.encode_with_scale(self.ecs.units_per_metre);
        for (&peer_conn, peer) in &self.peers {
            if peer.ready {
                let _ = transport.send_to(peer_conn, ch, bytes.clone(), now_s);
            }
        }
    }

    fn handle_edit_cursor<T: ServerTransport + ?Sized>(
        &self,
        conn_id: u32,
        pos: Vec3,
        active: bool,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some(peer_id) = self
            .peers
            .get(&conn_id)
            .filter(|p| p.ready)
            .map(|p| p.peer_id)
        else {
            return;
        };
        let pkt = ServerPacket::EditCursor {
            peer_id,
            pos,
            active,
        };
        let ch = pkt.channel();
        let bytes = pkt.encode_with_scale(self.ecs.units_per_metre);
        for (&other_conn, other) in &self.peers {
            if other.ready && other_conn != conn_id {
                let _ = transport.send_to(other_conn, ch, bytes.clone(), now_s);
            }
        }
    }

    fn check_portals<T: ServerTransport + ?Sized>(&mut self, transport: &mut T, now_s: f64) {
        let portals: Vec<(Vec3, Vec3, String, Option<String>)> = self
            .ecs
            .world
            .query::<(&Transform, &TriggerVolume)>()
            .iter()
            .filter_map(|(_, (tf, tv))| match &tv.kind {
                TriggerKind::Portal {
                    target_map,
                    target_role,
                    ..
                } => Some((
                    tf.position + tv.mins,
                    tf.position + tv.maxs,
                    target_map.clone(),
                    if target_role.is_empty() {
                        None
                    } else {
                        Some(target_role.clone())
                    },
                )),
                _ => None,
            })
            .collect();

        if portals.is_empty() {
            return;
        }

        let mut transitions = Vec::new();
        for peer in self.peers.values_mut() {
            if !peer.ready || now_s < peer.portal_cooldown_until_s {
                continue;
            }
            let Ok(tf) = self.ecs.world.get::<&Transform>(peer.entity) else {
                continue;
            };
            let pmin = tf.position + PLAYER_HULL_MINS;
            let pmax = tf.position + PLAYER_HULL_MAXS;
            for (tmin, tmax, target_map, target_spawn) in &portals {
                if aabb_overlaps(pmin, pmax, *tmin, *tmax) {
                    peer.portal_cooldown_until_s = now_s + PORTAL_COOLDOWN_S;
                    transitions.push((peer.conn_id, target_map.clone(), target_spawn.clone()));
                    break;
                }
            }
        }

        for (conn_id, target_map, target_spawn) in transitions {
            let pkt = ServerPacket::PortalTransition {
                target_map,
                target_spawn,
            };
            let _ = transport.send_to(
                conn_id,
                pkt.channel(),
                pkt.encode_with_scale(self.ecs.units_per_metre),
                now_s,
            );
        }
    }

    fn handle_foot_action<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        action: FootAction,
        aim_dir: Vec3,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some((_peer_id, entity)) = self.peers.get(&conn_id).map(|p| (p.peer_id, p.entity))
        else {
            return;
        };
        let _ = (aim_dir, transport, now_s);

        if matches!(action, FootAction::Restart) {
            let (sp_pos, sp_yaw) = self.next_spawn();
            if let Ok(mut mov) = self.ecs.world.get::<&mut PlayerMovement>(entity) {
                mov.0.origin = sp_pos;
                mov.0.velocity = Vec3::ZERO;
            }
            if let Ok(mut tf) = self.ecs.world.get::<&mut Transform>(entity) {
                tf.position = sp_pos;
                tf.yaw = sp_yaw;
            }
            if let Some(peer) = self.peers.get_mut(&conn_id) {
                peer.teleport_seq = peer.teleport_seq.wrapping_add(1);
            }
        }
    }

    fn check_respawns<T: ServerTransport + ?Sized>(&mut self, _transport: &mut T, _now_s: f64) {
        let mut respawns = Vec::new();
        for peer in self.peers.values() {
            let dead_now = self
                .ecs
                .world
                .get::<&PlayerPawn>(peer.entity)
                .map(|p| p.is_dead)
                .unwrap_or(false);
            if peer.prev_dead && !dead_now {
                respawns.push((peer.conn_id, peer.entity));
            }
        }
        for (conn_id, entity) in respawns {
            let (sp_pos, sp_yaw) = self.next_spawn();
            if let Ok(mut mov) = self.ecs.world.get::<&mut PlayerMovement>(entity) {
                mov.0.origin = sp_pos;
                mov.0.velocity = Vec3::ZERO;
            }
            if let Ok(mut tf) = self.ecs.world.get::<&mut Transform>(entity) {
                tf.position = sp_pos;
                tf.yaw = sp_yaw;
            }
            if let Some(peer) = self.peers.get_mut(&conn_id) {
                peer.teleport_seq = peer.teleport_seq.wrapping_add(1);
                peer.prev_dead = false;
            }
        }
        for peer in self.peers.values_mut() {
            peer.prev_dead = self
                .ecs
                .world
                .get::<&PlayerPawn>(peer.entity)
                .map(|p| p.is_dead)
                .unwrap_or(false);
        }
    }

    fn flush_snapshots<T: ServerTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        now_s: f64,
        upm: f32,
    ) {
        self.flush_seq = self.flush_seq.wrapping_add(1);
        let ready_conns: Vec<u32> = self
            .peers
            .values()
            .filter(|p| p.ready)
            .map(|p| p.conn_id)
            .collect();
        if ready_conns.is_empty() {
            return;
        }

        // 1. Send OwnerSnapshot to each ready human peer
        for &conn_id in &ready_conns {
            let Some(peer) = self.peers.get(&conn_id) else {
                continue;
            };
            let Ok(mov) = self.ecs.world.get::<&PlayerMovement>(peer.entity) else {
                continue;
            };
            let Ok(tf) = self.ecs.world.get::<&Transform>(peer.entity) else {
                continue;
            };
            let health = self
                .ecs
                .world
                .get::<&PlayerPawn>(peer.entity)
                .map(|p| p.health)
                .unwrap_or(100);
            let snap = ServerPacket::OwnerSnapshot(crate::protocol::OwnerSnapshot {
                server_tick: peer.input_queue.last_server_tick,
                server_time: self.server_time_s,
                pos: mov.0.origin,
                vel: mov.0.velocity,
                yaw: tf.yaw,
                pitch: peer.pitch,
                grounded: mov.0.on_ground,
                health,
                teleport_seq: peer.teleport_seq,
            });
            let _ = transport.send_to(
                conn_id,
                snap.channel(),
                snap.encode_with_scale(upm),
                now_s,
            );
        }

        // 2. Gather sparse PlayerDeltas (humans + staggered bots)
        let mut player_deltas = Vec::new();
        let total_bots = self.bot_count();
        let bot_stride = if total_bots > 48 {
            3u32
        } else if total_bots > 16 {
            2u32
        } else {
            1u32
        };

        let mut peer_keys: Vec<u32> = self.peers.keys().copied().collect();
        peer_keys.sort_unstable();
        for conn_id in peer_keys {
            let (entity, peer_id, pitch, tseq, prev) = {
                let Some(peer) = self.peers.get(&conn_id) else {
                    continue;
                };
                if !peer.ready {
                    continue;
                }
                (
                    peer.entity,
                    peer.peer_id,
                    peer.pitch,
                    peer.teleport_seq,
                    peer.last_synced,
                )
            };
            let Ok(tf) = self.ecs.world.get::<&Transform>(entity) else {
                continue;
            };
            let health = self
                .ecs
                .world
                .get::<&PlayerPawn>(entity)
                .map(|p| p.health)
                .unwrap_or(100);
            let curr = PlayerNetSnapshot {
                pos: tf.position,
                yaw: tf.yaw,
                pitch,
                health,
                teleport_seq: tseq,
            };
            let force_keyframe = self
                .flush_seq
                .wrapping_add(peer_id)
                .is_multiple_of(KEYFRAME_FLUSH_INTERVAL);
            let baseline = if force_keyframe { None } else { prev.as_ref() };
            if let Some(delta) = PlayerDelta::diff(peer_id, baseline, &curr) {
                player_deltas.push(delta);
                if let Some(peer) = self.peers.get_mut(&conn_id) {
                    peer.last_synced = Some(curr);
                    peer.has_synced = true;
                }
            }
        }

        // Also include any ECS bots
        let mut bot_slot = 0u32;
        for (_, (tf, pawn)) in self.ecs.world.query::<(&Transform, &PlayerPawn)>().iter() {
            if !pawn.is_bot {
                continue;
            }
            let slot = bot_slot;
            bot_slot += 1;
            if bot_stride > 1 && (slot % bot_stride) != (self.flush_seq % bot_stride) {
                continue;
            }
            let curr = PlayerNetSnapshot {
                pos: tf.position,
                yaw: tf.yaw,
                pitch: 0.0,
                health: pawn.health,
                teleport_seq: 0,
            };
            if let Some(delta) = PlayerDelta::diff(pawn.peer_id, None, &curr) {
                player_deltas.push(delta);
            }
        }

        let bag_deltas = Vec::new();
        if player_deltas.is_empty() && bag_deltas.is_empty() {
            return;
        }

        // 4. Chunk into <= 980 byte `WorldBatch` packets and broadcast
        let batches = self.chunk_world_batches(player_deltas, bag_deltas, upm);
        for batch in batches {
            let ch = batch.channel();
            let bytes = batch.encode_with_scale(upm);
            for &conn_id in &ready_conns {
                let _ = transport.send_to(conn_id, ch, bytes.clone(), now_s);
            }
        }
    }

    fn chunk_world_batches(
        &self,
        player_deltas: Vec<PlayerDelta>,
        bag_deltas: Vec<BagDelta>,
        upm: f32,
    ) -> Vec<ServerPacket> {
        let mut out = Vec::new();
        let mut p_idx = 0;
        let mut b_idx = 0;

        while p_idx < player_deltas.len() || b_idx < bag_deltas.len() {
            let mut batch_p = Vec::new();
            let mut batch_b = Vec::new();
            // 17 bytes WorldBatch header + up to 23 bytes per delta -> conservative cap 980 B
            let mut est_bytes = 17usize;
            while p_idx < player_deltas.len() && est_bytes + 24 <= MAX_PACKET_BYTES {
                batch_p.push(player_deltas[p_idx]);
                p_idx += 1;
                est_bytes += 24;
            }
            while b_idx < bag_deltas.len() && est_bytes + 24 <= MAX_PACKET_BYTES {
                batch_b.push(bag_deltas[b_idx]);
                b_idx += 1;
                est_bytes += 24;
            }
            if batch_p.is_empty() && batch_b.is_empty() {
                break;
            }
            let pkt = ServerPacket::WorldBatch {
                server_tick: self.server_tick,
                server_time: self.server_time_s,
                player_deltas: batch_p,
                bag_deltas: batch_b,
            };
            debug_assert!(pkt.encode_with_scale(upm).len() <= MAX_PACKET_BYTES);
            out.push(pkt);
        }
        out
    }

    fn flush_peer_stats<T: ServerTransport + ?Sized>(&mut self, transport: &mut T, now_s: f64) {
        let mut entries = Vec::new();
        let mut tel = Vec::new();
        for peer in self.peers.values() {
            if !peer.ready {
                continue;
            }
            let st = transport.peer_stats(peer.conn_id).unwrap_or_default();
            let quality = ConnectionQuality::classify(st.rtt_ms, st.jitter_ms, st.loss_pct);
            entries.push(PeerStatEntry {
                peer_id: peer.peer_id,
                rtt_ms: st.rtt_ms,
                jitter_ms: st.jitter_ms,
                loss_pct: st.loss_pct,
                quality,
            });
            tel.push(PeerTelemetry {
                peer_id: peer.peer_id,
                name: peer.name.clone(),
                rtt_ms: st.rtt_ms,
                jitter_ms: st.jitter_ms,
                loss_pct: st.loss_pct,
                quality: quality.label().to_string(),
            });
        }
        self.latest_peer_stats = tel;
        if entries.is_empty() {
            return;
        }
        let pkt = ServerPacket::PeerStats { peers: entries };
        let bytes = pkt.encode_with_scale(self.ecs.units_per_metre);
        for (&conn_id, peer) in &self.peers {
            if peer.ready {
                let _ = transport.send_to(conn_id, pkt.channel(), bytes.clone(), now_s);
            }
        }
    }

    fn build_world_bulk(&self, exclude_peer_id: u32) -> ServerPacket {
        let mut players = Vec::new();
        for (_, (tf, pawn)) in self.ecs.world.query::<(&Transform, &PlayerPawn)>().iter() {
            if pawn.peer_id == exclude_peer_id {
                continue;
            }
            players.push(PlayerSpawnInfo {
                peer_id: pawn.peer_id,
                pos: tf.position,
                yaw: tf.yaw,
                arch_idx: pawn.arch_idx,
                is_bot: pawn.is_bot,
                health: pawn.health,
            });
        }

        ServerPacket::SpawnWorldBulk {
            players,
            bags: Vec::new(),
        }
    }

    fn remove_peer<T: ServerTransport + ?Sized>(
        &mut self,
        conn_id: u32,
        transport: &mut T,
        now_s: f64,
    ) {
        let Some(peer) = self.peers.remove(&conn_id) else {
            return;
        };
        let _ = self.ecs.world.despawn(peer.entity);
        let despawn = ServerPacket::DespawnPlayer {
            peer_id: peer.peer_id,
        };
        let bytes = despawn.encode_with_scale(self.ecs.units_per_metre);
        for (&other_conn, other) in &self.peers {
            if other.ready {
                let _ = transport.send_to(other_conn, despawn.channel(), bytes.clone(), now_s);
            }
        }
    }
}

fn aabb_overlaps(a_min: Vec3, a_max: Vec3, b_min: Vec3, b_max: Vec3) -> bool {
    a_min.x <= b_max.x
        && a_max.x >= b_min.x
        && a_min.y <= b_max.y
        && a_max.y >= b_min.y
        && a_min.z <= b_max.z
        && a_max.z >= b_min.z
}

pub fn default_units_per_metre() -> f32 {
    UNITS_PER_METRE
}
