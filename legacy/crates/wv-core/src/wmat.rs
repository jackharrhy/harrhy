//! Data-driven World material (`.wmat`) definitions and registry.
//!
//! Loaded from Source 2 KV3 `.wmat` files (`// world format:mat version:1`) with
//! deterministic built-in defaults for all standard architectural and gameplay materials.

use crate::collision::CollisionMask;
use crate::kv3::{self, KvDocument, KvValue};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Procedural triplanar surface pattern evaluated in the Wave 3 forward shader.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u32)]
pub enum ProceduralPattern {
    #[default]
    Solid = 0,
    Brick = 1,
    WoodPlanks = 2,
    Concrete = 3,
    Tile = 4,
    Felt = 5,
    Steel = 6,
    Wainscot = 7,
    Asphalt = 8,
    Water = 9,
    Glass = 10,
}

impl ProceduralPattern {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Solid => "solid",
            Self::Brick => "brick",
            Self::WoodPlanks => "wood_planks",
            Self::Concrete => "concrete",
            Self::Tile => "tile",
            Self::Felt => "felt",
            Self::Steel => "steel",
            Self::Wainscot => "wainscot",
            Self::Asphalt => "asphalt",
            Self::Water => "water",
            Self::Glass => "glass",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "solid" => Some(Self::Solid),
            "brick" => Some(Self::Brick),
            "wood_planks" | "wood" | "planks" => Some(Self::WoodPlanks),
            "concrete" => Some(Self::Concrete),
            "tile" => Some(Self::Tile),
            "felt" => Some(Self::Felt),
            "steel" | "metal" => Some(Self::Steel),
            "wainscot" => Some(Self::Wainscot),
            "asphalt" => Some(Self::Asphalt),
            "water" => Some(Self::Water),
            "glass" => Some(Self::Glass),
            _ => None,
        }
    }

    pub const fn to_u32(self) -> u32 {
        self as u32
    }
}

/// Data-driven triplanar material definition (`.wmat`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldMaterial {
    pub id: String,
    pub albedo: [f32; 4],
    pub emissive: [f32; 3],
    pub roughness: f32,
    pub metallic: f32,
    pub uv_scale: f32,
    pub procedural_pattern: ProceduralPattern,
    pub collision_mask: CollisionMask,
    pub surface_tag: String,
}

impl Default for WorldMaterial {
    fn default() -> Self {
        Self {
            id: "concrete".to_string(),
            albedo: [0.68, 0.67, 0.64, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.85,
            metallic: 0.04,
            uv_scale: 0.015,
            procedural_pattern: ProceduralPattern::Concrete,
            collision_mask: CollisionMask::ALL,
            surface_tag: "concrete".to_string(),
        }
    }
}

impl WorldMaterial {
    pub fn to_kv3(&self) -> KvDocument {
        let root = KvValue::object(vec![
            ("id", KvValue::Str(self.id.clone())),
            ("albedo", KvValue::Color(self.albedo)),
            (
                "emissive",
                KvValue::Vec3(self.emissive),
            ),
            ("roughness", KvValue::Float(f64::from(self.roughness))),
            ("metallic", KvValue::Float(f64::from(self.metallic))),
            ("uv_scale", KvValue::Float(f64::from(self.uv_scale))),
            (
                "procedural_pattern",
                KvValue::Str(self.procedural_pattern.as_str().to_string()),
            ),
            (
                "collision_mask",
                KvValue::Str(collision_mask_to_str(self.collision_mask).to_string()),
            ),
            ("surface_tag", KvValue::Str(self.surface_tag.clone())),
        ]);
        KvDocument::new("mat", 1, root)
    }

    pub fn to_kv3_string(&self) -> String {
        self.to_kv3().to_kv3_string()
    }

    pub fn from_kv3(doc: &KvDocument, fallback_id: &str) -> Result<Self, String> {
        let root = &doc.root;
        if root.as_object().is_none() {
            return Err("expected KV3 object at root of .wmat".into());
        }
        let id = root
            .get("id")
            .and_then(KvValue::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| fallback_id.to_string());
        if id.is_empty() {
            return Err(".wmat material missing `id`".into());
        }
        let albedo = root
            .get("albedo")
            .and_then(KvValue::as_color)
            .unwrap_or([0.68, 0.67, 0.64, 1.0]);
        let emissive = root
            .get("emissive")
            .and_then(KvValue::as_color_rgb)
            .unwrap_or([0.0, 0.0, 0.0]);
        let roughness = root
            .get("roughness")
            .and_then(KvValue::as_f32)
            .unwrap_or(0.85)
            .clamp(0.02, 1.0);
        let metallic = root
            .get("metallic")
            .and_then(KvValue::as_f32)
            .unwrap_or(0.04)
            .clamp(0.0, 1.0);
        let uv_scale = root
            .get("uv_scale")
            .and_then(KvValue::as_f32)
            .unwrap_or(0.015)
            .max(1e-4);
        let procedural_pattern = root
            .get("procedural_pattern")
            .and_then(KvValue::as_str)
            .and_then(ProceduralPattern::parse)
            .unwrap_or(ProceduralPattern::Solid);
        let collision_mask = root
            .get("collision_mask")
            .map(parse_collision_mask)
            .unwrap_or(CollisionMask::ALL);
        let surface_tag = root
            .get("surface_tag")
            .and_then(KvValue::as_str)
            .unwrap_or("concrete")
            .to_string();

        Ok(Self {
            id,
            albedo,
            emissive,
            roughness,
            metallic,
            uv_scale,
            procedural_pattern,
            collision_mask,
            surface_tag,
        })
    }

    pub fn from_kv3_str(src: &str, fallback_id: &str) -> Result<Self, String> {
        let doc = kv3::parse_document(src).map_err(|e| e.to_string())?;
        Self::from_kv3(&doc, fallback_id)
    }
}

pub fn collision_mask_to_str(mask: CollisionMask) -> &'static str {
    if mask == CollisionMask::ALL {
        "all"
    } else if mask == CollisionMask::PLAYER {
        "player"
    } else if mask == CollisionMask::BAG {
        "bag"
    } else {
        "none"
    }
}

pub fn parse_collision_mask(val: &KvValue) -> CollisionMask {
    if let Some(i) = val.as_i64() {
        return CollisionMask((i as u8) & CollisionMask::ALL.0);
    }
    match val
        .as_str()
        .unwrap_or("all")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "none" | "nonsolid" | "pass" => CollisionMask::NONE,
        "player" | "playerclip" => CollisionMask::PLAYER,
        "bag" | "bagclip" => CollisionMask::BAG,
        _ => CollisionMask::ALL,
    }
}

/// Ordered registry of `.wmat` material definitions with built-in fallbacks.
#[derive(Clone, Debug)]
pub struct MaterialRegistry {
    materials: BTreeMap<String, WorldMaterial>,
    fallback: WorldMaterial,
}

impl Default for MaterialRegistry {
    fn default() -> Self {
        Self::with_builtin_defaults()
    }
}

impl MaterialRegistry {
    pub fn empty() -> Self {
        Self {
            materials: BTreeMap::new(),
            fallback: WorldMaterial::default(),
        }
    }

    /// Creates a registry populated with all built-in World materials.
    pub fn with_builtin_defaults() -> Self {
        let mut reg = Self::empty();
        for mat in builtin_materials() {
            reg.insert(mat);
        }
        reg
    }

    pub fn insert(&mut self, mat: WorldMaterial) {
        self.materials.insert(mat.id.clone(), mat);
    }

    pub fn load_kv3_str(&mut self, fallback_id: &str, src: &str) -> Result<&WorldMaterial, String> {
        let mat = WorldMaterial::from_kv3_str(src, fallback_id)?;
        let id = mat.id.clone();
        self.insert(mat);
        Ok(self.materials.get(&id).unwrap())
    }

    /// Loads all `*.wmat` files in `dir` (native targets only).
    #[cfg(not(target_arch = "wasm32"))]
    pub fn load_dir(&mut self, dir: &std::path::Path) -> Result<usize, String> {
        let entries = std::fs::read_dir(dir)
            .map_err(|e| format!("failed to read material dir {}: {e}", dir.display()))?;
        let mut paths = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|e| format!("dir entry error: {e}"))?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("wmat") {
                paths.push(path);
            }
        }
        paths.sort();
        let mut loaded = 0usize;
        for path in paths {
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("material");
            let text = std::fs::read_to_string(&path)
                .map_err(|e| format!("failed to read {}: {e}", path.display()))?;
            self.load_kv3_str(stem, &text)
                .map_err(|e| format!("failed to parse {}: {e}", path.display()))?;
            loaded += 1;
        }
        Ok(loaded)
    }

    pub fn get(&self, id: &str) -> &WorldMaterial {
        self.materials
            .get(id)
            .or_else(|| self.materials.get("concrete"))
            .unwrap_or(&self.fallback)
    }

    pub fn contains(&self, id: &str) -> bool {
        self.materials.contains_key(id)
    }

    pub fn len(&self) -> usize {
        self.materials.len()
    }

    pub fn is_empty(&self) -> bool {
        self.materials.is_empty()
    }

    pub fn ids(&self) -> Vec<&str> {
        self.materials.keys().map(String::as_str).collect()
    }

    /// Stable deterministic numeric index for GPU material buffers.
    pub fn material_index(&self, id: &str) -> u32 {
        self.materials
            .keys()
            .position(|k| k == id)
            .map(|idx| idx as u32)
            .unwrap_or(0)
    }
}

fn builtin_materials() -> Vec<WorldMaterial> {
    vec![
        WorldMaterial {
            id: "brick".into(),
            albedo: [0.56, 0.27, 0.21, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.88,
            metallic: 0.02,
            uv_scale: 0.018,
            procedural_pattern: ProceduralPattern::Brick,
            collision_mask: CollisionMask::ALL,
            surface_tag: "brick".into(),
        },
        WorldMaterial {
            id: "wood_floor".into(),
            albedo: [0.46, 0.30, 0.18, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.62,
            metallic: 0.04,
            uv_scale: 0.016,
            procedural_pattern: ProceduralPattern::WoodPlanks,
            collision_mask: CollisionMask::ALL,
            surface_tag: "wood".into(),
        },
        WorldMaterial {
            id: "wood_ceiling".into(),
            albedo: [0.28, 0.19, 0.13, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.78,
            metallic: 0.02,
            uv_scale: 0.014,
            procedural_pattern: ProceduralPattern::WoodPlanks,
            collision_mask: CollisionMask::ALL,
            surface_tag: "wood".into(),
        },
        WorldMaterial {
            id: "wainscot".into(),
            albedo: [0.21, 0.14, 0.10, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.56,
            metallic: 0.05,
            uv_scale: 0.020,
            procedural_pattern: ProceduralPattern::Wainscot,
            collision_mask: CollisionMask::ALL,
            surface_tag: "wood".into(),
        },
        WorldMaterial {
            id: "concrete".into(),
            albedo: [0.64, 0.63, 0.59, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.86,
            metallic: 0.03,
            uv_scale: 0.014,
            procedural_pattern: ProceduralPattern::Concrete,
            collision_mask: CollisionMask::ALL,
            surface_tag: "concrete".into(),
        },
        WorldMaterial {
            id: "steel".into(),
            albedo: [0.44, 0.48, 0.52, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.36,
            metallic: 0.82,
            uv_scale: 0.020,
            procedural_pattern: ProceduralPattern::Steel,
            collision_mask: CollisionMask::ALL,
            surface_tag: "metal".into(),
        },
        WorldMaterial {
            id: "asphalt".into(),
            albedo: [0.22, 0.23, 0.25, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.90,
            metallic: 0.02,
            uv_scale: 0.016,
            procedural_pattern: ProceduralPattern::Asphalt,
            collision_mask: CollisionMask::ALL,
            surface_tag: "asphalt".into(),
        },
        WorldMaterial {
            id: "felt".into(),
            albedo: [0.11, 0.41, 0.24, 1.0],
            emissive: [0.0, 0.0, 0.0],
            roughness: 0.92,
            metallic: 0.0,
            uv_scale: 0.025,
            procedural_pattern: ProceduralPattern::Felt,
            collision_mask: CollisionMask::ALL,
            surface_tag: "felt".into(),
        },
        WorldMaterial {
            id: "lamp_warm".into(),
            albedo: [1.0, 0.91, 0.72, 1.0],
            emissive: [3.2, 2.35, 1.25],
            roughness: 0.20,
            metallic: 0.0,
            uv_scale: 0.025,
            procedural_pattern: ProceduralPattern::Solid,
            collision_mask: CollisionMask::NONE,
            surface_tag: "glass".into(),
        },
        WorldMaterial {
            id: "portal_glow".into(),
            albedo: [0.28, 0.82, 1.0, 0.85],
            emissive: [0.9, 2.4, 3.6],
            roughness: 0.15,
            metallic: 0.10,
            uv_scale: 0.025,
            procedural_pattern: ProceduralPattern::Glass,
            collision_mask: CollisionMask::NONE,
            surface_tag: "energy".into(),
        },
        WorldMaterial {
            id: "water".into(),
            albedo: [0.12, 0.38, 0.48, 0.78],
            emissive: [0.02, 0.08, 0.12],
            roughness: 0.12,
            metallic: 0.08,
            uv_scale: 0.012,
            procedural_pattern: ProceduralPattern::Water,
            collision_mask: CollisionMask::NONE,
            surface_tag: "water".into(),
        },
    ]
}
