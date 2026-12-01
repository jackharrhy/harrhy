//! Source 2 KV3 `.wmap` brush/entity map format, Sauerbraten-style `coopedit`
//! brush operations with 64-step Undo/Redo, unified `CollisionWorld` bridge,
//! `EcsWorld` population, and world-space triplanar mesh builder.

use crate::collision::{CollisionMask, CollisionPlane, CollisionWorld, ConvexBrush, MapBrushCollision};
use crate::ecs::{
    BurgerOverview, ChessBoard, EcsWorld, HullCollider, LightEmitter, LightKind, NetReplicated,
    PoolTable, RenderMeshRef, SpawnKind, SpawnPoint, Transform, TriggerKind, TriggerVolume,
};
use crate::entities::burger::BurgerStreetState;
use crate::entities::chess::ChessBoardState;
use crate::entities::pool::PoolTableState;
use crate::kv3::{self, KvDocument, KvValue};
use crate::wmat::{MaterialRegistry, collision_mask_to_str, parse_collision_mask};
use crate::{Aabb, UNITS_PER_METRE, Vec3};
use bytemuck::{Pod, Zeroable};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

/// Minimum allowed thickness of any brush axis in Quake units (`0.125 m`).
pub const MIN_BRUSH_THICKNESS: f32 = 4.0;

/// Maximum undo/redo history depth for `CoopeditHistory`.
pub const COOPEDIT_HISTORY_LIMIT: usize = 64;

/// Cardinal horizontal direction (Z-up: North = +Y, East = +X, South = -Y, West = -X).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CardinalDir {
    #[default]
    North,
    East,
    South,
    West,
}

impl CardinalDir {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::North => "north",
            Self::East => "east",
            Self::South => "south",
            Self::West => "west",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "north" | "n" | "+y" => Some(Self::North),
            "east" | "e" | "+x" => Some(Self::East),
            "south" | "s" | "-y" => Some(Self::South),
            "west" | "w" | "-x" => Some(Self::West),
            _ => None,
        }
    }

    pub const fn rotate_cw(self) -> Self {
        match self {
            Self::North => Self::East,
            Self::East => Self::South,
            Self::South => Self::West,
            Self::West => Self::North,
        }
    }
}

/// Editable architectural brush primitive.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum BrushShape {
    #[default]
    Box,
    /// Sloped wedge rising toward `dir` (low at opposite edge, high at `dir` edge).
    Ramp { dir: CardinalDir },
    /// Stepped stairs ascending toward `dir` with smooth playerclip ramp collision.
    Stairs { dir: CardinalDir, steps: u8 },
}

/// Single editable brush in a `.wmap` room.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldBrush {
    pub id: u32,
    pub shape: BrushShape,
    pub mins: Vec3,
    pub maxs: Vec3,
    pub material: String,
    pub tint: [f32; 4],
    pub collision_mask: CollisionMask,
}

impl WorldBrush {
    pub fn aabb(&self) -> Aabb {
        Aabb {
            min: Vec3::new(
                self.mins.x.min(self.maxs.x),
                self.mins.y.min(self.maxs.y),
                self.mins.z.min(self.maxs.z),
            ),
            max: Vec3::new(
                self.mins.x.max(self.maxs.x),
                self.mins.y.max(self.maxs.y),
                self.mins.z.max(self.maxs.z),
            ),
        }
    }

    pub fn normalize_bounds(&mut self) {
        let bb = self.aabb();
        self.mins = bb.min;
        self.maxs = bb.max;
    }

    /// Returns outward-facing convex collision planes for this brush.
    /// `Stairs` intentionally produce a smooth sloped ramp wedge for silky playerclip movement.
    pub fn to_convex_brush(&self) -> ConvexBrush {
        let bb = self.aabb();
        match self.shape {
            BrushShape::Box => ConvexBrush::from_planes(Vec::new(), bb, self.collision_mask),
            BrushShape::Ramp { dir } | BrushShape::Stairs { dir, .. } => {
                let planes = ramp_planes(bb, dir);
                ConvexBrush::from_planes(planes, bb, self.collision_mask)
            }
        }
    }
}

fn ramp_planes(bb: Aabb, dir: CardinalDir) -> Vec<CollisionPlane> {
    let dx = (bb.max.x - bb.min.x).max(1e-3);
    let dy = (bb.max.y - bb.min.y).max(1e-3);
    let dz = (bb.max.z - bb.min.z).max(1e-3);

    let (slope_normal, anchor) = match dir {
        // Rises toward +X: low at (min.x, *, min.z), high at (max.x, *, max.z)
        CardinalDir::East => (
            Vec3::new(-dz, 0.0, dx).normalize(),
            Vec3::new(bb.min.x, bb.min.y, bb.min.z),
        ),
        // Rises toward -X: low at (max.x, *, min.z), high at (min.x, *, max.z)
        CardinalDir::West => (
            Vec3::new(dz, 0.0, dx).normalize(),
            Vec3::new(bb.max.x, bb.min.y, bb.min.z),
        ),
        // Rises toward +Y: low at (*, min.y, min.z), high at (*, max.y, max.z)
        CardinalDir::North => (
            Vec3::new(0.0, -dz, dy).normalize(),
            Vec3::new(bb.min.x, bb.min.y, bb.min.z),
        ),
        // Rises toward -Y: low at (*, max.y, min.z), high at (*, min.y, max.z)
        CardinalDir::South => (
            Vec3::new(0.0, dz, dy).normalize(),
            Vec3::new(bb.min.x, bb.max.y, bb.min.z),
        ),
    };

    vec![CollisionPlane {
        normal: slope_normal,
        dist: slope_normal.dot(anchor),
    }]
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WorldLightKind {
    Sun,
    #[default]
    Point,
    Spot,
}

impl WorldLightKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Sun => "sun",
            Self::Point => "point",
            Self::Spot => "spot",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "sun" | "directional" => Some(Self::Sun),
            "point" | "omni" => Some(Self::Point),
            "spot" | "spotlight" => Some(Self::Spot),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldLight {
    pub id: u32,
    pub kind: WorldLightKind,
    pub position: Vec3,
    pub direction: Vec3,
    pub color: [f32; 3],
    pub intensity: f32,
    pub range: f32,
    pub cast_shadow: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum WorldEntityKind {
    PlayerSpawn,
    Portal {
        label: String,
        target_map: String,
        target_spawn: String,
    },
    PoolTable {
        house_bot: bool,
    },
    ChessBoard {
        house_bot: bool,
    },
    BurgerOverview,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldEntityDef {
    pub id: u32,
    pub position: Vec3,
    pub yaw: f32,
    pub kind: WorldEntityKind,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SkyMode {
    #[default]
    Day,
    Dusk,
    Night,
    Indoor,
}

impl SkyMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Day => "day",
            Self::Dusk => "dusk",
            Self::Night => "night",
            Self::Indoor => "indoor",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "day" => Some(Self::Day),
            "dusk" | "sunset" => Some(Self::Dusk),
            "night" | "moon" => Some(Self::Night),
            "indoor" | "interior" => Some(Self::Indoor),
            _ => None,
        }
    }
}

/// Complete `.wmap` room definition.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldMap {
    pub name: String,
    pub version: u16,
    pub sky_mode: SkyMode,
    pub fog_color: [f32; 3],
    pub ambient_color: [f32; 3],
    pub brushes: Vec<WorldBrush>,
    pub lights: Vec<WorldLight>,
    pub entities: Vec<WorldEntityDef>,
}

impl Default for WorldMap {
    fn default() -> Self {
        Self {
            name: "untitled".into(),
            version: 1,
            sky_mode: SkyMode::Day,
            fog_color: [0.12, 0.14, 0.18],
            ambient_color: [0.18, 0.20, 0.24],
            brushes: Vec::new(),
            lights: Vec::new(),
            entities: Vec::new(),
        }
    }
}

/// Network-replicable coopedit brush mutation operation.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum BrushOp {
    Place(WorldBrush),
    /// Face indices: `0 = -X`, `1 = +X`, `2 = -Y`, `3 = +Y`, `4 = -Z`, `5 = +Z`.
    /// Positive `delta` pulls outward; negative `delta` pushes inward.
    FacePull {
        id: u32,
        face: u8,
        delta: f32,
    },
    Move {
        id: u32,
        delta: Vec3,
    },
    Paint {
        id: u32,
        material: String,
    },
    Rotate {
        id: u32,
    },
    Delete {
        id: u32,
    },
    SetBrush(WorldBrush),
}

/// 64-step Undo/Redo history stack storing paired forward & inverse `BrushOp`s.
#[derive(Clone, Debug, Default)]
pub struct CoopeditHistory {
    undo_stack: VecDeque<(BrushOp, BrushOp)>,
    redo_stack: Vec<(BrushOp, BrushOp)>,
}

impl CoopeditHistory {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    pub fn undo_len(&self) -> usize {
        self.undo_stack.len()
    }

    pub fn redo_len(&self) -> usize {
        self.redo_stack.len()
    }

    pub fn clear(&mut self) {
        self.undo_stack.clear();
        self.redo_stack.clear();
    }

    /// Applies `op` to `map`, records its inverse on the undo stack, and clears the redo stack.
    pub fn apply(&mut self, map: &mut WorldMap, op: BrushOp) -> Result<BrushOp, String> {
        let inverse = map.apply_op(&op)?;
        if self.undo_stack.len() >= COOPEDIT_HISTORY_LIMIT {
            self.undo_stack.pop_front();
        }
        self.undo_stack.push_back((op, inverse.clone()));
        self.redo_stack.clear();
        Ok(inverse)
    }

    /// Undoes the most recent operation, returning the inverse op that was applied.
    pub fn undo(&mut self, map: &mut WorldMap) -> Result<Option<BrushOp>, String> {
        let Some((forward, inverse)) = self.undo_stack.pop_back() else {
            return Ok(None);
        };
        let redo_inverse = map.apply_op(&inverse)?;
        self.redo_stack.push((forward, redo_inverse));
        Ok(Some(inverse))
    }

    /// Redoes the most recently undone operation, returning the re-applied forward op.
    pub fn redo(&mut self, map: &mut WorldMap) -> Result<Option<BrushOp>, String> {
        let Some((forward, _)) = self.redo_stack.pop() else {
            return Ok(None);
        };
        let inverse = map.apply_op(&forward)?;
        if self.undo_stack.len() >= COOPEDIT_HISTORY_LIMIT {
            self.undo_stack.pop_front();
        }
        self.undo_stack.push_back((forward.clone(), inverse));
        Ok(Some(forward))
    }
}

/// Result of raycasting against editable `.wmap` brush faces.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BrushFaceHit {
    pub brush_id: u32,
    /// Face index `0..6`: `0 = -X`, `1 = +X`, `2 = -Y`, `3 = +Y`, `4 = -Z`, `5 = +Z`.
    pub face: u8,
    pub point: Vec3,
    pub normal: Vec3,
    pub distance: f32,
}

/// Interleaved vertex layout ready for Wave 3's world-space triplanar forward + shadow-atlas shader.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub struct TriplanarVertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub color: [f32; 4],
    pub emissive: [f32; 3],
    pub uv_scale: f32,
    pub roughness: f32,
    pub metallic: f32,
    pub pattern_id: u32,
    pub mat_id: u32,
}

/// Indexed world-space triplanar mesh produced from a `WorldMap` + `MaterialRegistry`.
#[derive(Clone, Debug, Default)]
pub struct TriplanarMesh {
    pub vertices: Vec<TriplanarVertex>,
    pub indices: Vec<u32>,
}

impl TriplanarMesh {
    fn push_tri(&mut self, a: Vec3, b: Vec3, c: Vec3, template: TriplanarVertex) {
        let n = (b - a).cross(c - a).normalize().to_array();
        let base = self.vertices.len() as u32;
        for p in [a, b, c] {
            self.vertices.push(TriplanarVertex {
                position: p.to_array(),
                normal: n,
                ..template
            });
        }
        self.indices.extend_from_slice(&[base, base + 1, base + 2]);
    }

    fn push_quad(&mut self, a: Vec3, b: Vec3, c: Vec3, d: Vec3, template: TriplanarVertex) {
        self.push_tri(a, b, c, template);
        self.push_tri(a, c, d, template);
    }

    fn push_box(&mut self, min: Vec3, max: Vec3, template: TriplanarVertex) {
        let p000 = Vec3::new(min.x, min.y, min.z);
        let p100 = Vec3::new(max.x, min.y, min.z);
        let p110 = Vec3::new(max.x, max.y, min.z);
        let p010 = Vec3::new(min.x, max.y, min.z);
        let p001 = Vec3::new(min.x, min.y, max.z);
        let p101 = Vec3::new(max.x, min.y, max.z);
        let p111 = Vec3::new(max.x, max.y, max.z);
        let p011 = Vec3::new(min.x, max.y, max.z);

        // +Z top
        self.push_quad(p001, p101, p111, p011, template);
        // -Z bottom
        self.push_quad(p000, p010, p110, p100, template);
        // -Y south
        self.push_quad(p000, p100, p101, p001, template);
        // +Y north
        self.push_quad(p110, p010, p011, p111, template);
        // +X east
        self.push_quad(p100, p110, p111, p101, template);
        // -X west
        self.push_quad(p010, p000, p001, p011, template);
    }

    fn push_ramp(&mut self, min: Vec3, max: Vec3, dir: CardinalDir, template: TriplanarVertex) {
        let p000 = Vec3::new(min.x, min.y, min.z);
        let p100 = Vec3::new(max.x, min.y, min.z);
        let p110 = Vec3::new(max.x, max.y, min.z);
        let p010 = Vec3::new(min.x, max.y, min.z);
        let p001 = Vec3::new(min.x, min.y, max.z);
        let p101 = Vec3::new(max.x, min.y, max.z);
        let p111 = Vec3::new(max.x, max.y, max.z);
        let p011 = Vec3::new(min.x, max.y, max.z);

        // Bottom (-Z)
        self.push_quad(p000, p010, p110, p100, template);

        match dir {
            // Rises toward +X: high edge is X = max.x
            CardinalDir::East => {
                // Back (+X)
                self.push_quad(p100, p110, p111, p101, template);
                // Sloped top
                self.push_quad(p000, p101, p111, p010, template);
                // South (-Y) triangle
                self.push_tri(p000, p100, p101, template);
                // North (+Y) triangle
                self.push_tri(p110, p010, p111, template);
            }
            // Rises toward -X: high edge is X = min.x
            CardinalDir::West => {
                // Back (-X)
                self.push_quad(p010, p000, p001, p011, template);
                // Sloped top
                self.push_quad(p001, p100, p110, p011, template);
                // South (-Y) triangle
                self.push_tri(p000, p100, p001, template);
                // North (+Y) triangle
                self.push_tri(p110, p010, p011, template);
            }
            // Rises toward +Y: high edge is Y = max.y
            CardinalDir::North => {
                // Back (+Y)
                self.push_quad(p110, p010, p011, p111, template);
                // Sloped top
                self.push_quad(p000, p100, p111, p011, template);
                // East (+X) triangle
                self.push_tri(p100, p110, p111, template);
                // West (-X) triangle
                self.push_tri(p010, p000, p011, template);
            }
            // Rises toward -Y: high edge is Y = min.y
            CardinalDir::South => {
                // Back (-Y)
                self.push_quad(p000, p100, p101, p001, template);
                // Sloped top
                self.push_quad(p001, p101, p110, p010, template);
                // East (+X) triangle
                self.push_tri(p100, p110, p101, template);
                // West (-X) triangle
                self.push_tri(p010, p000, p001, template);
            }
        }
    }

    fn push_stairs(
        &mut self,
        min: Vec3,
        max: Vec3,
        dir: CardinalDir,
        steps: u8,
        template: TriplanarVertex,
    ) {
        let count = steps.clamp(1, 32) as usize;
        let dz = (max.z - min.z) / count as f32;
        let dx = (max.x - min.x) / count as f32;
        let dy = (max.y - min.y) / count as f32;

        for i in 0..count {
            let step_top = min.z + dz * (i + 1) as f32;
            let (smin, smax) = match dir {
                CardinalDir::East => (
                    Vec3::new(min.x + dx * i as f32, min.y, min.z),
                    Vec3::new(min.x + dx * (i + 1) as f32, max.y, step_top),
                ),
                CardinalDir::West => (
                    Vec3::new(max.x - dx * (i + 1) as f32, min.y, min.z),
                    Vec3::new(max.x - dx * i as f32, max.y, step_top),
                ),
                CardinalDir::North => (
                    Vec3::new(min.x, min.y + dy * i as f32, min.z),
                    Vec3::new(max.x, min.y + dy * (i + 1) as f32, step_top),
                ),
                CardinalDir::South => (
                    Vec3::new(min.x, max.y - dy * (i + 1) as f32, min.z),
                    Vec3::new(max.x, max.y - dy * i as f32, step_top),
                ),
            };
            self.push_box(smin, smax, template);
        }
    }
}

impl WorldMap {
    /// Returns the next unused brush ID.
    pub fn next_brush_id(&self) -> u32 {
        self.brushes.iter().map(|b| b.id).max().unwrap_or(0) + 1
    }

    /// Finds a brush by ID.
    pub fn brush(&self, id: u32) -> Option<&WorldBrush> {
        self.brushes.iter().find(|b| b.id == id)
    }

    /// Finds a mutable brush by ID.
    pub fn brush_mut(&mut self, id: u32) -> Option<&mut WorldBrush> {
        self.brushes.iter_mut().find(|b| b.id == id)
    }

    /// Applies a single `BrushOp` and returns its exact inverse `BrushOp` for Undo/Redo.
    pub fn apply_op(&mut self, op: &BrushOp) -> Result<BrushOp, String> {
        match op {
            BrushOp::Place(brush) => {
                if self.brush(brush.id).is_some() {
                    return Err(format!("brush id {} already exists", brush.id));
                }
                let mut normalized = brush.clone();
                normalized.normalize_bounds();
                let id = normalized.id;
                self.brushes.push(normalized);
                Ok(BrushOp::Delete { id })
            }
            BrushOp::FacePull { id, face, delta } => {
                if *face > 5 {
                    return Err(format!("invalid face index {face} (expected 0..6)"));
                }
                let b = self
                    .brush_mut(*id)
                    .ok_or_else(|| format!("brush id {id} not found"))?;
                b.normalize_bounds();
                let applied = match *face {
                    0 => {
                        let new_min = (b.mins.x - delta).min(b.maxs.x - MIN_BRUSH_THICKNESS);
                        let actual = b.mins.x - new_min;
                        b.mins.x = new_min;
                        actual
                    }
                    1 => {
                        let new_max = (b.maxs.x + delta).max(b.mins.x + MIN_BRUSH_THICKNESS);
                        let actual = new_max - b.maxs.x;
                        b.maxs.x = new_max;
                        actual
                    }
                    2 => {
                        let new_min = (b.mins.y - delta).min(b.maxs.y - MIN_BRUSH_THICKNESS);
                        let actual = b.mins.y - new_min;
                        b.mins.y = new_min;
                        actual
                    }
                    3 => {
                        let new_max = (b.maxs.y + delta).max(b.mins.y + MIN_BRUSH_THICKNESS);
                        let actual = new_max - b.maxs.y;
                        b.maxs.y = new_max;
                        actual
                    }
                    4 => {
                        let new_min = (b.mins.z - delta).min(b.maxs.z - MIN_BRUSH_THICKNESS);
                        let actual = b.mins.z - new_min;
                        b.mins.z = new_min;
                        actual
                    }
                    _ => {
                        let new_max = (b.maxs.z + delta).max(b.mins.z + MIN_BRUSH_THICKNESS);
                        let actual = new_max - b.maxs.z;
                        b.maxs.z = new_max;
                        actual
                    }
                };
                Ok(BrushOp::FacePull {
                    id: *id,
                    face: *face,
                    delta: -applied,
                })
            }
            BrushOp::Move { id, delta } => {
                let b = self
                    .brush_mut(*id)
                    .ok_or_else(|| format!("brush id {id} not found"))?;
                b.mins = b.mins + *delta;
                b.maxs = b.maxs + *delta;
                Ok(BrushOp::Move {
                    id: *id,
                    delta: delta.scale(-1.0),
                })
            }
            BrushOp::Paint { id, material } => {
                let b = self
                    .brush_mut(*id)
                    .ok_or_else(|| format!("brush id {id} not found"))?;
                let prev = std::mem::replace(&mut b.material, material.clone());
                Ok(BrushOp::Paint {
                    id: *id,
                    material: prev,
                })
            }
            BrushOp::Rotate { id } => {
                let b = self
                    .brush_mut(*id)
                    .ok_or_else(|| format!("brush id {id} not found"))?;
                b.normalize_bounds();
                let prev = b.clone();
                let cx = 0.5 * (b.mins.x + b.maxs.x);
                let cy = 0.5 * (b.mins.y + b.maxs.y);
                let hx = 0.5 * (b.maxs.x - b.mins.x);
                let hy = 0.5 * (b.maxs.y - b.mins.y);
                b.mins.x = cx - hy;
                b.maxs.x = cx + hy;
                b.mins.y = cy - hx;
                b.maxs.y = cy + hx;
                b.shape = match b.shape {
                    BrushShape::Box => BrushShape::Box,
                    BrushShape::Ramp { dir } => BrushShape::Ramp {
                        dir: dir.rotate_cw(),
                    },
                    BrushShape::Stairs { dir, steps } => BrushShape::Stairs {
                        dir: dir.rotate_cw(),
                        steps,
                    },
                };
                Ok(BrushOp::SetBrush(prev))
            }
            BrushOp::Delete { id } => {
                let idx = self
                    .brushes
                    .iter()
                    .position(|b| b.id == *id)
                    .ok_or_else(|| format!("brush id {id} not found"))?;
                let removed = self.brushes.remove(idx);
                Ok(BrushOp::Place(removed))
            }
            BrushOp::SetBrush(brush) => {
                let b = self
                    .brush_mut(brush.id)
                    .ok_or_else(|| format!("brush id {} not found", brush.id))?;
                let prev = b.clone();
                *b = brush.clone();
                b.normalize_bounds();
                Ok(BrushOp::SetBrush(prev))
            }
        }
    }

    /// Raycasts against all brushes, returning the closest hit brush ID, face `0..6`, hit point, normal, and distance.
    pub fn raycast_brush_face(
        &self,
        origin: Vec3,
        dir: Vec3,
        max_dist: f32,
    ) -> Option<BrushFaceHit> {
        let unit_dir = dir.normalize();
        if unit_dir.len() < 1e-5 || max_dist <= 0.0 {
            return None;
        }
        let mut best: Option<BrushFaceHit> = None;
        for brush in &self.brushes {
            let candidate = match brush.shape {
                BrushShape::Box | BrushShape::Stairs { .. } => {
                    raycast_aabb_face(origin, unit_dir, max_dist, brush.aabb())
                }
                BrushShape::Ramp { .. } => {
                    raycast_convex_face(origin, unit_dir, max_dist, &brush.to_convex_brush())
                }
            };
            if let Some((dist, face, normal)) = candidate
                && best.is_none_or(|prev| dist < prev.distance)
            {
                best = Some(BrushFaceHit {
                    brush_id: brush.id,
                    face,
                    point: origin + unit_dir.scale(dist),
                    normal,
                    distance: dist,
                });
            }
        }
        best
    }

    /// Converts all solid brushes into a `MapBrushCollision` ready for `schmovement` & `trace_player`.
    pub fn to_map_brush_collision(&self) -> MapBrushCollision {
        let brushes = self
            .brushes
            .iter()
            .filter(|b| b.collision_mask != CollisionMask::NONE)
            .map(WorldBrush::to_convex_brush)
            .collect();
        MapBrushCollision { brushes }
    }

    /// Builds a unified `CollisionWorld::Map(...)` directly from this `.wmap`.
    pub fn to_collision_world(&self) -> CollisionWorld {
        CollisionWorld::Map(self.to_map_brush_collision())
    }

    /// Populates an `EcsWorld` with all entities (spawns, portals, Pool tables, Chess boards, Burger Overview) and lights.
    pub fn populate_ecs(&self, ecs: &mut EcsWorld) {
        let upm = ecs.units_per_metre.max(1.0);

        for ent in &self.entities {
            match &ent.kind {
                WorldEntityKind::PlayerSpawn => {
                    ecs.world.spawn((
                        Transform::from_pos_yaw(ent.position, ent.yaw),
                        SpawnPoint {
                            kind: SpawnKind::Player,
                            yaw: ent.yaw,
                        },
                    ));
                }
                WorldEntityKind::Portal {
                    label,
                    target_map,
                    target_spawn,
                } => {
                    ecs.world.spawn((
                        Transform::from_pos_yaw(ent.position, ent.yaw),
                        RenderMeshRef::new("portal_frame").with_emissive([0.4, 0.85, 1.4]),
                        TriggerVolume {
                            mins: Vec3::new(-40.0, -40.0, 0.0),
                            maxs: Vec3::new(40.0, 40.0, 112.0),
                            kind: TriggerKind::Portal {
                                label: label.clone(),
                                target_map: target_map.clone(),
                                target_mode: "world".to_string(),
                                target_role: target_spawn.clone(),
                                show_label: true,
                            },
                        },
                    ));
                }
                WorldEntityKind::PoolTable { house_bot } => {
                    let net_id = ecs.alloc_net_id();
                    let tbl = PoolTable::with_scale(net_id, upm);
                    let hw = tbl.width * 0.5;
                    let hl = tbl.length * 0.5;
                    ecs.world.spawn((
                        Transform::from_pos_yaw(ent.position, ent.yaw),
                        HullCollider {
                            mins: Vec3::new(-hw, -hl, 0.0),
                            maxs: Vec3::new(hw, hl, tbl.height),
                            mask: CollisionMask::ALL,
                            solid: true,
                        },
                        RenderMeshRef::new("pool_table"),
                        NetReplicated {
                            net_id,
                            owner_peer_id: None,
                            dirty_mask: 0xFF,
                        },
                        tbl,
                        PoolTableState::new(net_id, *house_bot),
                    ));
                }
                WorldEntityKind::ChessBoard { house_bot } => {
                    let net_id = ecs.alloc_net_id();
                    let board = ChessBoard::with_scale(net_id, upm);
                    let half = board.square_size * 4.0;
                    ecs.world.spawn((
                        Transform::from_pos_yaw(ent.position, ent.yaw),
                        HullCollider {
                            mins: Vec3::new(-half, -half, 0.0),
                            maxs: Vec3::new(half, half, 0.9 * upm),
                            mask: CollisionMask::ALL,
                            solid: true,
                        },
                        RenderMeshRef::new("chess_board"),
                        NetReplicated {
                            net_id,
                            owner_peer_id: None,
                            dirty_mask: 0xFF,
                        },
                        board,
                        ChessBoardState::new(net_id, *house_bot),
                    ));
                }
                WorldEntityKind::BurgerOverview => {
                    ecs.world.spawn((
                        Transform::from_pos_yaw(ent.position, ent.yaw),
                        BurgerOverview {
                            center: ent.position,
                            camera_height: 18.0 * UNITS_PER_METRE,
                            zoom: 1.0,
                            active: false,
                        },
                        BurgerStreetState::default(),
                    ));
                }
            }
        }

        for light in &self.lights {
            let kind = match light.kind {
                WorldLightKind::Point => LightKind::Omni,
                WorldLightKind::Spot | WorldLightKind::Sun => LightKind::Spot,
            };
            let yaw = light.direction.y.atan2(light.direction.x);
            ecs.world.spawn((
                Transform::from_pos_yaw(light.position, yaw),
                LightEmitter {
                    kind,
                    color: light.color,
                    energy: light.intensity,
                    range: light.range,
                    spot_angle_deg: if light.kind == WorldLightKind::Spot {
                        52.0
                    } else {
                        360.0
                    },
                    shadow_enabled: light.cast_shadow,
                },
            ));
        }
    }

    /// Builds an indexed world-space triplanar mesh ready for Wave 3's forward + shadow-atlas renderer.
    pub fn build_triplanar_mesh(&self, materials: &MaterialRegistry) -> TriplanarMesh {
        let mut mesh = TriplanarMesh::default();
        for brush in &self.brushes {
            let bb = brush.aabb();
            let mat = materials.get(&brush.material);
            let mat_id = materials.material_index(&brush.material);
            let color = [
                mat.albedo[0] * brush.tint[0],
                mat.albedo[1] * brush.tint[1],
                mat.albedo[2] * brush.tint[2],
                mat.albedo[3] * brush.tint[3],
            ];
            let template = TriplanarVertex {
                position: [0.0; 3],
                normal: [0.0, 0.0, 1.0],
                color,
                emissive: mat.emissive,
                uv_scale: mat.uv_scale,
                roughness: mat.roughness,
                metallic: mat.metallic,
                pattern_id: mat.procedural_pattern.to_u32(),
                mat_id,
            };

            match brush.shape {
                BrushShape::Box => mesh.push_box(bb.min, bb.max, template),
                BrushShape::Ramp { dir } => mesh.push_ramp(bb.min, bb.max, dir, template),
                BrushShape::Stairs { dir, steps } => {
                    mesh.push_stairs(bb.min, bb.max, dir, steps, template)
                }
            }
        }
        mesh
    }

    /// Serializes this map into a Source 2 KV3 `KvDocument` (`// world format:map version:1`).
    pub fn to_kv3(&self) -> KvDocument {
        let brushes_val = KvValue::Array(self.brushes.iter().map(brush_to_kv3).collect());
        let lights_val = KvValue::Array(self.lights.iter().map(light_to_kv3).collect());
        let entities_val = KvValue::Array(self.entities.iter().map(entity_to_kv3).collect());

        let root = KvValue::object(vec![
            ("name", KvValue::Str(self.name.clone())),
            ("sky_mode", KvValue::Str(self.sky_mode.as_str().to_string())),
            (
                "fog_color",
                KvValue::Color([self.fog_color[0], self.fog_color[1], self.fog_color[2], 1.0]),
            ),
            (
                "ambient_color",
                KvValue::Color([
                    self.ambient_color[0],
                    self.ambient_color[1],
                    self.ambient_color[2],
                    1.0,
                ]),
            ),
            ("brushes", brushes_val),
            ("lights", lights_val),
            ("entities", entities_val),
        ]);
        KvDocument::new("map", self.version, root)
    }

    pub fn to_kv3_string(&self) -> String {
        self.to_kv3().to_kv3_string()
    }

    /// Parses a `WorldMap` from a parsed KV3 document.
    pub fn from_kv3(doc: &KvDocument) -> Result<Self, String> {
        let root = &doc.root;
        if root.as_object().is_none() {
            return Err("expected KV3 object at root of .wmap".into());
        }
        let name = root
            .get("name")
            .and_then(KvValue::as_str)
            .unwrap_or("untitled")
            .to_string();
        let sky_mode = root
            .get("sky_mode")
            .and_then(KvValue::as_str)
            .and_then(SkyMode::parse)
            .unwrap_or(SkyMode::Day);
        let fog_color = root
            .get("fog_color")
            .and_then(KvValue::as_color_rgb)
            .unwrap_or([0.12, 0.14, 0.18]);
        let ambient_color = root
            .get("ambient_color")
            .and_then(KvValue::as_color_rgb)
            .unwrap_or([0.18, 0.20, 0.24]);

        let mut brushes = Vec::new();
        if let Some(arr) = root.get("brushes").and_then(KvValue::as_array) {
            for (idx, item) in arr.iter().enumerate() {
                brushes.push(brush_from_kv3(item, (idx + 1) as u32)?);
            }
        }

        let mut lights = Vec::new();
        if let Some(arr) = root.get("lights").and_then(KvValue::as_array) {
            for (idx, item) in arr.iter().enumerate() {
                lights.push(light_from_kv3(item, (idx + 1) as u32)?);
            }
        }

        let mut entities = Vec::new();
        if let Some(arr) = root.get("entities").and_then(KvValue::as_array) {
            for (idx, item) in arr.iter().enumerate() {
                entities.push(entity_from_kv3(item, (idx + 1) as u32)?);
            }
        }

        Ok(Self {
            name,
            version: doc.version.max(1),
            sky_mode,
            fog_color,
            ambient_color,
            brushes,
            lights,
            entities,
        })
    }

    /// Parses a `WorldMap` directly from `.wmap` KV3 source text.
    pub fn from_kv3_str(src: &str) -> Result<Self, String> {
        let doc = kv3::parse_document(src).map_err(|e| e.to_string())?;
        Self::from_kv3(&doc)
    }

    /// Returns the first `PlayerSpawn` entity's `(position, yaw)`, if present.
    pub fn first_player_spawn(&self) -> Option<(Vec3, f32)> {
        self.entities
            .iter()
            .find(|e| matches!(e.kind, WorldEntityKind::PlayerSpawn))
            .map(|e| (e.position, e.yaw))
    }
}

// --- Raycasting helpers ---

fn raycast_aabb_face(origin: Vec3, dir: Vec3, max_dist: f32, bb: Aabb) -> Option<(f32, u8, Vec3)> {
    let mut tmin = 0.0f32;
    let mut tmax = max_dist;
    let mut hit_face = 5u8;
    let mut hit_normal = Vec3::UP;

    let axes = [
        (origin.x, dir.x, bb.min.x, bb.max.x, 0u8, 1u8),
        (origin.y, dir.y, bb.min.y, bb.max.y, 2u8, 3u8),
        (origin.z, dir.z, bb.min.z, bb.max.z, 4u8, 5u8),
    ];

    for (axis_idx, &(o, d, bmin, bmax, neg_face, pos_face)) in axes.iter().enumerate() {
        if d.abs() < 1e-8 {
            if o < bmin || o > bmax {
                return None;
            }
        } else {
            let inv = 1.0 / d;
            let mut t1 = (bmin - o) * inv;
            let mut t2 = (bmax - o) * inv;
            let mut face = neg_face;
            let mut n = axis_normal(axis_idx, -1.0);
            if t1 > t2 {
                std::mem::swap(&mut t1, &mut t2);
                face = pos_face;
                n = axis_normal(axis_idx, 1.0);
            }
            if t1 > tmin {
                tmin = t1;
                hit_face = face;
                hit_normal = n;
            }
            tmax = tmax.min(t2);
            if tmin > tmax {
                return None;
            }
        }
    }

    if tmax >= 0.0 && tmin <= max_dist {
        Some((tmin, hit_face, hit_normal))
    } else {
        None
    }
}

fn raycast_convex_face(
    origin: Vec3,
    dir: Vec3,
    max_dist: f32,
    brush: &ConvexBrush,
) -> Option<(f32, u8, Vec3)> {
    let mut tmin = 0.0f32;
    let mut tmax = max_dist;
    let mut hit_normal = Vec3::UP;

    for pl in &brush.planes {
        let denom = pl.normal.dot(dir);
        let dist = pl.normal.dot(origin) - pl.dist;
        if denom.abs() < 1e-8 {
            if dist > 0.0 {
                return None;
            }
        } else {
            let t = -dist / denom;
            if denom < 0.0 {
                if t > tmin {
                    tmin = t;
                    hit_normal = pl.normal;
                }
            } else if t < tmax {
                tmax = t;
            }
            if tmin > tmax {
                return None;
            }
        }
    }

    if tmax >= 0.0 && tmin <= max_dist {
        Some((tmin, dominant_face_from_normal(hit_normal), hit_normal))
    } else {
        None
    }
}

fn axis_normal(axis: usize, sign: f32) -> Vec3 {
    match axis {
        0 => Vec3::new(sign, 0.0, 0.0),
        1 => Vec3::new(0.0, sign, 0.0),
        _ => Vec3::new(0.0, 0.0, sign),
    }
}

fn dominant_face_from_normal(n: Vec3) -> u8 {
    let ax = n.x.abs();
    let ay = n.y.abs();
    let az = n.z.abs();
    if az >= ax && az >= ay {
        if n.z >= 0.0 { 5 } else { 4 }
    } else if ax >= ay {
        if n.x >= 0.0 { 1 } else { 0 }
    } else if n.y >= 0.0 {
        3
    } else {
        2
    }
}

// --- KV3 Serialization Helpers ---

fn brush_to_kv3(b: &WorldBrush) -> KvValue {
    let mut fields: Vec<(&str, KvValue)> = vec![("id", KvValue::Int(i64::from(b.id)))];
    match b.shape {
        BrushShape::Box => fields.push(("shape", KvValue::Str("box".into()))),
        BrushShape::Ramp { dir } => {
            fields.push(("shape", KvValue::Str("ramp".into())));
            fields.push(("dir", KvValue::Str(dir.as_str().into())));
        }
        BrushShape::Stairs { dir, steps } => {
            fields.push(("shape", KvValue::Str("stairs".into())));
            fields.push(("dir", KvValue::Str(dir.as_str().into())));
            fields.push(("steps", KvValue::Int(i64::from(steps))));
        }
    }
    fields.push(("mins", KvValue::Vec3(b.mins.to_array())));
    fields.push(("maxs", KvValue::Vec3(b.maxs.to_array())));
    fields.push(("material", KvValue::Str(b.material.clone())));
    if (b.tint[0] - 1.0).abs() > 1e-3
        || (b.tint[1] - 1.0).abs() > 1e-3
        || (b.tint[2] - 1.0).abs() > 1e-3
        || (b.tint[3] - 1.0).abs() > 1e-3
    {
        fields.push(("tint", KvValue::Color(b.tint)));
    }
    if b.collision_mask != CollisionMask::ALL {
        fields.push((
            "collision",
            KvValue::Str(collision_mask_to_str(b.collision_mask).into()),
        ));
    }
    KvValue::object(fields)
}

fn brush_from_kv3(v: &KvValue, fallback_id: u32) -> Result<WorldBrush, String> {
    let id = v
        .get("id")
        .and_then(KvValue::as_i64)
        .map(|i| i as u32)
        .unwrap_or(fallback_id);
    let shape_str = v.get("shape").and_then(KvValue::as_str).unwrap_or("box");
    let dir = v
        .get("dir")
        .and_then(KvValue::as_str)
        .and_then(CardinalDir::parse)
        .unwrap_or(CardinalDir::North);
    let shape = match shape_str.trim().to_ascii_lowercase().as_str() {
        "ramp" | "wedge" => BrushShape::Ramp { dir },
        "stairs" | "stair" => {
            let steps = v
                .get("steps")
                .and_then(KvValue::as_i64)
                .unwrap_or(8)
                .clamp(1, 32) as u8;
            BrushShape::Stairs { dir, steps }
        }
        _ => BrushShape::Box,
    };
    let mins_arr = v
        .get("mins")
        .and_then(KvValue::as_vec3)
        .ok_or_else(|| format!("brush {id} missing `mins`"))?;
    let maxs_arr = v
        .get("maxs")
        .and_then(KvValue::as_vec3)
        .ok_or_else(|| format!("brush {id} missing `maxs`"))?;
    let material = v
        .get("material")
        .and_then(KvValue::as_str)
        .unwrap_or("concrete")
        .to_string();
    let tint = v
        .get("tint")
        .and_then(KvValue::as_color)
        .unwrap_or([1.0, 1.0, 1.0, 1.0]);
    let collision_mask = v
        .get("collision")
        .or_else(|| v.get("collision_mask"))
        .map(parse_collision_mask)
        .unwrap_or(CollisionMask::ALL);

    let mut brush = WorldBrush {
        id,
        shape,
        mins: Vec3::new(mins_arr[0], mins_arr[1], mins_arr[2]),
        maxs: Vec3::new(maxs_arr[0], maxs_arr[1], maxs_arr[2]),
        material,
        tint,
        collision_mask,
    };
    brush.normalize_bounds();
    Ok(brush)
}

fn light_to_kv3(l: &WorldLight) -> KvValue {
    let mut fields: Vec<(&str, KvValue)> = vec![
        ("id", KvValue::Int(i64::from(l.id))),
        ("kind", KvValue::Str(l.kind.as_str().into())),
        ("position", KvValue::Vec3(l.position.to_array())),
    ];
    if l.kind != WorldLightKind::Point {
        fields.push(("direction", KvValue::Vec3(l.direction.to_array())));
    }
    fields.push((
        "color",
        KvValue::Color([l.color[0], l.color[1], l.color[2], 1.0]),
    ));
    fields.push(("intensity", KvValue::Float(f64::from(l.intensity))));
    fields.push(("range", KvValue::Float(f64::from(l.range))));
    fields.push(("cast_shadow", KvValue::Bool(l.cast_shadow)));
    KvValue::object(fields)
}

fn light_from_kv3(v: &KvValue, fallback_id: u32) -> Result<WorldLight, String> {
    let id = v
        .get("id")
        .and_then(KvValue::as_i64)
        .map(|i| i as u32)
        .unwrap_or(fallback_id);
    let kind = v
        .get("kind")
        .and_then(KvValue::as_str)
        .and_then(WorldLightKind::parse)
        .unwrap_or(WorldLightKind::Point);
    let pos = v
        .get("position")
        .and_then(KvValue::as_vec3)
        .unwrap_or([0.0, 0.0, 128.0]);
    let dir = v
        .get("direction")
        .and_then(KvValue::as_vec3)
        .unwrap_or([0.0, 0.0, -1.0]);
    let color = v
        .get("color")
        .and_then(KvValue::as_color_rgb)
        .unwrap_or([1.0, 0.94, 0.84]);
    let intensity = v
        .get("intensity")
        .and_then(KvValue::as_f32)
        .unwrap_or(2.0);
    let range = v.get("range").and_then(KvValue::as_f32).unwrap_or(512.0);
    let cast_shadow = v
        .get("cast_shadow")
        .and_then(KvValue::as_bool)
        .unwrap_or(false);

    Ok(WorldLight {
        id,
        kind,
        position: Vec3::new(pos[0], pos[1], pos[2]),
        direction: Vec3::new(dir[0], dir[1], dir[2]).normalize(),
        color,
        intensity,
        range,
        cast_shadow,
    })
}

fn entity_to_kv3(e: &WorldEntityDef) -> KvValue {
    let mut fields: Vec<(&str, KvValue)> = vec![("id", KvValue::Int(i64::from(e.id)))];
    match &e.kind {
        WorldEntityKind::PlayerSpawn => {
            fields.push(("kind", KvValue::Str("player_spawn".into())));
            fields.push(("position", KvValue::Vec3(e.position.to_array())));
            fields.push(("yaw", KvValue::Float(f64::from(e.yaw))));
        }
        WorldEntityKind::Portal {
            label,
            target_map,
            target_spawn,
        } => {
            fields.push(("kind", KvValue::Str("portal".into())));
            fields.push(("position", KvValue::Vec3(e.position.to_array())));
            fields.push(("yaw", KvValue::Float(f64::from(e.yaw))));
            fields.push(("label", KvValue::Str(label.clone())));
            fields.push(("target_map", KvValue::Str(target_map.clone())));
            fields.push(("target_spawn", KvValue::Str(target_spawn.clone())));
        }
        WorldEntityKind::PoolTable { house_bot } => {
            fields.push(("kind", KvValue::Str("pool_table".into())));
            fields.push(("position", KvValue::Vec3(e.position.to_array())));
            fields.push(("yaw", KvValue::Float(f64::from(e.yaw))));
            fields.push(("house_bot", KvValue::Bool(*house_bot)));
        }
        WorldEntityKind::ChessBoard { house_bot } => {
            fields.push(("kind", KvValue::Str("chess_board".into())));
            fields.push(("position", KvValue::Vec3(e.position.to_array())));
            fields.push(("yaw", KvValue::Float(f64::from(e.yaw))));
            fields.push(("house_bot", KvValue::Bool(*house_bot)));
        }
        WorldEntityKind::BurgerOverview => {
            fields.push(("kind", KvValue::Str("burger_overview".into())));
            fields.push(("position", KvValue::Vec3(e.position.to_array())));
            fields.push(("yaw", KvValue::Float(f64::from(e.yaw))));
        }
    }
    KvValue::object(fields)
}

fn entity_from_kv3(v: &KvValue, fallback_id: u32) -> Result<WorldEntityDef, String> {
    let id = v
        .get("id")
        .and_then(KvValue::as_i64)
        .map(|i| i as u32)
        .unwrap_or(fallback_id);
    let pos = v
        .get("position")
        .and_then(KvValue::as_vec3)
        .ok_or_else(|| format!("entity {id} missing `position`"))?;
    let yaw = v.get("yaw").and_then(KvValue::as_f32).unwrap_or(0.0);
    let kind_str = v
        .get("kind")
        .and_then(KvValue::as_str)
        .ok_or_else(|| format!("entity {id} missing `kind`"))?;

    let kind = match kind_str.trim().to_ascii_lowercase().as_str() {
        "player_spawn" | "spawn" => WorldEntityKind::PlayerSpawn,
        "portal" => WorldEntityKind::Portal {
            label: v
                .get("label")
                .and_then(KvValue::as_str)
                .unwrap_or("PORTAL")
                .to_string(),
            target_map: v
                .get("target_map")
                .and_then(KvValue::as_str)
                .unwrap_or("hall")
                .to_string(),
            target_spawn: v
                .get("target_spawn")
                .and_then(KvValue::as_str)
                .unwrap_or("default")
                .to_string(),
        },
        "pool_table" | "pool" => WorldEntityKind::PoolTable {
            house_bot: v
                .get("house_bot")
                .and_then(KvValue::as_bool)
                .unwrap_or(true),
        },
        "chess_board" | "chess" => WorldEntityKind::ChessBoard {
            house_bot: v
                .get("house_bot")
                .and_then(KvValue::as_bool)
                .unwrap_or(true),
        },
        "burger_overview" | "burger" => WorldEntityKind::BurgerOverview,
        other => return Err(format!("entity {id} has unknown kind '{other}'")),
    };

    Ok(WorldEntityDef {
        id,
        position: Vec3::new(pos[0], pos[1], pos[2]),
        yaw,
        kind,
    })
}
