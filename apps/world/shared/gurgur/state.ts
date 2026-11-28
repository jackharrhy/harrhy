import type { Vec3 } from "./types.ts";

type PersistedLinearMover = {
  kind: "linear-mover";
  authoredId: string;
  progress: number;
  direction: -1 | 0 | 1;
  resumeAtTick: number;
};

type PersistedTrigger = {
  kind: "trigger";
  authoredId: string;
  readyAtTick: number;
  consumed: boolean;
};

type PersistedRelay = {
  kind: "relay";
  authoredId: string;
  fired: boolean;
};

type PersistedButton = {
  kind: "button";
  authoredId: string;
  readyAtTick: number;
};

type PersistedPhysicsControl = {
  kind: "physics-control";
  authoredId: string;
  enabled: boolean;
  reversed: boolean;
};

export type PersistedPlayerState = {
  persistentId: string;
  position: Vec3;
  yaw: number;
  verticalVelocity: number;
  grounded: boolean;
  lastJumpCounter: number;
  stepCooldown: number;
  crouched: boolean;
  grabbedAuthoredId: string | null;
  grabDistance: number;
};

export type PersistedGameState = {
  entities: Array<
    | PersistedLinearMover
    | PersistedTrigger
    | PersistedRelay
    | PersistedButton
    | PersistedPhysicsControl
  >;
  delayedSignals: Array<{ target: string; dueTick: number }>;
};
