//! Browser WebGPU entry point for `wv-core`, `wv-render`, and `wv-net`.
//!
//! Exports:
//! - `WebViewport`: legacy `worldview` scene viewer (kept intact).
//! - `WorldWasmViewport`: unified `.bsp`30 + Valve 220 `.map` + `hecs` ECS + `schmovement` +
//!   `Rgba16Float` HDR/bloom + Footbag + `~` console + `BrowserBridgeTransport` WS netplay.
//!
//! Pure simulation and `BrowserBridgeTransport` live outside `#[cfg(target_arch = "wasm32")]` so
//! `cargo test -p wv-wasm` verifies them natively on the host.

use std::collections::{HashMap, HashSet, VecDeque};
use wv_core::bsp30::{Bsp30World, BspRenderData, RgbaImage};
use wv_core::collision::{CollisionWorld, MapBrushCollision};
use wv_core::console::{Console, ConsoleAction};
use wv_core::ecs::{
    EcsWorld, EntityKind, FootbagBall, FootbagState, NetReplicated, Transform, Velocity,
};
use wv_core::entities::footbag::{
    AimPreviewData, FootbagCombatState, FootbagController, JuggleOutcome, KickOutcome,
    compute_aim_preview,
};
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_core::valve_map::{MapWorldConfig, ParsedValveMap, decode_png_rgba, populate_ecs_from_bsp};
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_net::client::{ClientConnectionState, NetClient};
use wv_net::protocol::{Channel, FootAction};
use wv_net::transport::{ClientTransport, TransportStats};
use wv_render::bsp::{
    ColorMode, FirstPersonCamera, RenderResolution, RenderSauce, SkyMode, TexelFilter,
};
use wv_render::entities::{EntityMeshData, PlayerSnapshot, RenderSceneSnapshot};
use wv_render::hdr::HdrConfig;
use wv_render::sky::{HorizonStyle, SkyParams};

pub const LOCAL_PEER_ID: u32 = 1;
pub const EYE_HEIGHT_OFFSET: f32 = 28.0;
pub const CROUCH_EYE_HEIGHT_OFFSET: f32 = 16.0;
pub const WORLD_BSP_UNITS_PER_METRE: f32 = 60.0;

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

fn normalize_tex_key(name: &str) -> String {
    let trimmed = name.trim().replace('\\', "/").to_ascii_lowercase();
    let no_prefix = trimmed.strip_prefix("textures/").unwrap_or(&trimmed);
    no_prefix
        .strip_suffix(".png")
        .unwrap_or(no_prefix)
        .to_string()
}

pub struct WorldSimulation {
    pub collision: CollisionWorld,
    pub ecs: EcsWorld,
    pub player: GoldSrcMovementState,
    pub camera: FirstPersonCamera,
    pub footbag_ctrl: FootbagController,
    pub footbag_combat: FootbagCombatState,
    pub console: Console,
    pub sauce: RenderSauce,
    pub sauce_label: String,
    pub hdr: HdrConfig,
    pub map_config: MapWorldConfig,
    pub horizon_style: HorizonStyle,
    pub units_per_metre: f32,
    pub map_name: String,
    pub spawn_origin: Vec3,
    pub spawn_yaw: f32,
    pub time_secs: f32,
    pub peak_speed: f32,
    pub noclip: bool,
    pub surf_mode: bool,
    pub can_catch_world_bag: bool,
    pub aim_preview: Option<AimPreviewData>,
    pub textures: HashMap<String, RgbaImage>,
    pub net: Option<(NetClient, BrowserBridgeTransport)>,
    pub pending_render_upload: Option<BspRenderData>,
    pub pending_map_request: Option<String>,
    prev_action_primary: bool,
    prev_action_parry: bool,
}

impl Default for WorldSimulation {
    fn default() -> Self {
        Self::new()
    }
}

impl WorldSimulation {
    pub fn new() -> Self {
        let collision = CollisionWorld::Map(MapBrushCollision::default());
        let ecs = EcsWorld::new_with_scale(UNITS_PER_METRE);
        let spawn = Vec3::new(0.0, 0.0, 36.0);
        let camera = FirstPersonCamera::new(spawn + Vec3::new(0.0, 0.0, EYE_HEIGHT_OFFSET), 0.0);
        let mut sim = Self {
            collision,
            ecs,
            player: GoldSrcMovementState::new(spawn),
            camera,
            footbag_ctrl: FootbagController::default(),
            footbag_combat: FootbagCombatState::default(),
            console: Console::new(),
            sauce: RenderSauce::default(),
            sauce_label: "90s".to_string(),
            hdr: HdrConfig::default(),
            map_config: MapWorldConfig::default(),
            horizon_style: HorizonStyle::None,
            units_per_metre: UNITS_PER_METRE,
            map_name: "empty".to_string(),
            spawn_origin: spawn,
            spawn_yaw: 0.0,
            time_secs: 0.0,
            peak_speed: 0.0,
            noclip: false,
            surf_mode: true,
            can_catch_world_bag: false,
            aim_preview: None,
            textures: HashMap::new(),
            net: None,
            pending_render_upload: None,
            pending_map_request: None,
            prev_action_primary: false,
            prev_action_parry: false,
        };
        sim.sync_cvars_from_state();
        sim
    }

    pub fn register_png_texture(&mut self, name: &str, bytes: &[u8]) -> Result<(), String> {
        let key = normalize_tex_key(name);
        let img = decode_png_rgba(&key, bytes)?;
        self.textures.insert(key, img);
        Ok(())
    }

    pub fn load_bsp(&mut self, bytes: &[u8], units_per_metre: f32) -> Result<(), String> {
        let world = Bsp30World::parse(bytes)?;
        let upm = if units_per_metre.is_finite() && units_per_metre > 0.0 {
            units_per_metre
        } else {
            WORLD_BSP_UNITS_PER_METRE
        };
        let mut ecs = EcsWorld::new_with_scale(upm);
        populate_ecs_from_bsp(&world, &mut ecs, upm);

        let spawn = world.render.spawn_origin;
        let yaw = world.render.spawn_yaw;
        self.units_per_metre = upm;
        self.spawn_origin = spawn;
        self.spawn_yaw = yaw;
        self.map_config = MapWorldConfig::default();
        self.horizon_style = HorizonStyle::None;
        self.collision = CollisionWorld::Bsp(world.collision);
        self.ecs = ecs;
        self.pending_render_upload = Some(world.render);
        self.map_name = "bsp".to_string();
        self.ensure_footbag_present();
        self.respawn();
        self.console
            .log("map", format!("loaded BSP30 ({upm:.0} u/m)"));
        Ok(())
    }

    pub fn load_valve_map(&mut self, source: &str, units_per_metre: f32) -> Result<(), String> {
        let parsed = ParsedValveMap::parse(source)?;
        let needed: HashSet<String> = parsed
            .visible_faces
            .iter()
            .filter(|f| !f.is_skybox)
            .map(|f| normalize_tex_key(&f.texture))
            .collect();
        let supplied: Vec<RgbaImage> = needed
            .iter()
            .filter_map(|k| self.textures.get(k).cloned())
            .collect();
        let render = parsed.to_bsp_render_data(supplied);
        let upm = if units_per_metre.is_finite() && units_per_metre > 0.0 {
            units_per_metre
        } else {
            UNITS_PER_METRE
        };
        let mut ecs = EcsWorld::new_with_scale(upm);
        parsed.populate_ecs(&mut ecs, upm);
        let horizon_style = parsed
            .sky_camera
            .as_ref()
            .map(|sc| HorizonStyle::from_name(&sc.camera.horizon_style))
            .unwrap_or(HorizonStyle::None);
        let spawn = parsed.spawn_origin;
        let yaw = parsed.spawn_yaw;
        let cfg = parsed.config.clone();
        let name = if cfg.display_name.is_empty() {
            "valve_map".to_string()
        } else {
            cfg.display_name.clone()
        };
        self.units_per_metre = upm;
        self.spawn_origin = spawn;
        self.spawn_yaw = yaw;
        self.map_config = cfg;
        self.horizon_style = horizon_style;
        self.collision = parsed.into_collision_world();
        self.ecs = ecs;
        self.pending_render_upload = Some(render);
        self.map_name = name.clone();
        self.ensure_footbag_present();
        self.respawn();
        self.console.log(
            "map",
            format!("loaded Valve 220 .map `{name}` ({upm:.0} u/m)"),
        );
        Ok(())
    }

    fn ensure_footbag_present(&mut self) {
        let has_bag = self
            .ecs
            .world
            .query::<&FootbagBall>()
            .iter()
            .next()
            .is_some();
        if !has_bag {
            let upm = self.units_per_metre;
            let yaw = self.spawn_yaw;
            let pos = self.spawn_origin
                + Vec3::new(yaw.cos() * 1.9 * upm, yaw.sin() * 1.9 * upm, 0.85 * upm);
            self.ecs.spawn_by_kind(EntityKind::Footbag, pos, yaw);
        }
    }

    pub fn respawn(&mut self) {
        self.player = GoldSrcMovementState::new(self.spawn_origin);
        self.camera = FirstPersonCamera::new(
            self.spawn_origin + Vec3::new(0.0, 0.0, EYE_HEIGHT_OFFSET),
            self.spawn_yaw,
        );
        self.camera.pitch = -0.04;
        self.peak_speed = 0.0;
        self.footbag_ctrl = FootbagController::default();
        self.aim_preview = None;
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
            "footbag" | "3" => {
                self.sauce = RenderSauce {
                    texel_filter: TexelFilter::Linear,
                    resolution: RenderResolution::Native,
                    color_mode: ColorMode::TrueColor,
                    dark_floor: false,
                    sky_mode: SkyMode::FootbagStylized,
                    overbright_glow: true,
                    liquid_swell: false,
                };
                self.sauce_label = "footbag".to_string();
            }
            _ => {
                self.sauce = RenderSauce::default();
                self.sauce_label = "90s".to_string();
            }
        }
        self.sync_cvars_from_state();
    }

    pub fn sync_cvars_from_state(&mut self) {
        let texel = match self.sauce.texel_filter {
            TexelFilter::Nearest => "nearest",
            TexelFilter::Linear => "linear",
        };
        let res = match self.sauce.resolution {
            RenderResolution::Native => "native",
            RenderResolution::Retro640x360 => "640x360",
            RenderResolution::Retro320x200 => "320x200",
        };
        let color = match self.sauce.color_mode {
            ColorMode::TrueColor => "true_color",
            ColorMode::Rgb565Bayer => "rgb565_bayer",
            ColorMode::QuakeBandsBayer => "quake_bands_bayer",
        };
        let sky = match self.sauce.sky_mode {
            SkyMode::TremorNight => "tremor_night",
            SkyMode::DuskGradient => "dusk_gradient",
            SkyMode::FootbagStylized => "footbag_stylized",
        };
        let _ = self.console.set_cvar("r_sauce_texel", texel, true);
        let _ = self.console.set_cvar("r_sauce_res", res, true);
        let _ = self.console.set_cvar("r_sauce_color", color, true);
        let _ = self.console.set_cvar(
            "r_sauce_dark_floor",
            if self.sauce.dark_floor { "1" } else { "0" },
            true,
        );
        let _ = self.console.set_cvar("r_sauce_sky", sky, true);
        let _ = self.console.set_cvar(
            "r_sauce_overbright",
            if self.sauce.overbright_glow { "1" } else { "0" },
            true,
        );
        let _ = self.console.set_cvar(
            "r_sauce_liquid",
            if self.sauce.liquid_swell { "1" } else { "0" },
            true,
        );
        let _ = self.console.set_cvar(
            "r_bloom",
            if self.hdr.bloom_enabled { "1" } else { "0" },
            true,
        );
        let _ = self.console.set_cvar(
            "r_hdr_headroom",
            &format!("{:.2}", self.hdr.hdr_headroom),
            true,
        );
        let _ = self
            .console
            .set_cvar("noclip", if self.noclip { "1" } else { "0" }, true);
        let _ = self.console.set_cvar(
            "sv_airaccelerate",
            if self.surf_mode { "100" } else { "10" },
            true,
        );
    }

    pub fn sync_state_from_cvars(&mut self) {
        if let Some(v) = self.console.get_str("r_sauce_texel") {
            self.sauce.texel_filter = if v == "linear" {
                TexelFilter::Linear
            } else {
                TexelFilter::Nearest
            };
        }
        if let Some(v) = self.console.get_str("r_sauce_res") {
            self.sauce.resolution = match v {
                "640x360" => RenderResolution::Retro640x360,
                "320x200" => RenderResolution::Retro320x200,
                _ => RenderResolution::Native,
            };
        }
        if let Some(v) = self.console.get_str("r_sauce_color") {
            self.sauce.color_mode = match v {
                "true_color" => ColorMode::TrueColor,
                "rgb565_bayer" => ColorMode::Rgb565Bayer,
                _ => ColorMode::QuakeBandsBayer,
            };
        }
        if let Some(b) = self.console.get_bool("r_sauce_dark_floor") {
            self.sauce.dark_floor = b;
        }
        if let Some(v) = self.console.get_str("r_sauce_sky") {
            self.sauce.sky_mode = match v {
                "dusk_gradient" => SkyMode::DuskGradient,
                "footbag_stylized" => SkyMode::FootbagStylized,
                _ => SkyMode::TremorNight,
            };
        }
        if let Some(b) = self.console.get_bool("r_sauce_overbright") {
            self.sauce.overbright_glow = b;
        }
        if let Some(b) = self.console.get_bool("r_sauce_liquid") {
            self.sauce.liquid_swell = b;
        }
        if let Some(b) = self.console.get_bool("r_bloom") {
            self.hdr.bloom_enabled = b;
        }
        if let Some(h) = self.console.get_f32("r_hdr_headroom") {
            self.hdr.hdr_headroom = h.clamp(1.0, 16.0);
        }
        if let Some(b) = self.console.get_bool("noclip") {
            self.noclip = b;
        }
    }

    pub fn spawn_entity(&mut self, kind: &str) -> String {
        let pos = self.camera.eye + self.camera.forward().scale(2.2 * self.units_per_metre);
        match self.ecs.spawn_by_name(kind, pos, self.camera.yaw) {
            Ok(_) => {
                let msg = format!("spawned `{kind}`");
                self.console.log("spawn", msg.clone());
                msg
            }
            Err(err) => {
                self.console.log_error("spawn", err.clone());
                err
            }
        }
    }

    pub fn exec_console(&mut self, cmd: &str) -> String {
        let before_len = self.console.lines().len();
        let actions = self.console.submit(cmd);
        self.sync_state_from_cvars();
        for action in actions {
            match action {
                ConsoleAction::Spawn { kind, pos } => {
                    if let Some(p) = pos {
                        match self.ecs.spawn_by_name(&kind, p, self.camera.yaw) {
                            Ok(_) => self.console.log("spawn", format!("spawned `{kind}`")),
                            Err(err) => self.console.log_error("spawn", err),
                        }
                    } else {
                        self.spawn_entity(&kind);
                    }
                }
                ConsoleAction::Map(name) => {
                    self.pending_map_request = Some(name.clone());
                    self.console
                        .log("map", format!("queued map switch `{name}`"));
                }
                ConsoleAction::Respawn => self.respawn(),
                _ => {}
            }
        }
        let lines = self.console.lines();
        let skip = before_len.saturating_sub(1);
        lines
            .iter()
            .skip(skip)
            .map(|l| format!("[{}] {}", l.channel, l.text))
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn take_pending_map_request(&mut self) -> Option<String> {
        self.pending_map_request.take()
    }

    pub fn look(&mut self, dx: f32, dy: f32) {
        self.camera.look(dx, dy, 0.0028);
    }

    pub fn movement_config(&self) -> GoldSrcMovementConfig {
        let mut cfg = GoldSrcMovementConfig::default();
        if let Some(v) = self.console.get_f32("sv_airaccelerate") {
            cfg.air_accelerate = v;
        }
        if let Some(v) = self.console.get_f32("sv_accelerate") {
            cfg.accelerate = v;
        }
        if let Some(v) = self.console.get_f32("sv_maxspeed") {
            cfg.max_speed = v;
        }
        if let Some(v) = self.console.get_f32("sv_gravity") {
            cfg.gravity = v;
        }
        cfg
    }

    fn try_catch_nearest_bag(&mut self) -> bool {
        if self.footbag_ctrl.holding_bag_net_id.is_some() {
            return false;
        }
        let upm = self.units_per_metre;
        let mut found = None;
        for (_, (net, tf, vel, ball)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            if self.footbag_ctrl.can_catch_bag(
                self.player.origin,
                self.camera.yaw,
                ball,
                tf.position,
                vel.linear,
                LOCAL_PEER_ID,
                upm,
            ) {
                found = Some(net.net_id);
                break;
            }
        }
        let Some(target_id) = found else {
            return false;
        };
        for (_, (net, ball)) in self
            .ecs
            .world
            .query_mut::<(&NetReplicated, &mut FootbagBall)>()
        {
            if net.net_id == target_id {
                self.footbag_ctrl.catch_bag(target_id, ball, LOCAL_PEER_ID);
                return true;
            }
        }
        false
    }

    fn release_kick(&mut self) {
        let Some(held_id) = self.footbag_ctrl.holding_bag_net_id else {
            return;
        };
        let upm = self.units_per_metre;
        let origin = self.camera.eye - Vec3::new(0.0, 0.0, 8.0);
        let aim_dir = self.camera.forward();
        let carrier_vel = self.player.velocity;
        let kicked_pos = origin + aim_dir.scale(0.9 * upm);
        let mut kicked = false;
        for (_, (net, tf, vel, ball)) in self.ecs.world.query_mut::<(
            &NetReplicated,
            &mut Transform,
            &mut Velocity,
            &mut FootbagBall,
        )>() {
            if net.net_id == held_id {
                if let Some(outcome) =
                    self.footbag_ctrl
                        .release_kick(ball, origin, aim_dir, carrier_vel, upm)
                {
                    kicked = true;
                    match outcome {
                        KickOutcome::Projectile { velocity, .. } => {
                            tf.position = kicked_pos;
                            vel.linear = velocity;
                        }
                        KickOutcome::Hitscan { .. } => {
                            tf.position = kicked_pos;
                            vel.linear = aim_dir.scale(48.0 * upm);
                        }
                    }
                }
                break;
            }
        }
        self.aim_preview = None;
        if kicked && let Some((client, transport)) = &mut self.net {
            let _ = client.send_action(
                transport,
                FootAction::ShootRelease,
                aim_dir,
                self.time_secs as f64,
            );
        }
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
        let dt = dt.clamp(0.0, 0.05);
        if !dt.is_finite() || dt <= 0.0 {
            return;
        }
        let fwd = if fwd.is_finite() {
            fwd.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let strafe = if strafe.is_finite() {
            strafe.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        self.time_secs += dt;
        let now_s = self.time_secs as f64;

        let primary_edge = action_primary && !self.prev_action_primary;
        let parry_pressed = action_parry && !self.prev_action_parry;
        let parry_released = !action_parry && self.prev_action_parry;
        self.prev_action_primary = action_primary;
        self.prev_action_parry = action_parry;

        if parry_pressed {
            if self.footbag_ctrl.holding_bag_net_id.is_some() {
                self.footbag_ctrl.begin_aim();
            } else {
                self.footbag_ctrl.trigger_parry();
                self.try_catch_nearest_bag();
                if let Some((client, transport)) = &mut self.net {
                    let _ = client.send_action(
                        transport,
                        FootAction::Parry,
                        self.camera.forward(),
                        now_s,
                    );
                }
            }
        } else if parry_released && self.footbag_ctrl.aiming {
            self.release_kick();
        }

        if primary_edge {
            if let Some(held_id) = self.footbag_ctrl.holding_bag_net_id {
                if self.footbag_ctrl.aiming {
                    self.release_kick();
                } else {
                    for (_, (net, ball)) in self
                        .ecs
                        .world
                        .query_mut::<(&NetReplicated, &mut FootbagBall)>()
                    {
                        if net.net_id == held_id {
                            let _ = self.footbag_ctrl.trigger_juggle(ball);
                            break;
                        }
                    }
                    if let Some((client, transport)) = &mut self.net {
                        let _ = client.send_action(
                            transport,
                            FootAction::Juggle,
                            self.camera.forward(),
                            now_s,
                        );
                    }
                }
            } else {
                self.footbag_ctrl.trigger_parry();
                self.try_catch_nearest_bag();
                if let Some((client, transport)) = &mut self.net {
                    let _ = client.send_action(
                        transport,
                        FootAction::Parry,
                        self.camera.forward(),
                        now_s,
                    );
                }
            }
        }

        if self.noclip {
            let speed = 520.0 * dt;
            let fwd_v = self.camera.forward();
            let right_v = self.camera.right();
            let up = if jump { 1.0 } else { 0.0 } - if crouch { 1.0 } else { 0.0 };
            self.player.origin = self.player.origin
                + fwd_v.scale(fwd * speed)
                + right_v.scale(strafe * speed)
                + Vec3::UP.scale(up * speed);
            self.player.velocity = Vec3::ZERO;
        } else {
            let cfg = self.movement_config();
            let input = GoldSrcMovementInput {
                forward: fwd,
                side: strafe,
                yaw: self.camera.yaw,
                jump,
                speed_scale: if crouch { 0.55 } else { 1.0 },
            };
            self.player = step_goldsrc_player(
                |a, b| self.collision.trace_player(a, b),
                self.player,
                input,
                dt,
                &cfg,
            );
            if let Some((client, transport)) = &mut self.net {
                let _ = client.step_input_tick(
                    transport,
                    input,
                    self.camera.pitch,
                    &self.collision,
                    now_s,
                );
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

        let upm = self.units_per_metre;
        let held_id = self.footbag_ctrl.holding_bag_net_id;
        let mut fumbled = false;
        let mut held_follow_pos = None;
        if let Some(hid) = held_id {
            for (_, (net, ball)) in self
                .ecs
                .world
                .query_mut::<(&NetReplicated, &mut FootbagBall)>()
            {
                if net.net_id == hid {
                    if let Some(JuggleOutcome::Fumbled) = self.footbag_ctrl.step(dt, Some(ball)) {
                        fumbled = true;
                    } else {
                        held_follow_pos = Some(self.footbag_ctrl.held_bag_position(
                            self.player.origin,
                            self.camera.yaw,
                            upm,
                        ));
                    }
                    break;
                }
            }
        } else {
            self.footbag_ctrl.step(dt, None);
        }

        if let Some(hid) = held_id {
            for (_, (net, tf, vel)) in self
                .ecs
                .world
                .query_mut::<(&NetReplicated, &mut Transform, &mut Velocity)>()
            {
                if net.net_id == hid {
                    if fumbled {
                        vel.linear = self.player.velocity;
                    } else if let Some(bpos) = held_follow_pos {
                        tf.position = bpos;
                        vel.linear = Vec3::ZERO;
                    }
                    break;
                }
            }
        }

        self.ecs.step_entities(dt, &self.collision);

        self.can_catch_world_bag = false;
        for (_, (tf, vel, ball)) in self
            .ecs
            .world
            .query::<(&Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            if ball.state != FootbagState::World {
                continue;
            }
            if self.footbag_ctrl.can_catch_bag(
                self.player.origin,
                self.camera.yaw,
                ball,
                tf.position,
                vel.linear,
                LOCAL_PEER_ID,
                upm,
            ) {
                self.can_catch_world_bag = true;
                break;
            }
        }
        if self.footbag_ctrl.parry_active() && self.can_catch_world_bag {
            self.try_catch_nearest_bag();
        }

        if self.footbag_ctrl.aiming && self.footbag_ctrl.holding_bag_net_id.is_some() {
            let origin = self.camera.eye - Vec3::new(0.0, 0.0, 8.0);
            let combo = self.held_bag_combo();
            self.aim_preview = Some(compute_aim_preview(
                origin,
                self.camera.forward(),
                self.player.velocity,
                combo,
                &self.collision,
                &[],
                upm,
            ));
        } else {
            self.aim_preview = None;
        }

        if let Some((client, transport)) = &mut self.net {
            client.poll(transport, &self.collision, now_s, dt);
        }
    }

    pub fn held_bag_combo(&self) -> u16 {
        let Some(held_id) = self.footbag_ctrl.holding_bag_net_id else {
            return 0;
        };
        for (_, (net, ball)) in self
            .ecs
            .world
            .query::<(&NetReplicated, &FootbagBall)>()
            .iter()
        {
            if net.net_id == held_id {
                return ball.combo;
            }
        }
        0
    }

    pub fn connect_net(&mut self, player_name: &str) -> Result<(), String> {
        let mut transport = BrowserBridgeTransport::new();
        transport.set_connected(true);
        let mut client = NetClient::new(self.movement_config(), self.units_per_metre);
        client.connect_handshake(&mut transport, player_name, self.time_secs as f64)?;
        self.net = Some((client, transport));
        self.console.log(
            "net",
            format!("WS netplay handshake queued as `{player_name}`"),
        );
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

    pub fn sky_params(&self) -> SkyParams {
        SkyParams {
            mode: self.sauce.sky_mode,
            sky_time: self.map_config.sky_time,
            sky_clouds: self.map_config.sky_clouds,
            sky_aurora: self.map_config.sky_aurora,
            sky_stars: self.map_config.sky_stars,
            sun_azimuth_deg: self.map_config.sun_yaw + 42.0,
            time_secs: self.time_secs,
        }
    }

    pub fn build_entity_mesh(&self) -> EntityMeshData {
        let mut snap = RenderSceneSnapshot::from_ecs(&self.ecs);
        if let Some(ref aim) = self.aim_preview {
            snap.aim_previews.push(aim.clone());
        }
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

    pub fn hud_json(&self) -> String {
        let net_json = if let Some((ref client, ref transport)) = self.net {
            let state_str = match &client.state {
                ClientConnectionState::Disconnected => "disconnected",
                ClientConnectionState::Connecting => "connecting",
                ClientConnectionState::Connected => "connected",
                ClientConnectionState::Rejected(_) => "rejected",
            };
            serde_json::json!({
                "enabled": true,
                "connected": transport.is_connected(),
                "state": state_str,
                "peer_id": client.local_peer_id,
                "rtt_ms": client.stats.rtt_avg_ms,
                "jitter_ms": client.stats.jitter_ms,
                "loss_pct": client.stats.loss_pct,
                "hiccup_pct": client.probe.metrics("local").hiccup_pct,
                "remote_players": client.remote_players.len(),
            })
        } else {
            serde_json::json!({
                "enabled": false,
                "connected": false,
                "state": "offline",
                "peer_id": null,
                "rtt_ms": 0.0,
                "jitter_ms": 0.0,
                "loss_pct": 0.0,
                "hiccup_pct": 0.0,
                "remote_players": 0,
            })
        };

        let console_tail: Vec<serde_json::Value> = self
            .console
            .lines()
            .iter()
            .rev()
            .take(8)
            .collect::<Vec<_>>()
            .into_iter()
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
            "surf_mode": self.surf_mode,
            "sauce": self.sauce_label,
            "pos": [self.player.origin.x, self.player.origin.y, self.player.origin.z],
            "footbag": {
                "holding": self.footbag_ctrl.holding_bag_net_id.is_some(),
                "combo": self.held_bag_combo(),
                "aiming": self.footbag_ctrl.aiming,
                "aim_hold_time": self.footbag_ctrl.aim_hold_time,
                "parry_active": self.footbag_ctrl.parry_active(),
                "can_catch": self.can_catch_world_bag,
                "jug_progress": self.footbag_ctrl.jug_progress,
            },
            "net": net_json,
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
    use wv_render::bsp::{BspRenderer, RenderResolution};
    use wv_render::entities::EntityRenderer;
    use wv_render::hdr::{HDR_FORMAT, HdrTarget, HdrTonemapper};
    use wv_render::sky::{HorizonRenderer, SkyRenderer};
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
        bsp_renderer: BspRenderer,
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
            let bsp_renderer = BspRenderer::new(&device, HDR_FORMAT);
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
                bsp_renderer,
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

        pub fn register_png_texture(&mut self, name: &str, bytes: &[u8]) -> Result<(), JsValue> {
            self.sim
                .register_png_texture(name, bytes)
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn load_bsp(&mut self, bytes: &[u8], units_per_metre: f32) -> Result<(), JsValue> {
            self.sim
                .load_bsp(bytes, units_per_metre)
                .map_err(|e| JsValue::from_str(&e))
        }

        pub fn load_valve_map(
            &mut self,
            source: &str,
            units_per_metre: f32,
        ) -> Result<(), JsValue> {
            self.sim
                .load_valve_map(source, units_per_metre)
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
            if let Some(render_data) = self.sim.pending_render_upload.take() {
                self.bsp_renderer
                    .upload_bsp(&self.device, &self.queue, &render_data);
            }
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

            self.bsp_renderer.render_into_slot_with_depth(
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

    const MINIMAL_VALVE_MAP: &str = r#"
{
"classname" "worldspawn"
"mapversion" "220"
"display_name" "Test Yard"
"sky_time" "0.25"
{
( -256 -256 -16 ) ( 256 -256 -16 ) ( 256 256 -16 ) dev/dev_dark_1 [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1
( -256 256 0 ) ( 256 256 0 ) ( 256 -256 0 ) dev/dev_dark_1 [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1
( -256 -256 -16 ) ( -256 256 -16 ) ( -256 256 0 ) dev/dev_dark_1 [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1
( 256 256 -16 ) ( 256 -256 -16 ) ( 256 -256 0 ) dev/dev_dark_1 [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1
( -256 256 -16 ) ( 256 256 -16 ) ( 256 256 0 ) dev/dev_dark_1 [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1
( 256 -256 -16 ) ( -256 -256 -16 ) ( -256 -256 0 ) dev/dev_dark_1 [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1
}
}
{
"classname" "info_player_start"
"origin" "0 0 8"
"angle" "90"
}
"#;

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
    fn world_simulation_loads_valve_map_and_bsp_and_runs_console_and_hud() {
        let mut sim = WorldSimulation::new();
        sim.load_valve_map(MINIMAL_VALVE_MAP, UNITS_PER_METRE)
            .expect("minimal map parses");
        assert_eq!(sim.map_name, "Test Yard");
        assert!(sim.pending_render_upload.is_some());

        let spawn_out = sim.spawn_entity("footbag");
        assert!(spawn_out.contains("spawned"));

        let c_out = sim.exec_console("sv_cheats 1; noclip 1");
        assert!(!c_out.is_empty());
        assert!(sim.noclip);

        sim.set_sauce_preset("footbag");
        assert_eq!(sim.sauce_label, "footbag");
        assert_eq!(sim.sauce.sky_mode, SkyMode::FootbagStylized);

        sim.step_tick(1.0 / 60.0, 1.0, 0.0, false, false, false, false);
        let hud: serde_json::Value = serde_json::from_str(&sim.hud_json()).expect("valid hud json");
        assert_eq!(hud["map"], "Test Yard");
        assert_eq!(hud["noclip"], true);
        assert_eq!(hud["sauce"], "footbag");
        assert!(hud["footbag"].is_object());
        assert!(hud["net"].is_object());

        // Also verify real BSP30 loading from apps/world/content/hall.bsp
        let hall_bytes = include_bytes!("../../../apps/world/content/hall.bsp");
        sim.load_bsp(hall_bytes, WORLD_BSP_UNITS_PER_METRE)
            .expect("hall.bsp loads");
        assert!(sim.pending_render_upload.is_some());
        sim.connect_net("web_tester")
            .expect("connect queues handshake");
        let frames = sim.drain_net_frames();
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0][0], Channel::Reliable as u8);
    }

    #[test]
    fn world_simulation_guards_non_finite_inputs() {
        fn assert_hud_finite(sim: &WorldSimulation) {
            let hud: serde_json::Value =
                serde_json::from_str(&sim.hud_json()).expect("valid hud json");
            assert!(
                hud["units_per_metre"].is_number(),
                "upm must be number: {hud}"
            );
            assert!(hud["speed"].is_number(), "speed must be number: {hud}");
            assert!(
                hud["peak_speed"].is_number(),
                "peak_speed must be number: {hud}"
            );
            let pos = hud["pos"].as_array().expect("pos array");
            assert_eq!(pos.len(), 3);
            for coord in pos {
                assert!(coord.is_number(), "pos coord must be number: {hud}");
            }
            assert!(hud["footbag"]["aim_hold_time"].is_number());
            assert!(hud["footbag"]["jug_progress"].is_number());
            assert!(hud["net"]["rtt_ms"].is_number());
            assert!(hud["net"]["jitter_ms"].is_number());
            assert!(hud["net"]["loss_pct"].is_number());
            assert!(hud["net"]["hiccup_pct"].is_number());
        }

        let mut sim = WorldSimulation::new();
        let hall_bytes = include_bytes!("../../../apps/world/content/hall.bsp");
        sim.load_bsp(hall_bytes, f32::INFINITY)
            .expect("hall.bsp loads with fallback upm");
        assert!((sim.units_per_metre - WORLD_BSP_UNITS_PER_METRE).abs() < 1e-6);
        assert_hud_finite(&sim);

        sim.load_valve_map(MINIMAL_VALVE_MAP, f32::INFINITY)
            .expect("valve map loads with fallback upm");
        assert!((sim.units_per_metre - UNITS_PER_METRE).abs() < 1e-6);
        assert_hud_finite(&sim);

        sim.load_valve_map(MINIMAL_VALVE_MAP, f32::NAN)
            .expect("valve map loads with NaN upm fallback");
        assert!((sim.units_per_metre - UNITS_PER_METRE).abs() < 1e-6);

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
        assert_hud_finite(&sim);
    }
}
