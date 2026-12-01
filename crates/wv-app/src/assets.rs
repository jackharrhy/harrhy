//! Embedded KV3 `.wmat` material registry and `.wmap` World rooms.

use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::wmap::{SkyMode as WmapSkyMode, WorldMap};
use wv_core::wmat::MaterialRegistry;
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_render::camera::SkyMode;
use wv_render::sky::{HorizonStyle, SkyParams};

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

pub const MATERIAL_IDS: &[&str] = &[
    "concrete",
    "brick",
    "wood_floor",
    "wood_ceiling",
    "wainscot",
    "steel",
    "felt",
    "asphalt",
    "water",
    "lamp_warm",
    "portal_glow",
];

pub fn embedded_materials() -> MaterialRegistry {
    let mut reg = MaterialRegistry::with_builtin_defaults();
    for &(id, src) in EMBEDDED_WMATS {
        let _ = reg.load_kv3_str(src, id);
    }
    reg
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MapId {
    Sandbox,
    Hall,
    Surf,
    SystemsGarden,
}

impl MapId {
    pub const WORLD_MAPS: &'static [MapId] = &[
        MapId::Sandbox,
        MapId::Hall,
        MapId::Surf,
        MapId::SystemsGarden,
    ];

    pub fn from_name(raw: &str) -> Option<Self> {
        let norm = raw
            .trim()
            .to_ascii_lowercase()
            .trim_end_matches(".wmap")
            .to_string();
        match norm.as_str() {
            "sandbox" | "flat" | "canvas" => Some(Self::Sandbox),
            "hall" | "pool_hall" | "poolhall" => Some(Self::Hall),
            "surf" | "surf_arena" => Some(Self::Surf),
            "systems-garden" | "systems_garden" | "garden" => Some(Self::SystemsGarden),
            _ => None,
        }
    }

    pub fn slug(self) -> &'static str {
        match self {
            Self::Sandbox => "sandbox",
            Self::Hall => "hall",
            Self::Surf => "surf",
            Self::SystemsGarden => "systems-garden",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Sandbox => "Sandbox",
            Self::Hall => "Pool Hall",
            Self::Surf => "Surf Arena",
            Self::SystemsGarden => "Systems Garden",
        }
    }

    pub fn units_per_metre(self) -> f32 {
        UNITS_PER_METRE
    }
}

pub struct LoadedLevel {
    pub map_id: MapId,
    pub wmap: WorldMap,
    pub collision: CollisionWorld,
    pub ecs: EcsWorld,
    pub units_per_metre: f32,
    pub spawn_origin: Vec3,
    pub spawn_yaw: f32,
    pub sky_time: f32,
    pub sky_clouds: f32,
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
        let is_day = self.wmap.sky_mode == WmapSkyMode::Day;
        SkyParams {
            mode,
            sky_time: sky_time_override.unwrap_or(self.sky_time),
            sky_clouds: clouds_override.unwrap_or(self.sky_clouds),
            sky_aurora: if is_day { 0.0 } else { 0.28 },
            sky_stars: if is_day { 0.0 } else { 0.72 },
            sun_azimuth_deg: 42.0,
            time_secs,
        }
    }

    pub fn apply_wmap_update(&mut self, wmap: WorldMap) {
        self.collision = wmap.to_collision_world();
        self.wmap = wmap;
    }
}

pub fn load_map_level(map_id: MapId) -> Result<LoadedLevel, String> {
    let src = match map_id {
        MapId::Sandbox => SANDBOX_WMAP,
        MapId::Hall => HALL_WMAP,
        MapId::Surf => SURF_WMAP,
        MapId::SystemsGarden => GARDEN_WMAP,
    };
    let wmap = WorldMap::from_kv3_str(src)?;
    let mut ecs = EcsWorld::new();
    wmap.populate_ecs(&mut ecs);
    let (spawn_origin, spawn_yaw) = wmap
        .first_player_spawn()
        .unwrap_or((Vec3::new(0.0, 0.0, 36.0), 0.0));
    let collision = wmap.to_collision_world();
    let sky_time = match wmap.sky_mode {
        WmapSkyMode::Day => 0.35,
        WmapSkyMode::Dusk => 0.72,
        WmapSkyMode::Night => 0.12,
        WmapSkyMode::Indoor => 0.17,
    };
    let horizon_style = match map_id {
        MapId::Sandbox => HorizonStyle::None,
        MapId::Surf => HorizonStyle::Surf,
        MapId::SystemsGarden => HorizonStyle::City,
        MapId::Hall => HorizonStyle::None,
    };
    Ok(LoadedLevel {
        map_id,
        wmap,
        collision,
        ecs,
        units_per_metre: UNITS_PER_METRE,
        spawn_origin,
        spawn_yaw,
        sky_time,
        sky_clouds: 0.56,
        horizon_style,
    })
}
