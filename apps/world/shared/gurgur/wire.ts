import { PROTOCOL_VERSION } from "./config.ts";
import type {
  BundleInputCommand,
  ManipulationChangedMessage,
  ManipulationDeniedMessage,
  ManipulationDropMessage,
  ManipulationRequestMessage,
  ManipulationStatePacket,
  NetworkObjectState,
  Quat,
  RuntimeId,
  UseRequestMessage,
  Vec3,
} from "./types.ts";
import type { RuntimeEntityRef } from "./world-types.ts";

export type BundleWorldMessage = {
  type: "bundle-world";
  protocolVersion: 7;
  worldEpoch: number;
  playerId: RuntimeId;
  mapRevision: string;
  runtimeEntities: RuntimeEntityRef[];
  states: NetworkObjectState[];
};

export type BundleStatesMessage = {
  type: "bundle-states";
  worldEpoch: number;
  serverTick: number;
  states: NetworkObjectState[];
  acks?: Record<string, number>;
};

export type BundleLifecycleMessage = {
  type: "bundle-lifecycle";
  protocolVersion: 7;
  worldEpoch: number;
  created: RuntimeEntityRef[];
  removed: RuntimeId[];
};

export type BundleServerMessage =
  | BundleWorldMessage
  | BundleStatesMessage
  | BundleLifecycleMessage
  | ManipulationChangedMessage
  | ManipulationDeniedMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRuntimeId(value: unknown): value is RuntimeId {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.index) &&
    Number.isSafeInteger(value.generation) &&
    (value.generation as number) >= 0
  );
}

function isVec3(value: unknown): value is Vec3 {
  return (
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    typeof value.z === "number" &&
    Number.isFinite(value.z)
  );
}

function isQuat(value: unknown): value is Quat {
  if (
    !isRecord(value) ||
    typeof value.x !== "number" ||
    !Number.isFinite(value.x) ||
    typeof value.y !== "number" ||
    !Number.isFinite(value.y) ||
    typeof value.z !== "number" ||
    !Number.isFinite(value.z) ||
    typeof value.w !== "number" ||
    !Number.isFinite(value.w)
  )
    return false;
  return Math.hypot(value.x, value.y, value.z, value.w) > 1e-6;
}

export function validateBundleInput(
  value: unknown,
): BundleInputCommand | null {
  if (!isRecord(value) || value.type !== "input") return null;
  if (
    value.protocolVersion !== PROTOCOL_VERSION ||
    !Number.isSafeInteger(value.worldEpoch) ||
    (value.worldEpoch as number) < 1 ||
    !Number.isSafeInteger(value.sequence) ||
    (value.sequence as number) < 0 ||
    !Number.isSafeInteger(value.clientTick) ||
    (value.clientTick as number) < 0 ||
    typeof value.moveX !== "number" ||
    !Number.isFinite(value.moveX) ||
    Math.abs(value.moveX) > 1 ||
    typeof value.moveZ !== "number" ||
    !Number.isFinite(value.moveZ) ||
    Math.abs(value.moveZ) > 1 ||
    typeof value.lookYaw !== "number" ||
    !Number.isFinite(value.lookYaw) ||
    typeof value.lookPitch !== "number" ||
    !Number.isFinite(value.lookPitch) ||
    Math.abs(value.lookPitch) > Math.PI / 2 ||
    !Number.isSafeInteger(value.buttons) ||
    (value.buttons as number) < 0 ||
    !Number.isSafeInteger(value.jumpCounter) ||
    (value.jumpCounter as number) < 0 ||
    !Number.isSafeInteger(value.interactCounter) ||
    (value.interactCounter as number) < 0 ||
    !Number.isSafeInteger(value.primaryCounter) ||
    (value.primaryCounter as number) < 0
  )
    return null;
  if (
    value.interactTarget !== null &&
    value.interactTarget !== undefined &&
    !isRuntimeId(value.interactTarget)
  )
    return null;
  return {
    type: "input",
    protocolVersion: PROTOCOL_VERSION,
    worldEpoch: value.worldEpoch as number,
    sequence: value.sequence as number,
    clientTick: value.clientTick as number,
    moveX: value.moveX,
    moveZ: value.moveZ,
    lookYaw: value.lookYaw,
    lookPitch: value.lookPitch,
    buttons: value.buttons as number,
    jumpCounter: value.jumpCounter as number,
    interactCounter: value.interactCounter as number,
    interactTarget: value.interactTarget
      ? { ...value.interactTarget }
      : null,
    primaryCounter: value.primaryCounter as number,
  };
}

export function validateUseRequest(value: unknown): UseRequestMessage | null {
  if (!isRecord(value) || value.type !== "use-request") return null;
  if (
    value.protocolVersion !== PROTOCOL_VERSION ||
    !Number.isSafeInteger(value.worldEpoch) ||
    !Number.isSafeInteger(value.requestId) ||
    !isRuntimeId(value.target)
  )
    return null;
  return {
    type: "use-request",
    protocolVersion: PROTOCOL_VERSION,
    worldEpoch: value.worldEpoch as number,
    requestId: value.requestId as number,
    target: { ...value.target },
  };
}

export function validateManipulationRequest(
  value: unknown,
): ManipulationRequestMessage | null {
  if (!isRecord(value) || value.type !== "manipulation-request") return null;
  if (
    value.protocolVersion !== PROTOCOL_VERSION ||
    !Number.isSafeInteger(value.worldEpoch) ||
    !Number.isSafeInteger(value.requestId) ||
    !isRuntimeId(value.target) ||
    !Number.isSafeInteger(value.authorityVersion) ||
    !isVec3(value.localAnchor) ||
    typeof value.holdDistance !== "number" ||
    !Number.isFinite(value.holdDistance)
  )
    return null;
  return {
    type: "manipulation-request",
    protocolVersion: PROTOCOL_VERSION,
    worldEpoch: value.worldEpoch as number,
    requestId: value.requestId as number,
    target: { ...value.target },
    authorityVersion: value.authorityVersion as number,
    localAnchor: { ...value.localAnchor },
    holdDistance: value.holdDistance,
  };
}

export function validateManipulationState(
  value: unknown,
): ManipulationStatePacket | null {
  if (!isRecord(value) || value.type !== "manipulation-state") return null;
  if (
    !Number.isSafeInteger(value.worldEpoch) ||
    !isRuntimeId(value.target) ||
    !Number.isSafeInteger(value.authorityVersion) ||
    !Number.isSafeInteger(value.claimVersion) ||
    !Number.isSafeInteger(value.stateSequence) ||
    (value.stateSequence as number) < 0 ||
    !isVec3(value.targetPosition) ||
    !isQuat(value.targetRotation)
  )
    return null;
  return {
    type: "manipulation-state",
    worldEpoch: value.worldEpoch as number,
    target: { ...value.target },
    authorityVersion: value.authorityVersion as number,
    claimVersion: value.claimVersion as number,
    stateSequence: value.stateSequence as number,
    targetPosition: { ...value.targetPosition },
    targetRotation: { ...value.targetRotation },
  };
}

export function validateManipulationDrop(
  value: unknown,
): ManipulationDropMessage | null {
  if (!isRecord(value) || value.type !== "manipulation-drop") return null;
  if (
    value.protocolVersion !== PROTOCOL_VERSION ||
    !Number.isSafeInteger(value.worldEpoch) ||
    !isRuntimeId(value.target) ||
    !Number.isSafeInteger(value.authorityVersion) ||
    !Number.isSafeInteger(value.claimVersion)
  )
    return null;
  return {
    type: "manipulation-drop",
    protocolVersion: PROTOCOL_VERSION,
    worldEpoch: value.worldEpoch as number,
    target: { ...value.target },
    authorityVersion: value.authorityVersion as number,
    claimVersion: value.claimVersion as number,
  };
}
