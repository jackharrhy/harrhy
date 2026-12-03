//! World portals, room default spawns, and `.map` `trigger_portal` resolution
//! matching `apps/world/shared/portals.ts`.

use crate::Vec3;
use crate::ecs::{TriggerKind, TriggerVolume};
use serde::{Deserialize, Serialize};
use std::f32::consts::{FRAC_PI_2, PI};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RoomId {
    Street,
    Hall,
    SystemsGarden,
    Surf,
}

impl RoomId {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "street" | "burger" => Some(Self::Street),
            "hall" | "pool" | "pool-hall" => Some(Self::Hall),
            "systems-garden" | "systems_garden" | "garden" => Some(Self::SystemsGarden),
            "surf" | "surf-arena" => Some(Self::Surf),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Street => "street",
            Self::Hall => "hall",
            Self::SystemsGarden => "systems-garden",
            Self::Surf => "surf",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PortalId {
    HallToStreet,
    SystemsGardenToStreet,
    SurfToStreet,
    StreetToHall,
    StreetToSystemsGarden,
    StreetToSurf,
}

impl PortalId {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "hall-to-street" => Some(Self::HallToStreet),
            "systems-garden-to-street" => Some(Self::SystemsGardenToStreet),
            "surf-to-street" => Some(Self::SurfToStreet),
            "street-to-hall" => Some(Self::StreetToHall),
            "street-to-systems-garden" => Some(Self::StreetToSystemsGarden),
            "street-to-surf" => Some(Self::StreetToSurf),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct SpawnPose {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub yaw: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PortalDef {
    pub id: PortalId,
    pub source_room: RoomId,
    pub target_room: RoomId,
    pub target_spawn: &'static str,
    pub label: &'static str,
    /// Position in `apps/world` Three.js metres `(x, y_up, z)`.
    pub position: [f32; 3],
    pub stand: [f32; 3],
    pub activation_radius: f32,
    pub threshold_radius: f32,
}

pub const PORTALS: [PortalDef; 6] = [
    PortalDef {
        id: PortalId::HallToStreet,
        source_room: RoomId::Hall,
        target_room: RoomId::Street,
        target_spawn: "hall-door",
        label: "Street",
        position: [0.0, 0.0, 7.0],
        stand: [0.0, 0.0, 6.1],
        activation_radius: 3.0,
        threshold_radius: 0.85,
    },
    PortalDef {
        id: PortalId::SystemsGardenToStreet,
        source_room: RoomId::SystemsGarden,
        target_room: RoomId::Street,
        target_spawn: "systems-garden-door",
        label: "Street",
        position: [0.0, 0.0, 8.95],
        stand: [0.0, 0.0, 7.7],
        activation_radius: 3.0,
        threshold_radius: 0.9,
    },
    PortalDef {
        id: PortalId::SurfToStreet,
        source_room: RoomId::Surf,
        target_room: RoomId::Street,
        target_spawn: "surf-door",
        label: "Street",
        position: [0.0, 4.2, 7.95],
        stand: [0.0, 4.2, 6.8],
        activation_radius: 3.0,
        threshold_radius: 0.9,
    },
    PortalDef {
        id: PortalId::StreetToHall,
        source_room: RoomId::Street,
        target_room: RoomId::Hall,
        target_spawn: "street-door",
        label: "Pool Hall",
        position: [-6.0, 0.0, -1.0],
        stand: [-6.0, 0.0, 0.2],
        activation_radius: 2.8,
        threshold_radius: 0.85,
    },
    PortalDef {
        id: PortalId::StreetToSystemsGarden,
        source_room: RoomId::Street,
        target_room: RoomId::SystemsGarden,
        target_spawn: "street-door",
        label: "Systems Garden",
        position: [6.0, 0.0, -1.0],
        stand: [6.0, 0.0, 0.2],
        activation_radius: 2.8,
        threshold_radius: 0.85,
    },
    PortalDef {
        id: PortalId::StreetToSurf,
        source_room: RoomId::Street,
        target_room: RoomId::Surf,
        target_spawn: "street-door",
        label: "Surf Arena",
        position: [0.0, 0.0, 12.0],
        stand: [0.0, 0.0, 10.8],
        activation_radius: 2.8,
        threshold_radius: 0.85,
    },
];

pub fn get_room_portals(room: RoomId) -> Vec<&'static PortalDef> {
    PORTALS.iter().filter(|p| p.source_room == room).collect()
}

pub fn get_portal(id: PortalId) -> &'static PortalDef {
    PORTALS.iter().find(|p| p.id == id).expect("all PortalId variants exist")
}

pub fn is_within_portal_range(pose: [f32; 3], portal: &PortalDef, radius: f32) -> bool {
    let horiz = (pose[0] - portal.position[0]).hypot(pose[2] - portal.position[2]);
    horiz <= radius && (pose[1] - portal.position[1]).abs() <= 2.5
}

#[derive(Clone, Debug, PartialEq)]
pub struct PortalTransition {
    pub portal_id: PortalId,
    pub target_room: RoomId,
    pub spawn_name: &'static str,
    pub spawn_pose: SpawnPose,
}

pub fn resolve_portal_transition(
    source_room: RoomId,
    pose: [f32; 3],
    portal_id: Option<PortalId>,
    target_room: Option<RoomId>,
) -> Option<PortalTransition> {
    let portal = if let Some(pid) = portal_id {
        let cand = get_portal(pid);
        if cand.source_room != source_room {
            return None;
        }
        if let Some(tr) = target_room
            && tr != cand.target_room
        {
            return None;
        }
        cand
    } else {
        let tr = target_room?;
        PORTALS
            .iter()
            .find(|p| p.source_room == source_room && p.target_room == tr)?
    };

    if !is_within_portal_range(pose, portal, portal.activation_radius) {
        return None;
    }

    Some(PortalTransition {
        portal_id: portal.id,
        target_room: portal.target_room,
        spawn_name: portal.target_spawn,
        spawn_pose: resolve_room_spawn(portal.target_room, Some(portal.target_spawn)),
    })
}

pub fn resolve_room_spawn(room: RoomId, spawn_name: Option<&str>) -> SpawnPose {
    let name = spawn_name.unwrap_or("default").trim();
    match room {
        RoomId::Street => match name {
            "hall-door" => SpawnPose {
                x: -6.0,
                y: 0.0,
                z: 0.6,
                yaw: PI,
            },
            "systems-garden-door" => SpawnPose {
                x: 6.0,
                y: 0.0,
                z: 0.6,
                yaw: PI,
            },
            "surf-door" => SpawnPose {
                x: 0.0,
                y: 0.0,
                z: 10.4,
                yaw: 0.0,
            },
            _ => SpawnPose {
                x: 0.0,
                y: 0.0,
                z: 2.5,
                yaw: 0.0,
            },
        },
        RoomId::Hall => match name {
            "street-door" => SpawnPose {
                x: 0.0,
                y: 0.0,
                z: 4.8,
                yaw: 0.0,
            },
            _ => SpawnPose {
                x: 0.0,
                y: 0.0,
                z: 4.2,
                yaw: 0.0,
            },
        },
        RoomId::SystemsGarden => SpawnPose {
            x: -6.0,
            y: 0.0,
            z: 0.0,
            yaw: -FRAC_PI_2,
        },
        RoomId::Surf => match name {
            "street-door" => SpawnPose {
                x: 0.0,
                y: 4.2,
                z: 5.6,
                yaw: 0.0,
            },
            _ => SpawnPose {
                x: 0.0,
                y: 4.2,
                z: 5.2,
                yaw: 0.0,
            },
        },
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MapPortalTarget {
    pub label: String,
    pub target_map: String,
    pub target_mode: String,
    pub target_role: String,
}

/// Resolves the first `.map` `TriggerKind::Portal` overlapping a player hull.
pub fn resolve_map_trigger_portal<'a>(
    triggers: impl IntoIterator<Item = (Vec3, &'a TriggerVolume)>,
    hull_pos: Vec3,
    mins: Vec3,
    maxs: Vec3,
) -> Option<MapPortalTarget> {
    for (origin, vol) in triggers {
        if let TriggerKind::Portal {
            label,
            target_map,
            target_mode,
            target_role,
            ..
        } = &vol.kind
            && vol.overlaps_hull(origin, hull_pos, mins, maxs)
        {
            return Some(MapPortalTarget {
                label: label.clone(),
                target_map: target_map.clone(),
                target_mode: target_mode.clone(),
                target_role: target_role.clone(),
            });
        }
    }
    None
}
