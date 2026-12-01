//! Unified application state for `world-native`:
//! profile defaults, ECS + schmovement simulation, Console/CVars,
//! Demo Recorder/Player, NetClient session, and F5 Worldview Editor.

use crate::assets::{LoadedLevel, MATERIAL_IDS, MapId, embedded_materials, load_map_level};
use crate::audio::PoolAudioEngine;
use crate::mac_mouse;
use crate::net_bridge::{
    ActiveNetSession, ServerBrowserSnapshot, spawn_server_browser_refresh,
};
use rune::TextEdit;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use wv_core::collision::CollisionMask;
use wv_core::console::{Completion, Console, ConsoleAction};
use wv_core::demo::{
    CameraKeyframe, DemoFrame, DemoPlayer, DemoRecorder, DemoRecording, FreeCamRig, PlayerFrame,
    SplineCamera,
};
use wv_core::ecs::Transform;
use wv_core::entities::pool::{
    BALL_RADIUS, BallStage, FELT_Y, PoolPhase, PoolTableState, RAIL_TOP_Y, RAIL_WIDTH,
    TABLE_HALF_LENGTH, TABLE_HALF_WIDTH, can_place_cue_at,
};
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState,
};
use wv_core::wmap::{BrushOp, BrushShape, CardinalDir, WorldBrush};
use wv_core::wmat::MaterialRegistry;
use wv_core::{BuildingSolid, Mat4, Scene, UNITS_PER_METRE, Vec3};
use wv_net::listen::ListenServerSession;
use wv_render::OrbitCamera;
use wv_render::camera::{
    ColorMode, FirstPersonCamera, RenderResolution, RenderSauce, SkyMode, TexelFilter,
};
use wv_render::hdr::HdrConfig;
use wv_render::ssao::SsaoConfig;
use wv_render::wmap_renderer::{CoopeditOverlay, brush_face_centers};

pub const LOCAL_PEER_ID: u32 = 1;
/// GoldSrc standing eye offset above the 72-unit Hull 1 center (64 - 36 = 28 units).
pub const EYE_HEIGHT_OFFSET: f32 = 28.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppProfile {
    World,
}

impl AppProfile {
    pub fn title(self) -> &'static str {
        match self {
            Self::World => "World",
        }
    }

    pub fn default_map(self) -> MapId {
        match self {
            Self::World => MapId::Sandbox,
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

pub const GRID_STEPS_M: [f32; 5] = [0.25, 0.5, 1.0, 2.0, 4.0];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoopeditTool {
    Place,
    FacePull,
    Move,
    Paint,
    Delete,
}

impl CoopeditTool {
    pub const ALL: [Self; 5] = [
        Self::Place,
        Self::FacePull,
        Self::Move,
        Self::Paint,
        Self::Delete,
    ];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Place => "place",
            Self::FacePull => "pull",
            Self::Move => "move",
            Self::Paint => "paint",
            Self::Delete => "delete",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoopeditOuterMode {
    ShapesAndEntities,
    Materials,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoopeditPlaceItem {
    Box,
    Ramp,
    Stairs,
    PoolTable,
    ChessBoard,
    Portal,
    Light,
}

impl CoopeditPlaceItem {
    pub const ALL: [Self; 7] = [
        Self::Box,
        Self::Ramp,
        Self::Stairs,
        Self::PoolTable,
        Self::ChessBoard,
        Self::Portal,
        Self::Light,
    ];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Box => "box",
            Self::Ramp => "ramp",
            Self::Stairs => "stairs",
            Self::PoolTable => "pool",
            Self::ChessBoard => "chess",
            Self::Portal => "portal",
            Self::Light => "light",
        }
    }
}

#[derive(Clone, Debug)]
pub struct CoopeditState {
    pub active: bool,
    pub radial_open: bool,
    pub tool: CoopeditTool,
    pub outer_mode: CoopeditOuterMode,
    pub place_item: CoopeditPlaceItem,
    pub grid_idx: usize,
    pub material_idx: usize,
    pub hovered_brush_id: Option<u32>,
    pub hovered_face: Option<u8>,
    pub hovered_point: Option<Vec3>,
    pub selected_brush_id: Option<u32>,
}

impl Default for CoopeditState {
    fn default() -> Self {
        Self {
            active: false,
            radial_open: false,
            tool: CoopeditTool::FacePull,
            outer_mode: CoopeditOuterMode::ShapesAndEntities,
            place_item: CoopeditPlaceItem::Box,
            grid_idx: 1, // 0.50m (16 Quake units)
            material_idx: 0,
            hovered_brush_id: None,
            hovered_face: None,
            hovered_point: None,
            selected_brush_id: None,
        }
    }
}

impl CoopeditState {
    pub fn grid_metres(&self) -> f32 {
        GRID_STEPS_M[self.grid_idx % GRID_STEPS_M.len()]
    }

    pub fn grid_units(&self) -> f32 {
        self.grid_metres() * UNITS_PER_METRE
    }

    pub fn cycle_grid(&mut self) {
        self.grid_idx = (self.grid_idx + 1) % GRID_STEPS_M.len();
    }

    pub fn cycle_material(&mut self) {
        self.material_idx = (self.material_idx + 1) % MATERIAL_IDS.len();
    }

    pub fn active_material(&self) -> &'static str {
        MATERIAL_IDS[self.material_idx % MATERIAL_IDS.len()]
    }

    pub fn toggle_outer_mode(&mut self) {
        self.outer_mode = match self.outer_mode {
            CoopeditOuterMode::ShapesAndEntities => CoopeditOuterMode::Materials,
            CoopeditOuterMode::Materials => CoopeditOuterMode::ShapesAndEntities,
        };
    }
}

pub const POOL_FPS_FOV_RAD: f32 = 70.0 * std::f32::consts::PI / 180.0;
pub const POOL_TABLE_FOV_RAD: f32 = 43.0 * std::f32::consts::PI / 180.0;

/// Exact port of `packages/pool/src/cue-drag.ts`:
/// Left-click and drag backward along the 2D screen-projected shot axis (`6px` cancel deadzone,
/// `pullLength = clamp(vh * 0.2, 90, 180)px`, `power ∈ [0.05, 1.0]`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CueDrag {
    pub start_screen: [f32; 2],
    pub aim_angle: f32,
    pub screen_dir: [f32; 2],
    pub pull_length: f32,
    pub power: f32,
}

impl CueDrag {
    pub const CANCEL_DEADZONE_PX: f32 = 6.0;

    pub fn new(
        start_screen: [f32; 2],
        aim_angle: f32,
        cue_screen: [f32; 2],
        end_screen: [f32; 2],
        viewport_height: f32,
    ) -> Self {
        let dx = end_screen[0] - cue_screen[0];
        let dy = end_screen[1] - cue_screen[1];
        let len = dx.hypot(dy);
        let screen_dir = if len > 1e-4 {
            [dx / len, dy / len]
        } else {
            [0.0, -1.0]
        };
        let pull_length = (viewport_height * 0.2).clamp(90.0, 180.0);
        Self {
            start_screen,
            aim_angle,
            screen_dir,
            pull_length,
            power: 0.0,
        }
    }

    pub fn update(&mut self, cur_screen: [f32; 2]) -> f32 {
        let backward = (self.start_screen[0] - cur_screen[0]) * self.screen_dir[0]
            + (self.start_screen[1] - cur_screen[1]) * self.screen_dir[1];
        if backward < Self::CANCEL_DEADZONE_PX {
            self.power = 0.0;
        } else {
            self.power = (backward / self.pull_length).clamp(0.05, 1.0);
        }
        self.power
    }
}

#[derive(Clone, Debug)]
pub struct PoolPlayState {
    pub active_table_id: Option<u32>,
    pub last_table_id: Option<u32>,
    pub cam_transition: f32,
    pub fps_eye: Vec3,
    pub fps_yaw: f32,
    pub fps_pitch: f32,
    pub orbit_yaw: f32,
    pub target_orbit_yaw: f32,
    pub orbit_tilt: f32,
    pub target_orbit_tilt: f32,
    pub orbit_zoom: f32,
    pub target_orbit_zoom: f32,
    pub pan_local: [f32; 2],
    pub target_pan_local: [f32; 2],
    pub overhead_cam: bool,
    pub cutaway: bool,
    pub sound_enabled: bool,
    pub aim_angle: f32,
    pub aim_power: f32,
    pub charging: bool,
    pub charge_dir: f32,
    pub cue_drag: Option<CueDrag>,
    pub placement_hover: Option<(f32, f32, bool)>,
    pub fine_aim: bool,
    pub nearby_table_id: Option<u32>,
}

impl Default for PoolPlayState {
    fn default() -> Self {
        Self {
            active_table_id: None,
            last_table_id: None,
            cam_transition: 0.0,
            fps_eye: Vec3::ZERO,
            fps_yaw: 0.0,
            fps_pitch: -0.04,
            orbit_yaw: 0.0,
            target_orbit_yaw: 0.0,
            orbit_tilt: 0.0,
            target_orbit_tilt: 0.0,
            orbit_zoom: 1.0,
            target_orbit_zoom: 1.0,
            pan_local: [0.0, 0.0],
            target_pan_local: [0.0, 0.0],
            overhead_cam: false,
            cutaway: false,
            sound_enabled: true,
            aim_angle: 0.0,
            aim_power: 0.0,
            charging: false,
            charge_dir: 1.0,
            cue_drag: None,
            placement_hover: None,
            fine_aim: false,
            nearby_table_id: None,
        }
    }
}

impl PoolPlayState {
    pub fn is_active(&self) -> bool {
        self.active_table_id.is_some()
    }

    pub fn is_transitioning(&self) -> bool {
        self.cam_transition > 0.001
    }

    pub fn recenter_rig(&mut self) {
        self.orbit_yaw = 0.0;
        self.target_orbit_yaw = 0.0;
        self.orbit_tilt = 0.0;
        self.target_orbit_tilt = 0.0;
        self.orbit_zoom = 1.0;
        self.target_orbit_zoom = 1.0;
        self.pan_local = [0.0, 0.0];
        self.target_pan_local = [0.0, 0.0];
        self.overhead_cam = false;
    }
}

pub struct WvAppState {
    pub profile: AppProfile,
    pub level: LoadedLevel,
    pub materials: MaterialRegistry,
    pub listen: ListenServerSession,
    pub listen_wmap_rev: u64,
    pub net_wmap_rev: u64,
    pub world_rev: u64,
    pub coopedit: CoopeditState,
    pub pool: PoolPlayState,
    pub pool_audio: PoolAudioEngine,
    pub player: GoldSrcMovementState,
    pub camera: FirstPersonCamera,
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
    pub ssao: SsaoConfig,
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

        let level = load_map_level(initial_map).expect("embedded map should load");
        let materials = embedded_materials();
        let listen = ListenServerSession::new_from_wmap(level.wmap.clone(), "local");
        let listen_wmap_rev = listen.wmap_rev();

        let spawn = level.spawn_origin;
        let yaw = level.spawn_yaw;
        let mut camera = FirstPersonCamera::new(
            Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET),
            yaw,
        );
        camera.pitch = -0.04;

        let sauce = profile.default_sauce();
        let hdr = profile.default_hdr();
        let ssao = SsaoConfig::default();
        let mut console = Console::new();
        console.log(
            "sys",
            format!(
                "{} initialized · map={} ({:.0} u/m · KV3)",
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
            materials,
            listen,
            listen_wmap_rev,
            net_wmap_rev: 0,
            world_rev: 1,
            coopedit: CoopeditState::default(),
            pool: PoolPlayState::default(),
            pool_audio: PoolAudioEngine::new(),
            player: GoldSrcMovementState::new(spawn),
            camera,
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
            ssao,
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
            "r_ssao",
            if self.ssao.enabled { "1" } else { "0" },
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
        let sky_time = self.sky_time_override.unwrap_or(self.level.sky_time);
        let sky_clouds = self.sky_clouds_override.unwrap_or(self.level.sky_clouds);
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
        if let Some(b) = self.console.get_bool("r_ssao") {
            self.ssao.enabled = b;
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
                || (clamped - self.level.sky_time).abs() > 1e-3
            {
                self.sky_time_override = Some(clamped);
            }
        }
        if let Some(sc) = self.console.get_f32("sky_clouds") {
            let clamped = sc.clamp(0.0, 1.0);
            if self.sky_clouds_override.is_some()
                || (clamped - self.level.sky_clouds).abs() > 1e-3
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
        } else if !self.console_open
            && !self.editor_active
            && self.demo_player.is_none()
            && !self.pool.is_active()
        {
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
            if !self.paused
                && !self.editor_active
                && self.demo_player.is_none()
                && !self.pool.is_active()
            {
                self.lock_mouse();
            }
        }
    }

    pub fn toggle_editor(&mut self) {
        self.toggle_coopedit();
    }

    pub fn toggle_coopedit(&mut self) {
        if self.profile != AppProfile::World {
            return;
        }
        self.coopedit.active = !self.coopedit.active;
        if !self.coopedit.active {
            self.coopedit.radial_open = false;
            self.coopedit.hovered_brush_id = None;
            self.coopedit.hovered_face = None;
            self.coopedit.hovered_point = None;
            self.console.log("coopedit", "Coopedit mode disabled");
            if !self.paused && !self.console_open {
                self.lock_mouse();
            }
        } else {
            self.paused = false;
            self.editor_active = false;
            self.update_coopedit_hover();
            self.console.log(
                "coopedit",
                "Coopedit enabled · Scroll face-pull · Hold RMB radial · G grid · Y material · Ctrl+Z/Y undo",
            );
        }
    }

    pub fn update_coopedit_hover(&mut self) {
        if !self.coopedit.active {
            return;
        }
        if let Some(hit) = self
            .level
            .wmap
            .raycast_brush_face(self.camera.eye, self.camera.forward(), 2048.0)
        {
            self.coopedit.hovered_brush_id = Some(hit.brush_id);
            self.coopedit.hovered_face = Some(hit.face);
            self.coopedit.hovered_point = Some(hit.point);
            let now_s = self.time_secs as f64;
            if let Some(net) = &mut self.net {
                let _ = net.send_edit_cursor(hit.point, true, now_s);
            } else {
                let _ = self.listen.send_edit_cursor(hit.point, true);
            }
        } else {
            self.coopedit.hovered_brush_id = None;
            self.coopedit.hovered_face = None;
            self.coopedit.hovered_point = None;
        }
    }

    pub fn build_coopedit_overlay(&self) -> CoopeditOverlay {
        if !self.coopedit.active {
            return CoopeditOverlay::default();
        }
        let target_id = self
            .coopedit
            .selected_brush_id
            .or(self.coopedit.hovered_brush_id);
        let face_handles = target_id
            .and_then(|id| self.level.wmap.brush(id))
            .map(|b| {
                let bb = b.aabb();
                brush_face_centers(bb.min, bb.max)
            })
            .unwrap_or([Vec3::ZERO; 6]);
        let remote_cursors = if let Some(ref net) = self.net {
            net.client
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
            hovered_brush_id: self.coopedit.hovered_brush_id,
            hovered_face: self.coopedit.hovered_face,
            selected_brush_id: self.coopedit.selected_brush_id,
            face_handles,
            remote_cursors,
        }
    }

    pub fn sync_wmap_from_session(&mut self) {
        if let Some(ref net) = self.net {
            if net.client.wmap_rev != self.net_wmap_rev
                && let Some(ref wmap) = net.client.wmap
            {
                self.level.apply_wmap_update(wmap.clone());
                self.net_wmap_rev = net.client.wmap_rev;
                self.world_rev += 1;
            }
        } else if self.listen.wmap_rev() != self.listen_wmap_rev {
            let wmap = self.listen.current_wmap().clone();
            self.level.apply_wmap_update(wmap);
            self.listen_wmap_rev = self.listen.wmap_rev();
            self.world_rev += 1;
        }
    }

    pub fn dispatch_brush_op(&mut self, op: BrushOp) {
        let now_s = self.time_secs as f64;
        if let Some(net) = &mut self.net {
            if let Err(e) = net.send_brush_op(op, now_s) {
                self.console.log_error("coopedit", e);
            }
        } else {
            if let Err(e) = self.listen.send_brush_op(op) {
                self.console.log_error("coopedit", e);
                return;
            }
            // Pump loopback immediately so local SP sees 0-frame latency
            self.listen
                .tick_with_pitch(0.01, GoldSrcMovementInput::default(), self.camera.pitch);
            self.sync_wmap_from_session();
        }
    }

    pub fn coopedit_scroll(&mut self, delta_y: f32) {
        if !self.coopedit.active || delta_y.abs() < 1e-4 {
            return;
        }
        let step_dir = if delta_y > 0.0 { 1.0 } else { -1.0 };
        if self.coopedit.radial_open {
            match self.coopedit.outer_mode {
                CoopeditOuterMode::ShapesAndEntities => {
                    let len = CoopeditPlaceItem::ALL.len();
                    let cur = CoopeditPlaceItem::ALL
                        .iter()
                        .position(|&i| i == self.coopedit.place_item)
                        .unwrap_or(0);
                    let next = if step_dir > 0.0 {
                        (cur + 1) % len
                    } else {
                        (cur + len - 1) % len
                    };
                    self.coopedit.place_item = CoopeditPlaceItem::ALL[next];
                }
                CoopeditOuterMode::Materials => {
                    let len = MATERIAL_IDS.len();
                    self.coopedit.material_idx = if step_dir > 0.0 {
                        (self.coopedit.material_idx + 1) % len
                    } else {
                        (self.coopedit.material_idx + len - 1) % len
                    };
                }
            }
            return;
        }

        if let (Some(brush_id), Some(face)) =
            (self.coopedit.hovered_brush_id, self.coopedit.hovered_face)
        {
            self.coopedit.selected_brush_id = Some(brush_id);
            let delta = step_dir * self.coopedit.grid_units();
            self.dispatch_brush_op(BrushOp::FacePull {
                id: brush_id,
                face,
                delta,
            });
        }
    }

    pub fn coopedit_primary_action(&mut self) {
        if !self.coopedit.active || self.coopedit.radial_open {
            return;
        }
        self.update_coopedit_hover();
        let grid = self.coopedit.grid_units();
        match self.coopedit.tool {
            CoopeditTool::Place => {
                match self.coopedit.place_item {
                    CoopeditPlaceItem::PoolTable => {
                        self.spawn_entity_in_front("pool_table", self.coopedit.hovered_point);
                        return;
                    }
                    CoopeditPlaceItem::ChessBoard => {
                        self.spawn_entity_in_front("chess", self.coopedit.hovered_point);
                        return;
                    }
                    CoopeditPlaceItem::Portal => {
                        self.spawn_entity_in_front("portal", self.coopedit.hovered_point);
                        return;
                    }
                    CoopeditPlaceItem::Light => {
                        self.console.log("coopedit", "placed warm light marker");
                        return;
                    }
                    CoopeditPlaceItem::Box | CoopeditPlaceItem::Ramp | CoopeditPlaceItem::Stairs => {}
                }
                let shape = match self.coopedit.place_item {
                    CoopeditPlaceItem::Ramp => BrushShape::Ramp {
                        dir: CardinalDir::North,
                    },
                    CoopeditPlaceItem::Stairs => BrushShape::Stairs {
                        dir: CardinalDir::North,
                        steps: 6,
                    },
                    _ => BrushShape::Box,
                };
                let anchor = self.coopedit.hovered_point.unwrap_or_else(|| {
                    self.camera.eye + self.camera.forward().scale(128.0)
                });
                let snap = |v: f32| (v / grid).round() * grid;
                let half = (grid * 1.5).max(16.0);
                let cx = snap(anchor.x);
                let cy = snap(anchor.y);
                let cz = snap(anchor.z);
                let id = self.level.wmap.next_brush_id();
                let brush = WorldBrush {
                    id,
                    shape,
                    mins: Vec3::new(cx - half, cy - half, cz),
                    maxs: Vec3::new(cx + half, cy + half, cz + half * 2.0),
                    material: self.coopedit.active_material().to_string(),
                    tint: [1.0; 4],
                    collision_mask: CollisionMask::ALL,
                };
                self.coopedit.selected_brush_id = Some(id);
                self.dispatch_brush_op(BrushOp::Place(brush));
            }
            CoopeditTool::FacePull => {
                if let (Some(id), Some(face)) =
                    (self.coopedit.hovered_brush_id, self.coopedit.hovered_face)
                {
                    self.coopedit.selected_brush_id = Some(id);
                    self.dispatch_brush_op(BrushOp::FacePull {
                        id,
                        face,
                        delta: grid,
                    });
                }
            }
            CoopeditTool::Move => {
                if let Some(id) = self
                    .coopedit
                    .hovered_brush_id
                    .or(self.coopedit.selected_brush_id)
                {
                    self.coopedit.selected_brush_id = Some(id);
                    let fwd = self.camera.forward();
                    let delta = if fwd.x.abs() >= fwd.y.abs() {
                        Vec3::new(fwd.x.signum() * grid, 0.0, 0.0)
                    } else {
                        Vec3::new(0.0, fwd.y.signum() * grid, 0.0)
                    };
                    self.dispatch_brush_op(BrushOp::Move { id, delta });
                }
            }
            CoopeditTool::Paint => {
                if let Some(id) = self
                    .coopedit
                    .hovered_brush_id
                    .or(self.coopedit.selected_brush_id)
                {
                    self.coopedit.selected_brush_id = Some(id);
                    self.dispatch_brush_op(BrushOp::Paint {
                        id,
                        material: self.coopedit.active_material().to_string(),
                    });
                }
            }
            CoopeditTool::Delete => {
                self.coopedit_delete();
            }
        }
    }

    pub fn coopedit_rotate(&mut self) {
        if let Some(id) = self
            .coopedit
            .hovered_brush_id
            .or(self.coopedit.selected_brush_id)
        {
            self.coopedit.selected_brush_id = Some(id);
            self.dispatch_brush_op(BrushOp::Rotate { id });
        }
    }

    pub fn coopedit_delete(&mut self) {
        if let Some(id) = self
            .coopedit
            .hovered_brush_id
            .or(self.coopedit.selected_brush_id)
        {
            if self.coopedit.selected_brush_id == Some(id) {
                self.coopedit.selected_brush_id = None;
            }
            self.dispatch_brush_op(BrushOp::Delete { id });
        }
    }

    pub fn coopedit_undo(&mut self) {
        let now_s = self.time_secs as f64;
        if let Some(net) = &mut self.net {
            let _ = net.send_undo(now_s);
        } else {
            let _ = self.listen.send_undo();
            self.listen
                .tick_with_pitch(0.01, GoldSrcMovementInput::default(), self.camera.pitch);
            self.sync_wmap_from_session();
        }
    }

    pub fn coopedit_redo(&mut self) {
        let now_s = self.time_secs as f64;
        if let Some(net) = &mut self.net {
            let _ = net.send_redo(now_s);
        } else {
            let _ = self.listen.send_redo();
            self.listen
                .tick_with_pitch(0.01, GoldSrcMovementInput::default(), self.camera.pitch);
            self.sync_wmap_from_session();
        }
    }

    pub fn save_current_wmap(&mut self, name_opt: Option<&str>) {
        let raw_name = name_opt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| self.level.map_id.slug());
        let clean = raw_name
            .trim_end_matches(".wmap")
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect::<String>();
        if clean.is_empty() {
            self.console.log_error("save", "invalid map name");
            return;
        }
        let dir = PathBuf::from("assets/world/maps");
        let path = dir.join(format!("{clean}.wmap"));
        let mut map = self.level.wmap.clone();
        map.name = clean.clone();
        let text = map.to_kv3_string();
        if let Err(e) = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&path, text)) {
            self.console
                .log_error("save", format!("failed writing {}: {e}", path.display()));
        } else {
            self.console
                .log("save", format!("wrote KV3 map to {}", path.display()));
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
            Ok(loaded) => {
                self.world_rev += 1;
                let spawn = loaded.spawn_origin;
                let yaw = loaded.spawn_yaw;
                let mut listen = ListenServerSession::new_from_wmap(loaded.wmap.clone(), "local");
                let mut loaded = loaded;
                listen.apply_pool_syncs(&mut loaded.ecs);
                self.listen = listen;
                self.listen_wmap_rev = self.listen.wmap_rev();
                self.level = loaded;
                self.player = GoldSrcMovementState::new(spawn);
                self.camera.eye = Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET);
                self.camera.yaw = yaw;
                self.camera.pitch = -0.04;
                self.peak_speed = 0.0;
                self.sky_time_override = None;
                self.sky_clouds_override = None;
                self.sauce.sky_mode = SkyMode::TremorNight;
                self.coopedit.hovered_brush_id = None;
                self.coopedit.hovered_face = None;
                self.coopedit.selected_brush_id = None;
                self.pool = PoolPlayState::default();
                self.sync_cvars_from_state();
                self.console.log("map", format!("loaded {}.wmap", map_id.slug()));
            }
            Err(err) => {
                self.console.log_error("map", format!("failed to load {}: {err}", map_id.slug()));
            }
        }
    }

    pub fn respawn(&mut self) {
        self.pool.active_table_id = None;
        self.pool.last_table_id = None;
        self.pool.cam_transition = 0.0;
        self.pool.charging = false;
        self.pool.cue_drag = None;
        self.pool.placement_hover = None;
        self.pool.cutaway = false;
        let spawn = self.level.spawn_origin;
        let yaw = self.level.spawn_yaw;
        self.player = GoldSrcMovementState::new(spawn);
        self.camera.eye = Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET);
        self.camera.yaw = yaw;
        self.camera.pitch = -0.04;
        self.camera.fov_y_rad = 78.0f32.to_radians();
        self.peak_speed = 0.0;
    }

    pub fn enter_pool_table(&mut self, table_id: u32) {
        self.coopedit.active = false;
        self.coopedit.radial_open = false;
        if !self.pool.is_active() {
            self.pool.fps_eye = Vec3::new(
                self.player.origin.x,
                self.player.origin.y,
                self.player.origin.z + EYE_HEIGHT_OFFSET,
            );
            self.pool.fps_yaw = self.camera.yaw;
            self.pool.fps_pitch = self.camera.pitch;
        }
        self.pool.active_table_id = Some(table_id);
        self.pool.last_table_id = Some(table_id);
        self.pool.recenter_rig();
        self.pool.charging = false;
        self.pool.charge_dir = 1.0;
        self.pool.aim_power = 0.0;
        self.pool.cue_drag = None;
        self.pool.placement_hover = None;
        self.pool.cutaway = false;

        for (_, st) in self.level.ecs.world.query_mut::<&mut PoolTableState>() {
            if st.table_id != table_id {
                continue;
            }
            if st.phase == PoolPhase::Waiting {
                let p1 = if st.house_bot { "House Bot" } else { "p2" };
                let _ = st.start_match("p1", p1);
            }
            self.pool.aim_angle = st.cue_yaw;
            st.aim_active = matches!(st.phase, PoolPhase::Aiming | PoolPhase::BallInHand);
            st.cue_power = self.pool.aim_power;
            break;
        }
        if self.net.is_none() {
            for (_, st) in self.listen.world.ecs.world.query_mut::<&mut PoolTableState>() {
                if st.table_id != table_id {
                    continue;
                }
                if st.phase == PoolPhase::Waiting {
                    let p1 = if st.house_bot { "House Bot" } else { "p2" };
                    let _ = st.start_match("p1", p1);
                }
                break;
            }
        }
        // Unlock mouse cursor while seated so player can freely aim on felt and drag-back to shoot!
        self.unlock_mouse();
        self.update_pool_camera_and_visuals(0.0);
    }

    pub fn exit_pool_mode(&mut self) {
        if let Some(tid) = self.pool.active_table_id.take() {
            self.pool.last_table_id = Some(tid);
            for (_, st) in self.level.ecs.world.query_mut::<&mut PoolTableState>() {
                if st.table_id == tid {
                    st.aim_active = false;
                    break;
                }
            }
        }
        self.pool.charging = false;
        self.pool.cue_drag = None;
        self.pool.placement_hover = None;
        self.pool.overhead_cam = false;
        self.pool.cutaway = false;
        self.pool.fps_eye = Vec3::new(
            self.player.origin.x,
            self.player.origin.y,
            self.player.origin.z + EYE_HEIGHT_OFFSET,
        );
        self.pool.fps_pitch = -0.06;
        // If not transitioning smoothly yet, restore immediately
        if self.pool.cam_transition <= 0.001 {
            self.camera.eye = self.pool.fps_eye;
            self.camera.yaw = self.pool.fps_yaw;
            self.camera.pitch = self.pool.fps_pitch;
            self.camera.fov_y_rad = 78.0f32.to_radians();
        }
    }

    pub fn pool_toggle_overhead(&mut self) {
        if !self.pool.is_active() {
            return;
        }
        self.pool.overhead_cam = !self.pool.overhead_cam;
        self.update_pool_camera_and_visuals(0.0);
    }

    pub fn pool_toggle_cutaway(&mut self) {
        if !self.pool.is_active() {
            return;
        }
        self.pool.cutaway = !self.pool.cutaway;
    }

    pub fn pool_toggle_sound(&mut self) {
        self.pool.sound_enabled = self.pool_audio.toggle();
    }

    pub fn pool_orbit_by(&mut self, dx: f32, dy: f32) {
        if !dx.is_finite() || !dy.is_finite() || !self.pool.is_active() {
            return;
        }
        self.pool.overhead_cam = false;
        self.pool.target_orbit_yaw -= dx * 0.006;
        self.pool.target_orbit_tilt = (self.pool.target_orbit_tilt + dy * 0.005).clamp(-0.75, 0.45);
    }

    pub fn pool_pan_by(&mut self, dx: f32, dy: f32) {
        if !dx.is_finite() || !dy.is_finite() || !self.pool.is_active() {
            return;
        }
        let vh = self.viewport_rect[3].max(240.0);
        let scale = 3.2 * self.pool.orbit_zoom / vh;
        let cy = self.pool.orbit_yaw.cos();
        let sy = self.pool.orbit_yaw.sin();
        // Screen right in table-local XZ is (cos(yaw), sin(yaw)); screen down moves along (-sin(yaw), cos(yaw))
        let nx = self.pool.target_pan_local[0] - (dx * cy - dy * sy) * scale;
        let nz = self.pool.target_pan_local[1] - (dx * sy + dy * cy) * scale;
        let len = nx.hypot(nz);
        if len > 1.8 {
            self.pool.target_pan_local = [nx / len * 1.8, nz / len * 1.8];
        } else {
            self.pool.target_pan_local = [nx, nz];
        }
    }

    pub fn pool_zoom_by(&mut self, delta_y: f32) {
        if !delta_y.is_finite() || !self.pool.is_active() {
            return;
        }
        self.pool.target_orbit_zoom =
            (self.pool.target_orbit_zoom * (delta_y * 0.001).exp()).clamp(0.78, 1.65);
    }

    pub fn pool_orbit_aim(&mut self, dx: f32) {
        if !dx.is_finite() || !self.pool.is_active() {
            return;
        }
        let mult = if self.pool.fine_aim { 0.25 } else { 1.0 };
        self.pool.aim_angle += dx * self.mouse_sensitivity * 0.65 * mult;
    }

    fn active_pool_table_transform(&self, tid: u32) -> Option<(Vec3, f32)> {
        self.level
            .ecs
            .world
            .query::<(&Transform, &PoolTableState)>()
            .iter()
            .find(|(_, (_, st))| st.table_id == tid)
            .map(|(_, (tf, _))| (tf.position, tf.yaw))
    }

    /// Raycasts a screen coordinate `(px, py)` onto the active pool table's horizontal felt plane
    /// (`y = FELT_Y`), returning table-local `(x_m, z_m)`.
    pub fn pick_pool_felt(&self, px: f32, py: f32) -> Option<(f32, f32)> {
        let tid = self.pool.active_table_id?;
        let (tbl_pos, tbl_yaw) = self.active_pool_table_transform(tid)?;
        let upm = self.level.units_per_metre.max(1.0);
        let [vx, vy, vw, vh] = self.viewport_rect;
        let vw = vw.max(1.0);
        let vh = vh.max(1.0);
        let ndc_x = ((px - vx) / vw) * 2.0 - 1.0;
        let ndc_y = 1.0 - ((py - vy) / vh) * 2.0;

        let aspect = vw / vh;
        let fwd = self.camera.forward();
        let right = self.camera.right();
        let up = right.cross(fwd).normalize();
        let tan_y = (self.camera.fov_y_rad * 0.5).tan();
        let tan_x = tan_y * aspect;
        let ray_dir = (fwd + right.scale(ndc_x * tan_x) + up.scale(ndc_y * tan_y)).normalize();

        if ray_dir.z.abs() < 1e-5 {
            return None;
        }
        let felt_world_z = tbl_pos.z + FELT_Y * upm;
        let t = (felt_world_z - self.camera.eye.z) / ray_dir.z;
        if !t.is_finite() || t <= 0.0 {
            return None;
        }
        let hit_w = self.camera.eye + ray_dir.scale(t);
        let rel = hit_w - tbl_pos;
        let c = (-tbl_yaw).cos();
        let s = (-tbl_yaw).sin();
        let lx = (rel.x * c - rel.y * s) / upm;
        let lz = (rel.x * s + rel.y * c) / upm;
        Some((lx, lz))
    }

    /// Projects a table-local point `(x_m, y_m, z_m)` into window/viewport 2D coordinates.
    pub fn project_pool_to_screen(&self, tid: u32, x_m: f32, y_m: f32, z_m: f32) -> Option<[f32; 2]> {
        let (tbl_pos, tbl_yaw) = self.active_pool_table_transform(tid)?;
        let upm = self.level.units_per_metre.max(1.0);
        let [vx, vy, vw, vh] = self.viewport_rect;
        let vw = vw.max(1.0);
        let vh = vh.max(1.0);
        let aspect = vw / vh;

        let c = tbl_yaw.cos();
        let s = tbl_yaw.sin();
        let lx = x_m * upm;
        let ly = z_m * upm;
        let lz = y_m * upm;
        let p = tbl_pos + Vec3::new(lx * c - ly * s, lx * s + ly * c, lz);
        let vp = self.camera.view_proj(aspect);
        let m = vp.cols;
        let cx = m[0][0] * p.x + m[1][0] * p.y + m[2][0] * p.z + m[3][0];
        let cy = m[0][1] * p.x + m[1][1] * p.y + m[2][1] * p.z + m[3][1];
        let cw = m[0][3] * p.x + m[1][3] * p.y + m[2][3] * p.z + m[3][3];
        if !cw.is_finite() || cw.abs() < 1e-5 {
            return None;
        }
        let ndc_x = cx / cw;
        let ndc_y = cy / cw;
        Some([vx + (ndc_x * 0.5 + 0.5) * vw, vy + (0.5 - ndc_y * 0.5) * vh])
    }

    /// Hovering the unlocked cursor in pool mode raycasts onto the felt plane to aim or
    /// preview the green/red ball-in-hand placement ghost.
    pub fn pool_pointer_hover(&mut self, px: f32, py: f32) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        if self.pool.cue_drag.is_some() || self.pool.charging {
            return;
        }
        let Some((lx, lz)) = self.pick_pool_felt(px, py) else {
            return;
        };
        let mut phase_and_cue = None;
        for (_, st) in self.level.ecs.world.query::<&PoolTableState>().iter() {
            if st.table_id != tid {
                continue;
            }
            let cue = st
                .balls
                .iter()
                .find(|b| b.id == 0)
                .map(|b| (b.x, b.z))
                .unwrap_or((0.0, -TABLE_HALF_LENGTH * 0.5));
            let valid = can_place_cue_at(
                &st.balls,
                lx.clamp(-(TABLE_HALF_WIDTH - BALL_RADIUS), TABLE_HALF_WIDTH - BALL_RADIUS),
                lz.clamp(-(TABLE_HALF_LENGTH - BALL_RADIUS), TABLE_HALF_LENGTH - BALL_RADIUS),
            );
            phase_and_cue = Some((st.phase, cue, valid));
            break;
        }
        let Some((phase, (cx, cz), valid)) = phase_and_cue else {
            return;
        };
        match phase {
            PoolPhase::BallInHand => {
                let gx = lx.clamp(-(TABLE_HALF_WIDTH - BALL_RADIUS), TABLE_HALF_WIDTH - BALL_RADIUS);
                let gz = lz.clamp(-(TABLE_HALF_LENGTH - BALL_RADIUS), TABLE_HALF_LENGTH - BALL_RADIUS);
                self.pool.placement_hover = Some((gx, gz, valid));
            }
            PoolPhase::Aiming | PoolPhase::Waiting => {
                self.pool.placement_hover = None;
                let dx = lx - cx;
                let dz = lz - cz;
                if dx.hypot(dz) > 0.01 {
                    self.pool.aim_angle = dx.atan2(dz);
                }
            }
            _ => {
                self.pool.placement_hover = None;
            }
        }
    }

    /// Starts a `CueDrag` gesture on primary pointer down (or places cue ball in `BallInHand`).
    pub fn pool_drag_start(&mut self, px: f32, py: f32) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        self.pool_pointer_hover(px, py);
        let phase_and_cue = self
            .level
            .ecs
            .world
            .query::<&PoolTableState>()
            .iter()
            .find(|(_, st)| st.table_id == tid)
            .map(|(_, st)| {
                let cue = st
                    .balls
                    .iter()
                    .find(|b| b.id == 0)
                    .map(|b| (b.x, b.z))
                    .unwrap_or((0.0, -TABLE_HALF_LENGTH * 0.5));
                (st.phase, cue)
            });
        let Some((phase, (cx, cz))) = phase_and_cue else {
            return;
        };
        match phase {
            PoolPhase::BallInHand => {
                if let Some((gx, gz, valid)) = self.pool.placement_hover {
                    if valid {
                        self.pool_place_cue_at(gx, gz);
                    }
                } else {
                    self.pool_commit_cue_placement();
                }
            }
            PoolPhase::Aiming | PoolPhase::Waiting => {
                let angle = self.pool.aim_angle;
                let cue_s = self
                    .project_pool_to_screen(tid, cx, FELT_Y, cz)
                    .unwrap_or([px, py]);
                let end_s = self
                    .project_pool_to_screen(
                        tid,
                        cx + angle.sin() * 0.3,
                        FELT_Y,
                        cz + angle.cos() * 0.3,
                    )
                    .unwrap_or([px, py - 40.0]);
                let vh = self.viewport_rect[3].max(240.0);
                self.pool.cue_drag = Some(CueDrag::new([px, py], angle, cue_s, end_s, vh));
                self.pool.aim_power = 0.0;
                self.pool.charging = true;
            }
            _ => {}
        }
    }

    pub fn pool_drag_move(&mut self, px: f32, py: f32) {
        if let Some(ref mut drag) = self.pool.cue_drag {
            self.pool.aim_power = drag.update([px, py]);
        }
    }

    pub fn pool_drag_end(&mut self) {
        let Some(drag) = self.pool.cue_drag.take() else {
            return;
        };
        self.pool.charging = false;
        if drag.power <= 0.0 {
            self.pool.aim_power = 0.0;
            return;
        }
        self.pool.aim_angle = drag.aim_angle;
        self.pool.aim_power = drag.power;
        self.pool_fire_shot(drag.aim_angle, drag.power);
        self.pool.aim_power = 0.0;
    }

    pub fn pool_start_charge(&mut self) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        let phase = self
            .level
            .ecs
            .world
            .query::<&PoolTableState>()
            .iter()
            .find(|(_, st)| st.table_id == tid)
            .map(|(_, st)| st.phase);
        match phase {
            Some(PoolPhase::BallInHand) => {
                if let Some((gx, gz, valid)) = self.pool.placement_hover {
                    if valid {
                        self.pool_place_cue_at(gx, gz);
                    }
                } else {
                    self.pool_commit_cue_placement();
                }
            }
            Some(PoolPhase::Aiming | PoolPhase::Waiting) => {
                self.pool.charging = true;
                self.pool.aim_power = 0.08;
                self.pool.charge_dir = 1.0;
            }
            _ => {}
        }
    }

    pub fn pool_release_shot(&mut self) {
        if self.pool.cue_drag.is_some() {
            self.pool_drag_end();
            return;
        }
        if !self.pool.charging {
            return;
        }
        self.pool.charging = false;
        let angle = self.pool.aim_angle;
        let power = self.pool.aim_power.clamp(0.05, 1.0);
        self.pool_fire_shot(angle, power);
    }

    fn pool_fire_shot(&mut self, angle: f32, power: f32) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        let power = power.clamp(0.05, 1.0);
        if let Some(net) = &mut self.net {
            let _ = net.send_pool_shot(tid, angle, power, self.time_secs as f64);
        } else {
            let _ = self.listen.send_pool_shot(tid, angle, power);
        }
        for (_, st) in self.level.ecs.world.query_mut::<&mut PoolTableState>() {
            if st.table_id == tid {
                if st.phase == PoolPhase::Waiting || st.phase == PoolPhase::Finished {
                    let p1 = if st.house_bot { "House Bot" } else { "p2" };
                    let _ = st.start_match("p1", p1);
                }
                let _ = st.shoot(angle, power);
                break;
            }
        }
    }

    pub fn pool_place_cue_at(&mut self, x: f32, z: f32) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        if let Some(net) = &mut self.net {
            let _ = net.send_pool_place_cue(tid, x, z, self.time_secs as f64);
        } else {
            let _ = self.listen.send_pool_place_cue(tid, x, z);
        }
        for (_, st) in self.level.ecs.world.query_mut::<&mut PoolTableState>() {
            if st.table_id == tid {
                if st.place_cue_ball(x, z) {
                    self.pool.placement_hover = None;
                }
                break;
            }
        }
    }

    pub fn pool_commit_cue_placement(&mut self) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        let cue_xz = self
            .level
            .ecs
            .world
            .query::<&PoolTableState>()
            .iter()
            .find(|(_, st)| st.table_id == tid)
            .and_then(|(_, st)| st.balls.iter().find(|b| b.id == 0).map(|b| (b.x, b.z)));
        if let Some((x, z)) = cue_xz {
            self.pool_place_cue_at(x, z);
        }
    }

    pub fn pool_rerack(&mut self) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        self.pool.charging = false;
        self.pool.cue_drag = None;
        self.pool.placement_hover = None;
        self.pool.aim_angle = 0.0;
        self.pool.aim_power = 0.0;
        if let Some(net) = &mut self.net {
            let _ = net.send_pool_rerack(tid, self.time_secs as f64);
        } else {
            let _ = self.listen.send_pool_rerack(tid);
        }
        for (_, st) in self.level.ecs.world.query_mut::<&mut PoolTableState>() {
            if st.table_id == tid {
                st.reset_rack();
                if st.phase == PoolPhase::Waiting {
                    let p1 = if st.house_bot { "House Bot" } else { "p2" };
                    let _ = st.start_match("p1", p1);
                }
                break;
            }
        }
        self.update_pool_camera_and_visuals(0.0);
    }

    pub fn pool_toggle_bot(&mut self) {
        let Some(tid) = self.pool.active_table_id else {
            return;
        };
        if let Some(net) = &mut self.net {
            let _ = net.send_pool_toggle_bot(tid, self.time_secs as f64);
        } else {
            let _ = self.listen.send_pool_toggle_bot(tid);
        }
    }

    fn update_pool_proximity(&mut self) {
        let upm = self.level.units_per_metre.max(1.0);
        let max_dist = 2.6 * upm;
        let p = self.player.origin;
        let mut best: Option<(u32, f32)> = None;
        for (_, (tf, st)) in self
            .level
            .ecs
            .world
            .query::<(&Transform, &PoolTableState)>()
            .iter()
        {
            let dist = (tf.position.x - p.x).hypot(tf.position.y - p.y);
            if dist <= max_dist && best.is_none_or(|(_, bd)| dist < bd) {
                best = Some((st.table_id, dist));
            }
        }
        self.pool.nearby_table_id = best.map(|(id, _)| id);
    }

    /// Smooth exponential pan-in/pan-out (`1 - exp(-dt_ms * 0.009)`) + full-table framing
    /// angled orbit camera (`43°` FOV, `base_elev = atan2(7.3, 3.8) ≈ 62.5°`, dynamic
    /// aspect-aware bounding-box distance framing all 4 rail corners).
    pub fn update_pool_camera_and_visuals(&mut self, dt: f32) {
        let has_focus = self.pool.active_table_id.is_some();
        let target_t = if has_focus { 1.0 } else { 0.0 };
        if dt > 0.0 {
            let dt_ms = (dt * 1000.0).min(100.0);
            let ease = 1.0 - (-dt_ms * 0.009).exp();
            self.pool.cam_transition += (target_t - self.pool.cam_transition) * ease;
            if (target_t - self.pool.cam_transition).abs() < 0.0005 {
                self.pool.cam_transition = target_t;
            }
            let rig_ease = 1.0 - (-dt * 9.0).exp();
            let pan_ease = 1.0 - (-dt * 6.0).exp();
            self.pool.orbit_yaw += (self.pool.target_orbit_yaw - self.pool.orbit_yaw) * rig_ease;
            self.pool.orbit_tilt += (self.pool.target_orbit_tilt - self.pool.orbit_tilt) * rig_ease;
            self.pool.orbit_zoom += (self.pool.target_orbit_zoom - self.pool.orbit_zoom) * rig_ease;
            self.pool.pan_local[0] +=
                (self.pool.target_pan_local[0] - self.pool.pan_local[0]) * pan_ease;
            self.pool.pan_local[1] +=
                (self.pool.target_pan_local[1] - self.pool.pan_local[1]) * pan_ease;
        }

        let Some(tid) = self.pool.active_table_id.or(self.pool.last_table_id) else {
            return;
        };

        let upm = self.level.units_per_metre.max(1.0);
        let mut found: Option<(Vec3, f32)> = None;
        for (_, (tf, st)) in self
            .level
            .ecs
            .world
            .query_mut::<(&Transform, &mut PoolTableState)>()
        {
            if st.table_id != tid {
                continue;
            }
            if has_focus && matches!(st.phase, PoolPhase::Aiming | PoolPhase::BallInHand) {
                let is_bot_turn = st.house_bot
                    && st.players[st.turn]
                        .as_deref()
                        .is_some_and(|p| p.eq_ignore_ascii_case("House Bot") || p.eq_ignore_ascii_case("bot"));
                if !is_bot_turn {
                    st.cue_yaw = self.pool.aim_angle;
                    st.cue_power = self.pool.aim_power;
                    st.aim_active = true;
                }
            }
            found = Some((tf.position, tf.yaw));
            break;
        }
        let Some((tbl_pos, tbl_yaw)) = found else {
            return;
        };

        if self.pool.cam_transition <= 0.001 && !has_focus {
            self.pool.last_table_id = None;
            self.camera.fov_y_rad = POOL_FPS_FOV_RAD;
            return;
        }

        let to_world = |x_m: f32, y_m: f32, z_m: f32| -> Vec3 {
            let c = tbl_yaw.cos();
            let s = tbl_yaw.sin();
            let lx = x_m * upm;
            let ly = z_m * upm;
            let lz = y_m * upm;
            tbl_pos + Vec3::new(lx * c - ly * s, lx * s + ly * c, lz)
        };

        let aspect = (self.viewport_rect[2].max(320.0) / self.viewport_rect[3].max(240.0)).max(0.5);
        let base_elev = 7.3_f32.atan2(3.8); // ~1.091 rad (62.5 deg)
        let elev = if self.pool.overhead_cam {
            1.48
        } else {
            (base_elev + self.pool.orbit_tilt).clamp(0.45, 1.35)
        };
        let az = self.pool.orbit_yaw;

        // Table-local Y-up unit backward vector from focus toward camera
        let bx = az.sin() * elev.cos();
        let by = elev.sin();
        let bz = -az.cos() * elev.cos();
        let back = [bx, by, bz];
        // right = normalize(cross((0, 1, 0), back)) = normalize((bz, 0, -bx))
        let rlen = bz.hypot(-bx).max(1e-5);
        let right = [bz / rlen, 0.0, -bx / rlen];
        // up = cross(back, right)
        let up = [
            back[1] * right[2] - back[2] * right[1],
            back[2] * right[0] - back[0] * right[2],
            back[0] * right[1] - back[1] * right[0],
        ];

        // Dynamic bounding-box distance framing all 4 rail corners at 43° FOV
        let half_w = TABLE_HALF_WIDTH + RAIL_WIDTH;
        let half_l = TABLE_HALF_LENGTH + RAIL_WIDTH;
        let corner_y = RAIL_TOP_Y - FELT_Y;
        let vertical = (POOL_TABLE_FOV_RAD * 0.5).tan() * 0.9;
        let horizontal = vertical * aspect;
        let mut req_dist = 2.6_f32;
        for sx in [-1.0f32, 1.0] {
            for sz in [-1.0f32, 1.0] {
                let c = [sx * half_w, corner_y, sz * half_l];
                let along_b = c[0] * back[0] + c[1] * back[1] + c[2] * back[2];
                let along_r = (c[0] * right[0] + c[1] * right[1] + c[2] * right[2]).abs();
                let along_u = (c[0] * up[0] + c[1] * up[1] + c[2] * up[2]).abs();
                req_dist = req_dist
                    .max(along_b + along_r / horizontal)
                    .max(along_b + along_u / vertical);
            }
        }
        let dist = req_dist * self.pool.orbit_zoom;
        let focus_y = if self.pool.cutaway {
            FELT_Y + 0.15
        } else {
            FELT_Y
        };
        let fx = self.pool.pan_local[0];
        let fz = self.pool.pan_local[1];
        let eye_local = [fx + back[0] * dist, focus_y + back[1] * dist, fz + back[2] * dist];

        let table_eye = to_world(eye_local[0], eye_local[1], eye_local[2]);
        let table_focus = to_world(fx, focus_y, fz);
        let dir = (table_focus - table_eye).normalize();
        let table_yaw = dir.y.atan2(dir.x);
        let table_pitch = dir.z.clamp(-0.999, 0.999).asin().clamp(-1.52, 1.52);

        let t = self.pool.cam_transition.clamp(0.0, 1.0);
        let fps_eye = self.pool.fps_eye;
        self.camera.eye = Vec3::new(
            fps_eye.x + (table_eye.x - fps_eye.x) * t,
            fps_eye.y + (table_eye.y - fps_eye.y) * t,
            fps_eye.z + (table_eye.z - fps_eye.z) * t,
        );
        let mut dyaw = table_yaw - self.pool.fps_yaw;
        while dyaw > std::f32::consts::PI {
            dyaw -= std::f32::consts::TAU;
        }
        while dyaw < -std::f32::consts::PI {
            dyaw += std::f32::consts::TAU;
        }
        self.camera.yaw = self.pool.fps_yaw + dyaw * t;
        self.camera.pitch = self.pool.fps_pitch + (table_pitch - self.pool.fps_pitch) * t;
        self.camera.fov_y_rad = POOL_FPS_FOV_RAD + (POOL_TABLE_FOV_RAD - POOL_FPS_FOV_RAD) * t;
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
                ConsoleAction::Custom { name, args } => match name.as_str() {
                    "edit" => self.toggle_coopedit(),
                    "save" => self.save_current_wmap(args.first().map(String::as_str)),
                    _ => {}
                },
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
            }
            return !was_paused
                || (self.demo_cam_mode == DemoCamMode::Free && !self.keys.is_empty());
        }

        if self.paused || self.console_open || self.editor_active {
            return false;
        }

        let mut changed = !self.keys.is_empty()
            || self.net.is_some()
            || self.demo_recorder.is_recording()
            || self.pool.is_active()
            || self.pool.is_transitioning();

        let prev_origin = self.player.origin;
        let prev_speed = self.player.horizontal_speed();

        self.pool.fine_aim = self.keys.contains("shift");

        if self.pool.is_active() {
            if self.mouse_locked {
                let (dx, _dy) = mac_mouse::drain_delta();
                if dx != 0.0 {
                    self.pool_orbit_aim(dx);
                    changed = true;
                }
            }

            let tid = self.pool.active_table_id.unwrap();
            let active_phase = self
                .level
                .ecs
                .world
                .query::<&PoolTableState>()
                .iter()
                .find(|(_, st)| st.table_id == tid)
                .map(|(_, st)| st.phase);

            if active_phase == Some(PoolPhase::BallInHand) {
                let fwd = (i32::from(self.keys.contains("w"))
                    - i32::from(self.keys.contains("s"))) as f32;
                let side = (i32::from(self.keys.contains("d"))
                    - i32::from(self.keys.contains("a"))) as f32;
                if fwd != 0.0 || side != 0.0 {
                    let speed = if self.pool.fine_aim { 0.35 } else { 0.85 } * dt;
                    let dx_aim = self.pool.aim_angle.sin();
                    let dz_aim = self.pool.aim_angle.cos();
                    // Right vector in table-local XZ (90 deg clockwise from (sin, cos) is (cos, -sin))
                    let rx = dz_aim;
                    let rz = -dx_aim;
                    let mx = (dx_aim * fwd + rx * side) * speed;
                    let mz = (dz_aim * fwd + rz * side) * speed;
                    for (_, st) in self.level.ecs.world.query_mut::<&mut PoolTableState>() {
                        if st.table_id != tid {
                            continue;
                        }
                        if let Some((cx, cz)) =
                            st.balls.iter().find(|b| b.id == 0).map(|b| (b.x, b.z))
                        {
                            let max_x = TABLE_HALF_WIDTH - BALL_RADIUS - 0.005;
                            let max_z = TABLE_HALF_LENGTH - BALL_RADIUS - 0.005;
                            let nx = (cx + mx).clamp(-max_x, max_x);
                            let nz = (cz + mz).clamp(-max_z, max_z);
                            if can_place_cue_at(&st.balls, nx, nz)
                                && let Some(cue) = st.balls.iter_mut().find(|b| b.id == 0)
                            {
                                cue.x = nx;
                                cue.z = nz;
                                changed = true;
                            }
                        }
                        break;
                    }
                }
            } else {
                let aim_mult = if self.pool.fine_aim { 0.25 } else { 1.0 };
                let aim_step = 1.35 * aim_mult * dt;
                if self.keys.contains("a") || self.keys.contains("left") {
                    self.pool.aim_angle -= aim_step;
                    changed = true;
                }
                if self.keys.contains("d") || self.keys.contains("right") {
                    self.pool.aim_angle += aim_step;
                    changed = true;
                }
            }

            if self.pool.charging && self.pool.cue_drag.is_none() {
                self.pool.aim_power += self.pool.charge_dir * 0.92 * dt;
                if self.pool.aim_power >= 1.0 {
                    self.pool.aim_power = 1.0;
                    self.pool.charge_dir = -1.0;
                } else if self.pool.aim_power <= 0.08 {
                    self.pool.aim_power = 0.08;
                    self.pool.charge_dir = 1.0;
                }
                changed = true;
            }

            let idle_input = GoldSrcMovementInput {
                forward: 0.0,
                side: 0.0,
                yaw: self.camera.yaw,
                jump: false,
                speed_scale: 1.0,
            };
            if let Some(net) = &mut self.net {
                let _ = net.step_input_tick(
                    idle_input,
                    self.camera.pitch,
                    &self.level.collision,
                    now_secs,
                );
            } else {
                self.listen.tick_with_pitch(dt, idle_input, self.camera.pitch);
            }
        } else {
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
            let side =
                (i32::from(self.keys.contains("d")) - i32::from(self.keys.contains("a"))) as f32;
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
                if let Some(net) = &mut self.net {
                    net.client.predictor.config = cfg;
                    let _ = net.step_input_tick(
                        input,
                        self.camera.pitch,
                        &self.level.collision,
                        now_secs,
                    );
                    self.player = net.client.predictor.sim_state;
                } else {
                    // Single-player = in-process loopback ListenServerSession (ZERO SP/MP split!)
                    self.listen.world.move_config = cfg;
                    self.listen.client.predictor.config = cfg;
                    self.listen.tick_with_pitch(dt, input, self.camera.pitch);
                    self.player = self.listen.client.predictor.sim_state;
                }
            }

            self.camera.eye = Vec3::new(
                self.player.origin.x,
                self.player.origin.y,
                self.player.origin.z + EYE_HEIGHT_OFFSET,
            );
            self.peak_speed = self.peak_speed.max(self.player.horizontal_speed());
        }

        // Step ECS pool tables, chess boards, and world entities
        self.level.ecs.step_entities(dt, &self.level.collision);

        // Drain structured PoolAudioEvents & update continuous felt/return rolling loops
        {
            let upm = self.level.units_per_metre.max(1.0);
            let cam_eye = self.camera.eye;
            let mut best_felt = 0.0f32;
            let mut best_ret = 0.0f32;
            let mut best_dist = 30.0f32;
            let mut drained: Vec<(wv_core::entities::pool::PoolAudioEvent, f32)> = Vec::new();
            for (_, (tf, st)) in self
                .level
                .ecs
                .world
                .query_mut::<(&Transform, &mut PoolTableState)>()
            {
                let dist_m = ((tf.position - cam_eye).len() / upm).max(1.0);
                for ev in st.drain_audio_events() {
                    drained.push((ev, dist_m));
                }
                if st.felt_roll_speed > best_felt || st.return_roll_speed > best_ret {
                    best_felt = best_felt.max(st.felt_roll_speed);
                    best_ret = best_ret.max(st.return_roll_speed);
                    best_dist = best_dist.min(dist_m);
                }
            }
            for (ev, dist_m) in drained {
                self.pool_audio.play_event(ev, dist_m);
            }
            self.pool_audio.update_rolling(best_felt, best_ret, best_dist);
        }

        // Step NetClient if connected and sync authoritative `.wmap`, Pool tables, + walkthrough portals
        let portal_hit = if let Some(net) = &mut self.net {
            net.poll(&self.level.collision, now_secs, dt);
            if net.apply_pool_syncs(&mut self.level.ecs) {
                changed = true;
            }
            net.take_portal_transition()
        } else {
            if self.listen.apply_pool_syncs(&mut self.level.ecs) {
                changed = true;
            }
            self.listen.take_portal_transition()
        };
        self.sync_wmap_from_session();

        if self.pool.is_active() || self.pool.is_transitioning() {
            self.update_pool_camera_and_visuals(dt);
        }
        if !self.pool.is_active() {
            self.update_pool_proximity();
        }

        if let Some((target_map, _target_spawn)) = portal_hit
            && let Some(next_id) = MapId::from_name(&target_map)
        {
            self.switch_map(next_id);
            changed = true;
        }

        if self.coopedit.active {
            self.update_coopedit_hover();
        }

        // Record demo frame if recording
        if self.demo_recorder.is_recording() {
            let frame = DemoFrame {
                time: self.time_secs,
                sky_time: self.sky_time_override.unwrap_or(self.level.sky_time),
                players: vec![PlayerFrame {
                    peer_id: LOCAL_PEER_ID,
                    pos: self.player.origin,
                    yaw: self.camera.yaw,
                    pitch: self.camera.pitch,
                    health: 100,
                    flags: 0,
                    arch_idx: 0,
                    combo: 0,
                }],
                bags: Vec::new(),
                events: Vec::new(),
                inputs: Vec::new(),
            };
            self.demo_recorder.push_frame(frame);
        }

        let moved_player = (self.player.origin - prev_origin).len() > 1e-3
            || (self.player.horizontal_speed() - prev_speed).abs() > 0.25
            || self.player.velocity.len() > 0.1;
        changed |= moved_player;

        changed
    }

    pub fn apply_scene(&mut self, scene_name: &str) {
        match scene_name {
            "hud" => {
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.coopedit.active = false;
                self.coopedit.radial_open = false;
                self.compare_quad = false;
                self.demo_player = None;
            }
            "hall" => {
                self.switch_map(MapId::Hall);
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.coopedit.active = false;
                self.coopedit.radial_open = false;
                self.compare_quad = false;
                self.demo_player = None;
                self.pool = PoolPlayState::default();
            }
            "pool" | "pool_overhead" | "pool_cutaway" => {
                self.switch_map(MapId::Hall);
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.coopedit.active = false;
                self.coopedit.radial_open = false;
                self.compare_quad = false;
                self.demo_player = None;
                let first_tid = self
                    .level
                    .ecs
                    .world
                    .query::<&PoolTableState>()
                    .iter()
                    .map(|(_, st)| st.table_id)
                    .min();
                if let Some(tid) = first_tid {
                    self.enter_pool_table(tid);
                    self.pool.cam_transition = 1.0;
                    self.pool.aim_angle = if scene_name == "pool_overhead" { 0.0 } else { 0.035 };
                    self.pool.aim_power = 0.52;
                    self.pool.overhead_cam = scene_name == "pool_overhead";
                    if scene_name == "pool_cutaway" {
                        self.pool.cutaway = true;
                        self.pool.orbit_yaw = 0.72;
                        self.pool.target_orbit_yaw = 0.72;
                        self.pool.orbit_tilt = -0.45;
                        self.pool.target_orbit_tilt = -0.45;
                        self.pool.orbit_zoom = 0.92;
                        self.pool.target_orbit_zoom = 0.92;
                        // Place 2 balls visibly mid-drop / rolling down the internal return chutes
                        // and 1 ball settled in the +X return tray!
                        for (_, st) in self.level.ecs.world.query_mut::<&mut PoolTableState>() {
                            if st.table_id != tid {
                                continue;
                            }
                            if let Some(b1) = st.balls.iter_mut().find(|b| b.id == 1) {
                                b1.pocketed = true;
                                b1.stage = BallStage::Return;
                                b1.chute_pocket = 5;
                                b1.x = 0.42;
                                b1.y = 0.578 + BALL_RADIUS;
                                b1.z = 0.78;
                                b1.vx = -0.45;
                                b1.vz = -0.82;
                            }
                            if let Some(b2) = st.balls.iter_mut().find(|b| b.id == 2) {
                                b2.pocketed = true;
                                b2.stage = BallStage::Return;
                                b2.chute_pocket = 0;
                                b2.return_hit_floor = true;
                                b2.x = 0.14;
                                b2.y = 0.430 + BALL_RADIUS;
                                b2.z = -0.04;
                                b2.vx = 0.95;
                                b2.vz = 0.0;
                            }
                            if let Some(b3) = st.balls.iter_mut().find(|b| b.id == 3) {
                                b3.pocketed = true;
                                b3.stage = BallStage::Stored;
                                let slot = wv_core::entities::pool::stored_ball_position(3);
                                b3.x = slot[0];
                                b3.y = slot[1];
                                b3.z = slot[2];
                            }
                            break;
                        }
                    }
                    self.update_pool_camera_and_visuals(0.0);
                }
            }
            "surf" => {
                self.switch_map(MapId::Surf);
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.coopedit.active = false;
                self.coopedit.radial_open = false;
                self.compare_quad = false;
                self.demo_player = None;
            }
            "coopedit" => {
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.compare_quad = false;
                self.demo_player = None;
                self.coopedit.active = true;
                self.coopedit.radial_open = false;
                self.coopedit.tool = CoopeditTool::FacePull;
                // Place a clean architectural demo brush in front of the player so the hovered face,
                // HDR cyan wireframe, and all 6 diegetic 3D face handles are unmistakably visible.
                let fwd = Vec3::new(self.camera.yaw.cos(), self.camera.yaw.sin(), 0.0).normalize();
                let center = self.player.origin + fwd.scale(192.0);
                let demo_id = self.level.wmap.next_brush_id();
                self.dispatch_brush_op(BrushOp::Place(WorldBrush {
                    id: demo_id,
                    shape: BrushShape::Box,
                    mins: Vec3::new(center.x - 40.0, center.y - 40.0, 0.0),
                    maxs: Vec3::new(center.x + 40.0, center.y + 40.0, 72.0),
                    material: "concrete".to_string(),
                    tint: [1.0; 4],
                    collision_mask: CollisionMask::ALL,
                }));
                self.camera.pitch = -0.14;
                self.coopedit.hovered_brush_id = Some(demo_id);
                self.coopedit.hovered_face = Some(2); // front -Y face facing spawn
                self.coopedit.selected_brush_id = Some(demo_id);
            }
            "radial" => {
                self.paused = false;
                self.console_open = false;
                self.editor_active = false;
                self.compare_quad = false;
                self.demo_player = None;
                self.coopedit.active = true;
                self.coopedit.radial_open = true;
                self.coopedit.tool = CoopeditTool::FacePull;
                self.coopedit.outer_mode = CoopeditOuterMode::ShapesAndEntities;
                self.camera.pitch = -0.12;
                self.update_coopedit_hover();
                self.coopedit.selected_brush_id = self.coopedit.hovered_brush_id;
            }
            "console" => {
                self.paused = false;
                self.editor_active = false;
                self.coopedit.active = false;
                self.coopedit.radial_open = false;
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
                self.pause_tab = PauseTab::Render;
                self.console_open = false;
                self.editor_active = false;
                self.coopedit.radial_open = false;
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
                if let Some(frame) = player.sample_at(4.2)
                    && let Some(p) = frame.players.first()
                {
                    self.camera.eye = Vec3::new(p.pos.x, p.pos.y, p.pos.z + EYE_HEIGHT_OFFSET);
                    self.camera.yaw = p.yaw;
                    self.camera.pitch = p.pitch;
                }
                self.demo_player = Some(player);
                self.demo_cam_mode = DemoCamMode::Pov;
                self.demo_status = "hall_highlight.wvdemo".into();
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

fn build_synthetic_demo(map_id: MapId, spawn: Vec3, yaw: f32, upm: f32) -> DemoRecording {
    let mut rec = DemoRecording::new(map_id.slug(), "0.1.0", 30.0);
    for i in 0..=120 {
        let t = i as f32 * 0.1;
        let fwd = Vec3::new(yaw.cos(), yaw.sin(), 0.0);
        let p_pos = spawn + fwd.scale((t * 1.4).sin() * 1.5 * upm);
        rec.frames.push(DemoFrame {
            time: t,
            sky_time: 0.17 + t * 0.004,
            players: vec![PlayerFrame {
                peer_id: 1,
                pos: p_pos,
                yaw: yaw + (t * 0.4).sin() * 0.15,
                pitch: -0.05,
                health: 100,
                flags: 0,
                arch_idx: 0,
                combo: 0,
            }],
            bags: Vec::new(),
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
