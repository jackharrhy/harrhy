import type { BspCollision } from "./bsp-collision.ts";
import { UNITS_PER_METRE } from "./bsp-collision.ts";
import { SYSTEMS_GARDEN_PROPS } from "./gurgur-props-data.ts";
import { TICK_SECONDS, type Pose } from "./protocol.ts";
import type { RoomId } from "./rooms.ts";

export type WorldPropKind = "crate" | "garden-filter";

export type WorldPropState = {
  id: string;
  kind: WorldPropKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  halfSize: number;
  holderId?: string;
};

type InternalProp = WorldPropState & {
  vx: number;
  vy: number;
  vz: number;
  sleeping: boolean;
};

const GRAVITY = -14.0;
const GRAB_RANGE = 3.2;
const HOLD_DISTANCE = 1.35;
const THROW_SPEED = 7.2;

function initialPropsForRoom(roomId: RoomId): WorldPropState[] {
  if (roomId === "hall") {
    return [
      {
        id: "hall-crate-1",
        kind: "crate",
        x: -5.4,
        y: 0.28,
        z: 4.4,
        yaw: 0.2,
        halfSize: 0.28,
      },
      {
        id: "hall-crate-2",
        kind: "crate",
        x: 5.4,
        y: 0.28,
        z: 4.4,
        yaw: -0.35,
        halfSize: 0.28,
      },
      {
        id: "hall-garden-filter",
        kind: "garden-filter",
        x: -5.4,
        y: 0.24,
        z: -4.8,
        yaw: 0,
        halfSize: 0.22,
      },
    ];
  }
  if (roomId === "systems-garden") {
    return SYSTEMS_GARDEN_PROPS.map((prop) => ({ ...prop }));
  }
  if (roomId === "surf") {
    return [
      {
        id: "surf-crate-1",
        kind: "crate",
        x: -3.4,
        y: 4.48,
        z: 5.2,
        yaw: 0.1,
        halfSize: 0.28,
      },
      {
        id: "surf-garden-filter",
        kind: "garden-filter",
        x: 3.4,
        y: 4.44,
        z: 5.2,
        yaw: 0,
        halfSize: 0.22,
      },
    ];
  }
  return [];
}

export class WorldPropsRuntime {
  private readonly props: InternalProp[];
  private readonly collision: BspCollision;

  constructor(roomId: RoomId, collision: BspCollision) {
    this.collision = collision;
    this.props = initialPropsForRoom(roomId).map((p) => ({
      ...p,
      vx: 0,
      vy: 0,
      vz: 0,
      sleeping: true,
    }));
  }

  snapshot(): WorldPropState[] {
    return this.props.map((p) => ({
      id: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      halfSize: p.halfSize,
      ...(p.holderId ? { holderId: p.holderId } : {}),
    }));
  }

  releasePlayer(playerId: string): boolean {
    let changed = false;
    for (const prop of this.props) {
      if (prop.holderId === playerId) {
        prop.holderId = undefined;
        prop.sleeping = false;
        changed = true;
      }
    }
    return changed;
  }

  grabOrDrop(player: Pose, targetPropId?: string): boolean {
    const held = this.props.find((p) => p.holderId === player.id);
    if (held) {
      held.holderId = undefined;
      held.vx = player.velocityX * 0.4;
      held.vy = 0.6;
      held.vz = player.velocityZ * 0.4;
      held.sleeping = false;
      return true;
    }

    let candidate: InternalProp | undefined;
    if (targetPropId) {
      const exact = this.props.find(
        (p) => p.id === targetPropId && !p.holderId,
      );
      if (
        exact &&
        Math.hypot(exact.x - player.x, exact.z - player.z) <= GRAB_RANGE &&
        Math.abs(exact.y - (player.y + 0.9)) <= 2.6
      ) {
        candidate = exact;
      }
    }
    if (!candidate) {
      let bestDist = GRAB_RANGE;
      for (const prop of this.props) {
        if (prop.holderId) continue;
        const dist = Math.hypot(prop.x - player.x, prop.z - player.z);
        if (dist <= bestDist && Math.abs(prop.y - (player.y + 0.9)) <= 2.6) {
          bestDist = dist;
          candidate = prop;
        }
      }
    }
    if (!candidate) return false;
    candidate.holderId = player.id;
    candidate.vx = 0;
    candidate.vy = 0;
    candidate.vz = 0;
    candidate.sleeping = false;
    return true;
  }

  throwHeld(player: Pose): boolean {
    const held = this.props.find((p) => p.holderId === player.id);
    if (!held) return false;
    held.holderId = undefined;
    const cosPitch = Math.cos(player.pitch);
    const fx = -Math.sin(player.yaw) * cosPitch;
    const fy = Math.sin(player.pitch);
    const fz = -Math.cos(player.yaw) * cosPitch;
    held.vx = player.velocityX * 0.5 + fx * THROW_SPEED;
    held.vy = Math.max(1.8, fy * THROW_SPEED + 2.2);
    held.vz = player.velocityZ * 0.5 + fz * THROW_SPEED;
    held.sleeping = false;
    return true;
  }

  step(players: readonly Pose[], dt = TICK_SECONDS): boolean {
    const byId = new Map(players.map((p) => [p.id, p]));
    let changed = false;

    for (const prop of this.props) {
      if (prop.holderId) {
        const holder = byId.get(prop.holderId);
        if (!holder) {
          prop.holderId = undefined;
          prop.sleeping = false;
          changed = true;
        } else {
          const cosPitch = Math.cos(holder.pitch);
          const targetX =
            holder.x - Math.sin(holder.yaw) * cosPitch * HOLD_DISTANCE;
          const targetY = Math.max(
            holder.y + prop.halfSize,
            holder.y + 1.15 + Math.sin(holder.pitch) * 0.85,
          );
          const targetZ =
            holder.z - Math.cos(holder.yaw) * cosPitch * HOLD_DISTANCE;
          const blend = Math.min(1, dt * 18);
          const nextX = prop.x + (targetX - prop.x) * blend;
          const nextY = prop.y + (targetY - prop.y) * blend;
          const nextZ = prop.z + (targetZ - prop.z) * blend;
          if (
            Math.abs(nextX - prop.x) > 1e-4 ||
            Math.abs(nextY - prop.y) > 1e-4 ||
            Math.abs(nextZ - prop.z) > 1e-4 ||
            Math.abs(holder.yaw - prop.yaw) > 1e-3
          ) {
            prop.x = nextX;
            prop.y = nextY;
            prop.z = nextZ;
            prop.yaw = holder.yaw;
            changed = true;
          }
        }
        continue;
      }

      if (prop.sleeping) continue;

      prop.vy += GRAVITY * dt;
      const startBsp: [number, number, number] = [
        -prop.z * UNITS_PER_METRE,
        -prop.x * UNITS_PER_METRE,
        (prop.y + this.collision.halfHeight - prop.halfSize) * UNITS_PER_METRE,
      ];
      const nextX = prop.x + prop.vx * dt;
      const nextY = prop.y + prop.vy * dt;
      const nextZ = prop.z + prop.vz * dt;
      const endBsp: [number, number, number] = [
        -nextZ * UNITS_PER_METRE,
        -nextX * UNITS_PER_METRE,
        (nextY + this.collision.halfHeight - prop.halfSize) * UNITS_PER_METRE,
      ];
      const trace = this.collision.sweep(startBsp, endBsp);
      const hitX = -trace.endPosition[1] / UNITS_PER_METRE;
      const hitY =
        trace.endPosition[2] / UNITS_PER_METRE -
        this.collision.halfHeight +
        prop.halfSize;
      const hitZ = -trace.endPosition[0] / UNITS_PER_METRE;

      prop.x = hitX;
      prop.y = Math.max(prop.halfSize, hitY);
      prop.z = hitZ;

      if (trace.fraction < 1) {
        if (trace.planeNormal[2] > 0.65) {
          if (Math.abs(prop.vy) > 1.4) prop.vy = -prop.vy * 0.28;
          else prop.vy = 0;
          prop.vx *= Math.max(0, 1 - dt * 8);
          prop.vz *= Math.max(0, 1 - dt * 8);
        } else {
          // Wall bounce
          const nx = -trace.planeNormal[1];
          const nz = -trace.planeNormal[0];
          const dot = prop.vx * nx + prop.vz * nz;
          if (dot < 0) {
            prop.vx -= 1.4 * dot * nx;
            prop.vz -= 1.4 * dot * nz;
          }
        }
      }

      if (
        Math.hypot(prop.vx, prop.vz) < 0.04 &&
        Math.abs(prop.vy) < 0.05 &&
        trace.fraction < 1 &&
        trace.planeNormal[2] > 0.65
      ) {
        prop.vx = 0;
        prop.vy = 0;
        prop.vz = 0;
        prop.sleeping = true;
      }
      changed = true;
    }

    return changed;
  }
}
