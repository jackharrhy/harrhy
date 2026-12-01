//! Unified application state for `world-native` and `footbag-native`:
//! profile defaults, ECS + schmovement + Footbag simulation, Console/CVars,
//! Demo Recorder/Player, NetClient session, and F5 Worldview Editor.

use crate::assets::{LoadedLevel, MapId, load_map_level};
use crate::mac_mouse;
use crate::net_bridge::{
    ActiveNetSession, ServerBrowserSnapshot, spawn_server_browser_refresh,
};
use rune::TextEdit;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use wv_core::console::{Completion, Console, ConsoleAction};
use wv_core::demo::{
    BagFrame, CameraKeyframe, DemoFrame, DemoPlayer, DemoRecorder, DemoRecording, FreeCamRig,
    PlayerFrame, SplineCamera,
};
use wv_core::ecs::{EntityKind, FootbagBall, FootbagState, NetReplicated, Transform, Velocity};
use wv_core::entities::footbag::{
    AimPreviewData, FOOTBAG_RADIUS_M, FootbagCombatState, FootbagController, JuggleOutcome,
    KickOutcome, compute_aim_preview,
};
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_core::{BuildingSolid, Mat4, Scene, Vec3};
use wv_render::OrbitCamera;
use wv_render::bsp::{
    ColorMode, FirstPersonCamera, RenderResolution, RenderSauce, SkyMode, TexelFilter,
};
use wv_render::hdr::HdrConfig;

pub const LOCAL_PEER_ID: u32 = 1;
/// GoldSrc standing eye offset above the 72-unit Hull 1 center (64 - 36 = 28 units).
pub const EYE_HEIGHT_OFFSET: f32 = 28.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppProfile {
    World,
    Footbag,
}

impl AppProfile {
    pub fn title(self) -> &'static str {
        match self {
            Self::World => "World",
            Self::Footbag => "Footbag",
        }
    }

    pub fn default_map(self) -> MapId {
        match self {
            Self::World => MapId::Hall,
            Self::Footbag => MapId::AlleyYard,
        }
    }

    pub fn default_sauce(self) -> RenderSauce {
        match self {
            Self::World => RenderSauce {
                texel_filter: TexelFilter::Nearest,
                resolution: RenderResolution::Native,
                color_mode: ColorMode::QuakeBandsBayer,
                dark_floor: true,
                sky_mode: SkyMode::TremorNight,
                overbright_glow: true,
                liquid_swell: true,
            },
            Self::Footbag => RenderSauce {
                texel_filter: TexelFilter::Linear,
                resolution: RenderResolution::Native,
                color_mode: ColorMode::TrueColor,
                dark_floor: false,
                sky_mode: SkyMode::FootbagStylized,
                overbright_glow: true,
                liquid_swell: false,
            },
        }
    }

    pub fn default_hdr(self) -> HdrConfig {
        HdrConfig {
            bloom_enabled: true,
            ..HdrConfig::default()
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct LaunchOptions {
    pub map: Option<String>,
    pub connect: Option<String>,
    pub demo: Option<String>,
    pub size: Option<[f32; 2]>,
}

impl LaunchOptions {
    pub fn from_env() -> Self {
        Self::from_args(std::env::args().skip(1))
    }

    pub fn from_args(iter: impl IntoIterator<Item = String>) -> Self {
        let mut out = Self::default();
        let mut it = iter.into_iter();
        while let Some(arg) = it.next() {
            match arg.as_str() {
                "--map" => out.map = it.next(),
                "--connect" => out.connect = it.next(),
                "--demo" => out.demo = it.next(),
                "--size" => {
                    if let Some(raw) = it.next()
                        && let Some((w, h)) = raw.split_once('x')
                        && let (Ok(w), Ok(h)) = (w.parse::<f32>(), h.parse::<f32>())
                        && w > 0.0
                        && h > 0.0
                    {
                        out.size = Some([w, h]);
                    }
                }
                _ => {}
            }
        }
        out
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PauseTab {
    Play,
    Physics,
    Render,
    Servers,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DemoCamMode {
    Pov,
    Free,
    Spline,
}

impl DemoCamMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::Pov => "pov",
            Self::Free => "free",
            Self::Spline => "spline",
        }
    }

    pub fn next(self) -> Self {
        match self {
            Self::Pov => Self::Free,
            Self::Free => Self::Spline,
            Self::Spline => Self::Pov,
        }
    }
}

pub struct WorldviewEditorState {
    pub scene: Scene,
    pub scene_rev: u64,
    pub camera: OrbitCamera,
    pub selected: Option<u32>,
    pub show_terrain: bool,
    pub show_buildings: bool,
    pub drag_last: [f32; 2],
    pub drag_moved: bool,
    pub status: String,
    pub export_dir: PathBuf,
}

impl Default for WorldviewEditorState {
    fn default() -> Self {
        Self {
            scene: Scene::qeii_starter_slice(),
            scene_rev: 1,
            camera: OrbitCamera::default(),
            selected: Some(1),
            show_terrain: true,
            show_buildings: true,
            drag_last: [0.0, 0.0],
            drag_moved: false,
            status: "Drag orbit · right-drag pan · scroll zoom · click pick · F5 playtest".into(),
            export_dir: std::env::temp_dir().join("worldview-native-qeii"),
        }
    }
}

impl WorldviewEditorState {
    pub fn selected_building(&self) -> Option<&BuildingSolid> {
        let id = self.selected?;
        self.scene.buildings.iter().find(|b| b.id == id)
    }

    pub fn adjust_selected_height(&mut self, delta: f32) {
        if !delta.is_finite() {
            return;
        }
        let Some(id) = self.selected else { return };
        if let Some(b) = self.scene.buildings.iter_mut().find(|b| b.id == id) {
            if !b.height.is_finite() {
                return;
            }
            b.height = (b.height + delta).clamp(2.0, 80.0);
            self.scene_rev += 1;
            self.status = format!("{} height -> {:.1} m", b.name, b.height);
        }
    }

    pub fn pick_at(&mut self, local_x: f32, local_y: f32, rect: [f32; 4]) {
        let w = rect[2].max(1.0);
        let h = rect[3].max(1.0);
        let u = (local_x / w).clamp(0.0, 1.0);
        let v = (local_y / h).clamp(0.0, 1.0);
        let ray = self.camera.screen_ray(u, v, w / h);
        let next = self.scene.pick_building(ray).map(|hit| hit.building_id);
        if next != self.selected {
            self.selected = next;
            self.scene_rev += 1;
        }
        self.status = match self.selected_building() {
            Some(b) => format!("Picked #{} {} ({:.1} m)", b.id, b.name, b.height),
            None => "Cleared selection".into(),
        };
    }

    pub fn export_maps(&mut self) {
        match write_two_file_maps(&self.scene, &self.export_dir) {
            Ok((shell_path, scene_created)) => {
                let note = if scene_created {
                    "created scene.map + shell.map"
                } else {
                    "updated shell.map (scene.map untouched)"
                };
                self.status = format!(
                    "{note} in {}",
                    shell_path.parent().unwrap_or(&self.export_dir).display()
                );
            }
            Err(err) => {
                self.status = format!("Export failed: {err}");
            }
        }
    }
}

pub fn write_two_file_maps(scene: &Scene, dir: &std::path::Path) -> std::io::Result<(PathBuf, bool)> {
    std::fs::create_dir_all(dir)?;
    let shell_path = dir.join("shell.map");
    let scene_path = dir.join("scene.map");
    std::fs::write(&shell_path, scene.emit_shell_map())?;
    let mut created_scene = false;
    if !scene_path.exists() {
        std::fs::write(&scene_path, Scene::emit_scene_map("shell.map"))?;
        created_scene = true;
    }
    Ok((shell_path, created_scene))
}

pub fn compare_presets(current: RenderSauce) -> [(&'static str, RenderSauce); 4] {
    [
        (
            "Clean Modern · Linear 24-bit",
            RenderSauce {
                texel_filter: TexelFilter::Linear,
                resolution: RenderResolution::Native,
                color_mode: ColorMode::TrueColor,
                dark_floor: false,
                sky_mode: SkyMode::DuskGradient,
                overbright_glow: false,
                liquid_swell: false,
            },
        ),
        ("Your Sauce · Live", current),
        (
            "90s Software · 640x360 Quake",
            RenderSauce {
                texel_filter: TexelFilter::Nearest,
                resolution: RenderResolution::Retro640x360,
                color_mode: ColorMode::QuakeBandsBayer,
                dark_floor: true,
                sky_mode: SkyMode::TremorNight,
                overbright_glow: true,
                liquid_swell: true,
            },
        ),
        (
            "DOS 1996 · 320x200 RGB565",
            RenderSauce {
                texel_filter: TexelFilter::Nearest,
                resolution: RenderResolution::Retro320x200,
                color_mode: ColorMode::Rgb565Bayer,
                dark_floor: true,
                sky_mode: SkyMode::TremorNight,
                overbright_glow: true,
                liquid_swell: true,
            },
        ),
    ]
}

pub struct WvAppState {
    pub profile: AppProfile,
    pub level: LoadedLevel,
    pub world_rev: u64,
    pub player: GoldSrcMovementState,
    pub camera: FirstPersonCamera,
    pub footbag_ctrl: FootbagController,
    pub footbag_combat: FootbagCombatState,
    pub can_catch_world_bag: bool,
    pub nearest_world_bag_pos: Option<Vec3>,
    pub aim_preview: Option<AimPreviewData>,
    pub hitmarker_ttl: f32,
    pub hitmarker_kill: bool,
    pub juggle_hit_pop: f32,
    pub surf_mode: bool,
    pub noclip: bool,
    pub paused: bool,
    pub pause_tab: PauseTab,
    pub mouse_locked: bool,
    pub compare_quad: bool,
    pub editor_active: bool,
    pub editor: WorldviewEditorState,
    pub sauce: RenderSauce,
    pub hdr: HdrConfig,
    pub edr_supported: bool,
    pub edr_max_headroom: f32,
    pub sky_time_override: Option<f32>,
    pub sky_clouds_override: Option<f32>,
    pub console: Console,
    pub console_open: bool,
    pub console_input: TextEdit,
    pub console_history_idx: Option<usize>,
    pub console_completion_idx: usize,
    pub console_tab_active: bool,
    pub console_draft: String,
    pub demo_recorder: DemoRecorder,
    pub demo_player: Option<DemoPlayer>,
    pub demo_cam_mode: DemoCamMode,
    pub demo_pov_idx: usize,
    pub demo_freecam: FreeCamRig,
    pub demo_spline: SplineCamera,
    pub demo_free_mouse: bool,
    pub demo_status: String,
    pub pending_demo_name: Option<String>,
    pub saved_demos: HashMap<String, DemoRecording>,
    pub net: Option<ActiveNetSession>,
    pub server_browser: Arc<Mutex<ServerBrowserSnapshot>>,
    pub ui_handle: Option<rune::AppHandle<WvAppState>>,
    pub cfg_base_dir: Option<PathBuf>,
    pub connect_addr_input: TextEdit,
    pub viewport_rect: [f32; 4],
    pub keys: HashSet<String>,
    pub last_time: Option<f64>,
    pub time_secs: f32,
    pub drag_last: [f32; 2],
    pub peak_speed: f32,
    pub copied_flash: bool,
    pub should_quit: bool,
    pub mouse_sensitivity: f32,
}

impl WvAppState {
    pub fn new(profile: AppProfile, launch: LaunchOptions) -> Self {
        let mut unknown_map: Option<String> = None;
        let initial_map = match launch.map.as_deref() {
            Some(raw) => match MapId::from_name(raw) {
                Some(m) => m,
                None => {
                    unknown_map = Some(raw.to_string());
                    profile.default_map()
                }
            },
            None => profile.default_map(),
        };

        let mut level = load_map_level(initial_map).expect("embedded map should load");
        if profile == AppProfile::Footbag || initial_map.is_footbag_map() {
            ensure_footbag_present(&mut level);
        }

        let spawn = level.spawn_origin;
        let yaw = level.spawn_yaw;
        let mut camera = FirstPersonCamera::new(
            Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET),
            yaw,
        );
        camera.pitch = -0.04;

        let sauce = profile.default_sauce();
        let hdr = profile.default_hdr();
        let mut console = Console::new();
        console.log(
            "sys",
            format!(
                "{} initialized · map={} ({:.0} u/m)",
                profile.title(),
                initial_map.slug(),
                level.units_per_metre
            ),
        );
        if let Some(bad_map) = unknown_map {
            console.log_error(
                "map",
                format!(
                    "unknown --map `{bad_map}`; falling back to `{}`",
                    initial_map.slug()
                ),
            );
        }

        let browser = Arc::new(Mutex::new(ServerBrowserSnapshot {
            endpoint: "127.0.0.1:7770".into(),
            ..Default::default()
        }));

        let mut state = Self {
            profile,
            level,
            world_rev: 1,
            player: GoldSrcMovementState::new(spawn),
            camera,
            footbag_ctrl: FootbagController::default(),
            footbag_combat: FootbagCombatState::default(),
            can_catch_world_bag: false,
            nearest_world_bag_pos: None,
            aim_preview: None,
            hitmarker_ttl: 0.0,
            hitmarker_kill: false,
            juggle_hit_pop: 0.0,
            surf_mode: true,
            noclip: false,
            paused: false,
            pause_tab: PauseTab::Play,
            mouse_locked: false,
            compare_quad: false,
            editor_active: false,
            editor: WorldviewEditorState::default(),
            sauce,
            hdr,
            edr_supported: false,
            edr_max_headroom: 1.0,
            sky_time_override: None,
            sky_clouds_override: None,
            console,
            console_open: false,
            console_input: TextEdit::new(""),
            console_history_idx: None,
            console_completion_idx: 0,
            console_tab_active: false,
            console_draft: String::new(),
            demo_recorder: DemoRecorder::new(),
            demo_player: None,
            demo_cam_mode: DemoCamMode::Pov,
            demo_pov_idx: 0,
            demo_freecam: FreeCamRig::default(),
            demo_spline: SplineCamera::default(),
            demo_free_mouse: false,
            demo_status: String::new(),
            pending_demo_name: None,
            saved_demos: HashMap::new(),
            net: None,
            server_browser: browser,
            ui_handle: None,
            cfg_base_dir: None,
            connect_addr_input: TextEdit::new("127.0.0.1:7777"),
            viewport_rect: match launch.size {
                Some([w, h]) => [0.0, 0.0, w, h],
                None => [0.0, 0.0, 1280.0, 800.0],
            },
            keys: HashSet::new(),
            last_time: None,
            time_secs: 0.0,
            drag_last: [0.0, 0.0],
            peak_speed: 0.0,
            copied_flash: false,
            should_quit: false,
            mouse_sensitivity: 0.0028,
        };
        state.sync_cvars_from_state();

        if let Some(addr) = launch.connect {
            state.connect_to(&addr);
        }
        if let Some(demo_name) = launch.demo {
            state.play_demo_by_name(&demo_name);
        }
        state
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
        let sky_time = self
            .sky_time_override
            .unwrap_or(self.level.map_config.sky_time);
        let sky_clouds = self
            .sky_clouds_override
            .unwrap_or(self.level.map_config.sky_clouds);
        let _ = self
            .console
            .set_cvar("sky_time", &format!("{sky_time:.3}"), true);
        let _ = self
            .console
            .set_cvar("sky_clouds", &format!("{sky_clouds:.3}"), true);
    }

    pub fn set_surf_mode(&mut self, surf: bool) {
        self.surf_mode = surf;
        let _ = self.console.set_cvar(
            "sv_airaccelerate",
            if surf { "100" } else { "10" },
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
        if let Some(nc) = self.console.get_bool("noclip") {
            self.noclip = nc;
        }
        if let Some(aa) = self.console.get_f32("sv_airaccelerate") {
            self.surf_mode = aa > 25.0;
        }
        if let Some(fov) = self.console.get_f32("cl_fov") {
            self.camera.fov_y_rad = fov.clamp(60.0, 120.0).to_radians();
        }
        if let Some(sens) = self.console.get_f32("cl_sens") {
            self.mouse_sensitivity = (sens * 0.035).clamp(0.0003, 0.05);
        }
        if let Some(st) = self.console.get_f32("sky_time") {
            let clamped = st.clamp(0.0, 1.0);
            if self.sky_time_override.is_some()
                || (clamped - self.level.map_config.sky_time).abs() > 1e-3
            {
                self.sky_time_override = Some(clamped);
            }
        }
        if let Some(sc) = self.console.get_f32("sky_clouds") {
            let clamped = sc.clamp(0.0, 1.0);
            if self.sky_clouds_override.is_some()
                || (clamped - self.level.map_config.sky_clouds).abs() > 1e-3
            {
                self.sky_clouds_override = Some(clamped);
            }
        }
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

    pub fn set_paused(&mut self, paused: bool) {
        self.paused = paused;
        self.copied_flash = false;
        if paused {
            self.keys.clear();
            self.unlock_mouse();
        } else if !self.console_open && !self.editor_active && self.demo_player.is_none() {
            self.lock_mouse();
        }
    }

    pub fn set_console_open(&mut self, open: bool) {
        self.console_open = open;
        if open {
            self.keys.clear();
            self.unlock_mouse();
            self.console_input.focused = true;
            self.console_completion_idx = 0;
            self.console_tab_active = false;
        } else {
            self.console_input.focused = false;
            self.console_tab_active = false;
            if !self.paused && !self.editor_active && self.demo_player.is_none() {
                self.lock_mouse();
            }
        }
    }

    pub fn toggle_editor(&mut self) {
        if self.profile != AppProfile::World {
            return;
        }
        self.editor_active = !self.editor_active;
        self.keys.clear();
        if self.editor_active {
            self.paused = false;
            self.unlock_mouse();
            self.console.log("sys", "Worldview F5 editor enabled");
        } else {
            self.console.log("sys", "Returned to World engine playtest");
            if !self.paused && !self.console_open {
                self.lock_mouse();
            }
        }
    }

    pub fn lock_mouse(&mut self) {
        if !self.mouse_locked {
            mac_mouse::set_locked(true);
            self.mouse_locked = true;
        }
    }

    pub fn unlock_mouse(&mut self) {
        if self.mouse_locked {
            mac_mouse::set_locked(false);
            self.mouse_locked = false;
        }
    }

    pub fn switch_map(&mut self, map_id: MapId) {
        if self.level.map_id == map_id {
            return;
        }
        match load_map_level(map_id) {
            Ok(mut loaded) => {
                if self.profile == AppProfile::Footbag || map_id.is_footbag_map() {
                    ensure_footbag_present(&mut loaded);
                }
                self.world_rev += 1;
                let spawn = loaded.spawn_origin;
                let yaw = loaded.spawn_yaw;
                self.level = loaded;
                self.player = GoldSrcMovementState::new(spawn);
                self.camera.eye = Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET);
                self.camera.yaw = yaw;
                self.camera.pitch = -0.04;
                self.footbag_ctrl = FootbagController::default();
                self.footbag_combat = FootbagCombatState::default();
                self.aim_preview = None;
                self.peak_speed = 0.0;
                self.sky_time_override = None;
                self.sky_clouds_override = None;
                if self.profile == AppProfile::World && map_id.is_footbag_map() {
                    self.sauce.sky_mode = SkyMode::FootbagStylized;
                } else if self.profile == AppProfile::World && map_id.is_bsp() {
                    self.sauce.sky_mode = SkyMode::TremorNight;
                }
                self.sync_cvars_from_state();
                self.console.log("map", format!("loaded {}", map_id.slug()));
            }
            Err(err) => {
                self.console.log_error("map", format!("failed to load {}: {err}", map_id.slug()));
            }
        }
    }

    pub fn respawn(&mut self) {
        let spawn = self.level.spawn_origin;
        let yaw = self.level.spawn_yaw;
        self.player = GoldSrcMovementState::new(spawn);
        self.camera.eye = Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET);
        self.camera.yaw = yaw;
        self.camera.pitch = -0.04;
        self.peak_speed = 0.0;
        self.footbag_ctrl = FootbagController::default();
        self.aim_preview = None;
        // Release any held bags back to world
        for (_, (tf, vel, ball)) in self
            .level
            .ecs
            .world
            .query_mut::<(&mut Transform, &mut Velocity, &mut FootbagBall)>()
        {
            if ball.owner_peer_id == Some(LOCAL_PEER_ID) {
                ball.state = FootbagState::World;
                ball.owner_peer_id = None;
                ball.combo = 0;
                ball.sleeping = false;
                tf.position = spawn
                    + Vec3::new(yaw.cos() * 64.0, yaw.sin() * 64.0, 24.0);
                vel.linear = Vec3::ZERO;
            }
        }
    }

    pub fn spawn_entity_in_front(&mut self, kind_name: &str, pos: Option<Vec3>) {
        let target_pos = pos.unwrap_or_else(|| {
            let fwd = self.camera.forward();
            self.player.origin
                + Vec3::new(fwd.x, fwd.y, 0.0)
                    .normalize()
                    .scale(2.5 * self.level.units_per_metre)
                + Vec3::new(0.0, 0.0, 16.0)
        });
        match self
            .level
            .ecs
            .spawn_by_name(kind_name, target_pos, self.camera.yaw)
        {
            Ok(_) => {
                self.console
                    .log("spawn", format!("spawned `{kind_name}` at ({:.0}, {:.0}, {:.0})", target_pos.x, target_pos.y, target_pos.z));
            }
            Err(err) => {
                self.console.log_error("spawn", err);
            }
        }
    }

    pub fn refresh_server_browser(&mut self, wake_cb: Option<Box<dyn FnOnce() + Send>>) {
        let endpoint = self
            .server_browser
            .lock()
            .map(|g| g.endpoint.clone())
            .unwrap_or_else(|_| "127.0.0.1:7770".into());
        let cb = wake_cb.or_else(|| {
            self.ui_handle.as_ref().map(|h| {
                let h = h.clone();
                Box::new(move || {
                    h.update(|_, _| {});
                }) as Box<dyn FnOnce() + Send>
            })
        });
        spawn_server_browser_refresh(Arc::clone(&self.server_browser), endpoint, cb);
    }

    pub fn connect_to(&mut self, addr: &str) {
        let now_s = self.time_secs as f64;
        let cfg = self.movement_config();
        match ActiveNetSession::connect(addr, cfg, self.level.units_per_metre, now_s) {
            Ok(session) => {
                self.net = Some(session);
                self.console.log("net", format!("connecting to {addr}..."));
            }
            Err(err) => {
                self.console.log_error("net", format!("connect failed: {err}"));
            }
        }
    }

    pub fn disconnect_net(&mut self) {
        if self.net.take().is_some() {
            self.console.log("net", "disconnected from server");
        }
    }

    pub fn play_demo_by_name(&mut self, name: &str) {
        if let Some(rec) = self.saved_demos.get(name).cloned() {
            self.start_demo_playback(rec, name);
            return;
        }
        let path = PathBuf::from(name);
        if path.exists()
            && let Ok(bytes) = std::fs::read(&path)
            && let Ok(rec) = DemoRecording::decode(&bytes)
        {
            self.start_demo_playback(rec, name);
            return;
        }
        self.console
            .log_error("demo", format!("demo `{name}` not found"));
    }

    pub fn start_demo_playback(&mut self, rec: DemoRecording, label: &str) {
        if let Some(m) = MapId::from_name(&rec.header.map_name) {
            self.switch_map(m);
        }
        self.demo_player = Some(DemoPlayer::new(rec));
        self.demo_cam_mode = DemoCamMode::Pov;
        self.demo_pov_idx = 0;
        self.demo_free_mouse = false;
        self.demo_status = format!("playing `{label}`");
        self.unlock_mouse();
        self.console.log("demo", format!("playing `{label}`"));
    }

    pub fn close_demo_playback(&mut self) {
        self.demo_player = None;
        self.demo_status.clear();
        self.demo_free_mouse = false;
        self.demo_spline.keyframes.clear();
        self.console.log("demo", "closed demo playback");
    }

    pub fn submit_console_input(&mut self) {
        let line = self.console_input.text.clone();
        self.console_input.replace_text("");
        self.console_history_idx = None;
        self.console_completion_idx = 0;
        self.console_tab_active = false;
        self.console_draft.clear();
        self.execute_console_line(&line);
    }

    pub fn execute_console_line(&mut self, line: &str) {
        let actions = self.console.submit(line);
        self.sync_state_from_cvars();
        self.apply_console_actions(actions);
    }

    fn apply_console_actions(&mut self, actions: Vec<ConsoleAction>) {
        for action in actions {
            match action {
                ConsoleAction::Map(name) => {
                    if let Some(m) = MapId::from_name(&name) {
                        self.switch_map(m);
                    } else {
                        self.console
                            .log_error("map", format!("unknown map `{name}`"));
                    }
                }
                ConsoleAction::Spawn { kind, pos } => {
                    self.spawn_entity_in_front(&kind, pos);
                }
                ConsoleAction::Record(name) => {
                    let clean_name = name.trim().to_string();
                    self.pending_demo_name = if clean_name.is_empty() {
                        None
                    } else {
                        Some(clean_name)
                    };
                    self.demo_recorder
                        .start(self.level.map_id.slug(), "0.1.0", 60.0);
                    let label = self.pending_demo_name.as_deref().unwrap_or("demo");
                    self.demo_status = format!("recording `{label}`");
                    self.console
                        .log("demo", format!("recording `{label}` at 60 Hz"));
                }
                ConsoleAction::StopDemo => {
                    if let Some(rec) = self.demo_recorder.stop() {
                        let name = self
                            .pending_demo_name
                            .take()
                            .filter(|n| !n.is_empty())
                            .unwrap_or_else(|| format!("demo_{}", self.saved_demos.len() + 1));
                        let frames = rec.frames.len();
                        let dur = rec.duration();
                        self.saved_demos.insert(name.clone(), rec);
                        if !self.console.available_demos.contains(&name) {
                            self.console.available_demos.push(name.clone());
                        }
                        self.demo_status = format!("saved `{name}`");
                        self.console.log(
                            "demo",
                            format!("saved `{name}` ({frames} frames, {dur:.1}s)"),
                        );
                    } else {
                        self.pending_demo_name = None;
                        self.console.log("demo", "no active recording");
                    }
                }
                ConsoleAction::PlayDemo(name) => {
                    self.play_demo_by_name(&name);
                }
                ConsoleAction::Connect(addr) => {
                    self.connect_to(&addr);
                }
                ConsoleAction::Disconnect => {
                    self.disconnect_net();
                }
                ConsoleAction::Respawn => {
                    self.respawn();
                }
                ConsoleAction::Quit => {
                    self.should_quit = true;
                }
                ConsoleAction::Exec(path) => {
                    let base = self.cfg_base_dir.clone();
                    match read_safe_cfg(base.as_deref(), &path) {
                        Ok(body) => {
                            match self.console.exec_script(&path, &body, &|child| {
                                read_safe_cfg(base.as_deref(), child).ok()
                            }) {
                                Ok(script_actions) => {
                                    self.sync_state_from_cvars();
                                    self.apply_console_actions(script_actions);
                                }
                                Err(_) => {
                                    // `exec_script` already logged the error on `cfg`.
                                }
                            }
                        }
                        Err(err) => {
                            self.console.log_error("cfg", err);
                        }
                    }
                }
                ConsoleAction::Rcon(cmd) => {
                    let now_s = self.time_secs as f64;
                    if let Some(net) = &mut self.net {
                        let _ = net.send_console_cmd(&format!("rcon {cmd}"), now_s);
                    }
                }
                ConsoleAction::Custom { .. } => {}
            }
        }
    }

    pub fn console_completions(&self) -> Vec<Completion> {
        self.console.complete(&self.console_input.text)
    }

    pub fn console_ghost_suffix(&self) -> Option<String> {
        if self.console_tab_active {
            let list = self.console_completions();
            if let Some(comp) = list.get(self.console_completion_idx) {
                let typed = self.console_input.text.trim_start();
                if comp.text.len() > typed.len()
                    && comp.text.is_char_boundary(typed.len())
                    && comp.text[..typed.len()].eq_ignore_ascii_case(typed)
                {
                    return Some(comp.text[typed.len()..].to_string());
                }
            }
        }
        self.console.inline_ghost(&self.console_input.text)
    }

    pub fn console_cycle_completion(&mut self, reverse: bool) {
        let list = self.console_completions();
        if list.is_empty() {
            self.console_tab_active = false;
            return;
        }
        if !self.console_tab_active {
            self.console_tab_active = true;
            self.console_completion_idx = if reverse { list.len() - 1 } else { 0 };
        } else if reverse {
            self.console_completion_idx = if self.console_completion_idx == 0 {
                list.len() - 1
            } else {
                self.console_completion_idx - 1
            };
        } else {
            self.console_completion_idx = (self.console_completion_idx + 1) % list.len();
        }
        if let Some(item) = list.get(self.console_completion_idx) {
            self.console_input.replace_text(&item.text);
        }
    }

    pub fn console_accept_ghost(&mut self) -> bool {
        if let Some(ghost) = self.console_ghost_suffix() {
            let next = format!("{}{}", self.console_input.text, ghost);
            self.console_input.replace_text(&next);
            self.console_tab_active = false;
            true
        } else {
            false
        }
    }

    pub fn console_history_step(&mut self, up: bool) {
        let hist = self.console.history();
        if hist.is_empty() {
            return;
        }
        match self.console_history_idx {
            None => {
                if up {
                    self.console_draft = self.console_input.text.clone();
                    let idx = hist.len() - 1;
                    self.console_history_idx = Some(idx);
                    self.console_input.replace_text(&hist[idx]);
                }
            }
            Some(idx) => {
                if up {
                    let next = idx.saturating_sub(1);
                    self.console_history_idx = Some(next);
                    self.console_input.replace_text(&hist[next]);
                } else if idx + 1 < hist.len() {
                    let next = idx + 1;
                    self.console_history_idx = Some(next);
                    self.console_input.replace_text(&hist[next]);
                } else {
                    self.console_history_idx = None;
                    let draft = self.console_draft.clone();
                    self.console_input.replace_text(&draft);
                }
            }
        }
        self.console_tab_active = false;
    }

    pub fn trigger_primary_action(&mut self) {
        if self.paused || self.console_open || self.editor_active || self.demo_player.is_some() {
            return;
        }
        let upm = self.level.units_per_metre;
        let now_s = self.time_secs as f64;

        if let Some(held_id) = self.footbag_ctrl.holding_bag_net_id {
            if self.footbag_ctrl.aiming {
                // Release kick
                let origin = self.camera.eye - Vec3::new(0.0, 0.0, 8.0);
                let aim_dir = self.camera.forward();
                let carrier_vel = self.player.velocity;
                let kicked_pos = origin + aim_dir.scale(0.9 * upm);
                let mut kicked = false;

                for (_, (net, tf, vel, ball)) in self
                    .level
                    .ecs
                    .world
                    .query_mut::<(&NetReplicated, &mut Transform, &mut Velocity, &mut FootbagBall)>()
                {
                    if net.net_id == held_id {
                        if let Some(outcome) = self.footbag_ctrl.release_kick(
                            ball,
                            origin,
                            aim_dir,
                            carrier_vel,
                            upm,
                        ) {
                            kicked = true;
                            match outcome {
                                KickOutcome::Projectile { velocity, .. } => {
                                    tf.position = kicked_pos;
                                    vel.linear = velocity;
                                }
                                KickOutcome::Hitscan { .. } => {
                                    tf.position = kicked_pos;
                                    vel.linear = aim_dir.scale(48.0 * upm);
                                    self.hitmarker_ttl = 0.25;
                                    self.hitmarker_kill = true;
                                }
                            }
                        }
                        break;
                    }
                }
                self.aim_preview = None;
                if kicked && let Some(net) = &mut self.net {
                    let _ = net.send_action(
                        wv_net::protocol::FootAction::ShootRelease,
                        aim_dir,
                        now_s,
                    );
                }
                return;
            }

            // Juggle the held bag
            for (_, (net, ball)) in self
                .level
                .ecs
                .world
                .query_mut::<(&NetReplicated, &mut FootbagBall)>()
            {
                if net.net_id == held_id {
                    let outcome = self.footbag_ctrl.trigger_juggle(ball);
                    match outcome {
                        JuggleOutcome::Perfect => {
                            self.juggle_hit_pop = 1.0;
                            self.hitmarker_ttl = 0.14;
                            self.hitmarker_kill = false;
                        }
                        JuggleOutcome::Imperfect => {
                            self.juggle_hit_pop = 0.6;
                        }
                        JuggleOutcome::Fumbled => {
                            self.juggle_hit_pop = 0.0;
                        }
                    }
                    break;
                }
            }
            if let Some(net) = &mut self.net {
                let _ = net.send_action(
                    wv_net::protocol::FootAction::Juggle,
                    self.camera.forward(),
                    now_s,
                );
            }
        } else {
            // Not holding: trigger parry and immediately try catch
            self.footbag_ctrl.trigger_parry();
            self.try_catch_nearest_bag();
            if let Some(net) = &mut self.net {
                let _ = net.send_action(
                    wv_net::protocol::FootAction::Parry,
                    self.camera.forward(),
                    now_s,
                );
            }
        }
    }

    pub fn set_aiming(&mut self, aiming: bool) {
        if aiming {
            if self.footbag_ctrl.holding_bag_net_id.is_some() {
                self.footbag_ctrl.begin_aim();
            }
        } else if self.footbag_ctrl.aiming {
            self.trigger_primary_action();
        }
    }

    fn try_catch_nearest_bag(&mut self) -> bool {
        if self.footbag_ctrl.holding_bag_net_id.is_some() {
            return false;
        }
        let upm = self.level.units_per_metre;
        let mut found: Option<u32> = None;
        for (_, (net, tf, vel, ball)) in self
            .level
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
            .level
            .ecs
            .world
            .query_mut::<(&NetReplicated, &mut FootbagBall)>()
        {
            if net.net_id == target_id {
                self.footbag_ctrl
                    .catch_bag(target_id, ball, LOCAL_PEER_ID);
                return true;
            }
        }
        false
    }

    pub fn held_bag_combo(&self) -> u16 {
        let Some(held_id) = self.footbag_ctrl.holding_bag_net_id else {
            return 0;
        };
        for (_, (net, ball)) in self
            .level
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

    pub fn held_bag_position(&self) -> Option<Vec3> {
        let held_id = self.footbag_ctrl.holding_bag_net_id?;
        for (_, (net, tf)) in self
            .level
            .ecs
            .world
            .query::<(&NetReplicated, &Transform)>()
            .iter()
        {
            if net.net_id == held_id {
                return Some(tf.position);
            }
        }
        None
    }

    pub fn step(&mut self, now_secs: f64) -> bool {
        let raw_dt = match self.last_time {
            Some(prev) => ((now_secs - prev) as f32).clamp(0.0, 0.05),
            None => 0.0,
        };
        let timescale = self
            .console
            .get_f32("sv_timescale")
            .unwrap_or(1.0)
            .clamp(0.1, 3.0);
        let dt = raw_dt * timescale;
        self.last_time = Some(now_secs);
        self.time_secs = now_secs as f32;
        let prev_hitmarker = self.hitmarker_ttl;
        let prev_juggle_pop = self.juggle_hit_pop;
        self.hitmarker_ttl = (self.hitmarker_ttl - dt).max(0.0);
        self.juggle_hit_pop = (self.juggle_hit_pop - dt * 5.0).max(0.0);

        if dt <= 0.0 {
            return false;
        }

        // Demo playback path
        if let Some(player) = self.demo_player.as_mut() {
            let was_paused = player.paused;
            let sampled = player.step(dt);
            if let Some(frame) = sampled {
                // Apply camera mode
                match self.demo_cam_mode {
                    DemoCamMode::Pov => {
                        if !frame.players.is_empty() {
                            let idx = self.demo_pov_idx % frame.players.len();
                            let p = frame.players[idx];
                            self.camera.eye =
                                Vec3::new(p.pos.x, p.pos.y, p.pos.z + EYE_HEIGHT_OFFSET);
                            self.camera.yaw = p.yaw;
                            self.camera.pitch = p.pitch;
                        }
                    }
                    DemoCamMode::Free => {
                        let fwd = (i32::from(self.keys.contains("w"))
                            - i32::from(self.keys.contains("s")))
                            as f32;
                        let side = (i32::from(self.keys.contains("d"))
                            - i32::from(self.keys.contains("a")))
                            as f32;
                        let up = (i32::from(self.keys.contains("space"))
                            - i32::from(self.keys.contains("c")))
                            as f32;
                        let look = if self.demo_free_mouse && self.mouse_locked {
                            let (dx, dy) = mac_mouse::drain_delta();
                            (dx * 0.0028, dy * 0.0028)
                        } else {
                            (0.0, 0.0)
                        };
                        self.demo_freecam.step(
                            dt,
                            Vec3::new(fwd, side, up),
                            look,
                            0.0,
                            self.keys.contains("shift"),
                            self.keys.contains("ctrl"),
                        );
                        self.camera.eye = self.demo_freecam.pos;
                        self.camera.yaw = self.demo_freecam.yaw;
                        self.camera.pitch = self.demo_freecam.pitch;
                        self.camera.fov_y_rad = self.demo_freecam.fov_deg.to_radians();
                    }
                    DemoCamMode::Spline => {
                        if let Some(kf) = self.demo_spline.evaluate(frame.time) {
                            self.camera.eye = kf.pos;
                            self.camera.yaw = kf.yaw;
                            self.camera.pitch = kf.pitch;
                            self.camera.fov_y_rad = kf.fov_deg.to_radians();
                        }
                    }
                }
                sync_demo_frame_into_ecs(&mut self.level.ecs, &frame);
            }
            return !was_paused
                || (self.demo_cam_mode == DemoCamMode::Free && !self.keys.is_empty());
        }

        if self.paused || self.console_open || self.editor_active {
            return false;
        }

        let mut changed = (self.hitmarker_ttl - prev_hitmarker).abs() > 1e-6
            || (self.juggle_hit_pop - prev_juggle_pop).abs() > 1e-6
            || !self.keys.is_empty()
            || self.footbag_ctrl.holding_bag_net_id.is_some()
            || self.footbag_ctrl.parry_active()
            || self.net.is_some()
            || self.demo_recorder.is_recording();

        let prev_origin = self.player.origin;
        let prev_speed = self.player.horizontal_speed();
        let prev_catchable = self.can_catch_world_bag;

        // Raw macOS mouse delta when cursor-locked (true 360 deg FPS air-strafing)
        if self.mouse_locked {
            let (dx, dy) = mac_mouse::drain_delta();
            if dx != 0.0 || dy != 0.0 {
                self.camera.look(dx, dy, self.mouse_sensitivity);
                changed = true;
            }
        }

        // Keyboard look support (arrow keys)
        let look_speed = 2.1 * dt;
        if self.keys.contains("left") {
            self.camera.yaw += look_speed;
        }
        if self.keys.contains("right") {
            self.camera.yaw -= look_speed;
        }
        if self.keys.contains("up") {
            self.camera.pitch = (self.camera.pitch + look_speed * 0.8).clamp(-1.52, 1.52);
        }
        if self.keys.contains("down") {
            self.camera.pitch = (self.camera.pitch - look_speed * 0.8).clamp(-1.52, 1.52);
        }

        let forward =
            (i32::from(self.keys.contains("w")) - i32::from(self.keys.contains("s"))) as f32;
        let side = (i32::from(self.keys.contains("d")) - i32::from(self.keys.contains("a"))) as f32;
        let jump = self.keys.contains("space");

        if self.noclip {
            let speed = 520.0 * dt;
            let fwd = self.camera.forward();
            let right = self.camera.right();
            let up = if jump { 1.0 } else { 0.0 }
                - if self.keys.contains("c") { 1.0 } else { 0.0 };
            self.player.origin = self.player.origin
                + fwd.scale(forward * speed)
                + right.scale(side * speed)
                + Vec3::UP.scale(up * speed);
            self.player.velocity = Vec3::ZERO;
        } else {
            let cfg = self.movement_config();
            let input = GoldSrcMovementInput {
                forward,
                side,
                yaw: self.camera.yaw,
                jump,
                speed_scale: 1.0,
            };
            self.player = step_goldsrc_player(
                |a, b| self.level.collision.trace_player(a, b),
                self.player,
                input,
                dt,
                &cfg,
            );
            if let Some(net) = &mut self.net {
                let _ = net.step_input_tick(
                    input,
                    self.camera.pitch,
                    &self.level.collision,
                    now_secs,
                );
            }
        }

        self.camera.eye = Vec3::new(
            self.player.origin.x,
            self.player.origin.y,
            self.player.origin.z + EYE_HEIGHT_OFFSET,
        );
        self.peak_speed = self.peak_speed.max(self.player.horizontal_speed());

        // Step local FootbagController & held bag follow
        let upm = self.level.units_per_metre;
        let held_id = self.footbag_ctrl.holding_bag_net_id;
        let mut fumbled = false;
        let mut held_follow_pos = None;
        if let Some(hid) = held_id {
            for (_, (net, ball)) in self
                .level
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
                .level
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

        // Step ECS world balls, pool tables, chess boards
        self.level.ecs.step_entities(dt, &self.level.collision);

        // Update catchability & nearest world bag for HUD indicators
        self.can_catch_world_bag = false;
        self.nearest_world_bag_pos = None;
        let mut best_dist_sq = f32::INFINITY;
        for (_, (tf, vel, ball)) in self
            .level
            .ecs
            .world
            .query::<(&Transform, &Velocity, &FootbagBall)>()
            .iter()
        {
            if ball.state != FootbagState::World {
                continue;
            }
            let dvec = tf.position - self.camera.eye;
            let dsq = dvec.dot(dvec);
            if dsq < best_dist_sq {
                best_dist_sq = dsq;
                self.nearest_world_bag_pos = Some(tf.position);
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
            }
        }

        if self.footbag_ctrl.parry_active() && self.can_catch_world_bag {
            self.try_catch_nearest_bag();
        }

        // Compute 3D AimPreviewData when aiming
        if self.footbag_ctrl.aiming && self.footbag_ctrl.holding_bag_net_id.is_some() {
            let origin = self.camera.eye - Vec3::new(0.0, 0.0, 8.0);
            let combo = self.held_bag_combo();
            self.aim_preview = Some(compute_aim_preview(
                origin,
                self.camera.forward(),
                self.player.velocity,
                combo,
                &self.level.collision,
                &[],
                upm,
            ));
        } else {
            self.aim_preview = None;
        }

        // Step NetClient if connected
        if let Some(net) = &mut self.net {
            net.poll(&self.level.collision, now_secs, dt);
        }

        // Record demo frame if recording
        if self.demo_recorder.is_recording() {
            let mut bags = Vec::new();
            for (_, (net, tf, vel, ball)) in self
                .level
                .ecs
                .world
                .query::<(&NetReplicated, &Transform, &Velocity, &FootbagBall)>()
                .iter()
            {
                bags.push(BagFrame {
                    net_id: net.net_id as u16,
                    pos: tf.position,
                    vel: vel.linear,
                    state: match ball.state {
                        FootbagState::World => 0,
                        FootbagState::Held => 1,
                        FootbagState::Dead => 2,
                    },
                    owner_id: ball.owner_peer_id.unwrap_or(0),
                    is_dyn: true,
                    combo: ball.combo,
                });
            }
            let frame = DemoFrame {
                time: self.time_secs,
                sky_time: self
                    .sky_time_override
                    .unwrap_or(self.level.map_config.sky_time),
                players: vec![PlayerFrame {
                    peer_id: LOCAL_PEER_ID,
                    pos: self.player.origin,
                    yaw: self.camera.yaw,
                    pitch: self.camera.pitch,
                    health: self.footbag_combat.health.round().clamp(0.0, 255.0) as u8,
                    flags: 0,
                    arch_idx: 0,
                    combo: self.held_bag_combo(),
                }],
                bags,
                events: Vec::new(),
                inputs: Vec::new(),
            };
            self.demo_recorder.push_frame(frame);
        }

        let moved_player = (self.player.origin - prev_origin).len() > 1e-3
            || (self.player.horizontal_speed() - prev_speed).abs() > 0.25
            || self.player.velocity.len() > 0.1;
        let moving_bags = self
            .level
            .ecs
            .world
            .query::<(&Velocity, &FootbagBall)>()
            .iter()
            .any(|(_, (vel, ball))| !ball.sleeping && vel.linear.len() > 0.1);
        changed |= moved_player || moving_bags || prev_catchable != self.can_catch_world_bag;

        changed
    }

    pub fn apply_scene(&mut self, scene_name: &str) {
        match scene_name {
            "hud" => {
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.compare_quad = false;
                self.demo_player = None;
            }
            "console" => {
                self.paused = false;
                self.editor_active = false;
                self.compare_quad = false;
                self.demo_player = None;
                self.console.log("cvar", "sv_airaccelerate = 100.0");
                self.console.log("map", format!("active map: {}", self.level.map_id.slug()));
                self.console.submit("r_hdr_headroom");
                self.console_open = true;
                self.console_input.replace_text("r_sauce_");
                self.console_input.focused = true;
                self.console_tab_active = true;
                self.console_completion_idx = 0;
            }
            "paused" => {
                self.paused = true;
                self.pause_tab = PauseTab::Play;
                self.console_open = false;
                self.editor_active = false;
            }
            "editor" => {
                if self.profile != AppProfile::World {
                    self.editor_active = false;
                    self.console
                        .log("sys", "Worldview F5 editor is only available in world-native");
                    return;
                }
                self.paused = false;
                self.console_open = false;
                self.editor_active = true;
                self.compare_quad = false;
            }
            "compare" => {
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.compare_quad = true;
            }
            "scrubber" => {
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.compare_quad = false;
                let rec = build_synthetic_demo(self.level.map_id, self.level.spawn_origin, self.level.spawn_yaw, self.level.units_per_metre);
                let mut player = DemoPlayer::new(rec);
                player.seek_time(4.2);
                player.paused = true;
                self.demo_spline.add_keyframe(CameraKeyframe {
                    time: 1.0,
                    pos: self.level.spawn_origin + Vec3::new(0.0, 0.0, 96.0),
                    yaw: self.level.spawn_yaw,
                    pitch: -0.1,
                    roll: 0.0,
                    fov_deg: 74.0,
                });
                self.demo_spline.add_keyframe(CameraKeyframe {
                    time: 6.0,
                    pos: self.level.spawn_origin + Vec3::new(96.0, 64.0, 128.0),
                    yaw: self.level.spawn_yaw + 0.5,
                    pitch: -0.2,
                    roll: 0.0,
                    fov_deg: 74.0,
                });
                self.demo_spline.add_keyframe(CameraKeyframe {
                    time: 11.0,
                    pos: self.level.spawn_origin + Vec3::new(-64.0, 96.0, 110.0),
                    yaw: self.level.spawn_yaw - 0.4,
                    pitch: -0.15,
                    roll: 0.0,
                    fov_deg: 74.0,
                });
                if let Some(frame) = player.sample_at(4.2) {
                    sync_demo_frame_into_ecs(&mut self.level.ecs, &frame);
                    if let Some(p) = frame.players.first() {
                        self.camera.eye = Vec3::new(p.pos.x, p.pos.y, p.pos.z + EYE_HEIGHT_OFFSET);
                        self.camera.yaw = p.yaw;
                        self.camera.pitch = p.pitch;
                    }
                }
                self.demo_player = Some(player);
                self.demo_cam_mode = DemoCamMode::Pov;
                self.demo_status = "alley_yard_highlight.wvdemo".into();
            }
            "juggle" => {
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.compare_quad = false;
                self.demo_player = None;
                self.footbag_combat.health = 74.0;
                self.footbag_ctrl.aiming = false;
                self.footbag_ctrl.jug_progress = 6.0;
                self.footbag_ctrl.jug_zone_position = 0.0;
                self.footbag_ctrl.held_arc_t = 0.45;
                self.hitmarker_ttl = 0.15;

                // Ensure we have a held FootbagBall in front of the player
                let held_pos = self.footbag_ctrl.held_bag_position(
                    self.player.origin,
                    self.camera.yaw,
                    self.level.units_per_metre,
                );
                let mut attached = false;
                if let Some((_, (net, tf, ball))) = self
                    .level
                    .ecs
                    .world
                    .query_mut::<(&NetReplicated, &mut Transform, &mut FootbagBall)>()
                    .into_iter()
                    .next()
                {
                    self.footbag_ctrl
                        .catch_bag(net.net_id, ball, LOCAL_PEER_ID);
                    ball.combo = 7;
                    self.footbag_ctrl.jug_progress = 6.0;
                    self.footbag_ctrl.jug_zone_position = 0.0;
                    self.footbag_ctrl.held_arc_t = 0.45;
                    tf.position = held_pos;
                    attached = true;
                }
                if !attached {
                    let ent = self.level.ecs.spawn_by_kind(
                        EntityKind::Footbag,
                        held_pos,
                        self.camera.yaw,
                    );
                    if let (Ok(net), Ok(mut ball)) = (
                        self.level.ecs.world.get::<&NetReplicated>(ent).map(|n| *n),
                        self.level.ecs.world.get::<&mut FootbagBall>(ent),
                    ) {
                        self.footbag_ctrl
                            .catch_bag(net.net_id, &mut ball, LOCAL_PEER_ID);
                        ball.combo = 7;
                        self.footbag_ctrl.jug_progress = 6.0;
                        self.footbag_ctrl.jug_zone_position = 0.0;
                        self.footbag_ctrl.held_arc_t = 0.45;
                    }
                }
            }
            _ => {}
        }
    }
}

impl Drop for WvAppState {
    fn drop(&mut self) {
        self.unlock_mouse();
    }
}

fn ensure_footbag_present(level: &mut LoadedLevel) {
    let has_bag = level
        .ecs
        .world
        .query::<&FootbagBall>()
        .iter()
        .next()
        .is_some();
    if !has_bag {
        let upm = level.units_per_metre;
        let yaw = level.spawn_yaw;
        let bag_pos = level.spawn_origin
            + Vec3::new(yaw.cos() * 1.9 * upm, yaw.sin() * 1.9 * upm, 0.85 * upm);
        level
            .ecs
            .spawn_by_kind(EntityKind::Footbag, bag_pos, yaw);
    }
}

fn sync_demo_frame_into_ecs(ecs: &mut wv_core::ecs::EcsWorld, frame: &wv_core::demo::SampledDemoFrame) {
    // Update existing footbags or spawn if needed
    let bag_ents: Vec<hecs::Entity> = ecs
        .world
        .query::<&FootbagBall>()
        .iter()
        .map(|(e, _)| e)
        .collect();
    for (idx, bf) in frame.bags.iter().enumerate() {
        let state = match bf.state {
            1 => FootbagState::Held,
            2 => FootbagState::Dead,
            _ => FootbagState::World,
        };
        if let Some(&ent) = bag_ents.get(idx) {
            if let Ok(mut tf) = ecs.world.get::<&mut Transform>(ent) {
                tf.position = bf.pos;
            }
            if let Ok(mut ball) = ecs.world.get::<&mut FootbagBall>(ent) {
                ball.state = state;
                ball.combo = bf.combo;
                ball.owner_peer_id = if bf.owner_id == 0 {
                    None
                } else {
                    Some(bf.owner_id)
                };
            }
        } else {
            let ent = ecs.spawn_by_kind(EntityKind::Footbag, bf.pos, 0.0);
            if let Ok(mut ball) = ecs.world.get::<&mut FootbagBall>(ent) {
                ball.state = state;
                ball.combo = bf.combo;
                ball.radius = FOOTBAG_RADIUS_M * ecs.units_per_metre;
            }
        }
    }
}

fn build_synthetic_demo(map_id: MapId, spawn: Vec3, yaw: f32, upm: f32) -> DemoRecording {
    let mut rec = DemoRecording::new(map_id.slug(), "0.1.0", 30.0);
    for i in 0..=120 {
        let t = i as f32 * 0.1;
        let fwd = Vec3::new(yaw.cos(), yaw.sin(), 0.0);
        let right = Vec3::new(yaw.sin(), -yaw.cos(), 0.0);
        let p_pos = spawn + fwd.scale((t * 1.4).sin() * 1.5 * upm);
        let bag_pos = p_pos
            + fwd.scale(2.2 * upm)
            + right.scale((t * 3.0).sin() * 0.6 * upm)
            + Vec3::new(0.0, 0.0, (0.35 + (t * 3.0).cos().abs() * 0.45) * upm);
        rec.frames.push(DemoFrame {
            time: t,
            sky_time: 0.17 + t * 0.004,
            players: vec![PlayerFrame {
                peer_id: 1,
                pos: p_pos,
                yaw: yaw + (t * 0.4).sin() * 0.15,
                pitch: -0.05,
                health: 88,
                flags: 0,
                arch_idx: 0,
                combo: 5,
            }],
            bags: vec![BagFrame {
                net_id: 1,
                pos: bag_pos,
                vel: Vec3::ZERO,
                state: 1,
                owner_id: 1,
                is_dyn: true,
                combo: 5,
            }],
            events: Vec::new(),
            inputs: Vec::new(),
        });
    }
    rec.header.frame_count = rec.frames.len() as u32;
    rec
}

/// Projects a Z-up world position into Rune viewport local points `[0..vw, 0..vh]`.
/// Returns `None` if behind the near plane (`w <= 1e-4`).
pub fn project_world_to_screen(
    world_pos: Vec3,
    view_proj: Mat4,
    vw: f32,
    vh: f32,
) -> Option<[f32; 2]> {
    let c = view_proj.cols;
    let cx = c[0][0] * world_pos.x + c[1][0] * world_pos.y + c[2][0] * world_pos.z + c[3][0];
    let cy = c[0][1] * world_pos.x + c[1][1] * world_pos.y + c[2][1] * world_pos.z + c[3][1];
    let cw = c[0][3] * world_pos.x + c[1][3] * world_pos.y + c[2][3] * world_pos.z + c[3][3];
    if cw <= 1e-4 || !cw.is_finite() {
        return None;
    }
    let ndc_x = cx / cw;
    let ndc_y = cy / cw;
    if !ndc_x.is_finite() || !ndc_y.is_finite() {
        return None;
    }
    let sx = (ndc_x * 0.5 + 0.5) * vw;
    let sy = (0.5 - ndc_y * 0.5) * vh;
    Some([sx, sy])
}

fn read_safe_cfg(base_dir: Option<&std::path::Path>, raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty config path".to_string());
    }
    let p = std::path::Path::new(trimmed);
    if p.is_absolute() {
        return Err(format!("refusing absolute config path `{trimmed}`"));
    }
    for comp in p.components() {
        match comp {
            std::path::Component::Normal(_) | std::path::Component::CurDir => {}
            _ => return Err(format!("invalid path traversal component in `{trimmed}`")),
        }
    }
    let full_path = match base_dir {
        Some(dir) => dir.join(p),
        None => p.to_path_buf(),
    };
    let bytes = std::fs::read(&full_path).map_err(|e| format!("failed to read `{trimmed}`: {e}"))?;
    String::from_utf8(bytes).map_err(|_| format!("config `{trimmed}` is not valid UTF-8"))
}

fn vec3_is_finite(v: Vec3) -> bool {
    v.x.is_finite() && v.y.is_finite() && v.z.is_finite()
}

/// Computes the 2D screen-space angle (in Rune screen radians where +X right, +Y down) and visibility alpha
/// for the tapered bag wisp arc around screen center.
pub fn compute_bag_wisp(
    eye: Vec3,
    cam_forward: Vec3,
    cam_right: Vec3,
    bag_pos: Vec3,
) -> Option<(f32, f32)> {
    if !vec3_is_finite(eye)
        || !vec3_is_finite(cam_forward)
        || !vec3_is_finite(cam_right)
        || !vec3_is_finite(bag_pos)
    {
        return None;
    }
    let diff = bag_pos - eye;
    let len = diff.len();
    if !len.is_finite() || len < 1e-4 {
        return None;
    }
    let to_bag = diff.scale(1.0 / len);
    let cam_up = cam_right.cross(cam_forward).normalize();
    if !vec3_is_finite(to_bag) || !vec3_is_finite(cam_up) {
        return None;
    }
    let dot_fwd = to_bag.dot(cam_forward).clamp(-1.0, 1.0);
    // Fade out when looking right at the bag (within ~14 deg)
    let ang_off = dot_fwd.acos();
    if !ang_off.is_finite() || ang_off < 0.24 {
        return None;
    }
    let alpha = ((ang_off - 0.24) / 0.35).clamp(0.0, 1.0);
    let sx = to_bag.dot(cam_right);
    let sy = -to_bag.dot(cam_up);
    let angle = sy.atan2(sx);
    if !angle.is_finite() || !alpha.is_finite() {
        return None;
    }
    Some((angle, alpha))
}
