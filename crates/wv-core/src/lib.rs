//! Pure Rust geometry, Valve 220 `.map` emission, GoldSrc BSP30 loading + Hull 1 collision,
//! GoldSrc `schmovement` physics, and CPU ray picking.
//! Compiles identically on native targets and `wasm32-unknown-unknown`.

pub mod bsp30;
pub mod collision;
pub mod console;
pub mod demo;
pub mod ecs;
pub mod entities;
pub mod kv3;
pub mod schmovement;
pub mod valve_map;
pub mod wmap;
pub mod wmat;
pub mod wpak;

use bytemuck::{Pod, Zeroable};
use serde::{Deserialize, Serialize};
use std::fmt::Write as _;

/// Quake units per metre (provisional scale matching Fogbrush brief).
pub const UNITS_PER_METRE: f32 = 32.0;

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Pod, Zeroable, Serialize, Deserialize)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    pub const ZERO: Self = Self {
        x: 0.0,
        y: 0.0,
        z: 0.0,
    };
    pub const UP: Self = Self {
        x: 0.0,
        y: 0.0,
        z: 1.0,
    };

    pub const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }

    pub fn scale(self, s: f32) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }

    pub fn dot(self, o: Self) -> f32 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    pub fn cross(self, o: Self) -> Self {
        Self::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }

    pub fn len(self) -> f32 {
        self.dot(self).sqrt()
    }

    pub fn normalize(self) -> Self {
        let l = self.len();
        if l > 1e-6 {
            self.scale(1.0 / l)
        } else {
            Self::ZERO
        }
    }

    pub fn to_array(self) -> [f32; 3] {
        [self.x, self.y, self.z]
    }
}

impl std::ops::Add for Vec3 {
    type Output = Self;
    fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}

impl std::ops::Sub for Vec3 {
    type Output = Self;
    fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}

/// Column-major 4x4 matrix suitable for WGSL uniforms (`wgpu` Z in `[0, 1]`).
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub struct Mat4 {
    pub cols: [[f32; 4]; 4],
}

impl std::ops::Mul for Mat4 {
    type Output = Self;
    fn mul(self, rhs: Self) -> Self {
        let mut out = [[0.0f32; 4]; 4];
        for (c, out_col) in out.iter_mut().enumerate() {
            for (r, cell) in out_col.iter_mut().enumerate() {
                *cell = self.cols[0][r] * rhs.cols[c][0]
                    + self.cols[1][r] * rhs.cols[c][1]
                    + self.cols[2][r] * rhs.cols[c][2]
                    + self.cols[3][r] * rhs.cols[c][3];
            }
        }
        Self { cols: out }
    }
}

impl Mat4 {
    /// Right-handed Z-up look-at matrix.
    pub fn look_at_rh(eye: Vec3, target: Vec3, up: Vec3) -> Self {
        let f = (target - eye).normalize();
        let s = f.cross(up).normalize();
        let u = s.cross(f);
        Self {
            cols: [
                [s.x, u.x, -f.x, 0.0],
                [s.y, u.y, -f.y, 0.0],
                [s.z, u.z, -f.z, 0.0],
                [-s.dot(eye), -u.dot(eye), f.dot(eye), 1.0],
            ],
        }
    }

    /// Right-handed perspective projection mapping depth to `[0, 1]` for wgpu/WebGPU.
    pub fn perspective_rh(fov_y_rad: f32, aspect: f32, near: f32, far: f32) -> Self {
        let f = 1.0 / (0.5 * fov_y_rad).tan();
        let nf = 1.0 / (near - far);
        Self {
            cols: [
                [f / aspect.max(1e-4), 0.0, 0.0, 0.0],
                [0.0, f, 0.0, 0.0],
                [0.0, 0.0, far * nf, -1.0],
                [0.0, 0.0, near * far * nf, 0.0],
            ],
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Ray {
    pub origin: Vec3,
    pub dir: Vec3,
}

#[derive(Clone, Copy, Debug)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    pub fn intersect_ray(&self, ray: Ray) -> Option<f32> {
        let mut tmin = 0.0f32;
        let mut tmax = f32::INFINITY;
        for axis in 0..3 {
            let (o, d, min_b, max_b) = match axis {
                0 => (ray.origin.x, ray.dir.x, self.min.x, self.max.x),
                1 => (ray.origin.y, ray.dir.y, self.min.y, self.max.y),
                _ => (ray.origin.z, ray.dir.z, self.min.z, self.max.z),
            };
            if d.abs() < 1e-8 {
                if o < min_b || o > max_b {
                    return None;
                }
            } else {
                let inv = 1.0 / d;
                let mut t1 = (min_b - o) * inv;
                let mut t2 = (max_b - o) * inv;
                if t1 > t2 {
                    std::mem::swap(&mut t1, &mut t2);
                }
                tmin = tmin.max(t1);
                tmax = tmax.min(t2);
                if tmin > tmax {
                    return None;
                }
            }
        }
        if tmax >= 0.0 { Some(tmin) } else { None }
    }
}

/// Renderable mesh vertex produced by `wv-core` and uploaded by `wv-render`.
#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct MeshVertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub color: [f32; 3],
}

#[derive(Clone, Debug, Default)]
pub struct MeshData {
    pub vertices: Vec<MeshVertex>,
    pub indices: Vec<u32>,
}

impl MeshData {
    pub fn push_tri(&mut self, a: Vec3, b: Vec3, c: Vec3, color: [f32; 3]) {
        let n = (b - a).cross(c - a).normalize().to_array();
        let base = self.vertices.len() as u32;
        self.vertices.push(MeshVertex {
            position: a.to_array(),
            normal: n,
            color,
        });
        self.vertices.push(MeshVertex {
            position: b.to_array(),
            normal: n,
            color,
        });
        self.vertices.push(MeshVertex {
            position: c.to_array(),
            normal: n,
            color,
        });
        self.indices.extend_from_slice(&[base, base + 1, base + 2]);
    }

    pub fn push_quad(&mut self, a: Vec3, b: Vec3, c: Vec3, d: Vec3, color: [f32; 3]) {
        self.push_tri(a, b, c, color);
        self.push_tri(a, c, d, color);
    }

    pub fn push_box(&mut self, min: Vec3, max: Vec3, color: [f32; 3]) {
        let p000 = Vec3::new(min.x, min.y, min.z);
        let p100 = Vec3::new(max.x, min.y, min.z);
        let p110 = Vec3::new(max.x, max.y, min.z);
        let p010 = Vec3::new(min.x, max.y, min.z);
        let p001 = Vec3::new(min.x, min.y, max.z);
        let p101 = Vec3::new(max.x, min.y, max.z);
        let p111 = Vec3::new(max.x, max.y, max.z);
        let p011 = Vec3::new(min.x, max.y, max.z);

        // Top (+Z)
        self.push_quad(p001, p101, p111, p011, color);
        // Bottom (-Z)
        self.push_quad(p000, p010, p110, p100, color);
        // South (-Y)
        self.push_quad(p000, p100, p101, p001, color);
        // North (+Y)
        self.push_quad(p110, p010, p011, p111, color);
        // East (+X)
        self.push_quad(p100, p110, p111, p101, color);
        // West (-X)
        self.push_quad(p010, p000, p001, p011, color);
    }
}

/// Editable building solid in local East/North/Up metres.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BuildingSolid {
    pub id: u32,
    pub name: String,
    pub min_xy: [f32; 2],
    pub max_xy: [f32; 2],
    pub base_z: f32,
    pub height: f32,
    pub color: [f32; 3],
}

impl BuildingSolid {
    pub fn aabb(&self) -> Aabb {
        Aabb {
            min: Vec3::new(self.min_xy[0], self.min_xy[1], self.base_z),
            max: Vec3::new(self.max_xy[0], self.max_xy[1], self.base_z + self.height),
        }
    }
}

/// Coarse regular terrain heightfield in local metres.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TerrainGrid {
    /// Cells per side (e.g. 12 cells * 8 m = 96 m).
    pub cells_x: usize,
    pub cells_y: usize,
    pub cell_size_m: f32,
    pub origin_xy: [f32; 2],
    pub base_z: f32,
    /// `(cells_x + 1) * (cells_y + 1)` corner elevations in metres.
    pub heights: Vec<f32>,
}

impl TerrainGrid {
    pub fn sample_corner(&self, gx: usize, gy: usize) -> Vec3 {
        let stride = self.cells_x + 1;
        let z = self.heights[gy * stride + gx];
        Vec3::new(
            self.origin_xy[0] + gx as f32 * self.cell_size_m,
            self.origin_xy[1] + gy as f32 * self.cell_size_m,
            z,
        )
    }

    pub fn brush_count(&self) -> usize {
        self.cells_x * self.cells_y * 2
    }
}

/// Editable Worldview / Fogbrush scene in local metres (East = +X, North = +Y, Up = +Z).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Scene {
    pub terrain: TerrainGrid,
    pub buildings: Vec<BuildingSolid>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PickHit {
    pub building_id: u32,
    pub distance: f32,
}

impl Scene {
    /// Deterministic 96 m synthetic slice near QEII Library for the first vertical slice.
    pub fn qeii_starter_slice() -> Self {
        let cells = 12usize; // 12 * 8 m = 96 m
        let cell_size_m = 8.0f32;
        let half = (cells as f32 * cell_size_m) * 0.5;
        let mut heights = Vec::with_capacity((cells + 1) * (cells + 1));
        for gy in 0..=cells {
            for gx in 0..=cells {
                let x = -half + gx as f32 * cell_size_m;
                let y = -half + gy as f32 * cell_size_m;
                // Gentle campus slope rising north-west with a subtle plaza terrace.
                let z = 1.6 * (y / half) - 0.9 * (x / half)
                    + 0.35 * ((x * 0.06).cos() * (y * 0.05).sin());
                heights.push((z * 100.0).round() / 100.0);
            }
        }
        let terrain = TerrainGrid {
            cells_x: cells,
            cells_y: cells,
            cell_size_m,
            origin_xy: [-half, -half],
            base_z: -6.0,
            heights,
        };
        let buildings = vec![
            BuildingSolid {
                id: 1,
                name: "QEII Main Block".into(),
                min_xy: [-18.0, -14.0],
                max_xy: [18.0, 14.0],
                base_z: -1.5,
                height: 20.0,
                color: [0.76, 0.72, 0.65],
            },
            BuildingSolid {
                id: 2,
                name: "QEII Concourse Wing".into(),
                min_xy: [-26.0, -8.0],
                max_xy: [-18.0, 10.0],
                base_z: -1.5,
                height: 11.5,
                color: [0.64, 0.68, 0.72],
            },
            BuildingSolid {
                id: 3,
                name: "Entry Pavilion".into(),
                min_xy: [18.0, -6.0],
                max_xy: [28.0, 6.0],
                base_z: -1.5,
                height: 7.5,
                color: [0.72, 0.58, 0.48],
            },
            BuildingSolid {
                id: 4,
                name: "North Walkway Block".into(),
                min_xy: [-10.0, 22.0],
                max_xy: [14.0, 34.0],
                base_z: -0.5,
                height: 14.0,
                color: [0.58, 0.64, 0.60],
            },
        ];
        Self { terrain, buildings }
    }

    pub fn pick_building(&self, ray: Ray) -> Option<PickHit> {
        let mut best: Option<PickHit> = None;
        for b in &self.buildings {
            if let Some(dist) = b.aabb().intersect_ray(ray)
                && best.is_none_or(|prev| dist < prev.distance)
            {
                best = Some(PickHit {
                    building_id: b.id,
                    distance: dist,
                });
            }
        }
        best
    }

    /// Build triangle mesh for GPU preview (`wv-render`).
    pub fn build_mesh(
        &self,
        selected_building: Option<u32>,
        show_terrain: bool,
        show_buildings: bool,
    ) -> MeshData {
        let mut mesh = MeshData::default();
        if show_terrain {
            for gy in 0..self.terrain.cells_y {
                for gx in 0..self.terrain.cells_x {
                    let p00 = self.terrain.sample_corner(gx, gy);
                    let p10 = self.terrain.sample_corner(gx + 1, gy);
                    let p11 = self.terrain.sample_corner(gx + 1, gy + 1);
                    let p01 = self.terrain.sample_corner(gx, gy + 1);
                    let checker = if (gx + gy) % 2 == 0 { 1.0 } else { 0.93 };
                    let col = [0.30 * checker, 0.37 * checker, 0.29 * checker];
                    mesh.push_tri(p00, p10, p11, col);
                    mesh.push_tri(p00, p11, p01, col);
                }
            }
        }
        if show_buildings {
            for b in &self.buildings {
                let is_sel = selected_building == Some(b.id);
                let col = if is_sel { [0.98, 0.66, 0.24] } else { b.color };
                let bb = b.aabb();
                mesh.push_box(bb.min, bb.max, col);
            }
        }
        mesh
    }

    /// Emit deterministic Valve 220 `shell.map` (generated terrain prisms + building solids).
    pub fn emit_shell_map(&self) -> String {
        let mut out = String::with_capacity(64 * 1024);
        out.push_str("// Generated by wv-core (Worldview / Fogbrush)\n");
        out.push_str("{\n\"classname\" \"worldspawn\"\n\"mapversion\" \"220\"\n");

        // Terrain: two closed triangular prisms per 8 m cell.
        let base_u = (self.terrain.base_z * UNITS_PER_METRE).round();
        for gy in 0..self.terrain.cells_y {
            for gx in 0..self.terrain.cells_x {
                let p00 = to_quake_units(self.terrain.sample_corner(gx, gy));
                let p10 = to_quake_units(self.terrain.sample_corner(gx + 1, gy));
                let p11 = to_quake_units(self.terrain.sample_corner(gx + 1, gy + 1));
                let p01 = to_quake_units(self.terrain.sample_corner(gx, gy + 1));
                write_prism_brush(&mut out, p00, p10, p11, base_u, "GROUND");
                write_prism_brush(&mut out, p00, p11, p01, base_u, "GROUND");
            }
        }

        // Buildings: axis-aligned convex brushes.
        for b in &self.buildings {
            let bb = b.aabb();
            let min = to_quake_units(bb.min);
            let max = to_quake_units(bb.max);
            let _ = writeln!(out, "// building id={} name={}", b.id, b.name);
            write_box_brush(&mut out, min, max, "CONCRETE");
        }

        out.push_str("}\n");
        out
    }

    /// Emit hand-authored `scene.map` wrapper importing `shell.map` via `misc_external_map`.
    /// Regenerating `shell.map` never modifies this file.
    pub fn emit_scene_map(shell_map_rel_path: &str) -> String {
        let mut out = String::with_capacity(2048);
        out.push_str("// Hand-authored stage wrapper (Worldview / Fogbrush)\n");
        out.push_str("{\n\"classname\" \"worldspawn\"\n\"mapversion\" \"220\"\n\"wad\" \"placeholder.wad\"\n");
        // Sealed structural skybox enclosure around the 96 m slice (±1792 units, Z [-512, 1536]).
        let wall = 64.0f32;
        let span = 1792.0f32;
        let zmin = -512.0f32;
        let zmax = 1536.0f32;
        // Floor & ceiling
        write_box_brush(
            &mut out,
            Vec3::new(-span, -span, zmin - wall),
            Vec3::new(span, span, zmin),
            "SKY",
        );
        write_box_brush(
            &mut out,
            Vec3::new(-span, -span, zmax),
            Vec3::new(span, span, zmax + wall),
            "SKY",
        );
        // 4 outer walls
        write_box_brush(
            &mut out,
            Vec3::new(-span - wall, -span, zmin),
            Vec3::new(-span, span, zmax),
            "SKY",
        );
        write_box_brush(
            &mut out,
            Vec3::new(span, -span, zmin),
            Vec3::new(span + wall, span, zmax),
            "SKY",
        );
        write_box_brush(
            &mut out,
            Vec3::new(-span, -span - wall, zmin),
            Vec3::new(span, -span, zmax),
            "SKY",
        );
        write_box_brush(
            &mut out,
            Vec3::new(-span, span, zmin),
            Vec3::new(span, span + wall, zmax),
            "SKY",
        );
        out.push_str("}\n");

        let _ = writeln!(
            out,
            "{{\n\"classname\" \"misc_external_map\"\n\"_external_map\" \"{shell_map_rel_path}\"\n\"_external_map_classname\" \"func_detail\"\n\"origin\" \"0 0 0\"\n}}"
        );
        out.push_str("{\n\"classname\" \"info_player_start\"\n\"origin\" \"0 -768 128\"\n\"angle\" \"90\"\n}\n");
        out.push_str(
            "{\n\"classname\" \"light\"\n\"origin\" \"0 -512 640\"\n\"light\" \"600\"\n}\n",
        );
        out
    }
}

fn to_quake_units(v: Vec3) -> Vec3 {
    Vec3::new(
        (v.x * UNITS_PER_METRE).round(),
        (v.y * UNITS_PER_METRE).round(),
        (v.z * UNITS_PER_METRE).round(),
    )
}

fn write_plane(out: &mut String, a: Vec3, b: Vec3, c: Vec3, tex: &str) {
    // Compute simple planar Valve 220 texture axes perpendicular to plane normal.
    let n = (b - a).cross(c - a).normalize();
    let (u, v) = if n.z.abs() > 0.7 {
        ([1.0, 0.0, 0.0], [0.0, -1.0, 0.0])
    } else if n.x.abs() > 0.7 {
        ([0.0, 1.0, 0.0], [0.0, 0.0, -1.0])
    } else {
        ([1.0, 0.0, 0.0], [0.0, 0.0, -1.0])
    };
    let _ = writeln!(
        out,
        "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {tex} [ {} {} {} 0 ] [ {} {} {} 0 ] 0 1 1",
        a.x as i32,
        a.y as i32,
        a.z as i32,
        b.x as i32,
        b.y as i32,
        b.z as i32,
        c.x as i32,
        c.y as i32,
        c.z as i32,
        u[0],
        u[1],
        u[2],
        v[0],
        v[1],
        v[2],
    );
}

fn write_prism_brush(out: &mut String, a: Vec3, b: Vec3, c: Vec3, base_z: f32, tex: &str) {
    let a0 = Vec3::new(a.x, a.y, base_z);
    let b0 = Vec3::new(b.x, b.y, base_z);
    let c0 = Vec3::new(c.x, c.y, base_z);
    out.push_str("{\n");
    // Top face (Quake plane winding is clockwise when viewed from outside)
    write_plane(out, a, c, b, tex);
    // Bottom face
    write_plane(out, a0, b0, c0, tex);
    // 3 vertical side faces
    write_plane(out, a, b, b0, tex);
    write_plane(out, b, c, c0, tex);
    write_plane(out, c, a, a0, tex);
    out.push_str("}\n");
}

fn write_box_brush(out: &mut String, min: Vec3, max: Vec3, tex: &str) {
    out.push_str("{\n");
    write_plane(
        out,
        Vec3::new(min.x, max.y, max.z),
        Vec3::new(max.x, max.y, max.z),
        Vec3::new(max.x, min.y, max.z),
        tex,
    ); // +Z
    write_plane(
        out,
        Vec3::new(min.x, min.y, min.z),
        Vec3::new(max.x, min.y, min.z),
        Vec3::new(max.x, max.y, min.z),
        tex,
    ); // -Z
    write_plane(
        out,
        Vec3::new(max.x, min.y, max.z),
        Vec3::new(max.x, max.y, max.z),
        Vec3::new(max.x, max.y, min.z),
        tex,
    ); // +X
    write_plane(
        out,
        Vec3::new(min.x, max.y, max.z),
        Vec3::new(min.x, min.y, max.z),
        Vec3::new(min.x, min.y, min.z),
        tex,
    ); // -X
    write_plane(
        out,
        Vec3::new(max.x, max.y, max.z),
        Vec3::new(min.x, max.y, max.z),
        Vec3::new(min.x, max.y, min.z),
        tex,
    ); // +Y
    write_plane(
        out,
        Vec3::new(min.x, min.y, max.z),
        Vec3::new(max.x, min.y, max.z),
        Vec3::new(max.x, min.y, min.z),
        tex,
    ); // -Y
    out.push_str("}\n");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qeii_slice_has_288_terrain_brushes_and_is_deterministic() {
        let s1 = Scene::qeii_starter_slice();
        let s2 = Scene::qeii_starter_slice();
        assert_eq!(s1.terrain.brush_count(), 288);
        assert_eq!(s1.emit_shell_map(), s2.emit_shell_map());
    }

    #[test]
    fn changing_building_height_updates_shell_without_touching_scene_wrapper() {
        let mut scene = Scene::qeii_starter_slice();
        let wrapper_before = Scene::emit_scene_map("shell.map");
        let shell_before = scene.emit_shell_map();

        scene.buildings[0].height += 4.0;
        let shell_after = scene.emit_shell_map();
        let wrapper_after = Scene::emit_scene_map("shell.map");

        assert_ne!(shell_before, shell_after);
        assert_eq!(wrapper_before, wrapper_after);
    }

    #[test]
    fn ray_pick_selects_front_building() {
        let scene = Scene::qeii_starter_slice();
        let ray = Ray {
            origin: Vec3::new(0.0, -60.0, 10.0),
            dir: Vec3::new(0.0, 1.0, 0.0),
        };
        let hit = scene
            .pick_building(ray)
            .expect("should hit QEII Main Block");
        assert_eq!(hit.building_id, 1);
    }
}
