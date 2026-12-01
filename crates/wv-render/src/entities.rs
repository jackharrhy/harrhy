//! 3D Entity + Aim-Arc + Emissive HDR mesh builder and `wgpu` renderer.
//! Reads `wv_core::ecs::EcsWorld` via `RenderSceneSnapshot::from_ecs(&ecs)`.

use bytemuck::{Pod, Zeroable};
use wgpu::util::DeviceExt as _;
use wv_core::ecs::{
    EcsWorld, FootbagBall, FootbagState, LightEmitter, PlayerPawn, RenderMeshRef, Transform,
    TriggerKind, TriggerVolume,
};
use wv_core::entities::chess::{
    CHESS_BOARD_Y_M, CHESS_HALF_WIDTH_M, CHESS_TILE_M, ChessBoardState, PieceColor, PieceKind,
    square_to_local,
};
use wv_core::entities::footbag::{AimPreviewData, FootbagController};
use wv_core::entities::pool::{
    BALL_RADIUS, FELT_Y, POCKET_OPENING, POCKETS, PoolPhase, PoolTableState, RAIL_CLEARANCE_Y,
    RAIL_TOP_Y, RAIL_WIDTH, SIDE_MOUTH, TABLE_HALF_LENGTH, TABLE_HALF_WIDTH,
};
use wv_core::{Mat4, Vec3};

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct EntityVertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub color: [f32; 4],
    pub emissive: [f32; 3],
}

#[derive(Clone, Debug, Default)]
pub struct EntityMeshData {
    pub opaque_vertices: Vec<EntityVertex>,
    pub opaque_indices: Vec<u32>,
    pub emissive_vertices: Vec<EntityVertex>,
    pub emissive_indices: Vec<u32>,
}

impl EntityMeshData {
    pub fn push_tri(
        &mut self,
        emissive_pass: bool,
        a: Vec3,
        b: Vec3,
        c: Vec3,
        color: [f32; 4],
        emissive: [f32; 3],
    ) {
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
            });
            verts.push(EntityVertex {
                position: (center + dir.scale(outer_r)).to_array(),
                normal: n.to_array(),
                color,
                emissive,
            });
        }
        for i in 0..segs as u32 {
            let k = base + i * 2;
            idxs.extend_from_slice(&[k, k + 1, k + 2, k + 2, k + 1, k + 3]);
        }
    }
}

#[derive(Clone, Debug)]
pub struct FootbagSnapshot {
    pub pos: Vec3,
    pub ball: FootbagBall,
    pub emissive: [f32; 3],
}

#[derive(Clone, Debug)]
pub struct PoolTableSnapshot {
    pub pos: Vec3,
    pub yaw: f32,
    pub state: PoolTableState,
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
}

#[derive(Clone, Debug)]
pub struct RenderSceneSnapshot {
    pub units_per_metre: f32,
    pub footbags: Vec<FootbagSnapshot>,
    pub pool_tables: Vec<PoolTableSnapshot>,
    pub chess_boards: Vec<ChessBoardSnapshot>,
    pub portals: Vec<PortalSnapshot>,
    pub players: Vec<PlayerSnapshot>,
    pub lights: Vec<(Vec3, LightEmitter)>,
    pub aim_previews: Vec<AimPreviewData>,
}

impl RenderSceneSnapshot {
    pub fn from_ecs(ecs: &EcsWorld) -> Self {
        let mut footbags = Vec::new();
        for (_, (tf, ball, mesh_ref)) in ecs
            .world
            .query::<(&Transform, &FootbagBall, Option<&RenderMeshRef>)>()
            .iter()
        {
            let emissive = mesh_ref.map(|m| m.emissive).unwrap_or([0.35, 0.9, 0.72]);
            footbags.push(FootbagSnapshot {
                pos: tf.position,
                ball: *ball,
                emissive,
            });
        }

        let mut pool_tables = Vec::new();
        for (_, (tf, state)) in ecs.world.query::<(&Transform, &PoolTableState)>().iter() {
            pool_tables.push(PoolTableSnapshot {
                pos: tf.position,
                yaw: tf.yaw,
                state: state.clone(),
            });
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

        let mut players = Vec::new();
        for (_, (tf, pawn, ctrl)) in ecs
            .world
            .query::<(&Transform, &PlayerPawn, Option<&FootbagController>)>()
            .iter()
        {
            if pawn.is_dead {
                continue;
            }
            players.push(PlayerSnapshot {
                pos: tf.position,
                yaw: tf.yaw,
                parry_active: pawn.parry_timer > 0.0 || ctrl.is_some_and(|c| c.parry_active()),
                is_bot: pawn.is_bot,
            });
        }

        let mut lights = Vec::new();
        for (_, (tf, le)) in ecs.world.query::<(&Transform, &LightEmitter)>().iter() {
            lights.push((tf.position, *le));
        }

        Self {
            units_per_metre: ecs.units_per_metre,
            footbags,
            pool_tables,
            chess_boards,
            portals,
            players,
            lights,
            aim_previews: Vec::new(),
        }
    }

    pub fn build_mesh(&self, eye_pos: Vec3) -> EntityMeshData {
        let mut mesh = EntityMeshData::default();
        let upm = self.units_per_metre.max(1.0);

        // 1. Footbag balls + glowing parry/catch sweet-spot indicator rings + combo aura + sparks
        for fb in &self.footbags {
            if fb.ball.state == FootbagState::Dead {
                continue;
            }
            let r = fb.ball.radius.max(0.28 * upm);
            let combo_boost = (fb.ball.combo as f32 * 0.12).min(2.4);
            let ball_col = if fb.ball.is_shot {
                [0.98, 0.86, 0.56, 1.0]
            } else {
                [0.86, 0.78, 0.64, 1.0]
            };
            let ball_emissive = if fb.ball.is_shot || fb.ball.combo > 0 {
                [
                    fb.emissive[0] * (0.45 + combo_boost),
                    fb.emissive[1] * (0.45 + combo_boost),
                    fb.emissive[2] * (0.45 + combo_boost),
                ]
            } else {
                [0.10, 0.09, 0.07]
            };
            mesh.push_sphere(false, fb.pos, r, 14, 10, ball_col, ball_emissive);

            // Catch / parry indicator ring (> 1.0 HDR)
            let ring_col = if fb.ball.combo > 0 || fb.ball.state == FootbagState::Held {
                [0.35, 0.96, 0.68, 0.92]
            } else {
                [0.92, 0.84, 0.68, 0.75]
            };
            let ring_emissive = if fb.ball.combo > 0 || fb.ball.state == FootbagState::Held {
                [
                    0.55 + combo_boost * 0.5,
                    1.95 + combo_boost * 0.8,
                    1.35 + combo_boost * 0.6,
                ]
            } else {
                [1.15, 1.05, 0.85]
            };
            mesh.push_ring(
                true,
                fb.pos,
                Vec3::UP,
                r * 1.42,
                r * 1.72,
                24,
                ring_col,
                ring_emissive,
            );

            // Kick impact sparks / aura around shot footbag
            if fb.ball.is_shot || fb.ball.combo >= 5 {
                let spark_r = r * (0.10 + (fb.ball.combo.min(20) as f32) * 0.005);
                for k in 0..4 {
                    let ang = fb.ball.spin_angle + k as f32 * std::f32::consts::FRAC_PI_2;
                    let sp = fb.pos + Vec3::new(ang.cos() * r * 1.55, ang.sin() * r * 1.55, 0.0);
                    mesh.push_box(
                        true,
                        sp - Vec3::new(spark_r, spark_r, spark_r),
                        sp + Vec3::new(spark_r, spark_r, spark_r),
                        [1.0, 0.82, 0.35, 0.95],
                        [2.4, 1.6, 0.55],
                    );
                }
            }
        }

        // 2. 3D Aim Arc ribbons & Impact Reticles
        for aim in &self.aim_previews {
            if aim.arc_points.len() >= 2 {
                let base_w = if aim.hits_player || aim.is_hitscan {
                    0.044 * 1.15 * upm
                } else {
                    0.044 * upm
                };
                let emissive = [
                    aim.color[0] * aim.emissive_boost,
                    aim.color[1] * aim.emissive_boost,
                    aim.color[2] * aim.emissive_boost,
                ];
                let count = aim.arc_points.len();
                for i in 0..(count - 1) {
                    let p0 = aim.arc_points[i];
                    let p1 = aim.arc_points[i + 1];
                    let t0 = i as f32 / (count - 1) as f32;
                    let t1 = (i + 1) as f32 / (count - 1) as f32;
                    let w0 = base_w * (0.65 + 0.60 * t0);
                    let w1 = base_w * (0.65 + 0.60 * t1);
                    let dir = (p1 - p0).normalize();
                    let to_cam = (eye_pos - p0).normalize();
                    let side = dir.cross(to_cam).normalize();
                    let s0 = side.scale(w0 * 0.5);
                    let s1 = side.scale(w1 * 0.5);
                    mesh.push_quad(
                        true,
                        p0 - s0,
                        p0 + s0,
                        p1 + s1,
                        p1 - s1,
                        aim.color,
                        emissive,
                    );
                }
            }
            if let (Some(hit), Some(n)) = (aim.impact_pos, aim.impact_normal) {
                let n = n.normalize();
                let dist_m = (hit - eye_pos).len() / upm;
                let scale = (0.85 + dist_m * 0.028).clamp(0.85, 2.3);
                let c = hit + n.scale(0.03 * upm);
                let emissive = [
                    aim.color[0] * aim.emissive_boost * 1.15,
                    aim.color[1] * aim.emissive_boost * 1.15,
                    aim.color[2] * aim.emissive_boost * 1.15,
                ];
                mesh.push_ring(
                    true,
                    c,
                    n,
                    0.20 * scale * upm,
                    0.24 * scale * upm,
                    28,
                    aim.color,
                    emissive,
                );
                mesh.push_ring(
                    true,
                    c,
                    n,
                    0.0,
                    0.0576 * scale * upm,
                    12,
                    aim.color,
                    emissive,
                );
            }
        }

        // 3. Pool Tables (felt, walnut rails, pockets, 16 balls, cue, HDR pendant bulbs)
        for tbl in &self.pool_tables {
            let w = TABLE_HALF_WIDTH * upm;
            let l = TABLE_HALF_LENGTH * upm;
            let rw = RAIL_WIDTH * upm;
            let felt_z = FELT_Y * upm;
            let rail_top_z = RAIL_TOP_Y * upm;

            let cabinet_bottom_z = 0.28 * upm;
            let leg_w = 0.14 * upm;

            // 4 Walnut legs flush on z = 0 floor
            for sx in [-1.0f32, 1.0] {
                for sy in [-1.0f32, 1.0] {
                    let lx = sx * (w + rw - leg_w * 0.65);
                    let ly = sy * (l + rw - leg_w * 0.65);
                    mesh.push_rotated_box(
                        false,
                        tbl.pos,
                        tbl.yaw,
                        Vec3::new(lx - leg_w * 0.5, ly - leg_w * 0.5, 0.0),
                        Vec3::new(lx + leg_w * 0.5, ly + leg_w * 0.5, cabinet_bottom_z),
                        [0.20, 0.11, 0.06, 1.0],
                        [0.0; 3],
                    );
                }
            }

            // Walnut cabinet apron
            mesh.push_rotated_box(
                false,
                tbl.pos,
                tbl.yaw,
                Vec3::new(-(w + rw), -(l + rw), cabinet_bottom_z),
                Vec3::new(w + rw, l + rw, felt_z - 0.01 * upm),
                [0.24, 0.14, 0.08, 1.0],
                [0.0; 3],
            );
            // Green cloth bed
            mesh.push_rotated_box(
                false,
                tbl.pos,
                tbl.yaw,
                Vec3::new(-w, -l, felt_z - 0.01 * upm),
                Vec3::new(w, l, felt_z),
                [0.09, 0.44, 0.24, 1.0],
                [0.0; 3],
            );
            // Split inner walnut rails leaving corner & side pocket openings clear, plus outer rim
            let side_start = SIDE_MOUTH * 0.5 * upm;
            let side_stop = (TABLE_HALF_LENGTH - POCKET_OPENING) * upm;
            let end_half = (TABLE_HALF_WIDTH - POCKET_OPENING) * upm;
            let outer_trim = 0.025 * upm;
            for sx in [-1.0f32, 1.0] {
                let (rx_min, rx_max) = if sx < 0.0 {
                    (-(w + rw - outer_trim), -w)
                } else {
                    (w, w + rw - outer_trim)
                };
                for sy in [-1.0f32, 1.0] {
                    let (rz_min, rz_max) = if sy < 0.0 {
                        (-side_stop, -side_start)
                    } else {
                        (side_start, side_stop)
                    };
                    mesh.push_rotated_box(
                        false,
                        tbl.pos,
                        tbl.yaw,
                        Vec3::new(rx_min, rz_min, felt_z),
                        Vec3::new(rx_max, rz_max, rail_top_z),
                        [0.28, 0.16, 0.09, 1.0],
                        [0.0; 3],
                    );
                }
                let (ox_min, ox_max) = if sx < 0.0 {
                    (-(w + rw), -(w + rw - outer_trim))
                } else {
                    (w + rw - outer_trim, w + rw)
                };
                mesh.push_rotated_box(
                    false,
                    tbl.pos,
                    tbl.yaw,
                    Vec3::new(ox_min, -(l + rw), felt_z),
                    Vec3::new(ox_max, l + rw, rail_top_z),
                    [0.24, 0.13, 0.07, 1.0],
                    [0.0; 3],
                );
            }
            for sy in [-1.0f32, 1.0] {
                let (rz_min, rz_max) = if sy < 0.0 {
                    (-(l + rw - outer_trim), -l)
                } else {
                    (l, l + rw - outer_trim)
                };
                mesh.push_rotated_box(
                    false,
                    tbl.pos,
                    tbl.yaw,
                    Vec3::new(-end_half, rz_min, felt_z),
                    Vec3::new(end_half, rz_max, rail_top_z),
                    [0.28, 0.16, 0.09, 1.0],
                    [0.0; 3],
                );
                let (oz_min, oz_max) = if sy < 0.0 {
                    (-(l + rw), -(l + rw - outer_trim))
                } else {
                    (l + rw - outer_trim, l + rw)
                };
                mesh.push_rotated_box(
                    false,
                    tbl.pos,
                    tbl.yaw,
                    Vec3::new(-(w + rw), oz_min, felt_z),
                    Vec3::new(w + rw, oz_max, rail_top_z),
                    [0.24, 0.13, 0.07, 1.0],
                    [0.0; 3],
                );
            }
            // 6 Visible pocket wells inside the rails
            for pk in &POCKETS {
                let p_world = tbl.pos
                    + rotate_z(
                        Vec3::new(pk.x * upm, pk.z * upm, felt_z + 0.004 * upm),
                        tbl.yaw,
                    );
                mesh.push_ring(
                    false,
                    p_world,
                    Vec3::UP,
                    0.0,
                    pk.radius * upm,
                    14,
                    [0.03, 0.03, 0.04, 1.0],
                    [0.0; 3],
                );
            }
            // 16 Balls
            let br = BALL_RADIUS * upm;
            for b in &tbl.state.balls {
                let b_local = Vec3::new(b.x * upm, b.z * upm, b.y * upm);
                let b_world = tbl.pos + rotate_z(b_local, tbl.yaw);
                let col = pool_ball_color(b.id);
                mesh.push_sphere(false, b_world, br, 10, 8, col, [0.0; 3]);
            }
            // Cue stick when aiming
            if tbl.state.phase == PoolPhase::Aiming
                && let Some(cue) = tbl.state.balls.iter().find(|b| b.id == 0 && !b.pocketed)
            {
                let cy = tbl.state.cue_yaw;
                let dir = Vec3::new(cy.sin(), cy.cos(), 0.0);
                let pullback = (BALL_RADIUS + 0.02 + tbl.state.cue_power * 0.25) * upm;
                let tip = Vec3::new(cue.x * upm, cue.z * upm, RAIL_CLEARANCE_Y * upm)
                    - dir.scale(pullback);
                let butt = tip - dir.scale(1.45 * upm);
                let world_tip = tbl.pos + rotate_z(tip, tbl.yaw);
                let world_butt = tbl.pos + rotate_z(butt, tbl.yaw);
                let side = (world_butt - world_tip)
                    .cross(Vec3::UP)
                    .normalize()
                    .scale(0.015 * upm);
                mesh.push_quad(
                    false,
                    world_tip - side,
                    world_tip + side,
                    world_butt + side,
                    world_butt - side,
                    [0.82, 0.68, 0.45, 1.0],
                    [0.0; 3],
                );
            }
            // 2 Glowing incandescent pendant bulbs (> 1.0 HDR) at (0, +/-0.635, 2.43) m
            for pz in [-0.635f32, 0.635f32] {
                let bulb_pos = tbl.pos + rotate_z(Vec3::new(0.0, pz * upm, 2.43 * upm), tbl.yaw);
                mesh.push_sphere(
                    true,
                    bulb_pos,
                    0.12 * upm,
                    12,
                    8,
                    [1.0, 0.93, 0.81, 1.0],
                    [2.6, 2.1, 1.45],
                );
            }
        }

        // 4. Chess Boards (walnut table + 64 tiles + 3D piece silhouettes)
        for cb in &self.chess_boards {
            let hw = CHESS_HALF_WIDTH_M * upm;
            let board_z = CHESS_BOARD_Y_M * upm;
            mesh.push_rotated_box(
                false,
                cb.pos,
                cb.yaw,
                Vec3::new(-hw, -hw, 0.72 * upm),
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

        // 6. Player / bot capsules + active parry glow ring
        for pl in &self.players {
            let pr = 0.45 * upm;
            let body_col = if pl.is_bot {
                [0.78, 0.42, 0.36, 1.0]
            } else {
                [0.36, 0.66, 0.88, 1.0]
            };
            mesh.push_rotated_box(
                false,
                pl.pos,
                pl.yaw,
                Vec3::new(-pr, -pr, 0.0),
                Vec3::new(pr, pr, 1.8 * upm),
                body_col,
                [0.0; 3],
            );
            mesh.push_sphere(
                false,
                pl.pos + Vec3::new(0.0, 0.0, 2.0 * upm),
                0.28 * upm,
                10,
                8,
                [0.90, 0.88, 0.84, 1.0],
                [0.0; 3],
            );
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

fn pool_ball_color(id: u8) -> [f32; 4] {
    match id {
        0 => [0.96, 0.94, 0.88, 1.0],
        1 | 9 => [0.95, 0.78, 0.14, 1.0],
        2 | 10 => [0.16, 0.36, 0.82, 1.0],
        3 | 11 => [0.86, 0.18, 0.16, 1.0],
        4 | 12 => [0.42, 0.18, 0.68, 1.0],
        5 | 13 => [0.92, 0.44, 0.12, 1.0],
        6 | 14 => [0.14, 0.56, 0.28, 1.0],
        7 | 15 => [0.54, 0.14, 0.16, 1.0],
        8 => [0.09, 0.09, 0.11, 1.0],
        _ => [0.8, 0.8, 0.8, 1.0],
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct EntityCameraUniform {
    view_proj: [[f32; 4]; 4],
    eye_pos: [f32; 4],
    sun_dir: [f32; 4],
}

pub struct EntityRenderer {
    opaque_pipeline: wgpu::RenderPipeline,
    emissive_pipeline: wgpu::RenderPipeline,
    camera_bufs: [wgpu::Buffer; 4],
    camera_bgs: [wgpu::BindGroup; 4],
    opaque_vb: Option<wgpu::Buffer>,
    opaque_ib: Option<wgpu::Buffer>,
    opaque_count: u32,
    emissive_vb: Option<wgpu::Buffer>,
    emissive_ib: Option<wgpu::Buffer>,
    emissive_count: u32,
}

impl EntityRenderer {
    pub const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

    pub fn new(device: &wgpu::Device, color_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-entities-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("entities.wgsl").into()),
        });

        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-entities-bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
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
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: camera_bufs[i].as_entire_binding(),
                }],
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
            camera_bufs,
            camera_bgs,
            opaque_vb: None,
            opaque_ib: None,
            opaque_count: 0,
            emissive_vb: None,
            emissive_ib: None,
            emissive_count: 0,
        }
    }

    pub fn upload_mesh(&mut self, device: &wgpu::Device, mesh: &EntityMeshData) {
        if mesh.opaque_indices.is_empty() {
            self.opaque_vb = None;
            self.opaque_ib = None;
            self.opaque_count = 0;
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
        let slot = slot.min(3);
        let uniform = EntityCameraUniform {
            view_proj: view_proj.cols,
            eye_pos: [eye_pos.x, eye_pos.y, eye_pos.z, 1.0],
            sun_dir: [0.55, -0.45, 0.72, 0.0],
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
