import { resolveRoomId, type RoomId } from "./rooms.ts";

export type RoomPortalId =
  | "hall-to-street"
  | "systems-garden-to-street"
  | "surf-to-street"
  | "street-to-hall"
  | "street-to-systems-garden"
  | "street-to-surf";

export type SpawnPose = {
  x: number;
  y: number;
  z: number;
  yaw: number;
};

export type RoomPortalDefinition = {
  id: RoomPortalId;
  sourceRoom: RoomId;
  targetRoom: RoomId;
  targetSpawn: string;
  label: string;
  position: { x: number; y: number; z: number };
  stand: { x: number; y: number; z: number };
  activationRadius: number;
  thresholdRadius: number;
};

export const PORTALS: readonly RoomPortalDefinition[] = [
  {
    id: "hall-to-street",
    sourceRoom: "hall",
    targetRoom: "street",
    targetSpawn: "hall-door",
    label: "Street",
    position: { x: 0, y: 0, z: 7.0 },
    stand: { x: 0, y: 0, z: 6.1 },
    activationRadius: 3.0,
    thresholdRadius: 0.85,
  },
  {
    id: "systems-garden-to-street",
    sourceRoom: "systems-garden",
    targetRoom: "street",
    targetSpawn: "systems-garden-door",
    label: "Street",
    position: { x: 0, y: 0, z: 8.95 },
    stand: { x: 0, y: 0, z: 7.7 },
    activationRadius: 3.0,
    thresholdRadius: 0.9,
  },
  {
    id: "surf-to-street",
    sourceRoom: "surf",
    targetRoom: "street",
    targetSpawn: "surf-door",
    label: "Street",
    position: { x: 0, y: 4.2, z: 7.95 },
    stand: { x: 0, y: 4.2, z: 6.8 },
    activationRadius: 3.0,
    thresholdRadius: 0.9,
  },
  {
    id: "street-to-hall",
    sourceRoom: "street",
    targetRoom: "hall",
    targetSpawn: "street-door",
    label: "Pool Hall",
    position: { x: -6, y: 0, z: -1.0 },
    stand: { x: -6, y: 0, z: 0.2 },
    activationRadius: 2.8,
    thresholdRadius: 0.85,
  },
  {
    id: "street-to-systems-garden",
    sourceRoom: "street",
    targetRoom: "systems-garden",
    targetSpawn: "street-door",
    label: "Systems Garden",
    position: { x: 6, y: 0, z: -1.0 },
    stand: { x: 6, y: 0, z: 0.2 },
    activationRadius: 2.8,
    thresholdRadius: 0.85,
  },
  {
    id: "street-to-surf",
    sourceRoom: "street",
    targetRoom: "surf",
    targetSpawn: "street-door",
    label: "Surf Arena",
    position: { x: 0, y: 0, z: 12.0 },
    stand: { x: 0, y: 0, z: 10.8 },
    activationRadius: 2.8,
    thresholdRadius: 0.85,
  },
];

const portalsById = new Map<RoomPortalId, RoomPortalDefinition>(
  PORTALS.map((portal) => [portal.id, portal]),
);

export function getRoomPortals(
  roomId: RoomId,
): readonly RoomPortalDefinition[] {
  return PORTALS.filter((portal) => portal.sourceRoom === roomId);
}

export function getPortal(id: string): RoomPortalDefinition | null {
  return portalsById.get(id as RoomPortalId) ?? null;
}

export function isWithinPortalRange(
  pose: { x: number; y: number; z: number },
  portal: RoomPortalDefinition,
  radius = portal.activationRadius,
): boolean {
  const horizontal = Math.hypot(
    pose.x - portal.position.x,
    pose.z - portal.position.z,
  );
  return horizontal <= radius && Math.abs(pose.y - portal.position.y) <= 2.5;
}

export function resolvePortalTransition(options: {
  sourceRoom: RoomId;
  pose: { x: number; y: number; z: number } | undefined;
  portalId?: unknown;
  targetRoom?: unknown;
  identity?: { subject?: string; displayName?: string };
}): {
  type: "room-transition";
  targetRoom: RoomId;
  spawn: string;
  identity?: { subject?: string; displayName?: string };
} | null {
  const { sourceRoom, pose, portalId, targetRoom, identity } = options;
  if (!pose) return null;

  let portal: RoomPortalDefinition | null = null;
  if (portalId !== undefined) {
    if (typeof portalId !== "string") return null;
    const candidate = getPortal(portalId.trim());
    if (!candidate || candidate.sourceRoom !== sourceRoom) return null;
    if (targetRoom !== undefined) {
      const resolvedTarget =
        typeof targetRoom === "string" ? resolveRoomId(targetRoom) : null;
      if (resolvedTarget !== candidate.targetRoom) return null;
    }
    portal = candidate;
  } else if (typeof targetRoom === "string") {
    const resolvedTarget = resolveRoomId(targetRoom);
    if (!resolvedTarget) return null;
    portal =
      PORTALS.find(
        (candidate) =>
          candidate.sourceRoom === sourceRoom &&
          candidate.targetRoom === resolvedTarget,
      ) ?? null;
  }

  if (!portal || !isWithinPortalRange(pose, portal)) return null;

  return {
    type: "room-transition",
    targetRoom: portal.targetRoom,
    spawn: portal.targetSpawn,
    ...(identity ? { identity } : {}),
  };
}

const STREET_SPAWNS = new Map<string, SpawnPose>([
  ["default", { x: 0, y: 0, z: 2.5, yaw: 0 }],
  ["hall-door", { x: -6, y: 0, z: 0.6, yaw: Math.PI }],
  ["systems-garden-door", { x: 6, y: 0, z: 0.6, yaw: Math.PI }],
  ["surf-door", { x: 0, y: 0, z: 10.4, yaw: 0 }],
]);

const HALL_SPAWNS = new Map<string, SpawnPose>([
  ["default", { x: 0, y: 0, z: 4.2, yaw: 0 }],
  ["street-door", { x: 0, y: 0, z: 4.8, yaw: 0 }],
]);

const SYSTEMS_GARDEN_SPAWNS = new Map<string, SpawnPose>([
  ["default", { x: -6, y: 0, z: 0, yaw: -Math.PI / 2 }],
  ["street-door", { x: -6, y: 0, z: 0, yaw: -Math.PI / 2 }],
]);

const SURF_SPAWNS = new Map<string, SpawnPose>([
  ["default", { x: 0, y: 4.2, z: 5.2, yaw: 0 }],
  ["street-door", { x: 0, y: 4.2, z: 5.6, yaw: 0 }],
]);

export function isFiniteSpawnPose(pose: SpawnPose): boolean {
  return (
    Number.isFinite(pose.x) &&
    Number.isFinite(pose.y) &&
    Number.isFinite(pose.z) &&
    Number.isFinite(pose.yaw)
  );
}

export function normalizeSpawnName(
  raw: string | null | undefined,
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return /^[a-z0-9-]{1,48}$/.test(trimmed) ? trimmed : undefined;
}

export function resolveRoomSpawn(
  roomId: RoomId,
  spawnName?: string | null,
  defaults?: {
    defaultPose?: SpawnPose;
    namedSpawns?: Readonly<Record<string, SpawnPose>>;
  },
): SpawnPose {
  const normalized = normalizeSpawnName(spawnName) ?? "default";
  if (
    normalized !== "default" &&
    defaults?.namedSpawns &&
    Object.hasOwn(defaults.namedSpawns, normalized)
  ) {
    const authored = defaults.namedSpawns[normalized];
    if (authored && isFiniteSpawnPose(authored)) return { ...authored };
  }
  if (roomId === "street") {
    return {
      ...(STREET_SPAWNS.get(normalized) ?? STREET_SPAWNS.get("default")!),
    };
  }
  if (roomId === "hall") {
    if (normalized !== "default") {
      const hallSpawn = HALL_SPAWNS.get(normalized);
      if (hallSpawn) return { ...hallSpawn };
    }
    const fallback = defaults?.defaultPose;
    return {
      ...(fallback && isFiniteSpawnPose(fallback)
        ? fallback
        : HALL_SPAWNS.get("default")!),
    };
  }
  if (roomId === "surf") {
    if (normalized !== "default") {
      const surfSpawn = SURF_SPAWNS.get(normalized);
      if (surfSpawn) return { ...surfSpawn };
    }
    const fallback = defaults?.defaultPose;
    return {
      ...(fallback && isFiniteSpawnPose(fallback)
        ? fallback
        : SURF_SPAWNS.get("default")!),
    };
  }
  if (normalized !== "default") {
    const gardenSpawn = SYSTEMS_GARDEN_SPAWNS.get(normalized);
    if (gardenSpawn) return { ...gardenSpawn };
  }
  const fallback = defaults?.defaultPose;
  return {
    ...(fallback && isFiniteSpawnPose(fallback)
      ? fallback
      : SYSTEMS_GARDEN_SPAWNS.get("default")!),
  };
}
