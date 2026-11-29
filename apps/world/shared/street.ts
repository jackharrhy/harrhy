import type { RoomPortalId } from "./portals.ts";
import { TICK_SECONDS, type InputCommand } from "./protocol.ts";

export const STREET_REVISION = "street-v1";
const STREET_COLS = 29;
const STREET_ROWS = 19;
const STREET_ORIGIN_X = -14;
const STREET_ORIGIN_Z = -5;
export const STREET_MIN_X = STREET_ORIGIN_X - 0.5;
export const STREET_MAX_X = STREET_ORIGIN_X + STREET_COLS - 0.5;
export const STREET_MIN_Z = STREET_ORIGIN_Z - 0.5;
export const STREET_MAX_Z = STREET_ORIGIN_Z + STREET_ROWS - 0.5;

export const STREET_TILE_PX = 32;
export const STREET_PLAYER_PX = 24;
const STREET_PLAYER_SIZE = STREET_PLAYER_PX / STREET_TILE_PX;
export const STREET_PLAYER_HALF = STREET_PLAYER_SIZE / 2;
const STREET_PLAYER_SPEED = 5.0;
const STREET_CORNER_CORRECTION = 2 / STREET_TILE_PX;
const STREET_CORNER_STEP = 1 / STREET_TILE_PX;

type StreetTileKind =
  | "sky"
  | "facade"
  | "wall"
  | "sidewalk"
  | "road"
  | "crosswalk"
  | "planter"
  | "lamp"
  | "door";

type StreetBuildingId = "hall" | "systems-garden" | "surf";

export type StreetTile = {
  col: number;
  row: number;
  x: number;
  z: number;
  kind: StreetTileKind;
  solid: boolean;
  building?: StreetBuildingId;
  portalId?: RoomPortalId;
};

export type StreetBuilding = {
  id: StreetBuildingId;
  name: string;
  portalId: RoomPortalId;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  doorX: number;
  doorZ: number;
  roofColor: string;
  trimColor: string;
};

export const STREET_BUILDINGS: readonly StreetBuilding[] = [
  {
    id: "hall",
    name: "Pool Hall",
    portalId: "street-to-hall",
    minX: -10.5,
    maxX: -1.5,
    minZ: -4.5,
    maxZ: -0.5,
    doorX: -6,
    doorZ: -1,
    roofColor: "#5e2a1f",
    trimColor: "#d99b43",
  },
  {
    id: "systems-garden",
    name: "Systems Garden",
    portalId: "street-to-systems-garden",
    minX: 1.5,
    maxX: 10.5,
    minZ: -4.5,
    maxZ: -0.5,
    doorX: 6,
    doorZ: -1,
    roofColor: "#24473a",
    trimColor: "#78c49e",
  },
  {
    id: "surf",
    name: "Surf Arena",
    portalId: "street-to-surf",
    minX: -3.5,
    maxX: 3.5,
    minZ: 11.5,
    maxZ: 13.5,
    doorX: 0,
    doorZ: 12,
    roofColor: "#233c54",
    trimColor: "#78b6e6",
  },
];

function classifyTile(
  col: number,
  row: number,
): Omit<StreetTile, "col" | "row" | "x" | "z"> {
  const x = STREET_ORIGIN_X + col;

  if (
    row === 0 ||
    row === STREET_ROWS - 1 ||
    col === 0 ||
    col === STREET_COLS - 1
  ) {
    return { kind: "wall", solid: true };
  }

  // North facade row & doors
  if (row >= 1 && row <= 4) {
    if (x >= -10 && x <= -2) {
      if (row === 4 && x === -6) {
        return {
          kind: "door",
          solid: false,
          building: "hall",
          portalId: "street-to-hall",
        };
      }
      return {
        kind: row === 4 ? "wall" : "facade",
        solid: true,
        building: "hall",
      };
    }
    if (x >= 2 && x <= 10) {
      if (row === 4 && x === 6) {
        return {
          kind: "door",
          solid: false,
          building: "systems-garden",
          portalId: "street-to-systems-garden",
        };
      }
      return {
        kind: row === 4 ? "wall" : "facade",
        solid: true,
        building: "systems-garden",
      };
    }
    if (row <= 3) {
      return { kind: "sky", solid: true };
    }
    if (x === -12 || x === 0 || x === 12) {
      return { kind: "lamp", solid: true };
    }
    return { kind: "planter", solid: true };
  }

  // North sidewalk (z = 0..2)
  if (row >= 5 && row <= 7) {
    if (row === 6 && (x === -11 || x === 11)) {
      return { kind: "planter", solid: true };
    }
    return { kind: "sidewalk", solid: false };
  }

  // Road + central crosswalk (z = 3..7)
  if (row >= 8 && row <= 12) {
    if (x >= -1 && x <= 1) {
      return { kind: "crosswalk", solid: false };
    }
    return { kind: "road", solid: false };
  }

  // South sidewalk & Surf Arena entrance across the crosswalk (row = 17, z = 12)
  if (row === 14 && (x === -5 || x === -4 || x === 4 || x === 5)) {
    return { kind: "planter", solid: true };
  }
  if (row === 15 && (x === -11 || x === 11)) {
    return { kind: "lamp", solid: true };
  }
  if (row === STREET_ROWS - 2) {
    if (x >= -3 && x <= 3) {
      if (x === 0) {
        return {
          kind: "door",
          solid: false,
          building: "surf",
          portalId: "street-to-surf",
        };
      }
      return { kind: "wall", solid: true, building: "surf" };
    }
    return { kind: "planter", solid: true };
  }
  return { kind: "sidewalk", solid: false };
}

export const STREET_TILES: readonly StreetTile[] = (() => {
  const tiles: StreetTile[] = [];
  for (let row = 0; row < STREET_ROWS; row += 1) {
    for (let col = 0; col < STREET_COLS; col += 1) {
      const x = STREET_ORIGIN_X + col;
      const z = STREET_ORIGIN_Z + row;
      tiles.push({
        col,
        row,
        x,
        z,
        ...classifyTile(col, row),
      });
    }
  }
  return tiles;
})();

const SOLID_TILES = STREET_TILES.filter((tile) => tile.solid);

export function streetTileAt(col: number, row: number): StreetTile | null {
  if (col < 0 || col >= STREET_COLS || row < 0 || row >= STREET_ROWS) {
    return null;
  }
  return STREET_TILES[row * STREET_COLS + col] ?? null;
}

export function worldToStreetCell(
  x: number,
  z: number,
): { col: number; row: number } {
  return {
    col: Math.max(
      0,
      Math.min(STREET_COLS - 1, Math.round(x - STREET_ORIGIN_X)),
    ),
    row: Math.max(
      0,
      Math.min(STREET_ROWS - 1, Math.round(z - STREET_ORIGIN_Z)),
    ),
  };
}

export function isStreetPositionClear(x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    return false;
  }
  if (
    x - STREET_PLAYER_HALF < STREET_MIN_X ||
    x + STREET_PLAYER_HALF > STREET_MAX_X ||
    z - STREET_PLAYER_HALF < STREET_MIN_Z ||
    z + STREET_PLAYER_HALF > STREET_MAX_Z
  ) {
    return false;
  }
  for (const tile of SOLID_TILES) {
    const overlapX = STREET_PLAYER_HALF + 0.5 - Math.abs(x - tile.x);
    const overlapZ = STREET_PLAYER_HALF + 0.5 - Math.abs(z - tile.z);
    if (overlapX > 0 && overlapZ > 0) return false;
  }
  return true;
}

function resolveStreetMotionAxes(
  x: number,
  z: number,
  vx: number,
  vz: number,
  dt: number,
): { x: number; z: number } {
  let newX = x + vx * dt;
  let newZ = z;

  if (vx !== 0 && !isStreetPositionClear(newX, newZ)) {
    for (
      let nudge = STREET_CORNER_STEP;
      nudge <= STREET_CORNER_CORRECTION + 1e-6;
      nudge += STREET_CORNER_STEP
    ) {
      if (isStreetPositionClear(newX, newZ - nudge)) {
        newZ -= nudge;
        break;
      }
      if (isStreetPositionClear(newX, newZ + nudge)) {
        newZ += nudge;
        break;
      }
    }
  }

  for (const tile of SOLID_TILES) {
    const overlapX = STREET_PLAYER_HALF + 0.5 - Math.abs(newX - tile.x);
    const overlapZ = STREET_PLAYER_HALF + 0.5 - Math.abs(newZ - tile.z);
    if (overlapX > 0 && overlapZ > 0) {
      if (newX < tile.x) newX -= overlapX;
      else newX += overlapX;
    }
  }

  newZ += vz * dt;

  if (vz !== 0 && !isStreetPositionClear(newX, newZ)) {
    for (
      let nudge = STREET_CORNER_STEP;
      nudge <= STREET_CORNER_CORRECTION + 1e-6;
      nudge += STREET_CORNER_STEP
    ) {
      if (isStreetPositionClear(newX - nudge, newZ)) {
        newX -= nudge;
        break;
      }
      if (isStreetPositionClear(newX + nudge, newZ)) {
        newX += nudge;
        break;
      }
    }
  }

  for (const tile of SOLID_TILES) {
    const overlapX = STREET_PLAYER_HALF + 0.5 - Math.abs(newX - tile.x);
    const overlapZ = STREET_PLAYER_HALF + 0.5 - Math.abs(newZ - tile.z);
    if (overlapX > 0 && overlapZ > 0) {
      if (newZ < tile.z) newZ -= overlapZ;
      else newZ += overlapZ;
    }
  }

  return {
    x: Math.max(
      STREET_MIN_X + STREET_PLAYER_HALF,
      Math.min(STREET_MAX_X - STREET_PLAYER_HALF, newX),
    ),
    z: Math.max(
      STREET_MIN_Z + STREET_PLAYER_HALF,
      Math.min(STREET_MAX_Z - STREET_PLAYER_HALF, newZ),
    ),
  };
}

function streetInputVelocity(
  cmd?: Pick<InputCommand, "forward" | "strafe" | "yaw">,
): { vx: number; vz: number } {
  if (!cmd) return { vx: 0, vz: 0 };
  const length = Math.hypot(cmd.forward, cmd.strafe);
  if (length <= 1e-6) return { vx: 0, vz: 0 };
  const scale = length > 1 ? 1 / length : 1;
  const forward = cmd.forward * scale;
  const strafe = cmd.strafe * scale;
  const sin = Math.sin(cmd.yaw);
  const cos = Math.cos(cmd.yaw);
  return {
    vx: (-forward * sin + strafe * cos) * STREET_PLAYER_SPEED,
    vz: (-forward * cos - strafe * sin) * STREET_PLAYER_SPEED,
  };
}

const MAX_STREET_SUBSTEP_DT = 1 / 30;
const MAX_STREET_DT = 1;

export function moveStreetAndSlide(
  pos: { x: number; z: number },
  input: Pick<InputCommand, "forward" | "strafe" | "yaw"> | undefined,
  dt = TICK_SECONDS,
): { x: number; z: number; vx: number; vz: number } {
  if (!Number.isFinite(dt) || dt <= 0) {
    return { x: pos.x, z: pos.z, vx: 0, vz: 0 };
  }
  const effectiveDt = Math.min(dt, MAX_STREET_DT);
  const { vx, vz } = streetInputVelocity(input);
  const steps = Math.max(1, Math.ceil(effectiveDt / MAX_STREET_SUBSTEP_DT));
  const stepDt = effectiveDt / steps;
  let x = pos.x;
  let z = pos.z;
  for (let i = 0; i < steps; i += 1) {
    const next = resolveStreetMotionAxes(x, z, vx, vz, stepDt);
    x = next.x;
    z = next.z;
  }
  return {
    x,
    z,
    vx: (x - pos.x) / effectiveDt,
    vz: (z - pos.z) / effectiveDt,
  };
}

export type StreetNavPoint = { x: number; z: number };

function cellKey(col: number, row: number): string {
  return `${col}:${row}`;
}

export function findStreetPath(
  from: StreetNavPoint,
  to: StreetNavPoint,
): StreetNavPoint[] | null {
  if (
    !Number.isFinite(from.x) ||
    !Number.isFinite(from.z) ||
    !Number.isFinite(to.x) ||
    !Number.isFinite(to.z)
  ) {
    return null;
  }

  const startCell = worldToStreetCell(from.x, from.z);
  const targetCell = worldToStreetCell(to.x, to.z);
  const startTile = streetTileAt(startCell.col, startCell.row);
  let goalTile = streetTileAt(targetCell.col, targetCell.row);
  if (!startTile || startTile.solid) return null;
  if (!goalTile || goalTile.solid) {
    // Allow clicking near a facade/border to walk to the closest adjacent walkable tile.
    let nearest: StreetTile | null = null;
    let bestDist = Infinity;
    for (const candidate of STREET_TILES) {
      if (candidate.solid) continue;
      const d = Math.hypot(candidate.x - to.x, candidate.z - to.z);
      if (d <= 1.6 && d < bestDist) {
        bestDist = d;
        nearest = candidate;
      }
    }
    if (!nearest) return null;
    goalTile = nearest;
  }

  if (startTile.col === goalTile.col && startTile.row === goalTile.row) {
    const clampedGoal = {
      x: Math.max(goalTile.x - 0.12, Math.min(goalTile.x + 0.12, to.x)),
      z: Math.max(goalTile.z - 0.12, Math.min(goalTile.z + 0.12, to.z)),
    };
    return isStreetPositionClear(clampedGoal.x, clampedGoal.z)
      ? [clampedGoal]
      : [{ x: goalTile.x, z: goalTile.z }];
  }

  type Node = {
    col: number;
    row: number;
    g: number;
    f: number;
    parent?: Node;
  };
  const open: Node[] = [
    {
      col: startTile.col,
      row: startTile.row,
      g: 0,
      f: Math.hypot(goalTile.col - startTile.col, goalTile.row - startTile.row),
    },
  ];
  const bestG = new Map<string, number>([
    [cellKey(startTile.col, startTile.row), 0],
  ]);
  const closed = new Set<string>();

  while (open.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i += 1) {
      if (open[i]!.f < open[bestIdx]!.f) bestIdx = i;
    }
    const current = open[bestIdx]!;
    open[bestIdx] = open[open.length - 1]!;
    open.pop();

    const currentKey = cellKey(current.col, current.row);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);

    if (current.col === goalTile.col && current.row === goalTile.row) {
      const route: StreetNavPoint[] = [];
      let cursor: Node | undefined = current;
      while (cursor && cursor.parent) {
        const tile = streetTileAt(cursor.col, cursor.row)!;
        route.push({ x: tile.x, z: tile.z });
        cursor = cursor.parent;
      }
      route.reverse();
      if (
        route.length > 0 &&
        !streetTileAt(targetCell.col, targetCell.row)?.solid &&
        isStreetPositionClear(to.x, to.z)
      ) {
        route[route.length - 1] = { x: to.x, z: to.z };
      }
      return route;
    }

    for (let dc = -1; dc <= 1; dc += 1) {
      for (let dr = -1; dr <= 1; dr += 1) {
        if (dc === 0 && dr === 0) continue;
        const nc = current.col + dc;
        const nr = current.row + dr;
        const nextTile = streetTileAt(nc, nr);
        if (!nextTile || nextTile.solid) continue;
        // Prevent diagonal corner cutting across solid tiles.
        if (dc !== 0 && dr !== 0) {
          const adjA = streetTileAt(current.col + dc, current.row);
          const adjB = streetTileAt(current.col, current.row + dr);
          if (!adjA || adjA.solid || !adjB || adjB.solid) continue;
        }
        const nextKey = cellKey(nc, nr);
        if (closed.has(nextKey)) continue;
        const stepCost = dc !== 0 && dr !== 0 ? Math.SQRT2 : 1;
        const g = current.g + stepCost;
        const prevG = bestG.get(nextKey);
        if (prevG !== undefined && g >= prevG) continue;
        bestG.set(nextKey, g);
        const h = Math.hypot(goalTile.col - nc, goalTile.row - nr);
        open.push({ col: nc, row: nr, g, f: g + h, parent: current });
      }
    }
  }

  return null;
}
