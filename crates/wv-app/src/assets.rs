//! Embedded `.bsp`30 and Valve 220 `.map` + texture assets for self-contained native binaries.

use std::collections::HashSet;
use wv_core::bsp30::{Bsp30World, BspRenderData, RgbaImage};
use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::valve_map::{MapWorldConfig, ParsedValveMap, decode_png_rgba, populate_ecs_from_bsp};
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_render::bsp::SkyMode;
use wv_render::sky::{HorizonStyle, SkyParams};

pub const WORLD_BSP_UNITS_PER_METRE: f32 = 60.0;

const HALL_BSP: &[u8] = include_bytes!("../../../apps/world/content/hall.bsp");
const SURF_BSP: &[u8] = include_bytes!("../../../apps/world/content/surf.bsp");
const GARDEN_BSP: &[u8] = include_bytes!("../../../apps/world/content/systems-garden.bsp");

const ALLEY_YARD_MAP: &str = include_str!("../../../assets/footbag/maps/alley_yard.map");
const ARENA_TEST_MAP: &str = include_str!("../../../assets/footbag/maps/arena_test.map");
const DEV_MAP: &str = include_str!("../../../assets/footbag/maps/dev_map.map");

/// All 58 PNG textures from `assets/footbag/textures/` embedded self-contained.
pub const FOOTBAG_TEXTURES: &[(&str, &[u8])] = &[
    ("clip", include_bytes!("../../../assets/footbag/textures/clip.png")),
    ("origin", include_bytes!("../../../assets/footbag/textures/origin.png")),
    ("skip", include_bytes!("../../../assets/footbag/textures/skip.png")),
    ("dev/dev_dark_1", include_bytes!("../../../assets/footbag/textures/dev/dev_dark_1.png")),
    ("dev/dev_dark_2", include_bytes!("../../../assets/footbag/textures/dev/dev_dark_2.png")),
    ("dev/dev_dark_3", include_bytes!("../../../assets/footbag/textures/dev/dev_dark_3.png")),
    ("dev/dev_green_1", include_bytes!("../../../assets/footbag/textures/dev/dev_green_1.png")),
    ("dev/dev_green_2", include_bytes!("../../../assets/footbag/textures/dev/dev_green_2.png")),
    ("dev/dev_green_3", include_bytes!("../../../assets/footbag/textures/dev/dev_green_3.png")),
    ("dev/dev_light_1", include_bytes!("../../../assets/footbag/textures/dev/dev_light_1.png")),
    ("dev/dev_light_2", include_bytes!("../../../assets/footbag/textures/dev/dev_light_2.png")),
    ("dev/dev_light_3", include_bytes!("../../../assets/footbag/textures/dev/dev_light_3.png")),
    ("dev/dev_orange_1", include_bytes!("../../../assets/footbag/textures/dev/dev_orange_1.png")),
    ("dev/dev_orange_2", include_bytes!("../../../assets/footbag/textures/dev/dev_orange_2.png")),
    ("dev/dev_orange_3", include_bytes!("../../../assets/footbag/textures/dev/dev_orange_3.png")),
    ("dev/dev_purple_1", include_bytes!("../../../assets/footbag/textures/dev/dev_purple_1.png")),
    ("dev/dev_purple_2", include_bytes!("../../../assets/footbag/textures/dev/dev_purple_2.png")),
    ("dev/dev_purple_3", include_bytes!("../../../assets/footbag/textures/dev/dev_purple_3.png")),
    ("dev/dev_red_1", include_bytes!("../../../assets/footbag/textures/dev/dev_red_1.png")),
    ("dev/dev_red_2", include_bytes!("../../../assets/footbag/textures/dev/dev_red_2.png")),
    ("dev/dev_red_3", include_bytes!("../../../assets/footbag/textures/dev/dev_red_3.png")),
    ("tools/bagclip", include_bytes!("../../../assets/footbag/textures/tools/bagclip.png")),
    ("tools/clip", include_bytes!("../../../assets/footbag/textures/tools/clip.png")),
    ("tools/origin", include_bytes!("../../../assets/footbag/textures/tools/origin.png")),
    ("tools/playerclip", include_bytes!("../../../assets/footbag/textures/tools/playerclip.png")),
    ("tools/skip", include_bytes!("../../../assets/footbag/textures/tools/skip.png")),
    ("tools/skybox", include_bytes!("../../../assets/footbag/textures/tools/skybox.png")),
    ("tools/trigger", include_bytes!("../../../assets/footbag/textures/tools/trigger.png")),
    ("urban/asphalt_dark", include_bytes!("../../../assets/footbag/textures/urban/asphalt_dark.png")),
    ("urban/brutalist_ribbed", include_bytes!("../../../assets/footbag/textures/urban/brutalist_ribbed.png")),
    ("urban/concrete_facade", include_bytes!("../../../assets/footbag/textures/urban/concrete_facade.png")),
    ("urban/concrete_floor", include_bytes!("../../../assets/footbag/textures/urban/concrete_floor.png")),
    ("urban/concrete_slab", include_bytes!("../../../assets/footbag/textures/urban/concrete_slab.png")),
    ("urban/concrete_trim", include_bytes!("../../../assets/footbag/textures/urban/concrete_trim.png")),
    ("urban/concrete_wall", include_bytes!("../../../assets/footbag/textures/urban/concrete_wall.png")),
    ("urban/corrugated_steel", include_bytes!("../../../assets/footbag/textures/urban/corrugated_steel.png")),
    ("urban/dark_steel_plate", include_bytes!("../../../assets/footbag/textures/urban/dark_steel_plate.png")),
    ("urban/weathered_brick", include_bytes!("../../../assets/footbag/textures/urban/weathered_brick.png")),
    ("urban/maps/asphalt_dark_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/asphalt_dark_normal.png")),
    ("urban/maps/asphalt_dark_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/asphalt_dark_roughness.png")),
    ("urban/maps/brutalist_ribbed_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/brutalist_ribbed_normal.png")),
    ("urban/maps/brutalist_ribbed_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/brutalist_ribbed_roughness.png")),
    ("urban/maps/concrete_facade_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_facade_normal.png")),
    ("urban/maps/concrete_facade_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_facade_roughness.png")),
    ("urban/maps/concrete_floor_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_floor_normal.png")),
    ("urban/maps/concrete_floor_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_floor_roughness.png")),
    ("urban/maps/concrete_slab_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_slab_normal.png")),
    ("urban/maps/concrete_slab_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_slab_roughness.png")),
    ("urban/maps/concrete_trim_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_trim_normal.png")),
    ("urban/maps/concrete_trim_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_trim_roughness.png")),
    ("urban/maps/concrete_wall_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_wall_normal.png")),
    ("urban/maps/concrete_wall_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/concrete_wall_roughness.png")),
    ("urban/maps/corrugated_steel_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/corrugated_steel_normal.png")),
    ("urban/maps/corrugated_steel_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/corrugated_steel_roughness.png")),
    ("urban/maps/dark_steel_plate_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/dark_steel_plate_normal.png")),
    ("urban/maps/dark_steel_plate_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/dark_steel_plate_roughness.png")),
    ("urban/maps/weathered_brick_normal", include_bytes!("../../../assets/footbag/textures/urban/maps/weathered_brick_normal.png")),
    ("urban/maps/weathered_brick_roughness", include_bytes!("../../../assets/footbag/textures/urban/maps/weathered_brick_roughness.png")),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MapId {
    Hall,
    Surf,
    SystemsGarden,
    AlleyYard,
    ArenaTest,
    DevMap,
}

impl MapId {
    pub const WORLD_MAPS: &'static [MapId] = &[
        MapId::Hall,
        MapId::Surf,
        MapId::SystemsGarden,
        MapId::AlleyYard,
        MapId::ArenaTest,
        MapId::DevMap,
    ];

    pub const FOOTBAG_MAPS: &'static [MapId] = &[
        MapId::AlleyYard,
        MapId::ArenaTest,
        MapId::DevMap,
    ];

    pub fn from_name(raw: &str) -> Option<Self> {
        let norm = raw
            .trim()
            .to_ascii_lowercase()
            .trim_end_matches(".bsp")
            .trim_end_matches(".map")
            .to_string();
        match norm.as_str() {
            "hall" | "pool_hall" | "poolhall" => Some(Self::Hall),
            "surf" | "surf_arena" => Some(Self::Surf),
            "systems-garden" | "systems_garden" | "garden" => Some(Self::SystemsGarden),
            "alley_yard" | "alley-yard" | "alley" => Some(Self::AlleyYard),
            "arena_test" | "arena-test" | "arena" => Some(Self::ArenaTest),
            "dev_map" | "dev-map" | "dev" | "dev_hub" => Some(Self::DevMap),
            _ => None,
        }
    }

    pub fn slug(self) -> &'static str {
        match self {
            Self::Hall => "hall",
            Self::Surf => "surf",
            Self::SystemsGarden => "systems-garden",
            Self::AlleyYard => "alley_yard",
            Self::ArenaTest => "arena_test",
            Self::DevMap => "dev_map",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Hall => "Pool Hall",
            Self::Surf => "Surf Arena",
            Self::SystemsGarden => "Systems Garden",
            Self::AlleyYard => "Alley Yard",
            Self::ArenaTest => "Arena Test",
            Self::DevMap => "Dev Hub",
        }
    }

    pub fn is_bsp(self) -> bool {
        matches!(self, Self::Hall | Self::Surf | Self::SystemsGarden)
    }

    pub fn is_footbag_map(self) -> bool {
        !self.is_bsp()
    }

    pub fn units_per_metre(self) -> f32 {
        if self.is_bsp() {
            WORLD_BSP_UNITS_PER_METRE
        } else {
            UNITS_PER_METRE
        }
    }
}

pub struct LoadedLevel {
    pub map_id: MapId,
    pub render: BspRenderData,
    pub collision: CollisionWorld,
    pub ecs: EcsWorld,
    pub units_per_metre: f32,
    pub spawn_origin: Vec3,
    pub spawn_yaw: f32,
    pub map_config: MapWorldConfig,
    pub horizon_style: HorizonStyle,
}

impl LoadedLevel {
    pub fn sky_params(&self, mode: SkyMode, time_secs: f32, sky_time_override: Option<f32>, clouds_override: Option<f32>) -> SkyParams {
        SkyParams {
            mode,
            sky_time: sky_time_override.unwrap_or(self.map_config.sky_time),
            sky_clouds: clouds_override.unwrap_or(self.map_config.sky_clouds),
            sky_aurora: self.map_config.sky_aurora,
            sky_stars: self.map_config.sky_stars,
            sun_azimuth_deg: self.map_config.sun_yaw + 42.0,
            time_secs,
        }
    }
}

fn normalize_tex_key(name: &str) -> String {
    let trimmed = name.trim().replace('\\', "/").to_ascii_lowercase();
    let no_prefix = trimmed.strip_prefix("textures/").unwrap_or(&trimmed);
    no_prefix.strip_suffix(".png").unwrap_or(no_prefix).to_string()
}

pub fn decode_textures_for_map(map: &ParsedValveMap) -> Vec<RgbaImage> {
    let needed: HashSet<String> = map
        .visible_faces
        .iter()
        .filter(|f| !f.is_skybox)
        .map(|f| normalize_tex_key(&f.texture))
        .collect();

    let mut out = Vec::new();
    for &(name, bytes) in FOOTBAG_TEXTURES {
        if needed.contains(name)
            && let Ok(img) = decode_png_rgba(name, bytes)
        {
            out.push(img);
        }
    }
    out
}

pub fn load_map_level(map_id: MapId) -> Result<LoadedLevel, String> {
    match map_id {
        MapId::Hall | MapId::Surf | MapId::SystemsGarden => {
            let bytes = match map_id {
                MapId::Hall => HALL_BSP,
                MapId::Surf => SURF_BSP,
                MapId::SystemsGarden => GARDEN_BSP,
                _ => unreachable!(),
            };
            let world = Bsp30World::parse(bytes)?;
            let upm = WORLD_BSP_UNITS_PER_METRE;
            let mut ecs = EcsWorld::new_with_scale(upm);
            populate_ecs_from_bsp(&world, &mut ecs, upm);
            let spawn_origin = world.render.spawn_origin;
            let spawn_yaw = world.render.spawn_yaw;
            let horizon_style = if map_id == MapId::Surf {
                HorizonStyle::Surf
            } else {
                HorizonStyle::None
            };
            Ok(LoadedLevel {
                map_id,
                render: world.render,
                collision: CollisionWorld::Bsp(world.collision),
                ecs,
                units_per_metre: upm,
                spawn_origin,
                spawn_yaw,
                map_config: MapWorldConfig::default(),
                horizon_style,
            })
        }
        MapId::AlleyYard | MapId::ArenaTest | MapId::DevMap => {
            let src = match map_id {
                MapId::AlleyYard => ALLEY_YARD_MAP,
                MapId::ArenaTest => ARENA_TEST_MAP,
                MapId::DevMap => DEV_MAP,
                _ => unreachable!(),
            };
            let parsed = ParsedValveMap::parse(src)?;
            let textures = decode_textures_for_map(&parsed);
            let render = parsed.to_bsp_render_data(textures);
            let upm = UNITS_PER_METRE;
            let mut ecs = EcsWorld::new_with_scale(upm);
            parsed.populate_ecs(&mut ecs, upm);
            let horizon_style = parsed
                .sky_camera
                .as_ref()
                .map(|sc| HorizonStyle::from_name(&sc.camera.horizon_style))
                .unwrap_or(HorizonStyle::None);
            let spawn_origin = parsed.spawn_origin;
            let spawn_yaw = parsed.spawn_yaw;
            let map_config = parsed.config.clone();
            let collision = parsed.into_collision_world();
            Ok(LoadedLevel {
                map_id,
                render,
                collision,
                ecs,
                units_per_metre: upm,
                spawn_origin,
                spawn_yaw,
                map_config,
                horizon_style,
            })
        }
    }
}
