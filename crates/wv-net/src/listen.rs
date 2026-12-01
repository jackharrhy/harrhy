//! In-process listen-server session (`ListenServerSession` / `LoopbackSession`).
//!
//! Unifies single-player and multiplayer onto the exact same `NetClient` <-> `AuthoritativeWorld`
//! wire pipeline over a zero-latency `MemoryNetwork` (`ImpairmentProfile::PERFECT`).
//! Pure Rust, zero `tokio`/OS dependencies — compiles identically on native and `wasm32`.

use crate::client::{ClientConnectionState, NetClient};
use crate::prediction::PHYSICS_DT;
use crate::server_sim::AuthoritativeWorld;
use crate::transport::{
    ImpairmentProfile, MemoryClientTransport, MemoryNetwork, MemoryServerTransport,
};
use wv_core::Vec3;
use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::schmovement::GoldSrcMovementInput;
use wv_core::wmap::{BrushOp, WorldMap};

/// Unified single-player = in-process listen-server session.
/// Both `world-native` and `wv-wasm` drive single-player through the exact same
/// `NetClient` <-> `AuthoritativeWorld` protocol as dedicated multiplayer.
pub struct ListenServerSession {
    #[allow(dead_code)]
    network: MemoryNetwork,
    server_transport: MemoryServerTransport,
    client_transport: MemoryClientTransport,
    pub world: AuthoritativeWorld,
    pub client: NetClient,
    local_collision: CollisionWorld,
    fallback_wmap: WorldMap,
    sim_time_s: f64,
    tick_accum_s: f64,
}

/// Alias for `ListenServerSession`.
pub type LoopbackSession = ListenServerSession;

impl ListenServerSession {
    /// Creates an in-process listen-server running `map` and completes the initial loopback
    /// handshake so the local `NetClient` is immediately `Connected` with `WmapSync` applied.
    pub fn new_from_wmap(map: WorldMap, player_name: &str) -> Self {
        let fallback_wmap = map.clone();
        let local_collision = map.to_collision_world();
        let world = AuthoritativeWorld::from_wmap(map, "world");

        let network = MemoryNetwork::new(1);
        let server_transport = network.server();
        let client_transport = network.create_client(ImpairmentProfile::PERFECT);
        let client = NetClient::new(world.move_config, world.ecs.units_per_metre);

        let mut session = Self {
            network,
            server_transport,
            client_transport,
            world,
            client,
            local_collision,
            fallback_wmap,
            sim_time_s: 0.0,
            tick_accum_s: 0.0,
        };

        let _ = session
            .client
            .connect_handshake(&mut session.client_transport, player_name, 0.0);

        // Pump loopback handshake -> ServerHello + SpawnPlayer + WmapSync immediately.
        for _ in 0..4 {
            session.sim_time_s += PHYSICS_DT as f64;
            session
                .world
                .step_tick(PHYSICS_DT, &mut session.server_transport, session.sim_time_s);
            session.client.poll(
                &mut session.client_transport,
                &session.local_collision,
                session.sim_time_s,
                PHYSICS_DT,
            );
            session.sync_local_collision();
            if session.client.state == ClientConnectionState::Connected
                && session.client.wmap.is_some()
            {
                break;
            }
        }

        session
    }

    /// Advances the listen-server and local client by `dt` seconds using `input` (zero pitch).
    pub fn tick(&mut self, dt: f32, input: GoldSrcMovementInput) {
        self.tick_with_pitch(dt, input, 0.0);
    }

    /// Advances the listen-server and local client by `dt` seconds using `input` and look `pitch`.
    pub fn tick_with_pitch(&mut self, dt: f32, input: GoldSrcMovementInput, pitch: f32) {
        let clamped_dt = if dt.is_finite() && dt > 0.0 {
            dt.min(0.25)
        } else {
            0.0
        };
        self.tick_accum_s += clamped_dt as f64;

        let step_s = PHYSICS_DT as f64;
        let mut stepped = false;
        while self.tick_accum_s + 1e-6 >= step_s {
            self.tick_accum_s = (self.tick_accum_s - step_s).max(0.0);
            self.sim_time_s += step_s;
            let _ = self.client.step_input_tick(
                &mut self.client_transport,
                input,
                pitch,
                &self.local_collision,
                self.sim_time_s,
            );
            self.world
                .step_tick(PHYSICS_DT, &mut self.server_transport, self.sim_time_s);
            self.client.poll(
                &mut self.client_transport,
                &self.local_collision,
                self.sim_time_s,
                PHYSICS_DT,
            );
            self.sync_local_collision();
            stepped = true;
        }

        if !stepped && clamped_dt > 0.0 {
            self.sim_time_s += clamped_dt as f64;
            self.client.poll(
                &mut self.client_transport,
                &self.local_collision,
                self.sim_time_s,
                clamped_dt,
            );
            self.sync_local_collision();
        }
    }

    pub fn send_brush_op(&mut self, op: BrushOp) -> Result<(), String> {
        self.client
            .send_brush_op(&mut self.client_transport, op, self.sim_time_s)
    }

    pub fn send_undo(&mut self) -> Result<(), String> {
        self.client
            .send_coopedit_undo(&mut self.client_transport, self.sim_time_s)
    }

    pub fn send_redo(&mut self) -> Result<(), String> {
        self.client
            .send_coopedit_redo(&mut self.client_transport, self.sim_time_s)
    }

    pub fn send_edit_cursor(&mut self, pos: Vec3, active: bool) -> Result<(), String> {
        self.client
            .send_edit_cursor(&mut self.client_transport, pos, active, self.sim_time_s)
    }

    pub fn send_pool_shot(&mut self, table_id: u32, angle: f32, power: f32) -> Result<(), String> {
        self.client.send_pool_shot(
            &mut self.client_transport,
            table_id,
            angle,
            power,
            self.sim_time_s,
        )
    }

    pub fn send_pool_place_cue(&mut self, table_id: u32, x: f32, z: f32) -> Result<(), String> {
        self.client.send_pool_place_cue(
            &mut self.client_transport,
            table_id,
            x,
            z,
            self.sim_time_s,
        )
    }

    pub fn send_pool_rerack(&mut self, table_id: u32) -> Result<(), String> {
        self.client
            .send_pool_rerack(&mut self.client_transport, table_id, self.sim_time_s)
    }

    pub fn send_pool_toggle_bot(&mut self, table_id: u32) -> Result<(), String> {
        self.client
            .send_pool_toggle_bot(&mut self.client_transport, table_id, self.sim_time_s)
    }

    pub fn apply_pool_syncs(&mut self, ecs: &mut EcsWorld) -> bool {
        self.client.apply_pool_syncs(ecs)
    }

    pub fn take_portal_transition(&mut self) -> Option<(String, Option<String>)> {
        self.client.take_portal_transition()
    }

    pub fn current_wmap(&self) -> &WorldMap {
        self.client
            .wmap
            .as_ref()
            .or(self.world.wmap.as_ref())
            .unwrap_or(&self.fallback_wmap)
    }

    pub fn wmap_rev(&self) -> u64 {
        self.client.wmap_rev
    }

    pub fn remote_cursors(&self) -> Vec<(u32, Vec3, [f32; 3])> {
        self.client.remote_cursor_list()
    }

    pub fn local_collision(&self) -> &CollisionWorld {
        &self.local_collision
    }

    pub fn sim_time_s(&self) -> f64 {
        self.sim_time_s
    }

    /// Creates an additional zero-latency or impaired peer client connected to this listen-server
    /// (useful for local split-screen or in-process multiplayer testing).
    pub fn attach_peer_transport(&self, profile: ImpairmentProfile) -> MemoryClientTransport {
        self.network.create_client(profile)
    }

    fn sync_local_collision(&mut self) {
        if self.client.take_wmap_dirty()
            && let Some(wmap) = &self.client.wmap
        {
            self.local_collision = wmap.to_collision_world();
        }
    }
}
