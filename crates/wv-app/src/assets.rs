//! Embedded `.bsp`30 World rooms and generic Valve 220 `.map` level loading.

use wv_core::bsp30::{Bsp30World, BspRenderData, RgbaImage};
use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::valve_map::{MapWorldConfig, ParsedValveMap, populate_ecs_from_bsp};
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_render::bsp::SkyMode;
use wv_render::sky::{HorizonStyle, SkyParams};

pub const WORLD_BSP_UNITS_PER_METRE: f32 = 60.0;

const HALL_BSP: &[u8] = include_bytes!("../../../apps/world/content/hall.bsp");
const SURF_BSP: &[u8] = include_bytes!("../../../apps/world/content/surf.bsp");
const GARDEN_BSP: &[u8] = include_bytes!("../../../apps/world/content/systems-garden.bsp");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MapId {
    Hall,
    Surf,
    SystemsGarden,
}

impl MapId {
    pub const WORLD_MAPS: &'static [MapId] = &[
        MapId::Hall,
        MapId::Surf,
        MapId::SystemsGarden,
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
            _ => None,
        }
    }

    pub fn slug(self) -> &'static str {
        match self {
            Self::Hall => "hall",
            Self::Surf => "surf",
            Self::SystemsGarden => "systems-garden",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Hall => "Pool Hall",
            Self::Surf => "Surf Arena",
            Self::SystemsGarden => "Systems Garden",
        }
    }

    pub fn units_per_metre(self) -> f32 {
        WORLD_BSP_UNITS_PER_METRE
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
    pub fn sky_params(
        &self,
        mode: SkyMode,
        time_secs: f32,
        sky_time_override: Option<f32>,
        clouds_override: Option<f32>,
    ) -> SkyParams {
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

pub fn load_map_level(map_id: MapId) -> Result<LoadedLevel, String> {
    let bytes = match map_id {
        MapId::Hall => HALL_BSP,
        MapId::Surf => SURF_BSP,
        MapId::SystemsGarden => GARDEN_BSP,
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

/// Loads a generic Valve 220 `.map` source string (e.g. from Worldview export or custom maps).
pub fn load_valve_map_level(
    map_id: MapId,
    src: &str,
    textures: Vec<RgbaImage>,
) -> Result<LoadedLevel, String> {
    let parsed = ParsedValveMap::parse(src)?;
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
