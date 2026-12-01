//! Headless authoritative 100 Hz `AuthoritativeWorld` simulation driving `wv_core::EcsWorld`,
//! `ServerInputQueue`, `FootbagBall`/`FootbagController`/`FootbagCombatState` replication,
//! 30 Hz `OwnerSnapshot` + MTU-chunked `WorldBatch`, and 1 Hz `PeerStats`. WASM-safe.

use crate::prediction::{PHYSICS_DT, PHYSICS_TICK_HZ, ServerInputQueue};
use crate::protocol::{
    BagNetState, BagSpawnInfo, Capabilities, ClientPacket, ConnectionQuality, CvarSyncEntry,
    FootAction, MAP_VERSION, MAX_DYNAMIC_BAGS_PER_FLUSH, PROTOCOL_COMPAT_VERSION, PeerStatEntry,
    PlayerSpawnInfo, ServerPacket, minor_compat_key,
};
use crate::transport::{ServerTransport, TransportEvent};
use crate::wire::{BagDelta, MAX_PACKET_BYTES, PlayerDelta, PlayerNetSnapshot};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use wv_core::collision::{CollisionWorld, PLAYER_HULL_MINS};
use wv_core::ecs::{
    EcsWorld, FootbagBall, FootbagState, NetReplicated, PlayerMovement, PlayerPawn, SpawnKind,
    SpawnPoint, Transform, Velocity,
};
use wv_core::entities::footbag::{
    FootbagCombatState, FootbagController, JuggleOutcome, KickOutcome, MIN_DAMAGE_SPEED_MPS,
    swept_hitscan_intersects_player,
};
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput, step_goldsrc_player};
use wv_core::{UNITS_PER_METRE, Vec3};

const SNAPSHOT_INTERVAL_S: f64 = 1.0 / 30.0;
const PEER_STATS_INTERVAL_S: f64 = 1.0;
const KEYFRAME_FLUSH_INTERVAL: u32 = 12;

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
}

#[derive(Clone, Copy, Debug, Default)]
struct BagSyncRecord {
    last_pos: Option<Vec3>,
    last_vel: Option<Vec3>,
    last_vel_zero: bool,
    last_state: Option<BagNetState>,
    last_owner: Option<u32>,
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
    bag_sync: HashMap<u32, BagSyncRecord>,
    bag_rr_cursor: usize,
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
            bag_sync: HashMap::new(),
            bag_rr_cursor: 0,
            flush_seq: 0,
            snapshot_accum_s: 0.0,
            stats_accum_s: 0.0,
            tick_durations_ms: VecDeque::with_capacity(120),
            latest_peer_stats: Vec::new(),
        }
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
        self.ecs.world.query::<&FootbagBall>().iter().count()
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

        // 2. Auto-catch world bags when within easy pickup or active parry cylinder
        self.check_bag_catches(transport, now_s, upm);

        // 3. Step ECS gameplay entities (Footbag ballistics, held arc/juggle, combat regen/respawn)
        self.ecs.step_entities(dt, &self.collision);

        // 4. Detect held -> world auto-fumble or respawn transitions and broadcast
        self.sync_bag_transitions(transport, now_s);
        self.check_projectile_hits(transport, now_s, upm);
        self.check_respawns(transport, now_s);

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
        let Some((peer_id, entity)) = self.peers.get(&conn_id).map(|p| (p.peer_id, p.entity))
        else {
            return;
        };
        let upm = self.ecs.units_per_metre.max(1.0);

        match action {
            FootAction::Parry => {
                if let Ok(mut ctrl) = self.ecs.world.get::<&mut FootbagController>(entity) {
                    ctrl.trigger_parry();
                }
            }
            FootAction::JuggleSwap => {
                if let Ok(mut ctrl) = self.ecs.world.get::<&mut FootbagController>(entity) {
                    ctrl.swap_foot();
                }
            }
            FootAction::Shoot => {
                if let Ok(mut ctrl) = self.ecs.world.get::<&mut FootbagController>(entity) {
                    ctrl.begin_aim();
                }
            }
            FootAction::Restart => {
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
            FootAction::Juggle => {
                let held_id = self
                    .ecs
                    .world
                    .get::<&FootbagController>(entity)
                    .ok()
                    .and_then(|c| c.holding_bag_net_id);
                let Some(bag_id) = held_id else { return };
                let Some(bag_ent) = self.find_bag_entity(bag_id) else {
                    return;
                };
                let outcome = {
                    let Ok(mut ctrl) = self.ecs.world.get::<&mut FootbagController>(entity) else {
                        return;
                    };
                    let Ok(mut bag) = self.ecs.world.get::<&mut FootbagBall>(bag_ent) else {
                        return;
                    };
                    ctrl.trigger_juggle(&mut bag)
                };
                if outcome == JuggleOutcome::Fumbled {
                    let pos = self
                        .ecs
                        .world
                        .get::<&Transform>(bag_ent)
                        .map(|t| t.position)
                        .unwrap_or(Vec3::ZERO);
                    let pvel = self
                        .ecs
                        .world
                        .get::<&Velocity>(entity)
                        .map(|v| v.linear)
                        .unwrap_or(Vec3::ZERO);
                    if let Ok(mut bvel) = self.ecs.world.get::<&mut Velocity>(bag_ent) {
                        bvel.linear = pvel;
                    }
                    self.broadcast_bag_ownership(
                        bag_id,
                        BagNetState::World,
                        None,
                        pos,
                        pvel,
                        0,
                        transport,
                        now_s,
                    );
                }
            }
            FootAction::ShootRelease => {
                let held_id = self
                    .ecs
                    .world
                    .get::<&FootbagController>(entity)
                    .ok()
                    .and_then(|c| c.holding_bag_net_id);
                let Some(bag_id) = held_id else { return };
                let Some(bag_ent) = self.find_bag_entity(bag_id) else {
                    return;
                };
                let (ppos, pyaw, pvel) = {
                    let pos = self
                        .ecs
                        .world
                        .get::<&Transform>(entity)
                        .map(|t| t.position)
                        .unwrap_or(Vec3::ZERO);
                    let yaw = self
                        .ecs
                        .world
                        .get::<&Transform>(entity)
                        .map(|t| t.yaw)
                        .unwrap_or(0.0);
                    let vel = self
                        .ecs
                        .world
                        .get::<&Velocity>(entity)
                        .map(|v| v.linear)
                        .unwrap_or(Vec3::ZERO);
                    (pos, yaw, vel)
                };
                let launch_origin = ppos
                    + Vec3::new(pyaw.cos(), pyaw.sin(), 0.0).scale(1.1 * upm)
                    + Vec3::new(0.0, 0.0, 1.0 * upm);

                let kick = {
                    let Ok(mut ctrl) = self.ecs.world.get::<&mut FootbagController>(entity) else {
                        return;
                    };
                    let Ok(mut bag) = self.ecs.world.get::<&mut FootbagBall>(bag_ent) else {
                        return;
                    };
                    ctrl.release_kick(&mut bag, launch_origin, aim_dir, pvel, upm)
                };

                match kick {
                    Some(KickOutcome::Projectile { velocity, combo }) => {
                        if let Ok(mut btf) = self.ecs.world.get::<&mut Transform>(bag_ent) {
                            btf.position = launch_origin;
                        }
                        if let Ok(mut bvel) = self.ecs.world.get::<&mut Velocity>(bag_ent) {
                            bvel.linear = velocity;
                        }
                        self.broadcast_bag_ownership(
                            bag_id,
                            BagNetState::World,
                            None,
                            launch_origin,
                            velocity,
                            combo,
                            transport,
                            now_s,
                        );
                    }
                    Some(KickOutcome::Hitscan {
                        origin,
                        dir,
                        range_units,
                        ..
                    }) => {
                        let mut targets: Vec<(u32, hecs::Entity, Vec3, f32, bool)> = Vec::new();
                        for (target_ent, (tf, pawn, ctrl)) in self
                            .ecs
                            .world
                            .query::<(&Transform, &PlayerPawn, &FootbagController)>()
                            .iter()
                        {
                            if pawn.peer_id != peer_id && !pawn.is_dead {
                                targets.push((
                                    pawn.peer_id,
                                    target_ent,
                                    tf.position,
                                    tf.yaw,
                                    ctrl.parry_active(),
                                ));
                            }
                        }
                        let mut best: Option<(f32, hecs::Entity, Vec3, f32, bool)> = None;
                        for &(_, tent, tpos, tyaw, parry) in &targets {
                            if let Some(t) = swept_hitscan_intersects_player(
                                origin,
                                dir,
                                range_units,
                                tpos,
                                1.0,
                                upm,
                            ) && best.is_none_or(|b| t < b.0)
                            {
                                best = Some((t, tent, tpos, tyaw, parry));
                            }
                        }
                        if let Some((_, tent, tpos, tyaw, parry)) = best
                            && let Ok(mut combat) = self.ecs.world.get::<&mut FootbagCombatState>(tent)
                        {
                            let res = combat.apply_hitscan_hit(origin, tpos, tyaw, parry, upm);
                            drop(combat);
                            if res.applied_damage > 0.0
                                && let Ok(mut mov) = self.ecs.world.get::<&mut PlayerMovement>(tent)
                            {
                                mov.0.velocity = mov.0.velocity + res.knockback_velocity;
                            }
                        }
                        if let Ok(mut btf) = self.ecs.world.get::<&mut Transform>(bag_ent) {
                            btf.position = launch_origin;
                        }
                        self.broadcast_bag_ownership(
                            bag_id,
                            BagNetState::World,
                            None,
                            launch_origin,
                            Vec3::ZERO,
                            0,
                            transport,
                            now_s,
                        );
                    }
                    None => {}
                }
            }
        }
    }

    fn find_bag_entity(&self, bag_id: u32) -> Option<hecs::Entity> {
        for (ent, (net, _)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &FootbagBall)>()
            .iter()
        {
            if net.net_id == bag_id {
                return Some(ent);
            }
        }
        None
    }

    fn check_bag_catches<T: ServerTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        now_s: f64,
        upm: f32,
    ) {
        let mut bags: Vec<(u32, hecs::Entity, Vec3, Vec3)> = Vec::new();
        for (ent, (net, tf, vel, ball)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            if ball.state == FootbagState::World {
                bags.push((net.net_id, ent, tf.position, vel.linear));
            }
        }

        let mut players: Vec<(u32, hecs::Entity, Vec3, f32)> = Vec::new();
        for (ent, (tf, pawn, ctrl)) in self
            .ecs
            .world
            .query::<(&Transform, &PlayerPawn, &FootbagController)>()
            .iter()
        {
            if !pawn.is_dead && ctrl.holding_bag_net_id.is_none() {
                players.push((pawn.peer_id, ent, tf.position, tf.yaw));
            }
        }

        for (bag_id, bag_ent, bag_pos, bag_vel) in bags {
            for &(peer_id, p_ent, ppos, pyaw) in &players {
                let can_catch = {
                    let Ok(ctrl) = self.ecs.world.get::<&FootbagController>(p_ent) else {
                        continue;
                    };
                    let Ok(ball) = self.ecs.world.get::<&FootbagBall>(bag_ent) else {
                        continue;
                    };
                    ctrl.can_catch_bag(ppos, pyaw, &ball, bag_pos, bag_vel, peer_id, upm)
                };
                if can_catch {
                    let combo = {
                        let Ok(mut ctrl) = self.ecs.world.get::<&mut FootbagController>(p_ent) else {
                            continue;
                        };
                        let Ok(mut ball) = self.ecs.world.get::<&mut FootbagBall>(bag_ent) else {
                            continue;
                        };
                        ctrl.catch_bag(bag_id, &mut ball, peer_id);
                        ball.combo
                    };
                    self.broadcast_bag_ownership(
                        bag_id,
                        BagNetState::Held,
                        Some(peer_id),
                        bag_pos,
                        Vec3::ZERO,
                        combo,
                        transport,
                        now_s,
                    );
                    break;
                }
            }
        }
    }

    fn sync_bag_transitions<T: ServerTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        now_s: f64,
    ) {
        let mut updates = Vec::new();
        for (_, (net, tf, vel, ball)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            let net_state = match ball.state {
                FootbagState::World => BagNetState::World,
                FootbagState::Held => BagNetState::Held,
                FootbagState::Dead => BagNetState::Dead,
            };
            let rec = self.bag_sync.entry(net.net_id).or_default();
            if rec.last_state.is_some_and(|prev| prev != net_state)
                || rec.last_owner != ball.owner_peer_id
            {
                updates.push((
                    net.net_id,
                    net_state,
                    ball.owner_peer_id,
                    tf.position,
                    vel.linear,
                    ball.combo,
                ));
            }
            rec.last_state = Some(net_state);
            rec.last_owner = ball.owner_peer_id;
        }
        for (bag_id, state, owner_peer_id, pos, vel, combo) in updates {
            self.broadcast_bag_ownership(
                bag_id,
                state,
                owner_peer_id,
                pos,
                vel,
                combo,
                transport,
                now_s,
            );
        }
    }

    fn check_projectile_hits<T: ServerTransport + ?Sized>(
        &mut self,
        transport: &mut T,
        now_s: f64,
        upm: f32,
    ) {
        let mut shot_bags: Vec<(u32, hecs::Entity, Vec3, Vec3, u16, Option<u32>)> = Vec::new();
        for (ent, (net, tf, vel, ball)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            if ball.state == FootbagState::World
                && ball.is_shot
                && vel.linear.len() / upm >= MIN_DAMAGE_SPEED_MPS
            {
                shot_bags.push((
                    net.net_id,
                    ent,
                    tf.position,
                    vel.linear,
                    ball.combo,
                    ball.last_carrier_id,
                ));
            }
        }
        if shot_bags.is_empty() {
            return;
        }

        let mut players: Vec<(u32, hecs::Entity, Vec3, bool)> = Vec::new();
        for (ent, (tf, pawn, ctrl)) in self
            .ecs
            .world
            .query::<(&Transform, &PlayerPawn, &FootbagController)>()
            .iter()
        {
            if !pawn.is_dead {
                players.push((pawn.peer_id, ent, tf.position, ctrl.parry_active()));
            }
        }

        for (bag_id, bag_ent, bpos, bvel, combo, last_carrier) in shot_bags {
            let self_grace = self
                .ecs
                .world
                .get::<&FootbagBall>(bag_ent)
                .map(|b| b.self_hit_grace > 0.0)
                .unwrap_or(false);
            for &(peer_id, p_ent, ppos, parry) in &players {
                if self_grace && last_carrier == Some(peer_id) {
                    continue;
                }
                let center = ppos + Vec3::new(0.0, 0.0, 0.2 * upm);
                if (bpos - center).len() <= 1.05 * upm {
                    let res = {
                        let Ok(mut combat) = self.ecs.world.get::<&mut FootbagCombatState>(p_ent)
                        else {
                            continue;
                        };
                        combat.apply_projectile_hit(combo, bvel, 1.0, 1.0, parry, upm)
                    };
                    if res.applied_damage > 0.0 {
                        if let Ok(mut mov) = self.ecs.world.get::<&mut PlayerMovement>(p_ent) {
                            mov.0.velocity = mov.0.velocity + res.knockback_velocity;
                        }
                        if let Ok(mut ball) = self.ecs.world.get::<&mut FootbagBall>(bag_ent) {
                            ball.is_shot = false;
                        }
                        if let Ok(mut bvel_mut) = self.ecs.world.get::<&mut Velocity>(bag_ent) {
                            bvel_mut.linear = bvel.scale(-0.35);
                        }
                        self.broadcast_bag_ownership(
                            bag_id,
                            BagNetState::World,
                            None,
                            bpos,
                            bvel.scale(-0.35),
                            0,
                            transport,
                            now_s,
                        );
                        break;
                    }
                }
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

    #[allow(clippy::too_many_arguments)]
    fn broadcast_bag_ownership<T: ServerTransport + ?Sized>(
        &mut self,
        bag_id: u32,
        state: BagNetState,
        owner_peer_id: Option<u32>,
        pos: Vec3,
        vel: Vec3,
        combo: u16,
        transport: &mut T,
        now_s: f64,
    ) {
        if let Some(rec) = self.bag_sync.get_mut(&bag_id) {
            rec.last_state = Some(state);
            rec.last_owner = owner_peer_id;
            rec.last_pos = Some(pos);
            rec.last_vel = Some(vel);
            rec.last_vel_zero = vel.len() < 1e-3;
        }
        let pkt = ServerPacket::BagOwnership {
            bag_id,
            state,
            owner_peer_id,
            pos,
            vel,
            combo,
        };
        let bytes = pkt.encode_with_scale(self.ecs.units_per_metre);
        for (&conn_id, peer) in &self.peers {
            if peer.ready {
                let _ = transport.send_to(conn_id, pkt.channel(), bytes.clone(), now_s);
            }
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

        // 3. Gather sparse BagDeltas (`MAX_DYNAMIC_BAGS_PER_FLUSH = 40` RR + resting zero flush)
        let mut moving_bags = Vec::new();
        let mut resting_bags = Vec::new();
        for (_, (net, tf, vel, ball)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            if ball.state != FootbagState::World {
                continue;
            }
            if ball.sleeping {
                resting_bags.push((net.net_id, tf.position, Vec3::ZERO));
            } else {
                moving_bags.push((net.net_id, tf.position, vel.linear));
            }
        }

        resting_bags.sort_by_key(|&(id, _, _)| id);
        let mut bag_deltas = Vec::new();
        for (idx, (bag_id, pos, vel)) in resting_bags.into_iter().enumerate() {
            let rec = self.bag_sync.entry(bag_id).or_default();
            let force_keyframe =
                (self.flush_seq as usize + idx).is_multiple_of(KEYFRAME_FLUSH_INTERVAL as usize);
            if !rec.last_vel_zero || force_keyframe {
                let prev_pos = if force_keyframe { None } else { rec.last_pos };
                let prev_vel = if force_keyframe { None } else { rec.last_vel };
                if let Some(delta) =
                    BagDelta::diff(bag_id, prev_pos, pos, prev_vel, vel, true, upm)
                {
                    bag_deltas.push(delta);
                }
                rec.last_pos = Some(pos);
                rec.last_vel = Some(Vec3::ZERO);
                rec.last_vel_zero = true;
            }
        }

        moving_bags.sort_by_key(|&(id, _, _)| id);
        if !moving_bags.is_empty() {
            let count = moving_bags.len();
            let start = self.bag_rr_cursor % count;
            let take_n = count.min(MAX_DYNAMIC_BAGS_PER_FLUSH);
            for i in 0..take_n {
                let (bag_id, pos, vel) = moving_bags[(start + i) % count];
                let rec = self.bag_sync.entry(bag_id).or_default();
                let force_keyframe =
                    (self.flush_seq as usize + i).is_multiple_of(KEYFRAME_FLUSH_INTERVAL as usize);
                let prev_pos = if force_keyframe { None } else { rec.last_pos };
                let prev_vel = if force_keyframe { None } else { rec.last_vel };
                if let Some(delta) =
                    BagDelta::diff(bag_id, prev_pos, pos, prev_vel, vel, false, upm)
                {
                    bag_deltas.push(delta);
                    rec.last_pos = Some(pos);
                    rec.last_vel = Some(vel);
                    rec.last_vel_zero = false;
                }
            }
            self.bag_rr_cursor = (start + take_n) % count;
        }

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

        let mut bags = Vec::new();
        for (_, (net, tf, vel, ball)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            let state = match ball.state {
                FootbagState::World => BagNetState::World,
                FootbagState::Held => BagNetState::Held,
                FootbagState::Dead => BagNetState::Dead,
            };
            bags.push(BagSpawnInfo {
                bag_id: net.net_id,
                pos: tf.position,
                vel: vel.linear,
                state,
                owner_peer_id: ball.owner_peer_id,
                combo: ball.combo,
            });
        }

        ServerPacket::SpawnWorldBulk { players, bags }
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
        let held_bag = self
            .ecs
            .world
            .get::<&FootbagController>(peer.entity)
            .ok()
            .and_then(|c| c.holding_bag_net_id);
        if let Some(bag_id) = held_bag
            && let Some(bag_ent) = self.find_bag_entity(bag_id)
        {
            if let Ok(mut ball) = self.ecs.world.get::<&mut FootbagBall>(bag_ent) {
                ball.state = FootbagState::World;
                ball.owner_peer_id = None;
                ball.sleeping = false;
            }
            let pos = self
                .ecs
                .world
                .get::<&Transform>(bag_ent)
                .map(|t| t.position)
                .unwrap_or(Vec3::ZERO);
            self.broadcast_bag_ownership(
                bag_id,
                BagNetState::World,
                None,
                pos,
                Vec3::ZERO,
                0,
                transport,
                now_s,
            );
        }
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

pub fn default_units_per_metre() -> f32 {
    UNITS_PER_METRE
}
