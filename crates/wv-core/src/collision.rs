//! Unified collision world supporting both compiled GoldSrc `.bsp`30 trees
//! and direct Valve 220 `.map` convex brush geometry with per-entity collision masks.

use crate::bsp30::{BSP_CONTENTS_EMPTY, BSP_CONTENTS_SOLID, BspCollision, HullTrace};
use crate::{Aabb, UNITS_PER_METRE, Vec3};
use serde::{Deserialize, Serialize};

/// Surface clip epsilon matching GoldSrc `1 / 32` unit spacing.
const SURFACE_CLIP_EPSILON: f32 = 1.0 / 32.0;

/// GoldSrc Hull 1 standing player bounds in Z-up Quake units (`32 u/m`).
pub const PLAYER_HULL_MINS: Vec3 = Vec3::new(-16.0, -16.0, -36.0);
pub const PLAYER_HULL_MAXS: Vec3 = Vec3::new(16.0, 16.0, 36.0);

/// Footbag sphere/box radius (`0.28 m * 32 u/m = 8.96` Quake units).
pub const FOOTBAG_RADIUS_UNITS: f32 = 0.28 * UNITS_PER_METRE;
pub const FOOTBAG_HULL_MINS: Vec3 =
    Vec3::new(-FOOTBAG_RADIUS_UNITS, -FOOTBAG_RADIUS_UNITS, -FOOTBAG_RADIUS_UNITS);
pub const FOOTBAG_HULL_MAXS: Vec3 =
    Vec3::new(FOOTBAG_RADIUS_UNITS, FOOTBAG_RADIUS_UNITS, FOOTBAG_RADIUS_UNITS);

/// Collision filter bitmask distinguishing players (`func_playerclip`),
/// footbags (`func_bagclip`), and full solid geometry (`worldspawn`, `func_clip`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct CollisionMask(pub u8);

impl CollisionMask {
    pub const NONE: Self = Self(0);
    pub const PLAYER: Self = Self(1 << 0);
    pub const BAG: Self = Self(1 << 1);
    pub const ALL: Self = Self(Self::PLAYER.0 | Self::BAG.0);

    pub const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) == other.0
    }

    pub const fn intersects(self, other: Self) -> bool {
        (self.0 & other.0) != 0
    }
}

impl std::ops::BitOr for CollisionMask {
    type Output = Self;
    fn bitor(self, rhs: Self) -> Self {
        Self(self.0 | rhs.0)
    }
}

impl std::ops::BitOrAssign for CollisionMask {
    fn bitor_assign(&mut self, rhs: Self) {
        self.0 |= rhs.0;
    }
}

impl std::ops::BitAnd for CollisionMask {
    type Output = Self;
    fn bitand(self, rhs: Self) -> Self {
        Self(self.0 & rhs.0)
    }
}

/// Outward-facing half-space plane (`normal.dot(p) <= dist` is inside).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CollisionPlane {
    pub normal: Vec3,
    pub dist: f32,
}

/// Convex brush solid with precomputed axial bevel planes for Minkowski hull expansion.
#[derive(Clone, Debug)]
pub struct ConvexBrush {
    pub planes: Vec<CollisionPlane>,
    pub bounds: Aabb,
    pub mask: CollisionMask,
}

impl ConvexBrush {
    /// Builds a `ConvexBrush` and appends missing axial AABB bevel planes so sloped wedges
    /// never overshoot when Minkowski-expanded by a player or bag hull.
    pub fn from_planes(mut planes: Vec<CollisionPlane>, bounds: Aabb, mask: CollisionMask) -> Self {
        let axial = [
            CollisionPlane {
                normal: Vec3::new(-1.0, 0.0, 0.0),
                dist: -bounds.min.x,
            },
            CollisionPlane {
                normal: Vec3::new(1.0, 0.0, 0.0),
                dist: bounds.max.x,
            },
            CollisionPlane {
                normal: Vec3::new(0.0, -1.0, 0.0),
                dist: -bounds.min.y,
            },
            CollisionPlane {
                normal: Vec3::new(0.0, 1.0, 0.0),
                dist: bounds.max.y,
            },
            CollisionPlane {
                normal: Vec3::new(0.0, 0.0, -1.0),
                dist: -bounds.min.z,
            },
            CollisionPlane {
                normal: Vec3::new(0.0, 0.0, 1.0),
                dist: bounds.max.z,
            },
        ];

        for bevel in axial {
            let duplicate = planes.iter().any(|p| {
                p.normal.dot(bevel.normal) > 0.9999 && (p.dist - bevel.dist).abs() < 1e-3
            });
            if !duplicate {
                planes.push(bevel);
            }
        }

        Self {
            planes,
            bounds,
            mask,
        }
    }

    #[inline]
    fn expand_dist(normal: Vec3, dist: f32, mins: Vec3, maxs: Vec3) -> f32 {
        let ox = if normal.x < 0.0 { maxs.x } else { mins.x };
        let oy = if normal.y < 0.0 { maxs.y } else { mins.y };
        let oz = if normal.z < 0.0 { maxs.z } else { mins.z };
        dist - (normal.x * ox + normal.y * oy + normal.z * oz)
    }

    pub fn contains_hull(&self, point: Vec3, mins: Vec3, maxs: Vec3) -> bool {
        let exp_min = Vec3::new(self.bounds.min.x - maxs.x, self.bounds.min.y - maxs.y, self.bounds.min.z - maxs.z);
        let exp_max = Vec3::new(self.bounds.max.x - mins.x, self.bounds.max.y - mins.y, self.bounds.max.z - mins.z);
        if point.x < exp_min.x
            || point.x > exp_max.x
            || point.y < exp_min.y
            || point.y > exp_max.y
            || point.z < exp_min.z
            || point.z > exp_max.z
        {
            return false;
        }
        self.planes.iter().all(|pl| {
            let d = Self::expand_dist(pl.normal, pl.dist, mins, maxs);
            pl.normal.dot(point) - d < -1e-4
        })
    }

    /// Sweeps an AABB hull `[mins, maxs]` from `start` to `end` against this convex brush
    /// using Minkowski-expanded half-spaces (Quake `CM_TraceThroughBrush`).
    pub fn trace_hull(&self, start: Vec3, end: Vec3, mins: Vec3, maxs: Vec3, trace: &mut HullTrace) {
        // Broad-phase segment vs Minkowski-expanded AABB check.
        let pad = SURFACE_CLIP_EPSILON + 0.25;
        let exp_min = Vec3::new(
            self.bounds.min.x - maxs.x - pad,
            self.bounds.min.y - maxs.y - pad,
            self.bounds.min.z - maxs.z - pad,
        );
        let exp_max = Vec3::new(
            self.bounds.max.x - mins.x + pad,
            self.bounds.max.y - mins.y + pad,
            self.bounds.max.z - mins.z + pad,
        );
        if !segment_intersects_aabb(start, end, exp_min, exp_max) {
            return;
        }

        let mut enter_frac = -1.0f32;
        let mut leave_frac = 1.0f32;
        let mut hit_normal = Vec3::ZERO;
        let mut getout = false;
        let mut startout = false;

        for pl in &self.planes {
            let dist = Self::expand_dist(pl.normal, pl.dist, mins, maxs);
            let d1 = pl.normal.dot(start) - dist;
            let d2 = pl.normal.dot(end) - dist;

            if d2 > 0.0 {
                getout = true;
            }
            if d1 >= 0.0 {
                startout = true;
            }

            // Outside or grazing parallel/away: cannot enter this half-space.
            if d1 >= 0.0 && (d2 >= SURFACE_CLIP_EPSILON || d2 >= d1) {
                return;
            }
            // Strictly inside at start and inside/on-plane at end.
            if d1 < 0.0 && d2 <= 0.0 {
                continue;
            }

            let denom = d1 - d2;
            if denom.abs() < 1e-8 {
                continue;
            }
            if d1 > d2 {
                // Entering the half-space
                let f = ((d1 - SURFACE_CLIP_EPSILON) / denom).max(0.0);
                if f > enter_frac {
                    enter_frac = f;
                    hit_normal = pl.normal;
                }
            } else {
                // Leaving the half-space
                let f = ((d1 + SURFACE_CLIP_EPSILON) / denom).min(1.0);
                if f < leave_frac {
                    leave_frac = f;
                }
            }
        }

        if !startout {
            trace.start_solid = true;
            if !getout {
                trace.all_solid = true;
                trace.fraction = 0.0;
                trace.end_position = start;
            }
            return;
        }

        if enter_frac < leave_frac && enter_frac > -1.0 && enter_frac < trace.fraction {
            let frac = enter_frac.clamp(0.0, 1.0);
            trace.fraction = frac;
            trace.plane_normal = hit_normal;
            trace.end_position = start + (end - start).scale(frac);
        }
    }
}

fn segment_intersects_aabb(start: Vec3, end: Vec3, min: Vec3, max: Vec3) -> bool {
    let seg_min_x = start.x.min(end.x);
    let seg_max_x = start.x.max(end.x);
    if seg_max_x < min.x || seg_min_x > max.x {
        return false;
    }
    let seg_min_y = start.y.min(end.y);
    let seg_max_y = start.y.max(end.y);
    if seg_max_y < min.y || seg_min_y > max.y {
        return false;
    }
    let seg_min_z = start.z.min(end.z);
    let seg_max_z = start.z.max(end.z);
    if seg_max_z < min.z || seg_min_z > max.z {
        return false;
    }
    true
}

/// Collision representation for Valve 220 `.map` convex brush geometry.
#[derive(Clone, Debug, Default)]
pub struct MapBrushCollision {
    pub brushes: Vec<ConvexBrush>,
}

impl MapBrushCollision {
    pub fn point_contents(&self, point: Vec3, mins: Vec3, maxs: Vec3, mask: CollisionMask) -> i32 {
        if mask == CollisionMask::NONE {
            return BSP_CONTENTS_EMPTY;
        }
        for brush in &self.brushes {
            if brush.mask.intersects(mask) && brush.contains_hull(point, mins, maxs) {
                return BSP_CONTENTS_SOLID;
            }
        }
        BSP_CONTENTS_EMPTY
    }

    pub fn trace_hull(
        &self,
        start: Vec3,
        end: Vec3,
        mins: Vec3,
        maxs: Vec3,
        mask: CollisionMask,
    ) -> HullTrace {
        let mut trace = HullTrace {
            all_solid: false,
            start_solid: false,
            fraction: 1.0,
            end_position: end,
            plane_normal: Vec3::ZERO,
        };
        if mask == CollisionMask::NONE {
            return trace;
        }
        for brush in &self.brushes {
            if !brush.mask.intersects(mask) {
                continue;
            }
            brush.trace_hull(start, end, mins, maxs, &mut trace);
            if trace.all_solid {
                return trace;
            }
        }
        trace
    }
}

/// Unified collision world backing both compiled GoldSrc `.bsp`30 maps and raw `.map` brushes.
#[derive(Clone, Debug)]
pub enum CollisionWorld {
    Bsp(BspCollision),
    Map(MapBrushCollision),
    Empty,
}

impl CollisionWorld {
    pub fn trace_hull(
        &self,
        start: Vec3,
        end: Vec3,
        mins: Vec3,
        maxs: Vec3,
        mask: CollisionMask,
    ) -> HullTrace {
        if mask == CollisionMask::NONE {
            return HullTrace {
                all_solid: false,
                start_solid: false,
                fraction: 1.0,
                end_position: end,
                plane_normal: Vec3::ZERO,
            };
        }
        match self {
            Self::Bsp(bsp) => {
                // BSP30 Hull 1 is pre-expanded for standing player bounds (`PLAYER_HULL_MINS/MAXS`).
                let _ = (mins, maxs);
                bsp.trace_hull(start, end)
            }
            Self::Map(map) => map.trace_hull(start, end, mins, maxs, mask),
            Self::Empty => HullTrace {
                all_solid: false,
                start_solid: false,
                fraction: 1.0,
                end_position: end,
                plane_normal: Vec3::ZERO,
            },
        }
    }

    /// Convenience trace using standard GoldSrc Hull 1 player bounds and `CollisionMask::PLAYER`.
    pub fn trace_player(&self, start: Vec3, end: Vec3) -> HullTrace {
        self.trace_hull(
            start,
            end,
            PLAYER_HULL_MINS,
            PLAYER_HULL_MAXS,
            CollisionMask::PLAYER,
        )
    }

    /// Convenience trace using footbag bounds and `CollisionMask::BAG`.
    pub fn trace_bag(&self, start: Vec3, end: Vec3) -> HullTrace {
        self.trace_hull(
            start,
            end,
            FOOTBAG_HULL_MINS,
            FOOTBAG_HULL_MAXS,
            CollisionMask::BAG,
        )
    }

    pub fn point_contents(&self, point: Vec3, mask: CollisionMask) -> i32 {
        self.point_contents_hull(point, Vec3::ZERO, Vec3::ZERO, mask)
    }

    pub fn point_contents_hull(
        &self,
        point: Vec3,
        mins: Vec3,
        maxs: Vec3,
        mask: CollisionMask,
    ) -> i32 {
        if mask == CollisionMask::NONE {
            return BSP_CONTENTS_EMPTY;
        }
        match self {
            Self::Bsp(bsp) => bsp.point_contents(bsp.head_node, point),
            Self::Map(map) => map.point_contents(point, mins, maxs, mask),
            Self::Empty => BSP_CONTENTS_EMPTY,
        }
    }
}
