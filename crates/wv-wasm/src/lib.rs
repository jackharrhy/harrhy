//! Browser WebGPU entry point for `wv-core`, `wv-render`, and `wv-net`.
//!
//! Exports:
//! - `WebViewport`: legacy `worldview` scene viewer (kept intact).
//! - `WorldWasmViewport`: unified KV3 `.wmap`/`.wmat` + `WmapRenderer` (4×4 shadow atlas +
//!   world-space triplanar + Coopedit gizmos) + Depth `SsaoPass` + `Rgba16Float` HDR/bloom +
//!   `ListenServerSession` SP / `BrowserBridgeTransport` WS MP + walkthrough portals + `~` console.
//!
//! Pure simulation and `BrowserBridgeTransport` live outside `#[cfg(target_arch = "wasm32")]` so
//! `cargo test -p wv-wasm` verifies them natively on the host.

use std::collections::VecDeque;
use wv_core::collision::CollisionWorld;
use wv_core::console::{Console, ConsoleAction};
use wv_core::ecs::EcsWorld;
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState};
use wv_core::wmap::{BrushOp, SkyMode as WmapSkyMode, WorldMap};
use wv_core::wmat::MaterialRegistry;
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_net::client::{ClientConnectionState, NetClient};
use wv_net::listen::ListenServerSession;
use wv_net::protocol::{Channel, FootAction};
use wv_net::transport::{ClientTransport, TransportStats};
use wv_render::camera::{
    ColorMode, FirstPersonCamera, RenderResolution, RenderSauce, SkyMode, TexelFilter,
};
use wv_render::entities::{EntityMeshData, PlayerSnapshot, RenderSceneSnapshot};
use wv_render::hdr::HdrConfig;
use wv_render::sky::{HorizonStyle, SkyParams};
use wv_render::ssao::SsaoConfig;
use wv_render::wmap_renderer::{CoopeditOverlay, brush_face_centers};

pub const LOCAL_PEER_ID: u32 = 1;
pub const EYE_HEIGHT_OFFSET: f32 = 28.0;
pub const CROUCH_EYE_HEIGHT_OFFSET: f32 = 16.0;

const SANDBOX_WMAP: &str = include_str!("../../../assets/world/maps/sandbox.wmap");
const HALL_WMAP: &str = include_str!("../../../assets/world/maps/hall.wmap");
const SURF_WMAP: &str = include_str!("../../../assets/world/maps/surf.wmap");
const GARDEN_WMAP: &str = include_str!("../../../assets/world/maps/systems-garden.wmap");

const EMBEDDED_WMATS: &[(&str, &str)] = &[
    ("asphalt", include_str!("../../../assets/world/materials/asphalt.wmat")),
    ("brick", include_str!("../../../assets/world/materials/brick.wmat")),
    ("concrete", include_str!("../../../assets/world/materials/concrete.wmat")),
    ("felt", include_str!("../../../assets/world/materials/felt.wmat")),
    ("lamp_warm", include_str!("../../../assets/world/materials/lamp_warm.wmat")),
    ("portal_glow", include_str!("../../../assets/world/materials/portal_glow.wmat")),
    ("steel", include_str!("../../../assets/world/materials/steel.wmat")),
    ("wainscot", include_str!("../../../assets/world/materials/wainscot.wmat")),
    ("water", include_str!("../../../assets/world/materials/water.wmat")),
    ("wood_ceiling", include_str!("../../../assets/world/materials/wood_ceiling.wmat")),
    ("wood_floor", include_str!("../../../assets/world/materials/wood_floor.wmat")),
];

pub fn embedded_materials() -> MaterialRegistry {
    let mut reg = MaterialRegistry::with_builtin_defaults();
    for &(id, src) in EMBEDDED_WMATS {
        let _ = reg.load_kv3_str(src, id);
    }
    reg
}

fn embedded_room_source(name: &str) -> Option<(&'static str, &'static str)> {
    let norm = name
        .trim()
        .to_ascii_lowercase()
        .trim_end_matches(".wmap")
        .replace('_', "-");
    match norm.as_str() {
        "sandbox" | "flat" | "canvas" => Some(("sandbox", SANDBOX_WMAP)),
        "hall" | "pool-hall" | "poolhall" => Some(("hall", HALL_WMAP)),
        "surf" | "surf-arena" => Some(("surf", SURF_WMAP)),
        "systems-garden" | "garden" => Some(("systems-garden", GARDEN_WMAP)),
        _ => None,
    }
}

/// Queues `[channel_u8, ...payload]` binary frames for browser JS `WebSocket` (`WsServerTransport` wire format).
#[derive(Debug, Default)]
pub struct BrowserBridgeTransport {
    pub inbox: VecDeque<(Channel, Vec<u8>)>,
    pub outbox: VecDeque<Vec<u8>>,
    pub connected: bool,
    pub stats: TransportStats,
}

impl BrowserBridgeTransport {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_connected(&mut self, connected: bool) {
        self.connected = connected;
    }

    pub fn push_wire_frame(&mut self, bytes: &[u8]) {
        if bytes.len() >= 2
            && let Ok(ch) = Channel::from_u8(bytes[0])
        {
            self.stats.packets_recv += 1;
            self.stats.bytes_recv += (bytes.len() - 1) as u64;
            self.inbox.push_back((ch, bytes[1..].to_vec()));
        }
    }

    pub fn drain_outbox(&mut self) -> Vec<Vec<u8>> {
        self.outbox.drain(..).collect()
    }
}

impl ClientTransport for BrowserBridgeTransport {
    fn poll_recv(&mut self, _now_s: f64) -> Vec<(Channel, Vec<u8>)> {
        self.inbox.drain(..).collect()
    }

    fn send(&mut self, channel: Channel, payload: Vec<u8>, _now_s: f64) -> Result<(), String> {
        if !self.connected {
            return Err("browser websocket transport not connected".to_string());
        }
        let mut frame = Vec::with_capacity(1 + payload.len());
        frame.push(channel as u8);
        frame.extend_from_slice(&payload);
        self.stats.packets_sent += 1;
        self.stats.bytes_sent += frame.len() as u64;
        self.outbox.push_back(frame);
        Ok(())
    }

    fn tick(&mut self, _now_s: f64) {}

    fn is_connected(&self) -> bool {
        self.connected
    }

    fn stats(&self) -> TransportStats {
        self.stats
    }
}

pub struct WorldSimulation {
    pub materials: MaterialRegistry,
    pub wmap: WorldMap,
    pub collision: CollisionWorld,
    pub ecs: EcsWorld,
    pub listen: ListenServerSession,
    pub listen_wmap_rev: u64,
    pub net_wmap_rev: u64,
    pub player: GoldSrcMovementState,
    pub camera: FirstPersonCamera,
    pub console: Console,
    pub sauce: RenderSauce,
    pub sauce_label: String,
    pub hdr: HdrConfig,
    pub ssao: SsaoConfig,
    pub sky_time: f32,
    pub sky_clouds: f32,
    pub horizon_style: HorizonStyle,
    pub units_per_metre: f32,
    pub map_name: String,
    pub spawn_origin: Vec3,
    pub spawn_yaw: f32,
    pub time_secs: f32,
    pub peak_speed: f32,
    pub noclip: bool,
    pub surf_mode: bool,
    pub coopedit_active: bool,
    pub coopedit_grid_units: f32,
    pub hovered_brush_id: Option<u32>,
    pub hovered_face: Option<u8>,
    pub selected_brush_id: Option<u32>,
    pub net: Option<(NetClient, BrowserBridgeTransport)>,
    pub pending_wmap_upload: bool,
    pub pending_map_request: Option<String>,
}

impl Default for WorldSimulation {
    fn default() -> Self {
        Self::new()
    }
}

impl WorldSimulation {
    pub fn new() -> Self {
        let materials = embedded_materials();
        let wmap = WorldMap::from_kv3_str(SANDBOX_WMAP).expect("embedded sandbox.wmap parses");
        let collision = wmap.to_collision_world();
        let mut ecs = EcsWorld::new();
        wmap.populate_ecs(&mut ecs);
        let (spawn, yaw) = wmap
            .first_player_spawn()
            .unwrap_or((Vec3::new(0.0, 0.0, 36.0), 0.0));
        let listen = ListenServerSession::new_from_wmap(wmap.clone(), "web_local");
        let listen_wmap_rev = listen.wmap_rev();
        let camera = FirstPersonCamera::new(spawn + Vec3::new(0.0, 0.0, EYE_HEIGHT_OFFSET), yaw);
        let mut sim = Self {
            materials,
            wmap,
            collision,
            ecs,
            listen,
            listen_wmap_rev,
            net_wmap_rev: 0,
            player: GoldSrcMovementState::new(spawn),
            camera,
            console: Console::new(),
            sauce: RenderSauce::default(),
            sauce_label: "90s".to_string(),
            hdr: HdrConfig::default(),
            ssao: SsaoConfig::default(),
            sky_time: 0.35,
            sky_clouds: 0.56,
            horizon_style: HorizonStyle::None,
            units_per_metre: UNITS_PER_METRE,
            map_name: "sandbox".to_string(),
            spawn_origin: spawn,
            spawn_yaw: yaw,
            time_secs: 0.0,
            peak_speed: 0.0,
            noclip: false,
            surf_mode: true,
            coopedit_active: false,
            coopedit_grid_units: UNITS_PER_METRE,
            hovered_brush_id: None,
            hovered_face: None,
            selected_brush_id: None,
            net: None,
            pending_wmap_upload: true,
            pending_map_request: None,
        };
        sim.sync_cvars_from_state();
        sim
    }

    pub fn load_room(&mut self, name: &str) -> Result<(), String> {
        let (slug, src) = embedded_room_source(name)
            .ok_or_else(|| format!("unknown embedded room `{name}`"))?;
        self.load_wmap_str(src, Some(slug))
    }

    pub fn load_wmap_str(&mut self, source: &str, slug_override: Option<&str>) -> Result<(), String> {
        let wmap = WorldMap::from_kv3_str(source)?;
        let mut ecs = EcsWorld::new();
        wmap.populate_ecs(&mut ecs);
        let (spawn, yaw) = wmap
            .first_player_spawn()
            .unwrap_or((Vec3::new(0.0, 0.0, 36.0), 0.0));
        let collision = wmap.to_collision_world();
        let name = slug_override
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| wmap.name.clone());
        let sky_time = match wmap.sky_mode {
            WmapSkyMode::Day => 0.35,
            WmapSkyMode::Dusk => 0.72,
            WmapSkyMode::Night => 0.12,
            WmapSkyMode::Indoor => 0.17,
        };
        let horizon_style = match name.as_str() {
            "surf" => HorizonStyle::Surf,
            "systems-garden" => HorizonStyle::City,
            _ => HorizonStyle::None,
        };

        self.listen = ListenServerSession::new_from_wmap(wmap.clone(), "web_local");
        self.listen_wmap_rev = self.listen.wmap_rev();
        self.wmap = wmap;
        self.collision = collision;
        self.ecs = ecs;
        self.units_per_metre = UNITS_PER_METRE;
        self.spawn_origin = spawn;
        self.spawn_yaw = yaw;
        self.sky_time = sky_time;
        self.horizon_style = horizon_style;
        self.map_name = name.clone();
        self.hovered_brush_id = None;
        self.hovered_face = None;
        self.selected_brush_id = None;
        self.pending_wmap_upload = true;
        self.respawn();
        self.console.log("map", format!("loaded KV3 `{name}.wmap`"));
        Ok(())
    }

    pub fn respawn(&mut self) {
        self.player = GoldSrcMovementState::new(self.spawn_origin);
        self.camera = FirstPersonCamera::new(
            self.spawn_origin + Vec3::new(0.0, 0.0, EYE_HEIGHT_OFFSET),
            self.spawn_yaw,
        );
        self.camera.pitch = -0.04;
        self.peak_speed = 0.0;
    }

    pub fn set_sauce_preset(&mut self, name: &str) {
        let norm = name.trim().to_ascii_lowercase();
        match norm.as_str() {
            "modern" | "1" => {
                self.sauce = RenderSauce {
                    texel_filter: TexelFilter::Linear,
                    resolution: RenderResolution::Native,
                    color_mode: ColorMode::TrueColor,
                    dark_floor: false,
                    sky_mode: SkyMode::DuskGradient,
                    overbright_glow: true,
                    liquid_swell: true,
                };
                self.sauce_label = "modern".to_string();
            }
            _ => {
                self.sauce = RenderSauce::default();
                self.sauce_label = "90s".to_string();
            }
        }
        self.sync_cvars_from_state();
    }

    pub fn movement_config(&self) -> GoldSrcMovementConfig {
        let base = if self.surf_mode {
            GoldSrcMovementConfig::surf()
        } else {
            GoldSrcMovementConfig::default()
        };
        let jump_height = self
            .console
            .get_f32("sv_jump")
            .map(|j| (j * j) / (2.0 * 800.0))
            .unwrap_or(base.jump_height);
        GoldSrcMovementConfig {
            gravity: self.console.get_f32("sv_gravity").unwrap_or(base.gravity),
            max_speed: self.console.get_f32("sv_speed").unwrap_or(base.max_speed),
            accelerate: self.console.get_f32("sv_accelerate").unwrap_or(base.accelerate),
            air_accelerate: self
                .console
                .get_f32("sv_airaccelerate")
                .unwrap_or(base.air_accelerate),
            friction: self.console.get_f32("sv_friction").unwrap_or(base.friction),
            jump_height,
            ..base
        }
    }

    pub fn sync_cvars_from_state(&mut self) {
        let _ = self
            .console
            .set_cvar("noclip", if self.noclip { "1" } else { "0" }, true);
        let _ = self.console.set_cvar(
            "r_bloom",
            if self.hdr.bloom_enabled { "1" } else { "0" },
            true,
        );
        let _ = self
            .console
            .set_cvar("r_ssao", if self.ssao.enabled { "1" } else { "0" }, true);
        let _ = self.console.set_cvar(
            "r_hdr_headroom",
            &format!("{:.2}", self.hdr.hdr_headroom),
            true,
        );
    }

    pub fn sync_state_from_cvars(&mut self) {
        if let Some(nc) = self.console.get_bool("noclip") {
            self.noclip = nc;
        }
        if let Some(b) = self.console.get_bool("r_bloom") {
            self.hdr.bloom_enabled = b;
        }
        if let Some(b) = self.console.get_bool("r_ssao") {
            self.ssao.enabled = b;
        }
        if let Some(h) = self.console.get_f32("r_hdr_headroom") {
            self.hdr.hdr_headroom = h.clamp(1.0, 16.0);
        }
        if let Some(aa) = self.console.get_f32("sv_airaccelerate") {
            self.surf_mode = aa > 25.0;
        }
        if let Some(fov) = self.console.get_f32("cl_fov") {
            self.camera.fov_y_rad = fov.clamp(60.0, 120.0).to_radians();
        }
    }

    pub fn toggle_coopedit(&mut self) -> bool {
        self.coopedit_active = !self.coopedit_active;
        if self.coopedit_active {
            self.update_coopedit_hover();
            self.console.log("coopedit", "Coopedit enabled");
        } else {
            self.hovered_brush_id = None;
            self.hovered_face = None;
            self.console.log("coopedit", "Coopedit disabled");
        }
        self.coopedit_active
    }

    pub fn update_coopedit_hover(&mut self) {
        if !self.coopedit_active {
            return;
        }
        if let Some(hit) = self
            .wmap
            .raycast_brush_face(self.camera.eye, self.camera.forward(), 2048.0)
        {
            self.hovered_brush_id = Some(hit.brush_id);
            self.hovered_face = Some(hit.face);
            let now_s = self.time_secs as f64;
            if let Some((client, transport)) = &mut self.net {
                let _ = client.send_edit_cursor(transport, hit.point, true, now_s);
            } else {
                let _ = self.listen.send_edit_cursor(hit.point, true);
            }
        } else {
            self.hovered_brush_id = None;
            self.hovered_face = None;
        }
    }

    pub fn coopedit_face_pull(&mut self, steps: f32) -> Result<(), String> {
        if !steps.is_finite() || steps.abs() < 1e-4 {
            return Ok(());
        }
        if self.hovered_brush_id.is_none() && self.selected_brush_id.is_none() {
            self.update_coopedit_hover();
        }
        let Some(id) = self.hovered_brush_id.or(self.selected_brush_id) else {
            return Ok(());
        };
        let face = self.hovered_face.unwrap_or(5);
        self.selected_brush_id = Some(id);
        self.dispatch_brush_op(BrushOp::FacePull {
            id,
            face,
            delta: steps * self.coopedit_grid_units,
        })
    }

    pub fn dispatch_brush_op(&mut self, op: BrushOp) -> Result<(), String> {
        let now_s = self.time_secs as f64;
        if let Some((client, transport)) = &mut self.net {
            client.send_brush_op(transport, op, now_s)
        } else {
            self.listen.send_brush_op(op)?;
            self.listen
                .tick_with_pitch(0.01, GoldSrcMovementInput::default(), self.camera.pitch);
            self.sync_wmap_from_session();
            Ok(())
        }
    }

    pub fn coopedit_undo(&mut self) -> Result<(), String> {
        let now_s = self.time_secs as f64;
        if let Some((client, transport)) = &mut self.net {
            client.send_coopedit_undo(transport, now_s)
        } else {
            self.listen.send_undo()?;
            self.listen
                .tick_with_pitch(0.01, GoldSrcMovementInput::default(), self.camera.pitch);
            self.sync_wmap_from_session();
            Ok(())
        }
    }

    pub fn coopedit_redo(&mut self) -> Result<(), String> {
        let now_s = self.time_secs as f64;
        if let Some((client, transport)) = &mut self.net {
            client.send_coopedit_redo(transport, now_s)
        } else {
            self.listen.send_redo()?;
            self.listen
                .tick_with_pitch(0.01, GoldSrcMovementInput::default(), self.camera.pitch);
            self.sync_wmap_from_session();
            Ok(())
        }
    }

    pub fn build_coopedit_overlay(&self) -> CoopeditOverlay {
        if !self.coopedit_active {
            return CoopeditOverlay::default();
        }
        let target_id = self.selected_brush_id.or(self.hovered_brush_id);
        let face_handles = target_id
            .and_then(|id| self.wmap.brush(id))
            .map(|b| {
                let bb = b.aabb();
                brush_face_centers(bb.min, bb.max)
            })
            .unwrap_or([Vec3::ZERO; 6]);
        let remote_cursors = if let Some((ref client, _)) = self.net {
            client
                .remote_cursor_list()
                .into_iter()
                .map(|(_, pos, col)| (pos, col))
                .collect()
        } else {
            self.listen
                .remote_cursors()
                .into_iter()
                .map(|(_, pos, col)| (pos, col))
                .collect()
        };
        CoopeditOverlay {
            hovered_brush_id: self.hovered_brush_id,
            hovered_face: self.hovered_face,
            selected_brush_id: self.selected_brush_id,
            face_handles,
            remote_cursors,
        }
    }

    fn sync_wmap_from_session(&mut self) {
        if let Some((ref client, _)) = self.net {
            if client.wmap_rev != self.net_wmap_rev
                && let Some(ref wmap) = client.wmap
            {
                self.collision = wmap.to_collision_world();
                self.wmap = wmap.clone();
                self.net_wmap_rev = client.wmap_rev;
                self.pending_wmap_upload = true;
            }
        } else if self.listen.wmap_rev() != self.listen_wmap_rev {
            let wmap = self.listen.current_wmap().clone();
            self.collision = wmap.to_collision_world();
            self.wmap = wmap;
            self.listen_wmap_rev = self.listen.wmap_rev();
            self.pending_wmap_upload = true;
        }
    }

    pub fn exec_console(&mut self, line: &str) -> String {
        let before = self.console.lines().len();
        let actions = self.console.submit(line);
        self.sync_state_from_cvars();
        for action in actions {
            match action {
                ConsoleAction::Map(name) => {
                    let _ = self.load_room(&name);
                    self.pending_map_request = Some(name);
                }
                ConsoleAction::Spawn { kind, pos } => {
                    let _ = self.spawn_entity_at(&kind, pos);
                }
                ConsoleAction::Respawn => {
                    self.respawn();
                }
                ConsoleAction::Disconnect => {
                    self.net = None;
                }
                ConsoleAction::Custom { name, .. } if name == "edit" => {
                    self.toggle_coopedit();
                }
                _ => {}
            }
        }
        let added: Vec<&str> = self
            .console
            .lines()
            .iter()
            .skip(before)
            .map(|l| l.text.as_str())
            .collect();
        added.join("\n")
    }

    pub fn take_pending_map_request(&mut self) -> Option<String> {
        self.pending_map_request.take()
    }

    pub fn spawn_entity(&mut self, kind: &str) -> String {
        self.spawn_entity_at(kind, None)
    }

    fn spawn_entity_at(&mut self, kind: &str, pos: Option<Vec3>) -> String {
        let target_pos = pos.unwrap_or_else(|| {
            let fwd = self.camera.forward();
            self.player.origin
                + Vec3::new(fwd.x, fwd.y, 0.0)
                    .normalize()
                    .scale(2.5 * self.units_per_metre)
                + Vec3::new(0.0, 0.0, 16.0)
        });
        match self.ecs.spawn_by_name(kind, target_pos, self.camera.yaw) {
            Ok(_) => {
                let msg = format!(
                    "spawned `{kind}` at ({:.0}, {:.0}, {:.0})",
                    target_pos.x, target_pos.y, target_pos.z
                );
                self.console.log("spawn", msg.clone());
                msg
            }
            Err(e) => {
                self.console.log_error("spawn", e.clone());
                e
            }
        }
    }

    pub fn look(&mut self, dx: f32, dy: f32) {
        if !dx.is_finite() || !dy.is_finite() {
            return;
        }
        let sens = self
            .console
            .get_f32("cl_sens")
            .map(|s| (s * 0.035).clamp(0.0003, 0.05))
            .unwrap_or(0.0028);
        self.camera.look(dx, dy, sens);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn step_tick(
        &mut self,
        dt: f32,
        fwd: f32,
        strafe: f32,
        jump: bool,
        crouch: bool,
        action_primary: bool,
        action_parry: bool,
    ) {
        let safe_dt = if dt.is_finite() && dt > 0.0 {
            dt.clamp(0.0, 0.05)
        } else {
            return;
        };
        let safe_fwd = if fwd.is_finite() {
            fwd.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let safe_strafe = if strafe.is_finite() {
            strafe.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        self.time_secs += safe_dt;
        let now_s = self.time_secs as f64;

        if self.noclip {
            let speed = 520.0 * safe_dt;
            let f = self.camera.forward();
            let r = self.camera.right();
            let up = if jump { 1.0 } else { 0.0 } - if crouch { 1.0 } else { 0.0 };
            self.player.origin = self.player.origin
                + f.scale(safe_fwd * speed)
                + r.scale(safe_strafe * speed)
                + Vec3::UP.scale(up * speed);
            self.player.velocity = Vec3::ZERO;
        } else {
            let cfg = self.movement_config();
            let input = GoldSrcMovementInput {
                forward: safe_fwd,
                side: safe_strafe,
                yaw: self.camera.yaw,
                jump,
                speed_scale: if crouch { 0.5 } else { 1.0 },
            };
            if let Some((client, transport)) = &mut self.net {
                client.predictor.config = cfg;
                let _ = client.step_input_tick(
                    transport,
                    input,
                    self.camera.pitch,
                    &self.collision,
                    now_s,
                );
                if action_primary {
                    let _ = client.send_action(
                        transport,
                        FootAction::Shoot,
                        self.camera.forward(),
                        now_s,
                    );
                }
                if action_parry {
                    let _ = client.send_action(
                        transport,
                        FootAction::Parry,
                        self.camera.forward(),
                        now_s,
                    );
                }
                self.player = client.predictor.sim_state;
            } else {
                // Single-player = in-process loopback ListenServerSession
                self.listen.world.move_config = cfg;
                self.listen.client.predictor.config = cfg;
                self.listen.tick_with_pitch(safe_dt, input, self.camera.pitch);
                self.player = self.listen.client.predictor.sim_state;
            }
        }

        let eye_z = if crouch {
            CROUCH_EYE_HEIGHT_OFFSET
        } else {
            EYE_HEIGHT_OFFSET
        };
        self.camera.eye = Vec3::new(
            self.player.origin.x,
            self.player.origin.y,
            self.player.origin.z + eye_z,
        );
        self.peak_speed = self.peak_speed.max(self.player.horizontal_speed());
        self.ecs.step_entities(safe_dt, &self.collision);

        let portal_hit = if let Some((client, transport)) = &mut self.net {
            client.poll(transport, &self.collision, now_s, safe_dt);
            client.take_portal_transition()
        } else {
            self.listen.take_portal_transition()
        };
        self.sync_wmap_from_session();

        if let Some((target_map, _)) = portal_hit {
            let _ = self.load_room(&target_map);
        }

        if self.coopedit_active {
            self.update_coopedit_hover();
        }
    }

    pub fn sky_params(&self) -> SkyParams {
        SkyParams {
            mode: self.sauce.sky_mode,
            sky_time: self.sky_time,
            sky_clouds: self.sky_clouds,
            sky_aurora: 0.28,
            sky_stars: 0.72,
            sun_azimuth_deg: 42.0,
            time_secs: self.time_secs,
        }
    }

    pub fn build_entity_mesh(&self) -> EntityMeshData {
        let mut snap = RenderSceneSnapshot::from_ecs(&self.ecs);
        if let Some((ref client, _)) = self.net {
            for rp in client.remote_players.values() {
                snap.players.push(PlayerSnapshot {
                    pos: rp.pos,
                    yaw: rp.yaw,
                    parry_active: false,
                    is_bot: rp.is_bot,
                });
            }
        }
        snap.build_mesh(self.camera.eye)
    }

    pub fn connect_net(&mut self, player_name: &str) -> Result<(), String> {
        let cfg = self.movement_config();
        let mut client = NetClient::new(cfg, self.units_per_metre);
        let mut transport = BrowserBridgeTransport::new();
        transport.set_connected(true);
        client.connect_handshake(&mut transport, player_name, self.time_secs as f64)?;
        self.net = Some((client, transport));
        Ok(())
    }

    pub fn push_net_frame(&mut self, bytes: &[u8]) {
        if let Some((_, transport)) = &mut self.net {
            transport.push_wire_frame(bytes);
        }
    }

    pub fn drain_net_frames(&mut self) -> Vec<Vec<u8>> {
        if let Some((_, transport)) = &mut self.net {
            transport.drain_outbox()
        } else {
            Vec::new()
        }
    }

    pub fn hud_json(&self) -> String {
        let (net_enabled, net_connected, net_state, rtt_ms, jitter_ms, loss_pct, hiccup_pct, remote_players) =
            if let Some((ref client, _)) = self.net {
                let state = match &client.state {
                    ClientConnectionState::Disconnected => "disconnected",
                    ClientConnectionState::Connecting => "connecting",
                    ClientConnectionState::Connected => "connected",
                    ClientConnectionState::Rejected(_) => "rejected",
                };
                (
                    true,
                    client.state == ClientConnectionState::Connected,
                    state,
                    client.stats.rtt_avg_ms,
                    client.stats.jitter_ms,
                    client.stats.loss_pct,
                    client.probe.overall_hiccup_pct(),
                    client.remote_players.len(),
                )
            } else {
                (false, false, "listen", 0.0, 0.0, 0.0, 0.0, 0)
            };

        let console_tail: Vec<serde_json::Value> = self
            .console
            .lines()
            .iter()
            .rev()
            .take(8)
            .rev()
            .map(|l| {
                serde_json::json!({
                    "channel": l.channel,
                    "text": l.text,
                    "is_error": l.is_error,
                })
            })
            .collect();

        serde_json::json!({
            "map": self.map_name,
            "units_per_metre": self.units_per_metre,
            "speed": self.player.horizontal_speed(),
            "peak_speed": self.peak_speed,
            "grounded": self.player.on_ground,
            "noclip": self.noclip,
            "coopedit": self.coopedit_active,
            "ssao": self.ssao.enabled,
            "sauce": self.sauce_label,
            "pos": [self.player.origin.x, self.player.origin.y, self.player.origin.z],
            "net": {
                "enabled": net_enabled,
                "connected": net_connected,
                "state": net_state,
                "rtt_ms": rtt_ms,
                "jitter_ms": jitter_ms,
                "loss_pct": loss_pct,
                "hiccup_pct": hiccup_pct,
                "remote_players": remote_players,
            },
            "console_tail": console_tail,
        })
        .to_string()
    }
}

#[cfg(target_arch = "wasm32")]
mod web {
    use super::WorldSimulation;
    use wasm_bindgen::prelude::*;
    use web_sys::HtmlCanvasElement;
    use wv_core::Scene;
    use wv_render::camera::RenderResolution;
    use wv_render::entities::EntityRenderer;
    use wv_render::hdr::{HDR_FORMAT, HdrTarget, HdrTonemapper};
    use wv_render::sky::{HorizonRenderer, SkyRenderer};
    use wv_render::ssao::SsaoPass;
    use wv_render::wmap_renderer::WmapRenderer;
    use wv_render::{OrbitCamera, WorldRenderer};

    #[wasm_bindgen]
    pub struct WebViewport {
        surface: wgpu::Surface<'static>,
        device: wgpu::Device,
        queue: wgpu::Queue,
        config: wgpu::SurfaceConfiguration,
        renderer: WorldRenderer,
        scene: Scene,
        camera: OrbitCamera,
        selected: Option<u32>,
    }

    #[wasm_bindgen]
    impl WebViewport {
        pub async fn create(canvas: HtmlCanvasElement) -> Result<Self, JsValue> {
            let width = canvas.width().max(1);
            let height = canvas.height().max(1);
            let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
            desc.backends = wgpu::Backends::BROWSER_WEBGPU;
            let instance = wgpu::Instance::new(desc);
            let surface = instance
                .create_surface(wgpu::SurfaceTarget::Canvas(canvas))
                .map_err(|e| JsValue::from_str(&format!("surface error: {e}")))?;
            let adapter = instance
                .request_adapter(&wgpu::RequestAdapterOptions {
                    compatible_surface: Some(&surface),
                    ..Default::default()
                })
                .await
                .map_err(|e| JsValue::from_str(&format!("adapter error: {e}")))?;
            let (device, queue) = adapter
                .request_device(&wgpu::DeviceDescriptor::default())
                .await
                .map_err(|e| JsValue::from_str(&format!("device error: {e}")))?;

            let caps = surface.get_capabilities(&adapter);
            let format = caps
                .formats
                .iter()
                .copied()
                .find(|f| f.is_srgb())
                .unwrap_or(caps.formats[0]);
            let config = wgpu::SurfaceConfiguration {
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                format,
                color_space: wgpu::SurfaceColorSpace::Auto,
                width,
                height,
                present_mode: wgpu::PresentMode::Fifo,
                alpha_mode: caps.alpha_modes[0],
                view_formats: vec![],
                desired_maximum_frame_latency: 2,
            };
            surface.configure(&device, &config);

            let scene = Scene::qeii_starter_slice();
            let mut renderer = WorldRenderer::new(&device, format);
            renderer.upload_mesh(&device, &scene.build_mesh(None, true, true));

            Ok(Self {
                surface,
                device,
                queue,
                config,
                renderer,
                scene,
                camera: OrbitCamera::default(),
                selected: None,
            })
        }

        pub fn resize(&mut self, width: u32, height: u32) {
            self.config.width = width.max(1);
            self.config.height = height.max(1);
            self.surface.configure(&self.device, &self.config);
        }

        pub fn orbit(&mut self, dx: f32, dy: f32) {
            self.camera.orbit(dx, dy);
        }

        pub fn zoom(&mut self, delta: f32) {
            self.camera.zoom(delta);
        }

        pub fn pick(&mut self, u: f32, v: f32) -> i32 {
            let aspect = self.config.width as f32 / self.config.height.max(1) as f32;
            let ray = self.camera.screen_ray(u, v, aspect);
            self.selected = self.scene.pick_building(ray).map(|h| h.building_id);
            self.renderer.upload_mesh(
                &self.device,
                &self.scene.build_mesh(self.selected, true, true),
            );
            self.selected.map_or(-1, |id| id as i32)
        }

        pub fn render(&mut self) -> Result<(), JsValue> {
            let frame = match self.surface.get_current_texture() {
                wgpu::CurrentSurfaceTexture::Success(t)
                | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
                _ => return Ok(()),
            };
            let view = frame
                .texture
                .create_view(&wgpu::TextureViewDescriptor::default());
            let mut encoder = self
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("wv-wasm-encoder"),
                });
            self.renderer.render(
                &self.device,
                &self.queue,
                &mut encoder,
                &view,
                (self.config.width, self.config.height),
                &self.camera,
            );
            self.queue.submit(std::iter::once(encoder.finish()));
            self.queue.present(frame);
            Ok(())
        }

        pub fn export_shell_map(&self) -> String {
            self.scene.emit_shell_map()
        }
    }

    #[wasm_bindgen]
    pub struct WorldWasmViewport {
        surface: wgpu::Surface<'static>,
        device: wgpu::Device,
        queue: wgpu::Queue,
        config: wgpu::SurfaceConfiguration,
        sky_renderer: SkyRenderer,
        wmap_renderer: WmapRenderer,
        ssao_pass: SsaoPass,
        horizon_renderer: HorizonRenderer,
        entity_renderer: EntityRenderer,
        hdr_target: HdrTarget,
        tonemapper: HdrTonemapper,
        sim: WorldSimulation,
    }

    #[wasm_bindgen]
    impl WorldWasmViewport {
        pub async fn create(canvas: HtmlCanvasElement) -> Result<Self, JsValue> {
            let width = canvas.width().max(1);
            let height = canvas.height().max(1);
            let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
            desc.backends = wgpu::Backends::BROWSER_WEBGPU;
            let instance = wgpu::Instance::new(desc);
            let surface = instance
                .create_surface(wgpu::SurfaceTarget::Canvas(canvas))
                .map_err(|e| JsValue::from_str(&format!("surface error: {e}")))?;
            let adapter = instance
                .request_adapter(&wgpu::RequestAdapterOptions {
                    compatible_surface: Some(&surface),
                    ..Default::default()
                })
                .await
                .map_err(|e| JsValue::from_str(&format!("adapter error: {e}")))?;
            let (device, queue) = adapter
                .request_device(&wgpu::DeviceDescriptor::default())
                .await
                .map_err(|e| JsValue::from_str(&format!("device error: {e}")))?;

            let caps = surface.get_capabilities(&adapter);
            let format = caps
                .formats
                .iter()
                .copied()
                .find(|f| f.is_srgb())
                .unwrap_or(caps.formats[0]);
            let config = wgpu::SurfaceConfiguration {
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                format,
                color_space: wgpu::SurfaceColorSpace::Auto,
                width,
                height,
                present_mode: wgpu::PresentMode::Fifo,
                alpha_mode: caps.alpha_modes[0],
                view_formats: vec![],
                desired_maximum_frame_latency: 2,
            };
            surface.configure(&device, &config);

            let sky_renderer = SkyRenderer::new(&device, HDR_FORMAT);
            let wmap_renderer = WmapRenderer::new(&device, HDR_FORMAT);
            let ssao_pass = SsaoPass::new_hdr(&device);
            let horizon_renderer = HorizonRenderer::new(&device, HDR_FORMAT);
            let entity_renderer = EntityRenderer::new(&device, HDR_FORMAT);
            let hdr_target = HdrTarget::new(&device, &queue, (width, height));
            let tonemapper = HdrTonemapper::new(&device);

            Ok(Self {
                surface,
                device,
                queue,
                config,
                sky_renderer,
                wmap_renderer,
                ssao_pass,
                horizon_renderer,
                entity_renderer,
                hdr_target,
                tonemapper,
                sim: WorldSimulation::new(),
            })
        }

        pub fn resize(&mut self, width: u32, height: u32) {
            self.config.width = width.max(1);
            self.config.height = height.max(1);
            self.surface.configure(&self.device, &self.config);
        }

        pub fn load_room(&mut self, name: &str) -> Result<(), JsValue> {
            self.sim
                .load_room(name)
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn load_wmap(&mut self, source: &str) -> Result<(), JsValue> {
            self.sim
                .load_wmap_str(source, None)
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn set_sauce_preset(&mut self, name: &str) {
            self.sim.set_sauce_preset(name);
        }

        pub fn exec_console(&mut self, cmd: &str) -> String {
            self.sim.exec_console(cmd)
        }

        pub fn take_pending_map_request(&mut self) -> Option<String> {
            self.sim.take_pending_map_request()
        }

        pub fn spawn_entity(&mut self, kind: &str) -> String {
            self.sim.spawn_entity(kind)
        }

        pub fn respawn(&mut self) {
            self.sim.respawn();
        }

        pub fn toggle_coopedit(&mut self) -> bool {
            self.sim.toggle_coopedit()
        }

        pub fn coopedit_face_pull(&mut self, steps: f32) -> Result<(), JsValue> {
            self.sim
                .coopedit_face_pull(steps)
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn coopedit_undo(&mut self) -> Result<(), JsValue> {
            self.sim
                .coopedit_undo()
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn coopedit_redo(&mut self) -> Result<(), JsValue> {
            self.sim
                .coopedit_redo()
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn look(&mut self, dx: f32, dy: f32) {
            self.sim.look(dx, dy);
        }

        #[allow(clippy::too_many_arguments)]
        pub fn step_tick(
            &mut self,
            dt: f32,
            fwd: f32,
            strafe: f32,
            jump: bool,
            crouch: bool,
            action_primary: bool,
            action_parry: bool,
        ) {
            self.sim
                .step_tick(dt, fwd, strafe, jump, crouch, action_primary, action_parry);
        }

        pub fn render(&mut self, now_s: f64) -> Result<(), JsValue> {
            if self.sim.pending_wmap_upload {
                self.wmap_renderer.upload_wmap(
                    &self.device,
                    &self.queue,
                    &self.sim.wmap,
                    &self.sim.materials,
                );
                self.sim.pending_wmap_upload = false;
            }
            let overlay = self.sim.build_coopedit_overlay();
            self.wmap_renderer.set_coopedit_overlay(&self.device, &overlay);

            self.horizon_renderer.set_style(
                &self.device,
                self.sim.horizon_style,
                self.sim.units_per_metre,
            );
            let ent_mesh = self.sim.build_entity_mesh();
            self.entity_renderer.upload_mesh(&self.device, &ent_mesh);

            self.sim.time_secs = now_s as f32;
            let frame = match self.surface.get_current_texture() {
                wgpu::CurrentSurfaceTexture::Success(t)
                | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
                _ => return Ok(()),
            };
            let view = frame
                .texture
                .create_view(&wgpu::TextureViewDescriptor::default());

            let native_size = (self.config.width.max(1), self.config.height.max(1));
            let target_size = self.sim.sauce.resolution.target_size(native_size);
            self.hdr_target.resize(&self.device, target_size);

            let mut encoder = self
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("wv-world-wasm-encoder"),
                });

            let sky_params = self.sim.sky_params();
            self.sky_renderer.render_into(
                &self.queue,
                &mut encoder,
                &self.hdr_target.hdr_view,
                target_size,
                self.sim.camera.forward(),
                self.sim.camera.fov_y_rad,
                &sky_params,
            );

            self.wmap_renderer.render_into_slot_with_depth(
                0,
                &self.queue,
                &mut encoder,
                &self.hdr_target.hdr_view,
                &self.hdr_target.depth_view,
                target_size.0,
                target_size.1,
                &self.sim.camera,
                &self.sim.sauce,
                self.sim.time_secs,
                false,
            );

            let aspect = target_size.0.max(1) as f32 / target_size.1.max(1) as f32;
            let view_proj = self.sim.camera.view_proj(aspect);
            self.horizon_renderer.render_into(
                &self.queue,
                &mut encoder,
                &self.hdr_target.hdr_view,
                &self.hdr_target.depth_view,
                view_proj,
                self.sim.camera.eye,
            );

            self.entity_renderer.render_into_slot(
                0,
                &self.queue,
                &mut encoder,
                &self.hdr_target.hdr_view,
                &self.hdr_target.depth_view,
                view_proj,
                self.sim.camera.eye,
                false,
            );

            if self.sim.ssao.enabled {
                self.ssao_pass.execute_slot(
                    0,
                    &self.device,
                    &self.queue,
                    &mut encoder,
                    &self.hdr_target.hdr_view,
                    &self.hdr_target.depth_view,
                    target_size.0,
                    target_size.1,
                    self.sim.camera.proj_matrix(aspect),
                    &self.sim.ssao,
                );
            }

            let encode_srgb = !self.config.format.is_srgb();
            let use_nearest = self.sim.sauce.resolution != RenderResolution::Native;
            self.tonemapper.render_to_view(
                &self.device,
                &self.queue,
                &mut encoder,
                &mut self.hdr_target,
                &view,
                self.config.format,
                native_size,
                &self.sim.hdr,
                encode_srgb,
                use_nearest,
            );

            self.queue.submit(std::iter::once(encoder.finish()));
            self.queue.present(frame);
            Ok(())
        }

        pub fn hud_json(&self) -> String {
            self.sim.hud_json()
        }

        pub fn connect_net(&mut self, player_name: &str) -> Result<(), JsValue> {
            self.sim
                .connect_net(player_name)
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn push_net_frame(&mut self, bytes: &[u8]) {
            self.sim.push_net_frame(bytes);
        }

        pub fn drain_net_frames(&mut self) -> js_sys::Array {
            let frames = self.sim.drain_net_frames();
            let arr = js_sys::Array::new();
            for f in frames {
                let u8arr = js_sys::Uint8Array::from(f.as_slice());
                arr.push(&u8arr);
            }
            arr
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_bridge_transport_roundtrips_wire_frames() {
        let mut transport = BrowserBridgeTransport::new();
        assert!(!transport.is_connected());
        assert!(transport.send(Channel::Reliable, vec![1, 2], 0.0).is_err());

        transport.set_connected(true);
        assert!(transport.is_connected());
        transport
            .send(Channel::Reliable, vec![10, 20, 30], 0.1)
            .expect("send while connected");
        transport
            .send(Channel::UnreliableOrdered, vec![42], 0.2)
            .expect("send unreliable");

        let out = transport.drain_outbox();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0], vec![Channel::Reliable as u8, 10, 20, 30]);
        assert_eq!(out[1], vec![Channel::UnreliableOrdered as u8, 42]);

        transport.push_wire_frame(&[Channel::Reliable as u8, 99, 100]);
        transport.push_wire_frame(&[255, 1]); // invalid channel ignored
        transport.push_wire_frame(&[Channel::Reliable as u8]); // empty payload ignored
        let recv = transport.poll_recv(0.3);
        assert_eq!(recv, vec![(Channel::Reliable, vec![99, 100])]);
        assert_eq!(transport.stats().packets_sent, 2);
        assert_eq!(transport.stats().packets_recv, 1);
    }

    #[test]
    fn world_simulation_loads_kv3_rooms_runs_coopedit_console_and_hud() {
        let mut sim = WorldSimulation::new();
        assert_eq!(sim.map_name, "sandbox");
        assert!(sim.pending_wmap_upload);

        for room in ["sandbox", "surf", "systems-garden", "hall"] {
            sim.load_room(room).expect("embedded room loads");
            assert_eq!(sim.map_name, room);
        }

        let spawn_out = sim.spawn_entity("pool_table");
        assert!(spawn_out.contains("spawned"));

        let c_out = sim.exec_console("sv_cheats 1; noclip 1; r_ssao 0");
        assert!(!c_out.is_empty());
        assert!(sim.noclip);
        assert!(!sim.ssao.enabled);

        sim.set_sauce_preset("modern");
        assert_eq!(sim.sauce_label, "modern");
        assert_eq!(sim.sauce.sky_mode, SkyMode::DuskGradient);

        // Coopedit face pull + undo/redo via ListenServerSession
        assert!(sim.toggle_coopedit());
        let first_id = sim.wmap.brushes[0].id;
        let orig_max_z = sim.wmap.brushes[0].maxs.z;
        sim.selected_brush_id = Some(first_id);
        sim.hovered_brush_id = Some(first_id);
        sim.hovered_face = Some(5);
        sim.coopedit_face_pull(1.0).expect("face pull succeeds");
        assert!(sim.wmap.brush(first_id).unwrap().maxs.z > orig_max_z);
        sim.coopedit_undo().expect("undo succeeds");
        assert!((sim.wmap.brush(first_id).unwrap().maxs.z - orig_max_z).abs() < 1e-3);

        sim.step_tick(1.0 / 60.0, 1.0, 0.0, false, false, false, false);
        let hud: serde_json::Value = serde_json::from_str(&sim.hud_json()).expect("valid hud json");
        assert_eq!(hud["map"], "hall");
        assert_eq!(hud["noclip"], true);
        assert_eq!(hud["coopedit"], true);
        assert_eq!(hud["ssao"], false);
        assert_eq!(hud["sauce"], "modern");
        assert!(hud["net"].is_object());

        sim.connect_net("web_tester")
            .expect("connect queues handshake");
        let frames = sim.drain_net_frames();
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0][0], Channel::Reliable as u8);
    }

    #[test]
    fn world_simulation_guards_non_finite_inputs() {
        let mut sim = WorldSimulation::new();
        let yaw_before = sim.camera.yaw;
        let pitch_before = sim.camera.pitch;
        sim.look(f32::NAN, f32::INFINITY);
        sim.look(f32::INFINITY, f32::NEG_INFINITY);
        assert!(sim.camera.yaw.is_finite());
        assert!(sim.camera.pitch.is_finite());
        assert_eq!(sim.camera.yaw, yaw_before);
        assert_eq!(sim.camera.pitch, pitch_before);

        sim.exec_console("sv_cheats 1; noclip 1");
        assert!(sim.noclip);
        sim.step_tick(
            1.0 / 60.0,
            f32::NAN,
            f32::INFINITY,
            false,
            false,
            false,
            false,
        );
        sim.step_tick(f32::NAN, 1.0, 0.0, false, false, false, false);
        assert!(sim.camera.eye.x.is_finite());
        assert!(sim.camera.eye.y.is_finite());
        assert!(sim.camera.eye.z.is_finite());
        assert!(sim.player.origin.x.is_finite());
        assert!(sim.player.origin.y.is_finite());
        assert!(sim.player.origin.z.is_finite());

        let hud: serde_json::Value = serde_json::from_str(&sim.hud_json()).expect("valid hud json");
        assert!(hud["speed"].is_number());
        assert!(hud["peak_speed"].is_number());
    }
}
