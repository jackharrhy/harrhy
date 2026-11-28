export type Vec3 = { x: number; y: number; z: number };
export type Quat = { x: number; y: number; z: number; w: number };

export type RuntimeId = {
  index: number;
  generation: number;
};

export type BodySnapshot = {
  id: RuntimeId;
  position: Vec3;
  rotation: Quat;
  linearVelocity?: Vec3;
  angularVelocity?: Vec3;
  flags?: number;
};

export type ConstraintId = { index: number; generation: number };
export type BodyKind = "static" | "kinematic" | "dynamic";

export type JointFrame = {
  position: Vec3;
  rotation: Quat;
};

export type JointBodies = {
  bodyA: RuntimeId;
  bodyB?: RuntimeId;
  localFrameA: JointFrame;
  localFrameB: JointFrame;
  collideConnected?: boolean;
};

export type RevoluteMotor =
  | { mode: "none" }
  | { mode: "friction"; maxTorque: number }
  | {
      mode: "target-angle";
      targetAngle: number;
      hertz: number;
      dampingRatio: number;
    }
  | { mode: "target-velocity"; targetVelocity: number; maxTorque: number };

export type PrismaticMotor =
  | { mode: "none" }
  | {
      mode: "target-position";
      targetPosition: number;
      hertz: number;
      dampingRatio: number;
    }
  | { mode: "target-velocity"; targetVelocity: number; maxForce: number };

export type BodyState = BodySnapshot & {
  linearVelocity: Vec3;
  angularVelocity: Vec3;
  awake: boolean;
};

export type PhysicsStepEvents = {
  sensorBegin: Array<{ sensor: RuntimeId; visitor: RuntimeId }>;
  sensorEnd: Array<{ sensor: RuntimeId; visitor: RuntimeId }>;
  contactBegin: Array<{ a: RuntimeId; b: RuntimeId }>;
  contactEnd: Array<{ a: RuntimeId; b: RuntimeId }>;
  contactHit: Array<{
    a: RuntimeId;
    b: RuntimeId;
    point: Vec3;
    normal: Vec3;
    approachSpeed: number;
  }>;
  moved: Array<{
    body: RuntimeId;
    position: Vec3;
    rotation: Quat;
    fellAsleep: boolean;
  }>;
};

export type PhysicsDebugPrimitive =
  | { kind: "bounds"; lower: Vec3; upper: Vec3; color: number }
  | { kind: "segment"; from: Vec3; to: Vec3; color: number }
  | { kind: "point"; position: Vec3; size: number; color: number };

export type PhysicsDebugDraw = {
  primitives: PhysicsDebugPrimitive[];
  truncated: boolean;
};

export type PhysicsDebugFrame = {
  worldEpoch: number;
  serverTick: number;
  primitives: PhysicsDebugPrimitive[];
  truncated: boolean;
};

export type TransferPolicy = "fixed";
export type NetworkObjectKind = "body" | "player";

export type NetworkBodyState = {
  kind: "body";
  id: RuntimeId;
  authorityVersion: number;
  stateSequence: number;
  sourceTick: number;
  position: Vec3;
  rotation: Quat;
  linearVelocity: Vec3;
  angularVelocity: Vec3;
  flags: number;
};

export type NetworkPlayerState = {
  kind: "player";
  id: RuntimeId;
  authorityVersion: number;
  stateSequence: number;
  sourceTick: number;
  position: Vec3;
  rotation: Quat;
  linearVelocity: Vec3;
  angularVelocity: Vec3;
  flags: number;
  yaw: number;
  verticalVelocity: number;
  grounded: boolean;
  crouched: boolean;
  lastJumpCounter: number;
  stepCooldown: number;
};

export type NetworkObjectState = NetworkBodyState | NetworkPlayerState;

export type ManipulationRequestMessage = {
  type: "manipulation-request";
  protocolVersion: 7;
  worldEpoch: number;
  requestId: number;
  target: RuntimeId;
  authorityVersion: number;
  localAnchor: Vec3;
  holdDistance: number;
};

export type ManipulationDropMessage = {
  type: "manipulation-drop";
  protocolVersion: 7;
  worldEpoch: number;
  target: RuntimeId;
  authorityVersion: number;
  claimVersion: number;
};

export type ManipulationChangedMessage = {
  type: "manipulation-changed";
  protocolVersion: 7;
  worldEpoch: number;
  requestId: number | null;
  target: RuntimeId;
  authorityVersion: number;
  claimVersion: number;
  manipulatorPlayerId: RuntimeId | null;
};

export type ManipulationDeniedMessage = {
  type: "manipulation-denied";
  protocolVersion: 7;
  worldEpoch: number;
  requestId: number;
  target: RuntimeId;
  reason: "stale" | "unavailable" | "out-of-range" | "busy";
};

export type ManipulationStatePacket = {
  type?: "manipulation-state";
  worldEpoch: number;
  target: RuntimeId;
  authorityVersion: number;
  claimVersion: number;
  stateSequence: number;
  targetPosition: Vec3;
  targetRotation: Quat;
};

export type UseRequestMessage = {
  type: "use-request";
  protocolVersion: 7;
  worldEpoch: number;
  requestId: number;
  target: RuntimeId;
};

export type BundleInputCommand = {
  type: "input";
  protocolVersion: 7;
  worldEpoch: number;
  sequence: number;
  clientTick: number;
  moveX: number;
  moveZ: number;
  lookYaw: number;
  lookPitch: number;
  buttons: number;
  jumpCounter: number;
  interactCounter: number;
  interactTarget: RuntimeId | null;
  primaryCounter: number;
};
