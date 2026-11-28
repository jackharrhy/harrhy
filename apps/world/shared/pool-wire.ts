import type { BallStage, PoolSound } from "@harrhy/pool";

import type { TablePlacement } from "./table-placement.ts";
export type PoolTable = TablePlacement & { houseBot?: boolean };
export type PoolBall = {
  id: number;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  stage?: BallStage;
  /** Table-local orientation in x, y, z, w order. */
  q: [number, number, number, number];
};
export type PoolState = {
  type: "pool";
  /** Worker monotonic clock, in milliseconds. */
  sampledAt: number;
  /** Completed physics steps since strike; present while rolling. */
  shotTick?: number;
  table: PoolTable;
  balls: PoolBall[];
  /** One-shot physics events since the last broadcast, in table-local metres. */
  sounds?: PoolSound[];
  groups: ["solid" | "stripe" | null, "solid" | "stripe" | null];
  remaining: { solid: number; stripe: number };
  cue?: {
    id: string;
    yaw: number;
    power: number;
    placement?: { x: number; z: number } | null;
    at?: number;
  };
  strike?: { id: string; yaw: number; power: number; turnToken: number };
  rematchReady?: string[];
  seats: string[];
  turn: string | null;
  turnToken: number;
  phase: "waiting" | "aiming" | "rolling" | "ball-in-hand" | "finished";
  winner: string | null;
  message?: string;
  bot?: { id: string; x: number; y: number; z: number; yaw: number };
};
export type PoolCommand =
  | { type: "pool-rematch"; tableId: string; turnToken: number }
  | {
      type: "pool-cue";
      tableId: string;
      turnToken: number;
      yaw: number;
      power: number;
      placement?: { x: number; z: number } | null;
    }
  | { type: "pool-join"; tableId: string; withBot?: boolean }
  | { type: "pool-bot"; tableId: string; enabled: boolean }
  | { type: "pool-leave"; tableId: string }
  | {
      type: "pool-place";
      tableId: string;
      turnToken: number;
      x: number;
      z: number;
    }
  | {
      type: "pool-shot";
      tableId: string;
      turnToken: number;
      yaw: number;
      power: number;
    };

export function parsePoolCommand(raw: string): PoolCommand | null {
  try {
    return validatePoolCommand(JSON.parse(raw));
  } catch {
    return null;
  }
}
export function validatePoolCommand(value: unknown): PoolCommand | null {
  if (!value || typeof value !== "object") return null;
  const {
    type,
    tableId,
    x,
    z,
    yaw,
    power,
    turnToken,
    withBot,
    enabled,
    placement,
  } = value as Record<string, unknown>;
  if (typeof tableId !== "string" || !/^[a-z0-9-]{1,48}$/.test(tableId))
    return null;
  if (type === "pool-leave") return { type, tableId };
  if (
    type === "pool-join" &&
    (withBot === undefined || typeof withBot === "boolean")
  )
    return { type, tableId, withBot };
  if (type === "pool-bot" && typeof enabled === "boolean")
    return { type, tableId, enabled };
  if (
    typeof turnToken !== "number" ||
    !Number.isSafeInteger(turnToken) ||
    turnToken < 0
  )
    return null;
  if (type === "pool-rematch") return { type, tableId, turnToken };
  if (
    type === "pool-place" &&
    typeof x === "number" &&
    Math.abs(x) <= 4 &&
    typeof z === "number" &&
    Math.abs(z) <= 4
  )
    return { type, tableId, turnToken, x, z };
  if (
    (type === "pool-shot" || type === "pool-cue") &&
    typeof yaw === "number" &&
    Math.abs(yaw) <= 2 * Math.PI &&
    typeof power === "number" &&
    (power > 0 || (type === "pool-cue" && power === 0)) &&
    power <= 1
  ) {
    if (type === "pool-shot") return { type, tableId, turnToken, yaw, power };
    if (placement === undefined)
      return { type, tableId, turnToken, yaw, power };
    if (placement === null)
      return { type, tableId, turnToken, yaw, power, placement: null };
    if (typeof placement !== "object" || Array.isArray(placement)) return null;
    const { x: px, z: pz } = placement as Record<string, unknown>;
    if (
      typeof px !== "number" ||
      !Number.isFinite(px) ||
      Math.abs(px) > 4 ||
      typeof pz !== "number" ||
      !Number.isFinite(pz) ||
      Math.abs(pz) > 4
    )
      return null;
    return {
      type,
      tableId,
      turnToken,
      yaw,
      power,
      placement: { x: px, z: pz },
    };
  }
  return null;
}
