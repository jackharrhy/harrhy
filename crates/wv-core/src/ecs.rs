//! Composable GMod-style ECS world backed by `hecs`.
//! Pure Rust simulation state — shared by native clients, headless server, and `wv-wasm`.

use crate::collision::{
    CollisionMask, FOOTBAG_HULL_MAXS, FOOTBAG_HULL_MINS, FOOTBAG_RADIUS_UNITS, PLAYER_HULL_MAXS,
    PLAYER_HULL_MINS,
};
use crate::schmovement::GoldSrcMovementState;
use crate::{UNITS_PER_METRE, Vec3};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Transform {
    pub position: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub roll: f32,
    pub scale: Vec3,
}

impl Default for Transform {
    fn default() -> Self {
        Self {
            position: Vec3::ZERO,
            yaw: 0.0,
            pitch: 0.0,
            roll: 0.0,
            scale: Vec3::new(1.0, 1.0, 1.0),
        }
    }
}

impl Transform {
    pub fn from_pos(position: Vec3) -> Self {
        Self {
            position,
            ..Self::default()
        }
    }

    pub fn from_pos_yaw(position: Vec3, yaw: f32) -> Self {
        Self {
            position,
            yaw,
            ..Self::default()
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Velocity {
    pub linear: Vec3,
    pub angular: Vec3,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct HullCollider {
    pub mins: Vec3,
    pub maxs: Vec3,
    pub mask: CollisionMask,
    pub solid: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RenderMeshRef {
    pub mesh_id: String,
    pub tint: [f32; 4],
    pub emissive: [f32; 3],
    pub visible: bool,
}

impl RenderMeshRef {
    pub fn new(mesh_id: impl Into<String>) -> Self {
        Self {
            mesh_id: mesh_id.into(),
            tint: [1.0, 1.0, 1.0, 1.0],
            emissive: [0.0, 0.0, 0.0],
            visible: true,
        }
    }

    pub fn with_emissive(mut self, emissive: [f32; 3]) -> Self {
        self.emissive = emissive;
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetReplicated {
    pub net_id: u32,
    pub owner_peer_id: Option<u32>,
    pub dirty_mask: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlayerPawn {
    pub peer_id: u32,
    pub health: u8,
    pub is_bot: bool,
    pub is_dead: bool,
    pub is_god: bool,
    pub noclip: bool,
    pub combo: u16,
    pub parry_timer: f32,
    pub parry_cooldown: f32,
    pub arch_idx: i8,
}

impl PlayerPawn {
    pub fn new(peer_id: u32, is_bot: bool) -> Self {
        Self {
            peer_id,
            health: 100,
            is_bot,
            is_dead: false,
            is_god: false,
            noclip: false,
            combo: 0,
            parry_timer: 0.0,
            parry_cooldown: 0.0,
            arch_idx: 0,
        }
    }
}

/// Optional wrapper component storing GoldSrc schmovement state alongside `Transform`/`Velocity`.
#[derive(Clone, Copy, Debug)]
pub struct PlayerMovement(pub GoldSrcMovementState);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum SpawnKind {
    Player,
    Bot,
    Footbag,
    SurfLaunch,
    SurfWaypoint,
    TeleportDestination { targetname: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SpawnPoint {
    pub kind: SpawnKind,
    pub yaw: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum LightKind {
    Omni,
    Spot,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct LightEmitter {
    pub kind: LightKind,
    /// Linear RGB color in `[0, 1]`.
    pub color: [f32; 3],
    pub energy: f32,
    /// Falloff radius in Quake units (`meters * UNITS_PER_METRE`).
    pub range: f32,
    pub spot_angle_deg: f32,
    pub shadow_enabled: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkyCamera {
    pub horizon_style: String,
    pub horizon_yaw: f32,
    pub horizon_y_offset: f32,
    pub horizon_tint: [f32; 3],
    pub sky_scale: f32,
    pub follow_parallax: bool,
}

impl Default for SkyCamera {
    fn default() -> Self {
        Self {
            horizon_style: "none".to_string(),
            horizon_yaw: 0.0,
            horizon_y_offset: 0.0,
            horizon_tint: [0.0, 0.0, 0.0],
            sky_scale: 16.0,
            follow_parallax: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum TriggerKind {
    Portal {
        label: String,
        target_map: String,
        target_mode: String,
        target_role: String,
        show_label: bool,
    },
    Push {
        dir: Vec3,
        speed: f32,
        is_wind: bool,
        affect_bags: bool,
    },
    Teleport {
        target: String,
        keep_velocity: bool,
    },
    Hurt {
        damage: f32,
        respawn_only: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TriggerVolume {
    /// Local mins relative to entity `Transform.position`.
    pub mins: Vec3,
    /// Local maxs relative to entity `Transform.position`.
    pub maxs: Vec3,
    pub kind: TriggerKind,
}

impl TriggerVolume {
    pub fn contains_point(&self, origin: Vec3, point: Vec3) -> bool {
        let min = origin + self.mins;
        let max = origin + self.maxs;
        point.x >= min.x
            && point.x <= max.x
            && point.y >= min.y
            && point.y <= max.y
            && point.z >= min.z
            && point.z <= max.z
    }

    pub fn overlaps_hull(&self, origin: Vec3, hull_pos: Vec3, mins: Vec3, maxs: Vec3) -> bool {
        let tmin = origin + self.mins;
        let tmax = origin + self.maxs;
        let hmin = hull_pos + mins;
        let hmax = hull_pos + maxs;
        hmin.x <= tmax.x
            && hmax.x >= tmin.x
            && hmin.y <= tmax.y
            && hmax.y >= tmin.y
            && hmin.z <= tmax.z
            && hmax.z >= tmin.z
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum FootbagState {
    World,
    Held,
    Dead,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FootbagBall {
    pub radius: f32,
    pub bounce: f32,
    pub state: FootbagState,
    pub owner_peer_id: Option<u32>,
    pub combo: u16,
    pub spin_angle: f32,
    pub is_shot: bool,
}

impl Default for FootbagBall {
    fn default() -> Self {
        Self {
            radius: FOOTBAG_RADIUS_UNITS,
            bounce: 0.1,
            state: FootbagState::World,
            owner_peer_id: None,
            combo: 0,
            spin_angle: 0.0,
            is_shot: false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct PoolTable {
    pub table_id: u32,
    pub width: f32,
    pub length: f32,
    pub height: f32,
    pub active_rack: bool,
}

impl Default for PoolTable {
    fn default() -> Self {
        Self {
            table_id: 1,
            width: 1.42 * UNITS_PER_METRE,
            length: 2.54 * UNITS_PER_METRE,
            height: 0.80 * UNITS_PER_METRE,
            active_rack: true,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChessBoard {
    pub board_id: u32,
    pub square_size: f32,
    pub white_turn: bool,
    pub move_count: u32,
}

impl Default for ChessBoard {
    fn default() -> Self {
        Self {
            board_id: 1,
            square_size: 0.12 * UNITS_PER_METRE,
            white_turn: true,
            move_count: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct BurgerOverview {
    pub center: Vec3,
    pub camera_height: f32,
    pub zoom: f32,
    pub active: bool,
}

impl Default for BurgerOverview {
    fn default() -> Self {
        Self {
            center: Vec3::ZERO,
            camera_height: 18.0 * UNITS_PER_METRE,
            zoom: 1.0,
            active: false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EntityKind {
    Footbag,
    PoolTable,
    ChessBoard,
    BurgerOverview,
    Portal,
    PlayerStart,
    BotStart,
    LightOmni,
    LightSpot,
}

impl EntityKind {
    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "footbag" | "footbag_spawn" | "bag" => Some(Self::Footbag),
            "pool_table" | "pool" => Some(Self::PoolTable),
            "chess" | "chess_board" | "chessboard" => Some(Self::ChessBoard),
            "burger_overview" | "burger" => Some(Self::BurgerOverview),
            "portal" | "trigger_portal" => Some(Self::Portal),
            "player" | "info_player_start" => Some(Self::PlayerStart),
            "bot" | "info_bot_start" => Some(Self::BotStart),
            "light" | "light_omni" => Some(Self::LightOmni),
            "light_spot" | "spotlight" => Some(Self::LightSpot),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Footbag => "footbag",
            Self::PoolTable => "pool_table",
            Self::ChessBoard => "chess",
            Self::BurgerOverview => "burger_overview",
            Self::Portal => "portal",
            Self::PlayerStart => "info_player_start",
            Self::BotStart => "info_bot_start",
            Self::LightOmni => "light_omni",
            Self::LightSpot => "light_spot",
        }
    }

    pub const fn all_spawn_names() -> &'static [&'static str] {
        &[
            "footbag",
            "pool_table",
            "chess",
            "burger_overview",
            "portal",
            "info_player_start",
            "info_bot_start",
            "light_omni",
            "light_spot",
        ]
    }
}

/// Deterministic ECS world wrapper for simulation ticks, network IDs, and GMod-style spawning.
pub struct EcsWorld {
    pub world: hecs::World,
    pub tick: u64,
    next_net_id: u32,
}

impl Default for EcsWorld {
    fn default() -> Self {
        Self::new()
    }
}

impl EcsWorld {
    pub fn new() -> Self {
        Self {
            world: hecs::World::new(),
            tick: 0,
            next_net_id: 1,
        }
    }

    pub fn clear(&mut self) {
        self.world.clear();
        self.tick = 0;
        self.next_net_id = 1;
    }

    pub fn step_tick(&mut self) -> u64 {
        self.tick += 1;
        self.tick
    }

    pub fn alloc_net_id(&mut self) -> u32 {
        let id = self.next_net_id;
        self.next_net_id = self.next_net_id.wrapping_add(1).max(1);
        id
    }

    pub fn spawn_player(
        &mut self,
        peer_id: u32,
        pos: Vec3,
        yaw: f32,
        is_bot: bool,
    ) -> hecs::Entity {
        let net_id = self.alloc_net_id();
        self.world.spawn((
            Transform::from_pos_yaw(pos, yaw),
            Velocity::default(),
            HullCollider {
                mins: PLAYER_HULL_MINS,
                maxs: PLAYER_HULL_MAXS,
                mask: CollisionMask::PLAYER,
                solid: true,
            },
            RenderMeshRef::new("player_capsule"),
            NetReplicated {
                net_id,
                owner_peer_id: Some(peer_id),
                dirty_mask: 0xFF,
            },
            PlayerPawn::new(peer_id, is_bot),
            PlayerMovement(GoldSrcMovementState::new(pos)),
        ))
    }

    pub fn spawn_by_kind(
        &mut self,
        kind: EntityKind,
        pos: Vec3,
        yaw: f32,
    ) -> hecs::Entity {
        match kind {
            EntityKind::Footbag => {
                let net_id = self.alloc_net_id();
                self.world.spawn((
                    Transform::from_pos_yaw(pos, yaw),
                    Velocity::default(),
                    HullCollider {
                        mins: FOOTBAG_HULL_MINS,
                        maxs: FOOTBAG_HULL_MAXS,
                        mask: CollisionMask::BAG,
                        solid: true,
                    },
                    RenderMeshRef::new("footbag").with_emissive([0.35, 0.9, 0.72]),
                    NetReplicated {
                        net_id,
                        owner_peer_id: None,
                        dirty_mask: 0xFF,
                    },
                    FootbagBall::default(),
                ))
            }
            EntityKind::PoolTable => {
                let net_id = self.alloc_net_id();
                let tbl = PoolTable::default();
                let hw = tbl.width * 0.5;
                let hl = tbl.length * 0.5;
                self.world.spawn((
                    Transform::from_pos_yaw(pos, yaw),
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
                ))
            }
            EntityKind::ChessBoard => {
                let net_id = self.alloc_net_id();
                let board = ChessBoard::default();
                let half = board.square_size * 4.0;
                self.world.spawn((
                    Transform::from_pos_yaw(pos, yaw),
                    HullCollider {
                        mins: Vec3::new(-half, -half, 0.0),
                        maxs: Vec3::new(half, half, 4.0),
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
                ))
            }
            EntityKind::BurgerOverview => self.world.spawn((
                Transform::from_pos_yaw(pos, yaw),
                BurgerOverview {
                    center: pos,
                    ..BurgerOverview::default()
                },
            )),
            EntityKind::Portal => self.world.spawn((
                Transform::from_pos_yaw(pos, yaw),
                RenderMeshRef::new("portal_frame").with_emissive([0.4, 0.85, 1.4]),
                TriggerVolume {
                    mins: Vec3::new(-32.0, -32.0, 0.0),
                    maxs: Vec3::new(32.0, 32.0, 96.0),
                    kind: TriggerKind::Portal {
                        label: "PORTAL".to_string(),
                        target_map: "arena_test".to_string(),
                        target_mode: "sandbox".to_string(),
                        target_role: "arena".to_string(),
                        show_label: true,
                    },
                },
            )),
            EntityKind::PlayerStart => self.world.spawn((
                Transform::from_pos_yaw(pos, yaw),
                SpawnPoint {
                    kind: SpawnKind::Player,
                    yaw,
                },
            )),
            EntityKind::BotStart => self.world.spawn((
                Transform::from_pos_yaw(pos, yaw),
                SpawnPoint {
                    kind: SpawnKind::Bot,
                    yaw,
                },
            )),
            EntityKind::LightOmni => self.world.spawn((
                Transform::from_pos(pos),
                LightEmitter {
                    kind: LightKind::Omni,
                    color: [1.0, 0.94, 0.84],
                    energy: 2.0,
                    range: 12.0 * UNITS_PER_METRE,
                    spot_angle_deg: 360.0,
                    shadow_enabled: false,
                },
            )),
            EntityKind::LightSpot => self.world.spawn((
                Transform::from_pos_yaw(pos, yaw),
                LightEmitter {
                    kind: LightKind::Spot,
                    color: [1.0, 0.94, 0.84],
                    energy: 3.0,
                    range: 18.0 * UNITS_PER_METRE,
                    spot_angle_deg: 42.0,
                    shadow_enabled: false,
                },
            )),
        }
    }

    pub fn spawn_by_name(
        &mut self,
        kind_name: &str,
        pos: Vec3,
        yaw: f32,
    ) -> Result<hecs::Entity, String> {
        let kind = EntityKind::from_name(kind_name).ok_or_else(|| {
            format!(
                "unknown entity kind `{kind_name}` (valid: {})",
                EntityKind::all_spawn_names().join(", ")
            )
        })?;
        Ok(self.spawn_by_kind(kind, pos, yaw))
    }
}
