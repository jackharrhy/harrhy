import { normalizeSpawnName } from "./portals.ts";
import type { ChessState } from "./chess-wire.ts";
import type { BundleServerMessage } from "./gurgur/wire.ts";
import type { PoolState } from "./pool-wire.ts";
import type { WorldPropState } from "./props.ts";
import type { RoomId, RoomKind } from "./rooms.ts";
import type { HallSurfaceId } from "./surfaces.ts";

export type SharedSurfaceState = Record<HallSurfaceId, number>;

export const TICK_HZ = 60;
export const TICK_SECONDS = 1 / TICK_HZ;
export const TICK_MS = TICK_SECONDS * 1000;

export type PlayerIdentity = {
  resumeToken: string;
  subject?: string;
  displayName?: string;
};

export type HelloIdentity = PlayerIdentity & {
  spawn?: string;
};

type RoomSummary = {
  id: RoomId;
  title: string;
  kind: RoomKind;
  route: string;
  ready: boolean;
};

export type MapReady = {
  status: "ready" | "stub";
  room: RoomId;
  map: "bsp" | "world-bundle" | "street" | "stub";
  mapPath: string | null;
  revision: string | null;
  rooms?: RoomSummary[];
};

export type InputCommand = {
  seq: number;
  forward: number;
  strafe: number;
  jump: boolean;
  yaw: number;
  pitch: number;
};

/** World coordinates in metres (y at the feet), angles in radians. Yaw zero faces -Z. */
export type Pose = {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  ack: number;
  velocityX: number;
  velocityZ: number;
  verticalVelocity: number;
  grounded: boolean;
  jumpHeld: boolean;
  stepCooldown: number;
};

export type Snapshot = { tick: number; players: Pose[] };

export type ServerMessage =
  | {
      type: "pool-shot-ack";
      tableId: string;
      turnToken: number;
      accepted: boolean;
    }
  | ChessState
  | PoolState
  | BundleServerMessage
  | {
      type: "welcome";
      id: string;
      room: RoomId;
      revision: string;
      subject?: string;
      displayName?: string;
    }
  | { type: "joined"; id: string; subject?: string; displayName?: string }
  | { type: "left"; id: string }
  | {
      type: "roster";
      ids: string[];
      players?: Array<{ id: string; subject?: string; displayName?: string }>;
    }
  | { type: "respawn"; pose: Pose }
  | {
      type: "room-transition";
      targetRoom: RoomId;
      spawn?: string;
      identity?: { subject?: string; displayName?: string };
    }
  | { type: "surface-state"; state: SharedSurfaceState }
  | { type: "props"; props: WorldPropState[] }
  | ({ type: "motion" } & Snapshot);

export function parseInput(raw: string): InputCommand | null {
  try {
    return validateInput(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function validateInput(value: unknown): InputCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { seq, forward, strafe, jump, yaw, pitch } = value as Record<
    string,
    unknown
  >;
  if (
    typeof seq !== "number" ||
    !Number.isSafeInteger(seq) ||
    seq < 1 ||
    typeof forward !== "number" ||
    !Number.isFinite(forward) ||
    Math.abs(forward) > 1 ||
    typeof strafe !== "number" ||
    !Number.isFinite(strafe) ||
    Math.abs(strafe) > 1 ||
    typeof jump !== "boolean" ||
    typeof yaw !== "number" ||
    !Number.isFinite(yaw) ||
    typeof pitch !== "number" ||
    !Number.isFinite(pitch) ||
    Math.abs(pitch) > Math.PI / 2
  )
    return null;

  const turn = Math.PI * 2;
  let wrappedYaw = yaw % turn;
  if (wrappedYaw > Math.PI) wrappedYaw -= turn;
  if (wrappedYaw < -Math.PI) wrappedYaw += turn;
  return { seq, forward, strafe, jump, yaw: wrappedYaw, pitch };
}

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function parseHello(raw: string): HelloIdentity | null {
  try {
    const hello = JSON.parse(raw) as Record<string, unknown> | null;
    if (
      !hello ||
      typeof hello !== "object" ||
      hello.type !== "hello" ||
      typeof hello.resumeToken !== "string" ||
      !UUID_V4.test(hello.resumeToken)
    )
      return null;
    const subject =
      typeof hello.subject === "string" &&
      hello.subject.trim().length > 0 &&
      hello.subject.length <= 128
        ? hello.subject.trim()
        : undefined;
    const displayName =
      typeof hello.displayName === "string" &&
      hello.displayName.trim().length > 0 &&
      hello.displayName.length <= 64
        ? hello.displayName.trim()
        : undefined;
    const spawn =
      typeof hello.spawn === "string"
        ? normalizeSpawnName(hello.spawn)
        : undefined;
    return {
      resumeToken: hello.resumeToken,
      ...(subject ? { subject } : {}),
      ...(displayName ? { displayName } : {}),
      ...(spawn ? { spawn } : {}),
    };
  } catch {
    return null;
  }
}

export function parseResumeToken(raw: string) {
  return parseHello(raw)?.resumeToken ?? null;
}
