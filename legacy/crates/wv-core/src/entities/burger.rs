//! Burger Street 29x19 overview grid, 3 buildings, player collision & corner nudge,
//! 8-directional A* pathfinder, and BurgerOverview camera/HUD state.

use crate::entities::portals::PortalId;
use crate::{UNITS_PER_METRE, Vec3};
use serde::{Deserialize, Serialize};
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::cmp::Ordering;

pub const STREET_COLS: usize = 29;
pub const STREET_ROWS: usize = 19;
pub const STREET_ORIGIN_X: i32 = -14;
pub const STREET_ORIGIN_Z: i32 = -5;
pub const STREET_MIN_X: f32 = STREET_ORIGIN_X as f32 - 0.5; // -14.5
pub const STREET_MAX_X: f32 = STREET_ORIGIN_X as f32 + STREET_COLS as f32 - 0.5; // 14.5
pub const STREET_MIN_Z: f32 = STREET_ORIGIN_Z as f32 - 0.5; // -5.5
pub const STREET_MAX_Z: f32 = STREET_ORIGIN_Z as f32 + STREET_ROWS as f32 - 0.5; // 13.5

pub const STREET_TILE_PX: f32 = 32.0;
pub const STREET_PLAYER_PX: f32 = 24.0;
pub const STREET_PLAYER_HALF: f32 = (STREET_PLAYER_PX / STREET_TILE_PX) * 0.5; // 0.375 m
pub const STREET_PLAYER_SPEED: f32 = 5.0;
pub const STREET_CORNER_CORRECTION: f32 = 2.0 / STREET_TILE_PX; // 0.0625 m
pub const STREET_CORNER_STEP: f32 = 1.0 / STREET_TILE_PX; // 0.03125 m

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum StreetTileKind {
    Sky,
    Facade,
    Wall,
    Sidewalk,
    Road,
    Crosswalk,
    Planter,
    Lamp,
    Door,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum StreetBuildingId {
    Hall,
    SystemsGarden,
    Surf,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StreetTile {
    pub col: usize,
    pub row: usize,
    pub x: f32,
    pub z: f32,
    pub kind: StreetTileKind,
    pub solid: bool,
    pub building: Option<StreetBuildingId>,
    pub portal: Option<PortalId>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StreetBuilding {
    pub id: StreetBuildingId,
    pub name: &'static str,
    pub portal: PortalId,
    pub min_x: f32,
    pub max_x: f32,
    pub min_z: f32,
    pub max_z: f32,
    pub door_x: f32,
    pub door_z: f32,
    pub roof_color: [f32; 3],
    pub trim_color: [f32; 3],
}

pub const STREET_BUILDINGS: [StreetBuilding; 3] = [
    StreetBuilding {
        id: StreetBuildingId::Hall,
        name: "Pool Hall",
        portal: PortalId::StreetToHall,
        min_x: -10.5,
        max_x: -1.5,
        min_z: -4.5,
        max_z: -0.5,
        door_x: -6.0,
        door_z: -1.0,
        roof_color: [0.369, 0.165, 0.122], // #5e2a1f
        trim_color: [0.851, 0.608, 0.263], // #d99b43
    },
    StreetBuilding {
        id: StreetBuildingId::SystemsGarden,
        name: "Systems Garden",
        portal: PortalId::StreetToSystemsGarden,
        min_x: 1.5,
        max_x: 10.5,
        min_z: -4.5,
        max_z: -0.5,
        door_x: 6.0,
        door_z: -1.0,
        roof_color: [0.141, 0.278, 0.227], // #24473a
        trim_color: [0.471, 0.769, 0.620], // #78c49e
    },
    StreetBuilding {
        id: StreetBuildingId::Surf,
        name: "Surf Arena",
        portal: PortalId::StreetToSurf,
        min_x: -3.5,
        max_x: 3.5,
        min_z: 11.5,
        max_z: 13.5,
        door_x: 0.0,
        door_z: 12.0,
        roof_color: [0.137, 0.235, 0.329], // #233c54
        trim_color: [0.471, 0.714, 0.902], // #78b6e6
    },
];

fn classify_tile(
    col: usize,
    row: usize,
) -> (StreetTileKind, bool, Option<StreetBuildingId>, Option<PortalId>) {
    let x = STREET_ORIGIN_X + col as i32;

    if row == 0 || row == STREET_ROWS - 1 || col == 0 || col == STREET_COLS - 1 {
        return (StreetTileKind::Wall, true, None, None);
    }

    if (1..=4).contains(&row) {
        if (-10..=-2).contains(&x) {
            if row == 4 && x == -6 {
                return (
                    StreetTileKind::Door,
                    false,
                    Some(StreetBuildingId::Hall),
                    Some(PortalId::StreetToHall),
                );
            }
            return (
                if row == 4 { StreetTileKind::Wall } else { StreetTileKind::Facade },
                true,
                Some(StreetBuildingId::Hall),
                None,
            );
        }
        if (2..=10).contains(&x) {
            if row == 4 && x == 6 {
                return (
                    StreetTileKind::Door,
                    false,
                    Some(StreetBuildingId::SystemsGarden),
                    Some(PortalId::StreetToSystemsGarden),
                );
            }
            return (
                if row == 4 { StreetTileKind::Wall } else { StreetTileKind::Facade },
                true,
                Some(StreetBuildingId::SystemsGarden),
                None,
            );
        }
        if row <= 3 {
            return (StreetTileKind::Sky, true, None, None);
        }
        if x == -12 || x == 0 || x == 12 {
            return (StreetTileKind::Lamp, true, None, None);
        }
        return (StreetTileKind::Planter, true, None, None);
    }

    if (5..=7).contains(&row) {
        if row == 6 && (x == -11 || x == 11) {
            return (StreetTileKind::Planter, true, None, None);
        }
        return (StreetTileKind::Sidewalk, false, None, None);
    }

    if (8..=12).contains(&row) {
        if (-1..=1).contains(&x) {
            return (StreetTileKind::Crosswalk, false, None, None);
        }
        return (StreetTileKind::Road, false, None, None);
    }

    if row == 14 && (x == -5 || x == -4 || x == 4 || x == 5) {
        return (StreetTileKind::Planter, true, None, None);
    }
    if row == 15 && (x == -11 || x == 11) {
        return (StreetTileKind::Lamp, true, None, None);
    }
    if row == STREET_ROWS - 2 {
        if (-3..=3).contains(&x) {
            if x == 0 {
                return (
                    StreetTileKind::Door,
                    false,
                    Some(StreetBuildingId::Surf),
                    Some(PortalId::StreetToSurf),
                );
            }
            return (StreetTileKind::Wall, true, Some(StreetBuildingId::Surf), None);
        }
        return (StreetTileKind::Planter, true, None, None);
    }
    (StreetTileKind::Sidewalk, false, None, None)
}

#[derive(Clone, Debug, PartialEq)]
pub struct BurgerStreetState {
    pub tiles: Vec<StreetTile>,
    pub player_x: f32,
    pub player_z: f32,
    pub player_yaw: f32,
    pub camera_height_m: f32,
    pub zoom: f32,
    pub active_path: Vec<[f32; 2]>,
    pub active: bool,
}

impl Default for BurgerStreetState {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StreetMoveResult {
    pub x: f32,
    pub z: f32,
    pub vx: f32,
    pub vz: f32,
}

impl BurgerStreetState {
    pub fn new() -> Self {
        let mut tiles = Vec::with_capacity(STREET_COLS * STREET_ROWS);
        for row in 0..STREET_ROWS {
            for col in 0..STREET_COLS {
                let x = (STREET_ORIGIN_X + col as i32) as f32;
                let z = (STREET_ORIGIN_Z + row as i32) as f32;
                let (kind, solid, building, portal) = classify_tile(col, row);
                tiles.push(StreetTile {
                    col,
                    row,
                    x,
                    z,
                    kind,
                    solid,
                    building,
                    portal,
                });
            }
        }
        Self {
            tiles,
            player_x: 0.0,
            player_z: 2.5,
            player_yaw: 0.0,
            camera_height_m: 18.0,
            zoom: 1.0,
            active_path: Vec::new(),
            active: false,
        }
    }

    pub fn tile_at(&self, col: usize, row: usize) -> Option<&StreetTile> {
        if col >= STREET_COLS || row >= STREET_ROWS {
            return None;
        }
        self.tiles.get(row * STREET_COLS + col)
    }

    pub fn world_to_cell(x: f32, z: f32) -> (usize, usize) {
        let col = (x - STREET_ORIGIN_X as f32)
            .round()
            .clamp(0.0, (STREET_COLS - 1) as f32) as usize;
        let row = (z - STREET_ORIGIN_Z as f32)
            .round()
            .clamp(0.0, (STREET_ROWS - 1) as f32) as usize;
        (col, row)
    }

    pub fn is_position_clear(&self, x: f32, z: f32) -> bool {
        if !x.is_finite() || !z.is_finite() {
            return false;
        }
        if x - STREET_PLAYER_HALF < STREET_MIN_X
            || x + STREET_PLAYER_HALF > STREET_MAX_X
            || z - STREET_PLAYER_HALF < STREET_MIN_Z
            || z + STREET_PLAYER_HALF > STREET_MAX_Z
        {
            return false;
        }
        for tile in &self.tiles {
            if !tile.solid {
                continue;
            }
            let overlap_x = STREET_PLAYER_HALF + 0.5 - (x - tile.x).abs();
            let overlap_z = STREET_PLAYER_HALF + 0.5 - (z - tile.z).abs();
            if overlap_x > 0.0 && overlap_z > 0.0 {
                return false;
            }
        }
        true
    }

    pub fn move_and_slide(
        &self,
        pos_x: f32,
        pos_z: f32,
        forward: f32,
        strafe: f32,
        yaw: f32,
        dt: f32,
    ) -> StreetMoveResult {
        if !pos_x.is_finite()
            || !pos_z.is_finite()
            || !forward.is_finite()
            || !strafe.is_finite()
            || !yaw.is_finite()
            || !dt.is_finite()
            || dt <= 0.0
        {
            let sx = if pos_x.is_finite() {
                pos_x.clamp(STREET_MIN_X + STREET_PLAYER_HALF, STREET_MAX_X - STREET_PLAYER_HALF)
            } else {
                self.player_x
            };
            let sz = if pos_z.is_finite() {
                pos_z.clamp(STREET_MIN_Z + STREET_PLAYER_HALF, STREET_MAX_Z - STREET_PLAYER_HALF)
            } else {
                self.player_z
            };
            return StreetMoveResult {
                x: sx,
                z: sz,
                vx: 0.0,
                vz: 0.0,
            };
        }
        let effective_dt = dt.min(1.0);
        let len = forward.hypot(strafe);
        let (vx, vz) = if len <= 1e-6 {
            (0.0, 0.0)
        } else {
            let s = if len > 1.0 { 1.0 / len } else { 1.0 };
            let f = forward * s;
            let st = strafe * s;
            let sin = yaw.sin();
            let cos = yaw.cos();
            (
                (-f * sin + st * cos) * STREET_PLAYER_SPEED,
                (-f * cos - st * sin) * STREET_PLAYER_SPEED,
            )
        };

        let steps = (effective_dt / (1.0 / 30.0)).ceil().max(1.0) as usize;
        let step_dt = effective_dt / steps as f32;
        let mut x = pos_x;
        let mut z = pos_z;
        for _ in 0..steps {
            (x, z) = self.resolve_motion_axes(x, z, vx, vz, step_dt);
        }
        StreetMoveResult {
            x,
            z,
            vx: (x - pos_x) / effective_dt,
            vz: (z - pos_z) / effective_dt,
        }
    }

    fn resolve_motion_axes(&self, x: f32, z: f32, vx: f32, vz: f32, dt: f32) -> (f32, f32) {
        let mut new_x = x + vx * dt;
        let mut new_z = z;

        if vx != 0.0 && !self.is_position_clear(new_x, new_z) {
            let mut nudge = STREET_CORNER_STEP;
            while nudge <= STREET_CORNER_CORRECTION + 1e-6 {
                if self.is_position_clear(new_x, new_z - nudge) {
                    new_z -= nudge;
                    break;
                }
                if self.is_position_clear(new_x, new_z + nudge) {
                    new_z += nudge;
                    break;
                }
                nudge += STREET_CORNER_STEP;
            }
        }

        for tile in &self.tiles {
            if !tile.solid {
                continue;
            }
            let ox = STREET_PLAYER_HALF + 0.5 - (new_x - tile.x).abs();
            let oz = STREET_PLAYER_HALF + 0.5 - (new_z - tile.z).abs();
            if ox > 0.0 && oz > 0.0 {
                if new_x < tile.x {
                    new_x -= ox;
                } else {
                    new_x += ox;
                }
            }
        }

        new_z += vz * dt;

        if vz != 0.0 && !self.is_position_clear(new_x, new_z) {
            let mut nudge = STREET_CORNER_STEP;
            while nudge <= STREET_CORNER_CORRECTION + 1e-6 {
                if self.is_position_clear(new_x - nudge, new_z) {
                    new_x -= nudge;
                    break;
                }
                if self.is_position_clear(new_x + nudge, new_z) {
                    new_x += nudge;
                    break;
                }
                nudge += STREET_CORNER_STEP;
            }
        }

        for tile in &self.tiles {
            if !tile.solid {
                continue;
            }
            let ox = STREET_PLAYER_HALF + 0.5 - (new_x - tile.x).abs();
            let oz = STREET_PLAYER_HALF + 0.5 - (new_z - tile.z).abs();
            if ox > 0.0 && oz > 0.0 {
                if new_z < tile.z {
                    new_z -= oz;
                } else {
                    new_z += oz;
                }
            }
        }

        (
            new_x.clamp(STREET_MIN_X + STREET_PLAYER_HALF, STREET_MAX_X - STREET_PLAYER_HALF),
            new_z.clamp(STREET_MIN_Z + STREET_PLAYER_HALF, STREET_MAX_Z - STREET_PLAYER_HALF),
        )
    }

    pub fn find_path(&self, from: [f32; 2], to: [f32; 2]) -> Option<Vec<[f32; 2]>> {
        if !from[0].is_finite() || !from[1].is_finite() || !to[0].is_finite() || !to[1].is_finite()
        {
            return None;
        }
        let start_cell = Self::world_to_cell(from[0], from[1]);
        let target_cell = Self::world_to_cell(to[0], to[1]);
        let start_tile = self.tile_at(start_cell.0, start_cell.1)?;
        if start_tile.solid {
            return None;
        }

        let mut goal_tile = self.tile_at(target_cell.0, target_cell.1)?;
        if goal_tile.solid {
            let mut best: Option<&StreetTile> = None;
            let mut best_dist = f32::INFINITY;
            for cand in &self.tiles {
                if cand.solid {
                    continue;
                }
                let d = (cand.x - to[0]).hypot(cand.z - to[1]);
                if d <= 1.6 && d < best_dist {
                    best_dist = d;
                    best = Some(cand);
                }
            }
            goal_tile = best?;
        }

        if start_tile.col == goal_tile.col && start_tile.row == goal_tile.row {
            let gx = to[0].clamp(goal_tile.x - 0.12, goal_tile.x + 0.12);
            let gz = to[1].clamp(goal_tile.z - 0.12, goal_tile.z + 0.12);
            return Some(if self.is_position_clear(gx, gz) {
                vec![[gx, gz]]
            } else {
                vec![[goal_tile.x, goal_tile.z]]
            });
        }

        #[derive(Clone, Copy)]
        struct OpenNode {
            col: usize,
            row: usize,
            g: f32,
            f: f32,
        }
        impl PartialEq for OpenNode {
            fn eq(&self, other: &Self) -> bool {
                self.f == other.f && self.col == other.col && self.row == other.row
            }
        }
        impl Eq for OpenNode {}
        impl Ord for OpenNode {
            fn cmp(&self, other: &Self) -> Ordering {
                other
                    .f
                    .partial_cmp(&self.f)
                    .unwrap_or(Ordering::Equal)
                    .then_with(|| self.col.cmp(&other.col))
                    .then_with(|| self.row.cmp(&other.row))
            }
        }
        impl PartialOrd for OpenNode {
            fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
                Some(self.cmp(other))
            }
        }

        let mut open = BinaryHeap::new();
        let mut best_g: HashMap<(usize, usize), f32> = HashMap::new();
        let mut parents: HashMap<(usize, usize), (usize, usize)> = HashMap::new();
        let mut closed: HashSet<(usize, usize)> = HashSet::new();

        let h0 = ((goal_tile.col as f32) - (start_tile.col as f32))
            .hypot((goal_tile.row as f32) - (start_tile.row as f32));
        open.push(OpenNode {
            col: start_tile.col,
            row: start_tile.row,
            g: 0.0,
            f: h0,
        });
        best_g.insert((start_tile.col, start_tile.row), 0.0);

        while let Some(curr) = open.pop() {
            let key = (curr.col, curr.row);
            if closed.contains(&key) {
                continue;
            }
            closed.insert(key);

            if curr.col == goal_tile.col && curr.row == goal_tile.row {
                let mut route = Vec::new();
                let mut cursor = key;
                while let Some(&prev) = parents.get(&cursor) {
                    let tile = self.tile_at(cursor.0, cursor.1)?;
                    route.push([tile.x, tile.z]);
                    cursor = prev;
                }
                route.reverse();
                if let Some(last) = route.last_mut()
                    && !self
                        .tile_at(target_cell.0, target_cell.1)
                        .is_some_and(|t| t.solid)
                    && self.is_position_clear(to[0], to[1])
                {
                    *last = to;
                }
                return Some(route);
            }

            for dc in -1i32..=1 {
                for dr in -1i32..=1 {
                    if dc == 0 && dr == 0 {
                        continue;
                    }
                    let nc_i = curr.col as i32 + dc;
                    let nr_i = curr.row as i32 + dr;
                    if nc_i < 0 || nr_i < 0 {
                        continue;
                    }
                    let nc = nc_i as usize;
                    let nr = nr_i as usize;
                    let Some(next_tile) = self.tile_at(nc, nr) else {
                        continue;
                    };
                    if next_tile.solid {
                        continue;
                    }
                    if dc != 0 && dr != 0 {
                        let adj_a = self.tile_at((curr.col as i32 + dc) as usize, curr.row);
                        let adj_b = self.tile_at(curr.col, (curr.row as i32 + dr) as usize);
                        if adj_a.is_none_or(|t| t.solid) || adj_b.is_none_or(|t| t.solid) {
                            continue;
                        }
                    }
                    let nkey = (nc, nr);
                    if closed.contains(&nkey) {
                        continue;
                    }
                    let step_cost = if dc != 0 && dr != 0 {
                        std::f32::consts::SQRT_2
                    } else {
                        1.0
                    };
                    let g = curr.g + step_cost;
                    if best_g.get(&nkey).is_some_and(|&prev| g >= prev) {
                        continue;
                    }
                    best_g.insert(nkey, g);
                    parents.insert(nkey, key);
                    let h = ((goal_tile.col as f32) - (nc as f32))
                        .hypot((goal_tile.row as f32) - (nr as f32));
                    open.push(OpenNode {
                        col: nc,
                        row: nr,
                        g,
                        f: g + h,
                    });
                }
            }
        }
        None
    }

    /// Overhead camera position in Z-up Quake units (`UNITS_PER_METRE`).
    pub fn overview_camera_pos(&self) -> Vec3 {
        Vec3::new(
            self.player_x * UNITS_PER_METRE,
            self.player_z * UNITS_PER_METRE,
            (self.camera_height_m / self.zoom.max(0.25)) * UNITS_PER_METRE,
        )
    }
}
