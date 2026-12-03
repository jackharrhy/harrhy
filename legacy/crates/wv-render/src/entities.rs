//! 3D Entity + Aim-Arc + Emissive HDR mesh builder and `wgpu` renderer.
//! Reads `wv_core::ecs::EcsWorld` via `RenderSceneSnapshot::from_ecs(&ecs)`.

use crate::walnut_texture_rgba;
use bytemuck::{Pod, Zeroable};
use std::sync::atomic::{AtomicBool, Ordering};
use wgpu::util::DeviceExt as _;
use wv_core::ecs::{
    EcsWorld, LightEmitter, PlayerPawn, RenderMeshRef, Transform, TriggerKind, TriggerVolume,
};
use wv_core::entities::chess::{
    CHESS_BOARD_Y_M, CHESS_HALF_WIDTH_M, CHESS_TILE_M, ChessBoardState, PieceColor, PieceKind,
    square_to_local,
};
use wv_core::entities::pool::{
    BALL_RADIUS, BALL_Y, BallStage, CUSHION_DEPTH, FELT_Y, POCKET_OPENING, POCKET_WELL_BOTTOM_Y,
    POCKETS, PoolTableState, RAIL_TOP_Y, RAIL_WIDTH, RETURN_CHANNEL_WIDTH, SIDE_MOUTH,
    TABLE_HALF_LENGTH, TABLE_HALF_WIDTH, TRAY_FLOOR_Y, quat_rotate_vec3, return_chutes,
};
use wv_core::{Mat4, Vec3};

pub const MAT_STANDARD: f32 = 0.0;
pub const MAT_WALNUT: f32 = 1.0;
pub const MAT_FELT: f32 = 2.0;
pub const MAT_BRASS: f32 = 3.0;
pub const MAT_GLOSSY_BALL: f32 = 4.0;
pub const MAT_CONTACT_SHADOW: f32 = 5.0;

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct EntityVertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub color: [f32; 4],
    pub emissive: [f32; 3],
    /// `[roughness, metallic, surface_kind, extra]`
    pub mat_params: [f32; 4],
}

#[derive(Clone, Debug)]
pub struct EntityMeshData {
    pub opaque_vertices: Vec<EntityVertex>,
    pub opaque_indices: Vec<u32>,
    pub emissive_vertices: Vec<EntityVertex>,
    pub emissive_indices: Vec<u32>,
    /// Index ranges in `opaque_indices` excluded from casting shadows (e.g. pendant shades below lights).
    pub no_shadow_ranges: Vec<(usize, usize)>,
    pub current_mat: [f32; 4],
    pub units_per_metre: f32,
}

impl Default for EntityMeshData {
    fn default() -> Self {
        Self {
            opaque_vertices: Vec::new(),
            opaque_indices: Vec::new(),
            emissive_vertices: Vec::new(),
            emissive_indices: Vec::new(),
            no_shadow_ranges: Vec::new(),
            current_mat: [0.65, 0.0, MAT_STANDARD, 0.0],
            units_per_metre: 32.0,
        }
    }
}

impl EntityMeshData {
    pub fn begin_no_shadow(&mut self) -> usize {
        self.opaque_indices.len()
    }

    pub fn end_no_shadow(&mut self, start: usize) {
        let end = self.opaque_indices.len();
        if end > start {
            self.no_shadow_ranges.push((start, end));
        }
    }

    /// Flat-shaded frustum/cone along `a -> b` where every side facet has its own crisp face normal.
    #[allow(clippy::too_many_arguments)]
    pub fn push_flat_frustum(
        &mut self,
        emissive_pass: bool,
        a: Vec3,
        b: Vec3,
        r0: f32,
        r1: f32,
        segs: u32,
        cap_bottom: bool,
        cap_top: bool,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        let axis = b - a;
        if axis.len() < 1e-5 {
            return;
        }
        let dir = axis.normalize();
        let ref_up = if dir.z.abs() > 0.92 {
            Vec3::new(1.0, 0.0, 0.0)
        } else {
            Vec3::UP
        };
        let u = ref_up.cross(dir).normalize();
        let v = dir.cross(u).normalize();
        let n_segs = segs.max(3);
        let step = std::f32::consts::TAU / n_segs as f32;
        let phase = std::f32::consts::FRAC_PI_8; // align octagon faces nicely with table axes

        for i in 0..n_segs {
            let a0 = phase + i as f32 * step;
            let a1 = phase + (i + 1) as f32 * step;
            let d0 = u.scale(a0.cos()) + v.scale(a0.sin());
            let d1 = u.scale(a1.cos()) + v.scale(a1.sin());
            let p00 = a + d0.scale(r0);
            let p10 = a + d1.scale(r0);
            let p11 = b + d1.scale(r1);
            let p01 = b + d0.scale(r1);

            if r1 <= 1e-4 {
                self.push_tri(emissive_pass, p00, p10, b, color, emissive);
            } else if r0 <= 1e-4 {
                self.push_tri(emissive_pass, a, p11, p01, color, emissive);
            } else {
                self.push_quad(emissive_pass, p00, p10, p11, p01, color, emissive);
            }

            if cap_bottom && r0 > 1e-4 {
                self.push_tri(emissive_pass, a, p10, p00, color, emissive);
            }
            if cap_top && r1 > 1e-4 {
                self.push_tri(emissive_pass, b, p01, p11, color, emissive);
            }
        }
    }
    pub fn set_material(&mut self, roughness: f32, metallic: f32, surface_kind: f32, extra: f32) {
        self.current_mat = [roughness, metallic, surface_kind, extra];
    }

    pub fn reset_material(&mut self) {
        self.current_mat = [0.65, 0.0, MAT_STANDARD, 0.0];
    }

    pub fn push_tri(
        &mut self,
        emissive_pass: bool,
        a: Vec3,
        b: Vec3,
        c: Vec3,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        let mat_params = self.current_mat;
        let (verts, idxs) = if emissive_pass {
            (&mut self.emissive_vertices, &mut self.emissive_indices)
        } else {
            (&mut self.opaque_vertices, &mut self.opaque_indices)
        };
        let n = (b - a).cross(c - a).normalize();
        let n_arr = if n.len() > 1e-5 {
            n.to_array()
        } else {
            [0.0, 0.0, 1.0]
        };
        let base = verts.len() as u32;
        for p in [a, b, c] {
            verts.push(EntityVertex {
                position: p.to_array(),
                normal: n_arr,
                color,
                emissive,
                mat_params,
            });
        }
        idxs.extend_from_slice(&[base, base + 1, base + 2]);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn push_quad(
        &mut self,
        emissive_pass: bool,
        a: Vec3,
        b: Vec3,
        c: Vec3,
        d: Vec3,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        self.push_tri(emissive_pass, a, b, c, color, emissive);
        self.push_tri(emissive_pass, a, c, d, color, emissive);
    }

    pub fn push_box(
        &mut self,
        emissive_pass: bool,
        min: Vec3,
        max: Vec3,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        let p000 = Vec3::new(min.x, min.y, min.z);
        let p100 = Vec3::new(max.x, min.y, min.z);
        let p110 = Vec3::new(max.x, max.y, min.z);
        let p010 = Vec3::new(min.x, max.y, min.z);
        let p001 = Vec3::new(min.x, min.y, max.z);
        let p101 = Vec3::new(max.x, min.y, max.z);
        let p111 = Vec3::new(max.x, max.y, max.z);
        let p011 = Vec3::new(min.x, max.y, max.z);
        self.push_quad(emissive_pass, p001, p101, p111, p011, color, emissive);
        self.push_quad(emissive_pass, p000, p010, p110, p100, color, emissive);
        self.push_quad(emissive_pass, p000, p100, p101, p001, color, emissive);
        self.push_quad(emissive_pass, p110, p010, p011, p111, color, emissive);
        self.push_quad(emissive_pass, p100, p110, p111, p101, color, emissive);
        self.push_quad(emissive_pass, p010, p000, p001, p011, color, emissive);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn push_rotated_box(
        &mut self,
        emissive_pass: bool,
        origin: Vec3,
        yaw: f32,
        local_min: Vec3,
        local_max: Vec3,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        let xf = |p: Vec3| origin + rotate_z(p, yaw);
        let p000 = xf(Vec3::new(local_min.x, local_min.y, local_min.z));
        let p100 = xf(Vec3::new(local_max.x, local_min.y, local_min.z));
        let p110 = xf(Vec3::new(local_max.x, local_max.y, local_min.z));
        let p010 = xf(Vec3::new(local_min.x, local_max.y, local_min.z));
        let p001 = xf(Vec3::new(local_min.x, local_min.y, local_max.z));
        let p101 = xf(Vec3::new(local_max.x, local_min.y, local_max.z));
        let p111 = xf(Vec3::new(local_max.x, local_max.y, local_max.z));
        let p011 = xf(Vec3::new(local_min.x, local_max.y, local_max.z));
        self.push_quad(emissive_pass, p001, p101, p111, p011, color, emissive);
        self.push_quad(emissive_pass, p000, p010, p110, p100, color, emissive);
        self.push_quad(emissive_pass, p000, p100, p101, p001, color, emissive);
        self.push_quad(emissive_pass, p110, p010, p011, p111, color, emissive);
        self.push_quad(emissive_pass, p100, p110, p111, p101, color, emissive);
        self.push_quad(emissive_pass, p010, p000, p001, p011, color, emissive);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn push_sphere(
        &mut self,
        emissive_pass: bool,
        center: Vec3,
        radius: f32,
        segs: usize,
        rings: usize,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        let mat_params = self.current_mat;
        let (verts, idxs) = if emissive_pass {
            (&mut self.emissive_vertices, &mut self.emissive_indices)
        } else {
            (&mut self.opaque_vertices, &mut self.opaque_indices)
        };
        let base = verts.len() as u32;
        for r in 0..=rings {
            let v = r as f32 / rings as f32;
            let phi = v * std::f32::consts::PI;
            let sp = phi.sin();
            let cp = phi.cos();
            for s in 0..=segs {
                let u = s as f32 / segs as f32;
                let theta = u * std::f32::consts::TAU;
                let nx = sp * theta.cos();
                let ny = sp * theta.sin();
                let nz = cp;
                verts.push(EntityVertex {
                    position: [
                        center.x + nx * radius,
                        center.y + ny * radius,
                        center.z + nz * radius,
                    ],
                    normal: [nx, ny, nz],
                    color,
                    emissive,
                    mat_params,
                });
            }
        }
        let stride = (segs + 1) as u32;
        for r in 0..rings as u32 {
            for s in 0..segs as u32 {
                let a = base + r * stride + s;
                let b = a + stride;
                idxs.extend_from_slice(&[a, b, a + 1, a + 1, b, b + 1]);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn push_ring(
        &mut self,
        emissive_pass: bool,
        center: Vec3,
        normal: Vec3,
        inner_r: f32,
        outer_r: f32,
        segs: usize,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        let mat_params = self.current_mat;
        let n = normal.normalize();
        let ref_up = if n.z.abs() < 0.9 {
            Vec3::UP
        } else {
            Vec3::new(1.0, 0.0, 0.0)
        };
        let t = n.cross(ref_up).normalize();
        let b = n.cross(t).normalize();
        let (verts, idxs) = if emissive_pass {
            (&mut self.emissive_vertices, &mut self.emissive_indices)
        } else {
            (&mut self.opaque_vertices, &mut self.opaque_indices)
        };
        let base = verts.len() as u32;
        for i in 0..=segs {
            let a = (i as f32 / segs as f32) * std::f32::consts::TAU;
            let dir = t.scale(a.cos()) + b.scale(a.sin());
            verts.push(EntityVertex {
                position: (center + dir.scale(inner_r)).to_array(),
                normal: n.to_array(),
                color,
                emissive,
                mat_params,
            });
            verts.push(EntityVertex {
                position: (center + dir.scale(outer_r)).to_array(),
                normal: n.to_array(),
                color,
                emissive,
                mat_params,
            });
        }
        for i in 0..segs as u32 {
            let k = base + i * 2;
            idxs.extend_from_slice(&[k, k + 1, k + 2, k + 2, k + 1, k + 3]);
        }
    }

    /// Tapered cylinder/frustum between arbitrary 3D endpoints `p0` (radius `r0`) and `p1` (radius `r1`).
    #[allow(clippy::too_many_arguments)]
    pub fn push_frustum(
        &mut self,
        emissive_pass: bool,
        p0: Vec3,
        p1: Vec3,
        r0: f32,
        r1: f32,
        segs: usize,
        cap0: bool,
        cap1: bool,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        let diff = p1 - p0;
        let len = diff.len();
        if len < 1e-5 || segs < 3 {
            return;
        }
        let axis = diff.scale(1.0 / len);
        let ref_up = if axis.z.abs() < 0.9 {
            Vec3::UP
        } else {
            Vec3::new(1.0, 0.0, 0.0)
        };
        let t = ref_up.cross(axis).normalize();
        let b = axis.cross(t).normalize();
        let slope = (r0 - r1) / len;
        let mat_params = self.current_mat;
        let (verts, idxs) = if emissive_pass {
            (&mut self.emissive_vertices, &mut self.emissive_indices)
        } else {
            (&mut self.opaque_vertices, &mut self.opaque_indices)
        };

        let base = verts.len() as u32;
        for i in 0..=segs {
            let ang = (i as f32 / segs as f32) * std::f32::consts::TAU;
            let radial = t.scale(ang.cos()) + b.scale(ang.sin());
            let n = (radial + axis.scale(slope)).normalize().to_array();
            verts.push(EntityVertex {
                position: (p0 + radial.scale(r0)).to_array(),
                normal: n,
                color,
                emissive,
                mat_params,
            });
            verts.push(EntityVertex {
                position: (p1 + radial.scale(r1)).to_array(),
                normal: n,
                color,
                emissive,
                mat_params,
            });
        }
        for i in 0..segs as u32 {
            let a = base + i * 2;
            let c = a + 1;
            let b_v = a + 2;
            let d = a + 3;
            idxs.extend_from_slice(&[a, b_v, d, a, d, c]);
        }

        if cap0 && r0 > 1e-5 {
            let n0 = axis.scale(-1.0).to_array();
            let c_idx = verts.len() as u32;
            verts.push(EntityVertex {
                position: p0.to_array(),
                normal: n0,
                color,
                emissive,
                mat_params,
            });
            for i in 0..=segs {
                let ang = (i as f32 / segs as f32) * std::f32::consts::TAU;
                let radial = t.scale(ang.cos()) + b.scale(ang.sin());
                verts.push(EntityVertex {
                    position: (p0 + radial.scale(r0)).to_array(),
                    normal: n0,
                    color,
                    emissive,
                    mat_params,
                });
            }
            for i in 0..segs as u32 {
                idxs.extend_from_slice(&[c_idx, c_idx + 1 + i + 1, c_idx + 1 + i]);
            }
        }
        if cap1 && r1 > 1e-5 {
            let n1 = axis.to_array();
            let c_idx = verts.len() as u32;
            verts.push(EntityVertex {
                position: p1.to_array(),
                normal: n1,
                color,
                emissive,
                mat_params,
            });
            for i in 0..=segs {
                let ang = (i as f32 / segs as f32) * std::f32::consts::TAU;
                let radial = t.scale(ang.cos()) + b.scale(ang.sin());
                verts.push(EntityVertex {
                    position: (p1 + radial.scale(r1)).to_array(),
                    normal: n1,
                    color,
                    emissive,
                    mat_params,
                });
            }
            for i in 0..segs as u32 {
                idxs.extend_from_slice(&[c_idx, c_idx + 1 + i, c_idx + 1 + i + 1]);
            }
        }
    }

    /// Revolves a 2D `(radius, z_offset)` profile around the `+Z` axis at `origin`.
    #[allow(clippy::too_many_arguments)]
    pub fn push_lathe_z(
        &mut self,
        emissive_pass: bool,
        origin: Vec3,
        profile: &[(f32, f32)],
        segs: usize,
        flip_normals: bool,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
        if profile.len() < 2 || segs < 3 {
            return;
        }
        let mat_params = self.current_mat;
        let (verts, idxs) = if emissive_pass {
            (&mut self.emissive_vertices, &mut self.emissive_indices)
        } else {
            (&mut self.opaque_vertices, &mut self.opaque_indices)
        };
        let rows = profile.len();
        let stride = (segs + 1) as u32;
        let base = verts.len() as u32;
        let sign = if flip_normals { -1.0 } else { 1.0 };

        for r in 0..rows {
            let (rad, z_off) = profile[r];
            let (dr, dz) = if r == 0 {
                (profile[1].0 - profile[0].0, profile[1].1 - profile[0].1)
            } else if r + 1 == rows {
                (
                    profile[r].0 - profile[r - 1].0,
                    profile[r].1 - profile[r - 1].1,
                )
            } else {
                (
                    profile[r + 1].0 - profile[r - 1].0,
                    profile[r + 1].1 - profile[r - 1].1,
                )
            };
            let nlen = dz.hypot(dr).max(1e-5);
            let nr = (dz / nlen) * sign;
            let nz = (-dr / nlen) * sign;

            for s in 0..=segs {
                let ang = (s as f32 / segs as f32) * std::f32::consts::TAU;
                let ca = ang.cos();
                let sa = ang.sin();
                verts.push(EntityVertex {
                    position: [origin.x + rad * ca, origin.y + rad * sa, origin.z + z_off],
                    normal: [nr * ca, nr * sa, nz],
                    color,
                    emissive,
                    mat_params,
                });
            }
        }

        for r in 0..(rows - 1) as u32 {
            for s in 0..segs as u32 {
                let a = base + r * stride + s;
                let b_v = a + 1;
                let c = a + stride;
                let d = c + 1;
                if flip_normals {
                    idxs.extend_from_slice(&[a, d, b_v, a, c, d]);
                } else {
                    idxs.extend_from_slice(&[a, b_v, d, a, d, c]);
                }
            }
        }
    }

    /// Soft alpha-blended radial contact shadow disc directly on the felt.
    pub fn push_contact_shadow_disc(
        &mut self,
        center: Vec3,
        radius: f32,
        segs: usize,
        center_alpha: f32,
    ) {
        let mat_params = [1.0, 0.0, MAT_CONTACT_SHADOW, 0.0];
        let verts = &mut self.emissive_vertices;
        let idxs = &mut self.emissive_indices;
        let base = verts.len() as u32;
        verts.push(EntityVertex {
            position: center.to_array(),
            normal: [0.0, 0.0, 1.0],
            color: [0.0, 0.0, 0.0, center_alpha],
            emissive: [0.0; 3],
            mat_params,
        });
        for i in 0..=segs {
            let ang = (i as f32 / segs as f32) * std::f32::consts::TAU;
            verts.push(EntityVertex {
                position: [
                    center.x + radius * ang.cos(),
                    center.y + radius * ang.sin(),
                    center.z,
                ],
                normal: [0.0, 0.0, 1.0],
                color: [0.0, 0.0, 0.0, 0.0],
                emissive: [0.0; 3],
                mat_params,
            });
        }
        for i in 0..segs as u32 {
            idxs.extend_from_slice(&[base, base + 1 + i, base + 2 + i]);
        }
    }

    /// Glossy phenolic pool ball with rolling quaternion `q`, equatorial stripes (9..=15),
    /// and opposite ivory medallions (1..=15) so spin and roll are clearly visible.
    #[allow(clippy::too_many_arguments)]
    pub fn push_pool_ball(
        &mut self,
        center: Vec3,
        radius: f32,
        ball_id: u8,
        q: [f32; 4],
        table_yaw: f32,
    ) {
        const SEGS: usize = 24;
        // Exact latitude cosines including clean stripe-band boundaries at ±0.62
        const LAT_Y: [f32; 17] = [
            1.0, 0.94, 0.82, 0.635, 0.615, 0.45, 0.25, 0.08, 0.0, -0.08, -0.25, -0.45, -0.615,
            -0.635, -0.82, -0.94, -1.0,
        ];
        let base_col = pool_ball_color(ball_id);
        let ivory = [0.933, 0.914, 0.851, 1.0]; // #eee9d9
        let medallion = [0.980, 0.957, 0.886, 1.0]; // #faf4e2
        let ink = [0.090, 0.125, 0.110, 1.0]; // #17201c
        let cue_dot = [0.76, 0.16, 0.14, 1.0];
        let is_stripe = ball_id >= 9;
        let mat_params = [0.18, 0.0, MAT_GLOSSY_BALL, ball_id as f32];

        let verts = &mut self.opaque_vertices;
        let idxs = &mut self.opaque_indices;
        let base = verts.len() as u32;
        let rings = LAT_Y.len() - 1;

        for &ly in &LAT_Y {
            let sp = (1.0 - ly * ly).max(0.0).sqrt();
            for s in 0..=SEGS {
                let theta = (s as f32 / SEGS as f32) * std::f32::consts::TAU;
                let lx = sp * theta.cos();
                let lz = sp * theta.sin();

                let col = if ball_id == 0 {
                    if lx.abs() > 0.988 { cue_dot } else { base_col }
                } else if lx.abs() > 0.978 {
                    ink
                } else if lx.abs() > 0.925 {
                    medallion
                } else if is_stripe && ly.abs() > 0.625 {
                    ivory
                } else {
                    base_col
                };

                // Rotate ball-local Y-up unit vector by rolling quaternion q,
                // map table Y-up (x, y, z) -> world Z-up (x, z, y), then apply table yaw.
                let r = quat_rotate_vec3(q, [lx, ly, lz]);
                let n = rotate_z(Vec3::new(r[0], r[2], r[1]), table_yaw).normalize();
                verts.push(EntityVertex {
                    position: [
                        center.x + n.x * radius,
                        center.y + n.y * radius,
                        center.z + n.z * radius,
                    ],
                    normal: n.to_array(),
                    color: col,
                    emissive: [0.0; 3],
                    mat_params,
                });
            }
        }

        let stride = (SEGS + 1) as u32;
        for r in 0..rings as u32 {
            for s in 0..SEGS as u32 {
                let a = base + r * stride + s;
                let b = a + stride;
                idxs.extend_from_slice(&[a, b, a + 1, a + 1, b, b + 1]);
            }
        }
    }
}

#[derive(Clone, Debug)]
pub struct PoolTableSnapshot {
    pub pos: Vec3,
    pub yaw: f32,
    pub state: PoolTableState,
    pub hide_pendant: bool,
    pub cutaway: bool,
    /// Optional ball-in-hand placement ghost `(local_x_m, local_z_m, is_valid)`.
    pub placement_ghost: Option<(f32, f32, bool)>,
}

/// Computes world-space standing position & facing yaw for seat 0 (player) or seat 1 (opponent/bot)
/// beside a pool table at `radius = 1.25m`, matching `apps/world/shared/table-placement.ts::tableStand`.
pub fn pool_table_stand_world(table_pos: Vec3, table_yaw: f32, seat: usize, upm: f32) -> (Vec3, f32) {
    let radius_m = 1.25;
    let side = if seat == 0 { -1.0f32 } else { 1.0f32 };
    let local = Vec3::new(side * radius_m * upm, 0.0, 0.0);
    let pos = table_pos + rotate_z(local, table_yaw);
    let facing_yaw = if seat == 0 {
        table_yaw
    } else {
        table_yaw + std::f32::consts::PI
    };
    (pos, facing_yaw)
}

#[derive(Clone, Debug)]
pub struct ChessBoardSnapshot {
    pub pos: Vec3,
    pub yaw: f32,
    pub state: ChessBoardState,
}

#[derive(Clone, Debug)]
pub struct PortalSnapshot {
    pub pos: Vec3,
    pub yaw: f32,
    pub label: String,
    pub emissive: [f32; 3],
}

#[derive(Clone, Debug)]
pub struct PlayerSnapshot {
    pub pos: Vec3,
    pub yaw: f32,
    pub parry_active: bool,
    pub is_bot: bool,
    pub active_turn: bool,
}

#[derive(Clone, Debug)]
pub struct RenderSceneSnapshot {
    pub units_per_metre: f32,
    pub pool_tables: Vec<PoolTableSnapshot>,
    pub chess_boards: Vec<ChessBoardSnapshot>,
    pub portals: Vec<PortalSnapshot>,
    pub players: Vec<PlayerSnapshot>,
    pub lights: Vec<(Vec3, LightEmitter)>,
}

impl RenderSceneSnapshot {
    pub fn from_ecs(ecs: &EcsWorld) -> Self {
        let mut pool_tables = Vec::new();
        let mut players = Vec::new();
        let upm = ecs.units_per_metre.max(1.0);
        for (_, (tf, state)) in ecs.world.query::<(&Transform, &PoolTableState)>().iter() {
            pool_tables.push(PoolTableSnapshot {
                pos: tf.position,
                yaw: tf.yaw,
                state: state.clone(),
                hide_pendant: false,
                cutaway: false,
                placement_ghost: None,
            });
            if state.house_bot {
                let (bot_pos, bot_yaw) = pool_table_stand_world(tf.position, tf.yaw, 1, upm);
                let bot_turn = state.players[state.turn]
                    .as_deref()
                    .is_some_and(|p| p.eq_ignore_ascii_case("House Bot") || p.eq_ignore_ascii_case("bot"));
                players.push(PlayerSnapshot {
                    pos: bot_pos,
                    yaw: bot_yaw,
                    parry_active: false,
                    is_bot: true,
                    active_turn: bot_turn,
                });
            }
        }

        let mut chess_boards = Vec::new();
        for (_, (tf, state)) in ecs.world.query::<(&Transform, &ChessBoardState)>().iter() {
            chess_boards.push(ChessBoardSnapshot {
                pos: tf.position,
                yaw: tf.yaw,
                state: state.clone(),
            });
        }

        let mut portals = Vec::new();
        for (_, (tf, tv, mesh_ref)) in ecs
            .world
            .query::<(&Transform, &TriggerVolume, Option<&RenderMeshRef>)>()
            .iter()
        {
            if let TriggerKind::Portal { label, .. } = &tv.kind {
                let emissive = mesh_ref.map(|m| m.emissive).unwrap_or([0.4, 0.85, 1.4]);
                portals.push(PortalSnapshot {
                    pos: tf.position,
                    yaw: tf.yaw,
                    label: label.clone(),
                    emissive,
                });
            }
        }

        for (_, (tf, pawn)) in ecs.world.query::<(&Transform, &PlayerPawn)>().iter() {
            if pawn.is_dead {
                continue;
            }
            players.push(PlayerSnapshot {
                pos: tf.position,
                yaw: tf.yaw,
                parry_active: false,
                is_bot: pawn.is_bot,
                active_turn: false,
            });
        }

        let mut lights = Vec::new();
        for (_, (tf, le)) in ecs.world.query::<(&Transform, &LightEmitter)>().iter() {
            lights.push((tf.position, *le));
        }

        Self {
            units_per_metre: ecs.units_per_metre,
            pool_tables,
            chess_boards,
            portals,
            players,
            lights,
        }
    }

    pub fn build_mesh(&self, _eye_pos: Vec3) -> EntityMeshData {
        let mut mesh = EntityMeshData::default();
        let upm = self.units_per_metre.max(1.0);
        mesh.units_per_metre = upm;

        // 1. Pool Tables (championship 9-ft table, striped rolling balls, pendant rig, cue, aim guide)
        for tbl in &self.pool_tables {
            build_pool_table_mesh(&mut mesh, tbl, upm);
        }
        mesh.reset_material();

        // 4. Chess Boards (grounded walnut table + legs + 64 tiles + 3D piece silhouettes)
        for cb in &self.chess_boards {
            let hw = CHESS_HALF_WIDTH_M * upm;
            let board_z = CHESS_BOARD_Y_M * upm;
            let tabletop_bottom_z = 0.72 * upm;
            let apron_bottom_z = 0.64 * upm;
            let leg_w = 0.08 * upm;
            let leg_inset = 0.10 * upm;

            // 4 Walnut legs resting flush on z = 0 floor
            for sx in [-1.0f32, 1.0] {
                for sy in [-1.0f32, 1.0] {
                    let lx = sx * (hw - leg_inset);
                    let ly = sy * (hw - leg_inset);
                    mesh.push_rotated_box(
                        false,
                        cb.pos,
                        cb.yaw,
                        Vec3::new(lx - leg_w * 0.5, ly - leg_w * 0.5, 0.0),
                        Vec3::new(lx + leg_w * 0.5, ly + leg_w * 0.5, tabletop_bottom_z),
                        [0.20, 0.12, 0.07, 1.0],
                        [0.0; 3],
                    );
                }
            }

            // Recessed walnut under-apron linking the 4 legs
            let apron_hw = hw - leg_inset * 0.65;
            mesh.push_rotated_box(
                false,
                cb.pos,
                cb.yaw,
                Vec3::new(-apron_hw, -apron_hw, apron_bottom_z),
                Vec3::new(apron_hw, apron_hw, tabletop_bottom_z),
                [0.22, 0.13, 0.08, 1.0],
                [0.0; 3],
            );

            // Walnut tabletop slab
            mesh.push_rotated_box(
                false,
                cb.pos,
                cb.yaw,
                Vec3::new(-hw, -hw, tabletop_bottom_z),
                Vec3::new(hw, hw, board_z - 0.01 * upm),
                [0.26, 0.16, 0.10, 1.0],
                [0.0; 3],
            );

            let check_sq = cb
                .state
                .is_in_check(cb.state.turn)
                .then(|| cb.state.king_square(cb.state.turn))
                .flatten();

            let tile_half = CHESS_TILE_M * 0.5 * upm;
            for r in 0u8..8 {
                for f in 0u8..8 {
                    let sq = r * 8 + f;
                    let (lx, lz) = square_to_local(f, r);
                    let cx = lx * upm;
                    let cy = lz * upm;
                    let is_light = (r + f) % 2 == 1;
                    let mut col = if is_light {
                        [0.906, 0.780, 0.588, 1.0]
                    } else {
                        [0.439, 0.298, 0.239, 1.0]
                    };
                    let mut emissive = [0.0; 3];
                    if check_sq == Some(sq) {
                        col = [0.788, 0.231, 0.231, 1.0];
                        emissive = [1.35, 0.28, 0.28];
                    } else if cb.state.last_move.is_some_and(|(a, b)| a == sq || b == sq) {
                        col = [0.847, 0.784, 0.424, 1.0];
                    }
                    mesh.push_rotated_box(
                        false,
                        cb.pos,
                        cb.yaw,
                        Vec3::new(cx - tile_half, cy - tile_half, board_z - 0.012 * upm),
                        Vec3::new(cx + tile_half, cy + tile_half, board_z),
                        col,
                        emissive,
                    );
                }
            }

            // 3D piece silhouettes
            for sq in 0u8..64 {
                let Some(piece) = cb.state.piece_at(sq) else {
                    continue;
                };
                let (lx, lz) = square_to_local(sq % 8, sq / 8);
                let cx = lx * upm;
                let cy = lz * upm;
                let height_m = match piece.kind {
                    PieceKind::Pawn => 0.13,
                    PieceKind::Rook => 0.145,
                    PieceKind::Bishop => 0.154,
                    PieceKind::Queen => 0.17,
                    PieceKind::Knight => 0.171,
                    PieceKind::King => 0.191,
                };
                let pr = 0.048 * upm;
                let pcol = match piece.color {
                    PieceColor::White => [1.0, 0.937, 0.816, 1.0],
                    PieceColor::Black => [0.157, 0.153, 0.212, 1.0],
                };
                mesh.push_rotated_box(
                    false,
                    cb.pos,
                    cb.yaw,
                    Vec3::new(cx - pr, cy - pr, board_z),
                    Vec3::new(cx + pr, cy + pr, board_z + height_m * upm),
                    pcol,
                    [0.0; 3],
                );
            }
        }

        // 5. Glowing PortalTrigger frames & transoms (> 1.0 HDR)
        for portal in &self.portals {
            let hw = 0.75 * upm;
            let h = 2.4 * upm;
            let thick = 0.10 * upm;
            let e = [
                portal.emissive[0] * 1.65,
                portal.emissive[1] * 1.65,
                portal.emissive[2] * 1.65,
            ];
            let frame_col = [0.92, 0.94, 0.98, 0.95];
            // Left & right jambs
            mesh.push_rotated_box(
                true,
                portal.pos,
                portal.yaw,
                Vec3::new(-hw - thick, -thick, 0.0),
                Vec3::new(-hw, thick, h),
                frame_col,
                e,
            );
            mesh.push_rotated_box(
                true,
                portal.pos,
                portal.yaw,
                Vec3::new(hw, -thick, 0.0),
                Vec3::new(hw + thick, thick, h),
                frame_col,
                e,
            );
            // Glowing transom header
            mesh.push_rotated_box(
                true,
                portal.pos,
                portal.yaw,
                Vec3::new(-hw - thick, -thick * 1.2, h),
                Vec3::new(hw + thick, thick * 1.2, h + 0.28 * upm),
                [1.0, 0.88, 0.65, 1.0],
                [e[0].max(2.1), e[1].max(1.7), e[2].max(1.1)],
            );
        }

        // 6. Canonical flat-shaded octagonal wooden pawns matching `canonical-8ball-table.png`
        for pl in &self.players {
            let body_col = if pl.is_bot {
                [0.72, 0.76, 0.47, 1.0] // #b7c278 warm olive/sage Moss (bot)
            } else {
                [0.91, 0.65, 0.36, 1.0] // #e8a55d warm orange-amber Player
            };
            let head_col = if pl.is_bot {
                [0.77, 0.81, 0.53, 1.0]
            } else {
                [0.95, 0.71, 0.42, 1.0]
            };
            let brim_col = [0.24, 0.16, 0.10, 1.0]; // dark espresso-wood collar/brim ring

            mesh.set_material(0.56, 0.0, MAT_STANDARD, 0.0);
            // Tapered 8-sided flat-shaded wooden cone body resting flush on z = 0
            mesh.push_flat_frustum(
                false,
                pl.pos + Vec3::new(0.0, 0.0, 0.0),
                pl.pos + Vec3::new(0.0, 0.0, 0.92 * upm),
                0.27 * upm,
                0.095 * upm,
                8,
                true,
                true,
                body_col,
                [0.0; 3],
            );
            // Dark espresso-wood octagonal brim/collar ring around the head base
            mesh.set_material(0.62, 0.0, MAT_STANDARD, 0.0);
            mesh.push_flat_frustum(
                false,
                pl.pos + Vec3::new(0.0, 0.0, 0.90 * upm),
                pl.pos + Vec3::new(0.0, 0.0, 0.99 * upm),
                0.25 * upm,
                0.27 * upm,
                8,
                true,
                true,
                brim_col,
                [0.0; 3],
            );
            // Faceted flat-shaded octagonal pointed/domed head nestled inside the brim
            mesh.set_material(0.50, 0.0, MAT_STANDARD, 0.0);
            mesh.push_flat_frustum(
                false,
                pl.pos + Vec3::new(0.0, 0.0, 0.98 * upm),
                pl.pos + Vec3::new(0.0, 0.0, 1.07 * upm),
                0.195 * upm,
                0.21 * upm,
                8,
                false,
                false,
                head_col,
                [0.0; 3],
            );
            mesh.push_flat_frustum(
                false,
                pl.pos + Vec3::new(0.0, 0.0, 1.07 * upm),
                pl.pos + Vec3::new(0.0, 0.0, 1.38 * upm),
                0.21 * upm,
                0.0,
                8,
                false,
                false,
                head_col,
                [0.0; 3],
            );
            // Glowing cream active-turn ring on the hardwood floor beneath the active shooter
            if pl.active_turn {
                mesh.set_material(0.85, 0.0, MAT_STANDARD, 0.0);
                mesh.push_ring(
                    true,
                    pl.pos + Vec3::new(0.0, 0.0, 0.015 * upm),
                    Vec3::UP,
                    0.29 * upm,
                    0.335 * upm,
                    32,
                    [0.96, 0.92, 0.78, 0.94],
                    [0.52, 0.48, 0.34],
                );
            }
            if pl.parry_active {
                mesh.push_ring(
                    true,
                    pl.pos + Vec3::new(0.0, 0.0, 1.1 * upm),
                    Vec3::UP,
                    1.0 * upm,
                    1.15 * upm,
                    24,
                    [0.35, 0.96, 0.68, 0.88],
                    [0.65, 2.25, 1.55],
                );
            }
        }

        mesh
    }
}

fn rotate_z(v: Vec3, yaw: f32) -> Vec3 {
    let c = yaw.cos();
    let s = yaw.sin();
    Vec3::new(v.x * c - v.y * s, v.x * s + v.y * c, v.z)
}

fn build_pool_table_mesh(mesh: &mut EntityMeshData, tbl: &PoolTableSnapshot, upm: f32) {
    let w = TABLE_HALF_WIDTH;
    let l = TABLE_HALF_LENGTH;
    let rw = RAIL_WIDTH;
    let top_lift = if tbl.cutaway { 1.0 } else { 0.0 };
    let felt_y = FELT_Y + top_lift;
    let rail_y = felt_y - 0.025;
    let wood_cap_y = RAIL_TOP_Y + top_lift + 0.0025;
    let cab_bottom = 0.30;
    let cab_top = FELT_Y - 0.025;

    let to_world = |x_m: f32, y_m: f32, z_m: f32| -> Vec3 {
        tbl.pos + rotate_z(Vec3::new(x_m * upm, z_m * upm, y_m * upm), tbl.yaw)
    };
    let push_tbox = |mesh: &mut EntityMeshData,
                     emissive_pass: bool,
                     x0: f32,
                     x1: f32,
                     y0: f32,
                     y1: f32,
                     z0: f32,
                     z1: f32,
                     color: [f32; 4],
                     emissive: [f32; 3]| {
        mesh.push_rotated_box(
            emissive_pass,
            tbl.pos,
            tbl.yaw,
            Vec3::new(x0 * upm, z0 * upm, y0 * upm),
            Vec3::new(x1 * upm, z1 * upm, y1 * upm),
            color,
            emissive,
        );
    };

    // Palette matching canonical 8ball.jackharrhy.dev
    let felt_col = [0.165, 0.365, 0.175, 1.0]; // classic warm tournament emerald baize
    let cushion_col = [0.135, 0.315, 0.148, 1.0]; // slightly deeper cushion edge bevel
    // For MAT_WALNUT, vertex color tints the real espresso walnut.png texture in linear space
    let rail_walnut = [0.76, 0.62, 0.50, 1.0]; // rich dark espresso-walnut rail top
    let rail_outer = [0.58, 0.46, 0.36, 1.0]; // deeper walnut outer apron
    let cab_walnut = [0.44, 0.34, 0.27, 1.0]; // dark espresso cabinet
    let leg_walnut = [0.52, 0.40, 0.32, 1.0];
    let foot_dark = [0.09, 0.075, 0.065, 1.0]; // leveling feet
    let leather = [0.032, 0.024, 0.020, 1.0]; // deep recessed dark leather pocket
    let pocket_void = [0.010, 0.008, 0.008, 1.0];
    let brass = [0.68, 0.54, 0.28, 1.0]; // understated warm gold diamond sights
    let tray_dark = [0.038, 0.040, 0.036, 1.0];

    // --- 1. Four tapered octagonal walnut legs + dark leveling feet + stretcher beams ---
    let leg_x = w - 0.14;
    let leg_z = l - 0.20;
    for sx in [-1.0f32, 1.0] {
        for sz in [-1.0f32, 1.0] {
            let lx = sx * leg_x;
            let lz = sz * leg_z;
            // Leveling foot flush on z = 0
            mesh.set_material(0.92, 0.05, MAT_STANDARD, 0.0);
            mesh.push_frustum(
                false,
                to_world(lx, 0.0, lz),
                to_world(lx, 0.025, lz),
                0.095 * upm,
                0.095 * upm,
                12,
                true,
                true,
                foot_dark,
                [0.0; 3],
            );
            // Tapered octagonal walnut leg (0.09m base -> 0.065m top)
            mesh.set_material(0.54, 0.0, MAT_WALNUT, 2.0);
            mesh.push_frustum(
                false,
                to_world(lx, 0.025, lz),
                to_world(lx, 0.50, lz),
                0.090 * upm,
                0.065 * upm,
                8,
                false,
                true,
                leg_walnut,
                [0.0; 3],
            );
        }
    }
    // Walnut stretcher beams connecting legs along length
    mesh.set_material(0.56, 0.0, MAT_WALNUT, 0.0);
    for sx in [-1.0f32, 1.0] {
        let lx = sx * leg_x;
        push_tbox(
            mesh,
            false,
            lx - 0.03,
            lx + 0.03,
            0.195,
            0.285,
            -leg_z,
            leg_z,
            cab_walnut,
            [0.0; 3],
        );
    }

    // --- 2. Recessed dark walnut cabinet shell with open +X ball-return slot (hidden in cutaway) ---
    let cab_w = w + rw - 0.022;
    let cab_l = l + rw - 0.022;
    let wall_t = 0.024;
    let tray_z0 = -0.29;
    let tray_z1 = 0.29;
    let tray_y0 = TRAY_FLOOR_Y;
    let tray_y1 = TRAY_FLOOR_Y + 0.15;

    if !tbl.cutaway {
        // Bottom floor slab of cabinet
        mesh.set_material(0.60, 0.0, MAT_WALNUT, 0.0);
        push_tbox(
            mesh,
            false,
            -cab_w,
            cab_w,
            cab_bottom,
            cab_bottom + 0.024,
            -cab_l,
            cab_l,
            cab_walnut,
            [0.0; 3],
        );
        // -X solid side wall
        push_tbox(
            mesh,
            false,
            -cab_w,
            -cab_w + wall_t,
            cab_bottom,
            cab_top,
            -cab_l,
            cab_l,
            cab_walnut,
            [0.0; 3],
        );
        // -Z and +Z end cabinet walls
        mesh.set_material(0.60, 0.0, MAT_WALNUT, 1.0);
        push_tbox(
            mesh,
            false,
            -cab_w,
            cab_w,
            cab_bottom,
            cab_top,
            -cab_l,
            -cab_l + wall_t,
            cab_walnut,
            [0.0; 3],
        );
        push_tbox(
            mesh,
            false,
            -cab_w,
            cab_w,
            cab_bottom,
            cab_top,
            cab_l - wall_t,
            cab_l,
            cab_walnut,
            [0.0; 3],
        );
        // Brass-bordered dark green plaque on the +Z front cabinet face (matching old-pool-reference.png)
        mesh.set_material(0.28, 0.82, MAT_BRASS, 0.0);
        push_tbox(
            mesh,
            false,
            -0.38,
            0.38,
            0.46,
            0.61,
            cab_l,
            cab_l + 0.008,
            brass,
            [0.0; 3],
        );
        mesh.set_material(0.82, 0.0, MAT_STANDARD, 0.0);
        push_tbox(
            mesh,
            false,
            -0.365,
            0.365,
            0.475,
            0.595,
            cab_l + 0.006,
            cab_l + 0.012,
            [0.125, 0.216, 0.169, 1.0], // #20372b
            [0.0; 3],
        );
        // +X pierced cabinet wall around ball-return tray opening
        mesh.set_material(0.60, 0.0, MAT_WALNUT, 0.0);
        push_tbox(
            mesh,
            false,
            cab_w - wall_t,
            cab_w,
            cab_bottom,
            cab_top,
            -cab_l,
            tray_z0,
            cab_walnut,
            [0.0; 3],
        );
        push_tbox(
            mesh,
            false,
            cab_w - wall_t,
            cab_w,
            cab_bottom,
            cab_top,
            tray_z1,
            cab_l,
            cab_walnut,
            [0.0; 3],
        );
        push_tbox(
            mesh,
            false,
            cab_w - wall_t,
            cab_w,
            tray_y1,
            cab_top,
            tray_z0,
            tray_z1,
            cab_walnut,
            [0.0; 3],
        );
        push_tbox(
            mesh,
            false,
            cab_w - wall_t,
            cab_w,
            cab_bottom,
            tray_y0,
            tray_z0,
            tray_z1,
            cab_walnut,
            [0.0; 3],
        );
    }

    // --- 2b. Internal 6 converging return chutes, rubber landing boots, wide receiving floor & +X tray ---
    let chute_wood = [0.46, 0.31, 0.18, 1.0];
    let boot_rubber = [0.12, 0.11, 0.11, 1.0];
    let chutes = return_chutes();
    for ch in &chutes {
        let pk = POCKETS[ch.pocket_idx];
        // Angled rubber landing boot under each pocket (y = 0.605 -> 0.59)
        mesh.set_material(0.88, 0.0, MAT_STANDARD, 0.0);
        mesh.push_frustum(
            false,
            to_world(pk.x, 0.585, pk.z),
            to_world(pk.x, 0.68, pk.z),
            (pk.radius + 0.008) * upm,
            (pk.radius + 0.006) * upm,
            14,
            true,
            false,
            boot_rubber,
            [0.0; 3],
        );
        // Sloped wooden chute floor + twin side guide rails (width = RETURN_CHANNEL_WIDTH = 0.09m)
        let dx = ch.end[0] - ch.start[0];
        let dz = ch.end[2] - ch.start[2];
        let len = dx.hypot(dz).max(1e-4);
        let rx = -dz / len;
        let rz = dx / len;
        let hw = RETURN_CHANNEL_WIDTH * 0.5;
        let wall_h = 0.055;

        mesh.set_material(0.62, 0.0, MAT_WALNUT, 0.0);
        let p00 = to_world(ch.start[0] - rx * hw, ch.start[1], ch.start[2] - rz * hw);
        let p10 = to_world(ch.start[0] + rx * hw, ch.start[1], ch.start[2] + rz * hw);
        let p11 = to_world(ch.end[0] + rx * hw, ch.end[1], ch.end[2] + rz * hw);
        let p01 = to_world(ch.end[0] - rx * hw, ch.end[1], ch.end[2] - rz * hw);
        mesh.push_quad(false, p00, p10, p11, p01, chute_wood, [0.0; 3]);

        // Left & right chute guide rails
        for side in [-1.0f32, 1.0] {
            let a0 = to_world(ch.start[0] + rx * hw * side, ch.start[1], ch.start[2] + rz * hw * side);
            let a1 = to_world(ch.start[0] + rx * hw * side, ch.start[1] + wall_h, ch.start[2] + rz * hw * side);
            let b1 = to_world(ch.end[0] + rx * hw * side, ch.end[1] + wall_h, ch.end[2] + rz * hw * side);
            let b0 = to_world(ch.end[0] + rx * hw * side, ch.end[1], ch.end[2] + rz * hw * side);
            mesh.push_quad(false, a0, b0, b1, a1, rail_outer, [0.0; 3]);
            mesh.push_quad(false, a0, a1, b1, b0, rail_outer, [0.0; 3]);
        }
    }
    // Wide sloped receiving floor (`[-0.30, 0.465] -> [0.58, 0.395]`, width = 0.50m)
    mesh.set_material(0.66, 0.0, MAT_WALNUT, 1.0);
    let rf_hw = 0.25;
    let rf00 = to_world(-0.30, 0.465, -rf_hw);
    let rf10 = to_world(0.58, 0.395, -rf_hw);
    let rf11 = to_world(0.58, 0.395, rf_hw);
    let rf01 = to_world(-0.30, 0.465, rf_hw);
    mesh.push_quad(false, rf00, rf10, rf11, rf01, chute_wood, [0.0; 3]);
    for side in [-1.0f32, 1.0] {
        let z = side * rf_hw;
        let a0 = to_world(-0.30, 0.465, z);
        let b0 = to_world(0.58, 0.395, z);
        let b1 = to_world(0.58, 0.395 + 0.06, z);
        let a1 = to_world(-0.30, 0.465 + 0.06, z);
        mesh.push_quad(false, a0, b0, b1, a1, rail_outer, [0.0; 3]);
        mesh.push_quad(false, a0, a1, b1, b0, rail_outer, [0.0; 3]);
    }
    // Dark interior ball-return tray floor & back wall (`floorY = TRAY_FLOOR_Y = 0.33`)
    mesh.set_material(0.88, 0.0, MAT_STANDARD, 0.0);
    push_tbox(
        mesh,
        false,
        0.54,
        cab_w - wall_t,
        tray_y0 - 0.012,
        tray_y0,
        tray_z0,
        tray_z1,
        tray_dark,
        [0.0; 3],
    );
    push_tbox(
        mesh,
        false,
        0.52,
        0.54,
        tray_y0,
        tray_y1,
        tray_z0,
        tray_z1,
        tray_dark,
        [0.0; 3],
    );

    // --- 3. Tournament emerald felt bed (subdivided for warm overhead pool-lamp cone) ---
    let nx_tiles = 4usize;
    let nz_tiles = 8usize;
    let felt_w = w + CUSHION_DEPTH * 0.5;
    let felt_l = l + CUSHION_DEPTH * 0.5;
    for ix in 0..nx_tiles {
        let x0 = -felt_w + (ix as f32 / nx_tiles as f32) * (2.0 * felt_w);
        let x1 = -felt_w + ((ix + 1) as f32 / nx_tiles as f32) * (2.0 * felt_w);
        let cx = 0.5 * (x0 + x1);
        for iz in 0..nz_tiles {
            let z0 = -felt_l + (iz as f32 / nz_tiles as f32) * (2.0 * felt_l);
            let z1 = -felt_l + ((iz + 1) as f32 / nz_tiles as f32) * (2.0 * felt_l);
            let cz = 0.5 * (z0 + z1);
            let radial = ((cx / felt_w).powi(2) * 0.45 + (cz / felt_l).powi(2) * 0.55).sqrt();
            let cone = (1.18 - radial * 0.34).clamp(0.76, 1.18);
            mesh.set_material(0.95, 0.0, MAT_FELT, cone);
            let p00 = to_world(x0, felt_y, z0);
            let p10 = to_world(x1, felt_y, z0);
            let p11 = to_world(x1, felt_y, z1);
            let p01 = to_world(x0, felt_y, z1);
            mesh.push_quad(false, p00, p10, p11, p01, felt_col, [0.0; 3]);
        }
    }
    // Under-bed slate backing
    mesh.set_material(0.85, 0.0, MAT_STANDARD, 0.0);
    push_tbox(
        mesh,
        false,
        -felt_w,
        felt_w,
        rail_y,
        felt_y - 0.002,
        -felt_l,
        felt_l,
        tray_dark,
        [0.0; 3],
    );

    // Subtle chalk baulk line & foot/head spots
    mesh.set_material(0.85, 0.0, MAT_STANDARD, 0.0);
    let baulk_z = -l * 0.5;
    let line_hw = 0.0022;
    mesh.push_quad(
        true,
        to_world(-(w - 0.015), felt_y + 0.0008, baulk_z - line_hw),
        to_world(w - 0.015, felt_y + 0.0008, baulk_z - line_hw),
        to_world(w - 0.015, felt_y + 0.0008, baulk_z + line_hw),
        to_world(-(w - 0.015), felt_y + 0.0008, baulk_z + line_hw),
        [0.86, 0.92, 0.85, 0.34],
        [0.0; 3],
    );
    // Foot spot (rack apex) & head spot
    for (sz, r_outer) in [(l * 0.5, 0.0105f32), (-l * 0.5, 0.0075f32)] {
        mesh.push_ring(
            true,
            to_world(0.0, felt_y + 0.0009, sz),
            Vec3::UP,
            0.0,
            r_outer * upm,
            12,
            [0.08, 0.12, 0.09, 0.65],
            [0.0; 3],
        );
        mesh.push_ring(
            true,
            to_world(0.0, felt_y + 0.0011, sz),
            Vec3::UP,
            0.0,
            (r_outer * 0.42) * upm,
            10,
            [0.92, 0.88, 0.72, 0.75],
            [0.0; 3],
        );
    }

    // --- 4. Beveled emerald cloth cushions along all 6 rail segments ---
    let side_start = SIDE_MOUTH * 0.5;
    let side_stop = l - POCKET_OPENING;
    let end_half = w - POCKET_OPENING;
    let cush_h = 0.036;
    let cush_top = felt_y + cush_h;
    mesh.set_material(0.92, 0.0, MAT_FELT, 0.92);
    for sx in [-1.0f32, 1.0] {
        let (x_in, x_out) = if sx < 0.0 {
            (-w, -(w + CUSHION_DEPTH))
        } else {
            (w, w + CUSHION_DEPTH)
        };
        let (x_min, x_max) = (x_in.min(x_out), x_in.max(x_out));
        for sz in [-1.0f32, 1.0] {
            let (z_min, z_max) = if sz < 0.0 {
                (-side_stop, -side_start)
            } else {
                (side_start, side_stop)
            };
            push_tbox(
                mesh,
                false,
                x_min,
                x_max,
                felt_y,
                cush_top,
                z_min,
                z_max,
                cushion_col,
                [0.0; 3],
            );
            // Beveled top highlight strip
            let bev_in = x_in + sx * 0.008;
            push_tbox(
                mesh,
                false,
                bev_in.min(x_out),
                bev_in.max(x_out),
                cush_top,
                cush_top + 0.006,
                z_min + 0.004,
                z_max - 0.004,
                felt_col,
                [0.0; 3],
            );
        }
    }
    for sz in [-1.0f32, 1.0] {
        let (z_in, z_out) = if sz < 0.0 {
            (-l, -(l + CUSHION_DEPTH))
        } else {
            (l, l + CUSHION_DEPTH)
        };
        let (z_min, z_max) = (z_in.min(z_out), z_in.max(z_out));
        push_tbox(
            mesh,
            false,
            -end_half,
            end_half,
            felt_y,
            cush_top,
            z_min,
            z_max,
            cushion_col,
            [0.0; 3],
        );
        let bev_in = z_in + sz * 0.008;
        push_tbox(
            mesh,
            false,
            -end_half + 0.004,
            end_half - 0.004,
            cush_top,
            cush_top + 0.006,
            bev_in.min(z_out),
            bev_in.max(z_out),
            felt_col,
            [0.0; 3],
        );
    }

    // --- 5. Rich warm walnut rails sitting cleanly above the cushions ---
    let rail_inner = CUSHION_DEPTH + 0.003;
    let outer_trim = 0.022;
    let side_rail_start = SIDE_MOUTH * 0.5 + 0.006;
    let side_rail_stop = l - POCKET_OPENING + 0.015;
    let end_rail_half = w - POCKET_OPENING + 0.015;

    // Long side walnut rails (grain along table length -> extra = 0.0)
    mesh.set_material(0.46, 0.0, MAT_WALNUT, 0.0);
    for sx in [-1.0f32, 1.0] {
        let (rx0, rx1) = if sx < 0.0 {
            (-(w + rw - outer_trim), -(w + rail_inner))
        } else {
            (w + rail_inner, w + rw - outer_trim)
        };
        for sz in [-1.0f32, 1.0] {
            let (rz0, rz1) = if sz < 0.0 {
                (-side_rail_stop, -side_rail_start)
            } else {
                (side_rail_start, side_rail_stop)
            };
            push_tbox(
                mesh,
                false,
                rx0,
                rx1,
                rail_y,
                wood_cap_y,
                rz0,
                rz1,
                rail_walnut,
                [0.0; 3],
            );
        }
        // Continuous outer walnut rail apron
        let (ox0, ox1) = if sx < 0.0 {
            (-(w + rw), -(w + rw - outer_trim))
        } else {
            (w + rw - outer_trim, w + rw)
        };
        push_tbox(
            mesh,
            false,
            ox0,
            ox1,
            rail_y,
            wood_cap_y - 0.003,
            -(l + rw),
            l + rw,
            rail_outer,
            [0.0; 3],
        );
    }
    // Short end walnut rails (grain along table width -> extra = 1.0)
    mesh.set_material(0.46, 0.0, MAT_WALNUT, 1.0);
    for sz in [-1.0f32, 1.0] {
        let (rz0, rz1) = if sz < 0.0 {
            (-(l + rw - outer_trim), -(l + rail_inner))
        } else {
            (l + rail_inner, l + rw - outer_trim)
        };
        push_tbox(
            mesh,
            false,
            -end_rail_half,
            end_rail_half,
            rail_y,
            wood_cap_y,
            rz0,
            rz1,
            rail_walnut,
            [0.0; 3],
        );
        let (oz0, oz1) = if sz < 0.0 {
            (-(l + rw), -(l + rw - outer_trim))
        } else {
            (l + rw - outer_trim, l + rw)
        };
        push_tbox(
            mesh,
            false,
            -(w + rw),
            w + rw,
            rail_y,
            wood_cap_y - 0.003,
            oz0,
            oz1,
            rail_outer,
            [0.0; 3],
        );
    }

    // --- 6. Six recessed dark leather pockets tucked cleanly inside the walnut rail corners ---
    // (No bright yellow brass rings sticking up above the rail — matches canonical-8ball-table.png)
    for pk in &POCKETS {
        let r_well = pk.radius * upm;
        // Dark void bottom inside pocket well
        mesh.set_material(0.95, 0.0, MAT_STANDARD, 0.0);
        mesh.push_ring(
            false,
            to_world(pk.x, POCKET_WELL_BOTTOM_Y + top_lift + 0.004, pk.z),
            Vec3::UP,
            0.0,
            r_well,
            16,
            pocket_void,
            [0.0; 3],
        );
        // Deep dark pocket opening disc just above felt level
        mesh.push_ring(
            false,
            to_world(pk.x, felt_y + 0.0025, pk.z),
            Vec3::UP,
            0.0,
            r_well * 1.04,
            18,
            pocket_void,
            [0.0; 3],
        );
        // Recessed dark leather liner cylinder tucked cleanly inside the walnut rail cutout
        mesh.set_material(0.84, 0.02, MAT_STANDARD, 0.0);
        mesh.push_frustum(
            false,
            to_world(pk.x, felt_y + 0.002, pk.z),
            to_world(pk.x, wood_cap_y - 0.002, pk.z),
            (pk.radius + 0.010) * upm,
            (pk.radius + 0.010) * upm,
            18,
            false,
            false,
            leather,
            [0.0; 3],
        );
        // Subtle dark leather flush rim (no bright brass ring)
        mesh.push_ring(
            false,
            to_world(pk.x, wood_cap_y - 0.0015, pk.z),
            Vec3::UP,
            r_well * 0.94,
            (pk.radius + 0.012) * upm,
            18,
            leather,
            [0.0; 3],
        );
    }

    // --- 7. Eighteen subtle flush warm-gold diamond sights on the walnut rails ---
    mesh.set_material(0.28, 0.78, MAT_BRASS, 0.0);
    let sight_y = wood_cap_y + 0.0010;
    let sight_r = 0.0052;
    let push_diamond = |mesh: &mut EntityMeshData, sx: f32, sz: f32| {
        let p_n = to_world(sx, sight_y, sz + sight_r);
        let p_e = to_world(sx + sight_r, sight_y, sz);
        let p_s = to_world(sx, sight_y, sz - sight_r);
        let p_w = to_world(sx - sight_r, sight_y, sz);
        mesh.push_quad(false, p_s, p_e, p_n, p_w, brass, [0.0; 3]);
    };
    for side in [-1.0f32, 1.0] {
        for i in [-3, -2, -1, 1, 2, 3] {
            push_diamond(mesh, side * (w + 0.0936625), (i as f32 * l) / 4.0);
        }
        for i in [-1, 0, 1] {
            push_diamond(mesh, (i as f32 * w) / 2.0, side * (l + 0.0936625));
        }
    }

    // --- 8. Classic hanging billiards pendant rig (hidden while seated; excluded from shadow casting) ---
    if !tbl.hide_pendant {
    let pend_no_shadow = mesh.begin_no_shadow();
    let pend_bottom = FELT_Y + 1.65;
    let ceiling_y = 6.96;
    let shade_profile: [(f32, f32); 9] = [
        (0.240 * upm, 0.0),
        (0.240 * upm, 0.008 * upm),
        (0.232 * upm, 0.035 * upm),
        (0.210 * upm, 0.085 * upm),
        (0.172 * upm, 0.135 * upm),
        (0.122 * upm, 0.175 * upm),
        (0.072 * upm, 0.205 * upm),
        (0.035 * upm, 0.220 * upm),
        (0.029 * upm, 0.230 * upm),
    ];
    let reflector_profile: [(f32, f32); 9] =
        shade_profile.map(|(r, z)| ((r - 0.002 * upm).max(0.0), z + 0.002 * upm));
    let bulb_profile: [(f32, f32); 8] = [
        (0.001 * upm, -0.010 * upm),
        (0.016 * upm, -0.004 * upm),
        (0.028 * upm, 0.012 * upm),
        (0.031 * upm, 0.032 * upm),
        (0.027 * upm, 0.054 * upm),
        (0.019 * upm, 0.074 * upm),
        (0.014 * upm, 0.094 * upm),
        (0.013 * upm, 0.112 * upm),
    ];
    let enamel_green = [0.095, 0.275, 0.175, 1.0]; // #28533b
    let reflector_cream = [0.90, 0.87, 0.78, 1.0]; // #e7e0cb
    let bulb_glass = [1.0, 0.94, 0.82, 1.0];
    let bulb_emissive = [1.8, 1.4, 0.85];
    let cable_dark = [0.09, 0.08, 0.07, 1.0];

    for pz in [-l * 0.5, l * 0.5] {
        let origin = to_world(0.0, pend_bottom, pz);
        // Emerald enamel outer shade
        mesh.set_material(0.34, 0.12, MAT_STANDARD, 0.0);
        mesh.push_lathe_z(false, origin, &shade_profile, 22, false, enamel_green, [0.0; 3]);
        // Warm cream inner reflector
        mesh.set_material(0.75, 0.0, MAT_STANDARD, 0.0);
        mesh.push_lathe_z(
            false,
            origin,
            &reflector_profile,
            22,
            true,
            reflector_cream,
            [0.32, 0.24, 0.13],
        );
        // Brass rolled bottom rim ring
        mesh.set_material(0.28, 0.82, MAT_BRASS, 0.0);
        mesh.push_ring(
            false,
            to_world(0.0, pend_bottom + 0.002, pz),
            Vec3::new(0.0, 0.0, -1.0),
            0.233 * upm,
            0.244 * upm,
            22,
            brass,
            [0.0; 3],
        );
        // Brass shade fitter + neck
        mesh.push_frustum(
            false,
            to_world(0.0, pend_bottom + 0.220, pz),
            to_world(0.0, pend_bottom + 0.265, pz),
            0.036 * upm,
            0.026 * upm,
            14,
            false,
            true,
            brass,
            [0.0; 3],
        );
        mesh.push_frustum(
            false,
            to_world(0.0, pend_bottom + 0.265, pz),
            to_world(0.0, pend_bottom + 0.315, pz),
            0.017 * upm,
            0.011 * upm,
            12,
            false,
            true,
            brass,
            [0.0; 3],
        );
        // Suspension cable up to ceiling + brass ceiling canopy
        mesh.set_material(0.75, 0.1, MAT_STANDARD, 0.0);
        mesh.push_frustum(
            false,
            to_world(0.0, pend_bottom + 0.315, pz),
            to_world(0.0, ceiling_y, pz),
            0.005 * upm,
            0.005 * upm,
            8,
            false,
            false,
            cable_dark,
            [0.0; 3],
        );
        mesh.set_material(0.28, 0.82, MAT_BRASS, 0.0);
        mesh.push_frustum(
            false,
            to_world(0.0, ceiling_y - 0.04, pz),
            to_world(0.0, ceiling_y, pz),
            0.042 * upm,
            0.055 * upm,
            12,
            true,
            false,
            brass,
            [0.0; 3],
        );
        // Warm frosted HDR bulb inside shade
        mesh.set_material(0.55, 0.0, MAT_STANDARD, 0.0);
        mesh.push_lathe_z(false, origin, &bulb_profile, 16, false, bulb_glass, bulb_emissive);
    }
    // Horizontal brass crossbar linking the two pendant shades
    mesh.set_material(0.28, 0.82, MAT_BRASS, 0.0);
    mesh.push_frustum(
        false,
        to_world(0.0, pend_bottom + 0.30, -l * 0.5),
        to_world(0.0, pend_bottom + 0.30, l * 0.5),
        0.010 * upm,
        0.010 * upm,
        10,
        true,
        true,
        brass,
        [0.0; 3],
    );
    mesh.end_no_shadow(pend_no_shadow);
    }

    // --- 9. True striped & rolling pool balls + soft contact shadows (+ ball-in-hand ghost) ---
    let br = BALL_RADIUS * upm;
    let hide_real_cue = tbl.placement_ghost.is_some();
    for b in &tbl.state.balls {
        if b.id == 0 && hide_real_cue {
            continue;
        }
        let lift = if b.stage == BallStage::Table {
            top_lift
        } else {
            0.0
        };
        let b_world = to_world(b.x, b.y + lift, b.z);
        mesh.push_pool_ball(b_world, br, b.id, b.q, tbl.yaw);
        if !b.pocketed && b.stage == BallStage::Table {
            mesh.push_contact_shadow_disc(
                to_world(b.x, felt_y + 0.001, b.z),
                BALL_RADIUS * 1.24 * upm,
                16,
                0.56,
            );
        }
    }

    if let Some((gx, gz, valid)) = tbl.placement_ghost {
        let ghost_col = if valid {
            [0.408, 0.831, 0.529, 0.68] // #68d487 green valid
        } else {
            [0.878, 0.376, 0.333, 0.68] // #e06055 red invalid
        };
        let ghost_em = if valid {
            [0.24, 0.58, 0.32]
        } else {
            [0.65, 0.22, 0.18]
        };
        mesh.set_material(0.45, 0.0, MAT_STANDARD, 0.0);
        mesh.push_sphere(
            true,
            to_world(gx, BALL_Y + top_lift, gz),
            br,
            16,
            12,
            ghost_col,
            ghost_em,
        );
        mesh.push_ring(
            true,
            to_world(gx, felt_y + 0.0025, gz),
            Vec3::UP,
            BALL_RADIUS * 0.85 * upm,
            BALL_RADIUS * 1.22 * upm,
            24,
            ghost_col,
            ghost_em,
        );
    }

    // --- 10. Tapered 4-piece cue stick with automatic rail-clearance elevation ---
    if !hide_real_cue
        && let Some(cue_vis) = tbl.state.cue_visual_state()
    {
        let tip_w = to_world(cue_vis.tip[0], cue_vis.tip[1] + top_lift, cue_vis.tip[2]);
        let butt_w = to_world(cue_vis.butt[0], cue_vis.butt[1] + top_lift, cue_vis.butt[2]);
        let back_dir = (butt_w - tip_w).normalize();
        let p_tip_end = tip_w + back_dir.scale(0.006 * upm);
        let p_ferrule_end = p_tip_end + back_dir.scale(0.026 * upm);
        let p_shaft_end = butt_w - back_dir.scale(0.40 * upm);

        // Chalk-blue tip (#537a80)
        mesh.set_material(0.85, 0.0, MAT_STANDARD, 0.0);
        mesh.push_frustum(
            false,
            tip_w,
            p_tip_end,
            0.0064 * upm,
            0.0065 * upm,
            10,
            true,
            false,
            [0.24, 0.42, 0.46, 1.0],
            [0.0; 3],
        );
        // Ivory ferrule (#f0e8cf)
        mesh.set_material(0.32, 0.0, MAT_STANDARD, 0.0);
        mesh.push_frustum(
            false,
            p_tip_end,
            p_ferrule_end,
            0.0065 * upm,
            0.0066 * upm,
            10,
            false,
            false,
            [0.94, 0.91, 0.81, 1.0],
            [0.0; 3],
        );
        // Tapered maple shaft (#e4cb96)
        mesh.set_material(0.38, 0.0, MAT_STANDARD, 0.0);
        mesh.push_frustum(
            false,
            p_ferrule_end,
            p_shaft_end,
            0.0066 * upm,
            0.012 * upm,
            10,
            false,
            false,
            [0.89, 0.78, 0.56, 1.0],
            [0.0; 3],
        );
        // Mahogany butt/grip
        mesh.set_material(0.46, 0.0, MAT_WALNUT, 0.0);
        mesh.push_frustum(
            false,
            p_shaft_end,
            butt_w,
            0.012 * upm,
            0.015 * upm,
            10,
            false,
            true,
            [0.62, 0.44, 0.34, 1.0],
            [0.0; 3],
        );
    }

    // --- 11. Canonical Dashed Translucent White Aim Line + Soft Ghost Ball ---
    if !hide_real_cue
        && tbl.state.cue_visual_state().is_some()
        && tbl.state.strike_anim <= 0.0
        && let Some(guide) = tbl.state.ghost_hit()
    {
        mesh.set_material(0.9, 0.0, MAT_STANDARD, 0.0);
        let guide_y = felt_y + 0.0032;
        let dx = guide.ghost_x - guide.cue_x;
        let dz = guide.ghost_z - guide.cue_z;
        let total_dist = dx.hypot(dz);
        if total_dist > BALL_RADIUS * 2.2 {
            let ux = dx / total_dist;
            let uz = dz / total_dist;
            let dash_len = 0.068;
            let gap_len = 0.068;
            let pitch = dash_len + gap_len;
            let mut t = BALL_RADIUS * 1.45;
            let t_end = (total_dist - BALL_RADIUS * 1.15).max(t);
            while t < t_end {
                let t1 = (t + dash_len).min(t_end);
                let pa = to_world(guide.cue_x + ux * t, guide_y, guide.cue_z + uz * t);
                let pb = to_world(guide.cue_x + ux * t1, guide_y, guide.cue_z + uz * t1);
                push_felt_ribbon(
                    mesh,
                    pa,
                    pb,
                    0.0044 * upm,
                    [0.96, 0.97, 0.94, 0.56],
                    [0.24, 0.25, 0.23],
                );
                t += pitch;
            }
        }
        // Soft translucent white sphere ghost ball right at the impact point
        mesh.push_sphere(
            true,
            to_world(guide.ghost_x, BALL_Y + top_lift, guide.ghost_z),
            br * 0.98,
            16,
            12,
            [0.97, 0.97, 0.95, 0.74],
            [0.36, 0.36, 0.34],
        );
    }
}

fn push_felt_ribbon(
    mesh: &mut EntityMeshData,
    a: Vec3,
    b: Vec3,
    width: f32,
    color: [f32; 4],
    emissive: [f32; 3],
) {
    let diff = b - a;
    if diff.len() < 1e-4 {
        return;
    }
    let side = diff.cross(Vec3::UP).normalize().scale(width * 0.5);
    mesh.push_quad(true, a - side, a + side, b + side, b - side, color, emissive);
}

fn pool_ball_color(id: u8) -> [f32; 4] {
    match id {
        0 => [0.965, 0.941, 0.875, 1.0],      // #f6f0df ivory cue ball
        1 | 9 => [0.910, 0.718, 0.176, 1.0],  // #e8b72d yellow
        2 | 10 => [0.192, 0.361, 0.659, 1.0], // #315ca8 blue
        3 | 11 => [0.788, 0.263, 0.212, 1.0], // #c94336 red
        4 | 12 => [0.514, 0.314, 0.635, 1.0], // #8350a2 purple
        5 | 13 => [0.863, 0.475, 0.169, 1.0], // #dc792b orange
        6 | 14 => [0.204, 0.518, 0.424, 1.0], // #34846c green
        7 | 15 => [0.541, 0.169, 0.196, 1.0], // #8a2b32 maroon
        8 => [0.075, 0.090, 0.086, 1.0],      // #131716 obsidian 8-ball
        _ => [0.8, 0.8, 0.8, 1.0],
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct EntityCameraUniform {
    view_proj: [[f32; 4]; 4],
    eye_pos: [f32; 4],
    sun_dir: [f32; 4],
    light_info: [f32; 4],
}

/// 32-light uniform buffer size matching `wmap_renderer::GpuLightBuffer` (`32 * 128 = 4096` bytes).
const FALLBACK_LIGHTS_BUF_SIZE: u64 = 32 * 128;

pub struct EntityRenderer {
    opaque_pipeline: wgpu::RenderPipeline,
    emissive_pipeline: wgpu::RenderPipeline,
    bgl: wgpu::BindGroupLayout,
    camera_bufs: [wgpu::Buffer; 4],
    camera_bgs: [wgpu::BindGroup; 4],
    walnut_tex: wgpu::Texture,
    walnut_view: wgpu::TextureView,
    walnut_sampler: wgpu::Sampler,
    walnut_uploaded: AtomicBool,
    _fallback_lights_buf: wgpu::Buffer,
    _fallback_shadow_tex: wgpu::Texture,
    shadow_sampler: wgpu::Sampler,
    light_count: u32,
    opaque_vb: Option<wgpu::Buffer>,
    opaque_ib: Option<wgpu::Buffer>,
    opaque_count: u32,
    shadow_ib: Option<wgpu::Buffer>,
    shadow_count: u32,
    emissive_vb: Option<wgpu::Buffer>,
    emissive_ib: Option<wgpu::Buffer>,
    emissive_count: u32,
    units_per_metre: f32,
}

impl EntityRenderer {
    pub const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

    pub fn new(device: &wgpu::Device, color_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-entities-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("entities.wgsl").into()),
        });

        let (walnut_w, walnut_h, _) = walnut_texture_rgba();
        let walnut_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wv-entities-walnut-tex"),
            size: wgpu::Extent3d {
                width: walnut_w,
                height: walnut_h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let walnut_view = walnut_tex.create_view(&wgpu::TextureViewDescriptor::default());
        let walnut_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-entities-walnut-sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        let fallback_lights_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("wv-entities-fallback-lights"),
            size: FALLBACK_LIGHTS_BUF_SIZE,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let fallback_shadow_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wv-entities-fallback-shadow"),
            size: wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: Self::DEPTH_FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let fallback_shadow_view =
            fallback_shadow_tex.create_view(&wgpu::TextureViewDescriptor::default());
        let shadow_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-entities-shadow-cmp"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            ..Default::default()
        });

        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-entities-bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
            ],
        });

        let camera_bufs: [wgpu::Buffer; 4] = std::array::from_fn(|_| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("wv-entities-cam"),
                size: std::mem::size_of::<EntityCameraUniform>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        });

        let camera_bgs: [wgpu::BindGroup; 4] = std::array::from_fn(|i| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("wv-entities-cam-bg"),
                layout: &bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: camera_bufs[i].as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&walnut_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::Sampler(&walnut_sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: fallback_lights_buf.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 4,
                        resource: wgpu::BindingResource::TextureView(&fallback_shadow_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 5,
                        resource: wgpu::BindingResource::Sampler(&shadow_sampler),
                    },
                ],
            })
        });

        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wv-entities-layout"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });

        let make_pipeline =
            |label: &str, cull: Option<wgpu::Face>, depth_write: bool, blend: wgpu::BlendState| {
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some(label),
                    layout: Some(&layout),
                    vertex: wgpu::VertexState {
                        module: &shader,
                        entry_point: Some("vs_main"),
                        compilation_options: Default::default(),
                        buffers: &[Some(wgpu::VertexBufferLayout {
                            array_stride: std::mem::size_of::<EntityVertex>() as u64,
                            step_mode: wgpu::VertexStepMode::Vertex,
                            attributes: &[
                                wgpu::VertexAttribute {
                                    format: wgpu::VertexFormat::Float32x3,
                                    offset: 0,
                                    shader_location: 0,
                                },
                                wgpu::VertexAttribute {
                                    format: wgpu::VertexFormat::Float32x3,
                                    offset: 12,
                                    shader_location: 1,
                                },
                                wgpu::VertexAttribute {
                                    format: wgpu::VertexFormat::Float32x4,
                                    offset: 24,
                                    shader_location: 2,
                                },
                                wgpu::VertexAttribute {
                                    format: wgpu::VertexFormat::Float32x3,
                                    offset: 40,
                                    shader_location: 3,
                                },
                                wgpu::VertexAttribute {
                                    format: wgpu::VertexFormat::Float32x4,
                                    offset: 52,
                                    shader_location: 4,
                                },
                            ],
                        })],
                    },
                    primitive: wgpu::PrimitiveState {
                        topology: wgpu::PrimitiveTopology::TriangleList,
                        front_face: wgpu::FrontFace::Ccw,
                        cull_mode: cull,
                        ..Default::default()
                    },
                    depth_stencil: Some(wgpu::DepthStencilState {
                        format: Self::DEPTH_FORMAT,
                        depth_write_enabled: Some(depth_write),
                        depth_compare: Some(wgpu::CompareFunction::LessEqual),
                        stencil: Default::default(),
                        bias: Default::default(),
                    }),
                    multisample: wgpu::MultisampleState::default(),
                    fragment: Some(wgpu::FragmentState {
                        module: &shader,
                        entry_point: Some("fs_main"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: color_format,
                            blend: Some(blend),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    multiview_mask: None,
                    cache: None,
                })
            };

        let opaque_pipeline = make_pipeline(
            "wv-entities-opaque",
            Some(wgpu::Face::Back),
            true,
            wgpu::BlendState::REPLACE,
        );
        let emissive_pipeline = make_pipeline(
            "wv-entities-emissive",
            None,
            false,
            wgpu::BlendState::ALPHA_BLENDING,
        );

        Self {
            opaque_pipeline,
            emissive_pipeline,
            bgl,
            camera_bufs,
            camera_bgs,
            walnut_tex,
            walnut_view,
            walnut_sampler,
            walnut_uploaded: AtomicBool::new(false),
            _fallback_lights_buf: fallback_lights_buf,
            _fallback_shadow_tex: fallback_shadow_tex,
            shadow_sampler,
            light_count: 0,
            opaque_vb: None,
            opaque_ib: None,
            opaque_count: 0,
            shadow_ib: None,
            shadow_count: 0,
            emissive_vb: None,
            emissive_ib: None,
            emissive_count: 0,
            units_per_metre: 32.0,
        }
    }

    /// Binds `WmapRenderer`'s live lights buffer and 4×4 shadow atlas so pool balls, rails,
    /// felt, and wooden pawns receive real spotlight lighting and soft shadows.
    pub fn bind_wmap_lighting(
        &mut self,
        device: &wgpu::Device,
        lights_buf: &wgpu::Buffer,
        shadow_view: &wgpu::TextureView,
    ) {
        self.camera_bgs = std::array::from_fn(|i| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("wv-entities-cam-bg"),
                layout: &self.bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: self.camera_bufs[i].as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&self.walnut_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::Sampler(&self.walnut_sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: lights_buf.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 4,
                        resource: wgpu::BindingResource::TextureView(shadow_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 5,
                        resource: wgpu::BindingResource::Sampler(&self.shadow_sampler),
                    },
                ],
            })
        });
    }

    pub fn set_light_count(&mut self, light_count: u32) {
        self.light_count = light_count;
    }

    /// Returns `(vertex_buf, index_buf, index_count)` for shadow-casting opaque entities.
    pub fn shadow_mesh_buffers(&self) -> Option<(&wgpu::Buffer, &wgpu::Buffer, u32)> {
        let vb = self.opaque_vb.as_ref()?;
        if let Some(sib) = self.shadow_ib.as_ref() {
            (self.shadow_count > 0).then_some((vb, sib, self.shadow_count))
        } else {
            let ib = self.opaque_ib.as_ref()?;
            (self.opaque_count > 0).then_some((vb, ib, self.opaque_count))
        }
    }

    fn ensure_walnut_uploaded(&self, queue: &wgpu::Queue) {
        if self.walnut_uploaded.swap(true, Ordering::Relaxed) {
            return;
        }
        let (w, h, rgba) = walnut_texture_rgba();
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.walnut_tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(w * 4),
                rows_per_image: Some(h),
            },
            wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
        );
    }

    pub fn upload_mesh(&mut self, device: &wgpu::Device, mesh: &EntityMeshData) {
        if mesh.units_per_metre.is_finite() && mesh.units_per_metre >= 1.0 {
            self.units_per_metre = mesh.units_per_metre;
        }
        if mesh.opaque_indices.is_empty() {
            self.opaque_vb = None;
            self.opaque_ib = None;
            self.opaque_count = 0;
            self.shadow_ib = None;
            self.shadow_count = 0;
        } else {
            self.opaque_vb = Some(
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("wv-ent-opaque-vb"),
                    contents: bytemuck::cast_slice(&mesh.opaque_vertices),
                    usage: wgpu::BufferUsages::VERTEX,
                }),
            );
            self.opaque_ib = Some(
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("wv-ent-opaque-ib"),
                    contents: bytemuck::cast_slice(&mesh.opaque_indices),
                    usage: wgpu::BufferUsages::INDEX,
                }),
            );
            self.opaque_count = mesh.opaque_indices.len() as u32;

            if mesh.no_shadow_ranges.is_empty() {
                self.shadow_ib = None;
                self.shadow_count = self.opaque_count;
            } else {
                let mut shadow_indices = Vec::with_capacity(mesh.opaque_indices.len());
                let mut cursor = 0usize;
                for &(start, end) in &mesh.no_shadow_ranges {
                    if start > cursor {
                        shadow_indices.extend_from_slice(&mesh.opaque_indices[cursor..start]);
                    }
                    cursor = cursor.max(end);
                }
                if cursor < mesh.opaque_indices.len() {
                    shadow_indices.extend_from_slice(&mesh.opaque_indices[cursor..]);
                }
                if shadow_indices.is_empty() {
                    self.shadow_ib = None;
                    self.shadow_count = 0;
                } else {
                    self.shadow_ib = Some(
                        device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                            label: Some("wv-ent-shadow-ib"),
                            contents: bytemuck::cast_slice(&shadow_indices),
                            usage: wgpu::BufferUsages::INDEX,
                        }),
                    );
                    self.shadow_count = shadow_indices.len() as u32;
                }
            }
        }

        if mesh.emissive_indices.is_empty() {
            self.emissive_vb = None;
            self.emissive_ib = None;
            self.emissive_count = 0;
        } else {
            self.emissive_vb = Some(
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("wv-ent-emissive-vb"),
                    contents: bytemuck::cast_slice(&mesh.emissive_vertices),
                    usage: wgpu::BufferUsages::VERTEX,
                }),
            );
            self.emissive_ib = Some(
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("wv-ent-emissive-ib"),
                    contents: bytemuck::cast_slice(&mesh.emissive_indices),
                    usage: wgpu::BufferUsages::INDEX,
                }),
            );
            self.emissive_count = mesh.emissive_indices.len() as u32;
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render_into(
        &self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        color_view: &wgpu::TextureView,
        depth_view: &wgpu::TextureView,
        view_proj: Mat4,
        eye_pos: Vec3,
        clear: bool,
    ) {
        self.render_into_slot(
            0, queue, encoder, color_view, depth_view, view_proj, eye_pos, clear,
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render_into_slot(
        &self,
        slot: usize,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        color_view: &wgpu::TextureView,
        depth_view: &wgpu::TextureView,
        view_proj: Mat4,
        eye_pos: Vec3,
        clear: bool,
    ) {
        if self.opaque_count == 0 && self.emissive_count == 0 && !clear {
            return;
        }
        self.ensure_walnut_uploaded(queue);
        let slot = slot.min(3);
        let uniform = EntityCameraUniform {
            view_proj: view_proj.cols,
            eye_pos: [eye_pos.x, eye_pos.y, eye_pos.z, 1.0],
            sun_dir: [0.55, -0.45, 0.72, self.units_per_metre],
            light_info: [self.light_count as f32, 0.0, 0.0, 0.0],
        };
        queue.write_buffer(&self.camera_bufs[slot], 0, bytemuck::bytes_of(&uniform));

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("wv-entities-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: color_view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: if clear {
                        wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.05,
                            g: 0.06,
                            b: 0.09,
                            a: 1.0,
                        })
                    } else {
                        wgpu::LoadOp::Load
                    },
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: depth_view,
                depth_ops: Some(wgpu::Operations {
                    load: if clear {
                        wgpu::LoadOp::Clear(1.0)
                    } else {
                        wgpu::LoadOp::Load
                    },
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });

        if let (Some(vb), Some(ib)) = (self.opaque_vb.as_ref(), self.opaque_ib.as_ref()) {
            pass.set_pipeline(&self.opaque_pipeline);
            pass.set_bind_group(0, &self.camera_bgs[slot], &[]);
            pass.set_vertex_buffer(0, vb.slice(..));
            pass.set_index_buffer(ib.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..self.opaque_count, 0, 0..1);
        }

        if let (Some(vb), Some(ib)) = (self.emissive_vb.as_ref(), self.emissive_ib.as_ref()) {
            pass.set_pipeline(&self.emissive_pipeline);
            pass.set_bind_group(0, &self.camera_bgs[slot], &[]);
            pass.set_vertex_buffer(0, vb.slice(..));
            pass.set_index_buffer(ib.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..self.emissive_count, 0, 0..1);
        }
    }
}
