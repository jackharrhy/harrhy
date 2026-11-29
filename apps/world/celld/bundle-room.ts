import {
  NETWORK_FLAG_AWAKE,
  NETWORK_FLAG_HELD,
  PHYSICS_DT,
  PHYSICS_SUBSTEPS,
  PROTOCOL_VERSION,
} from "../shared/gurgur/config.ts";
import {
  PLAYER_HALF_HEIGHT,
  stepPlayerController,
} from "../shared/gurgur/controller.ts";
import type {
  GameEngine,
  HostMechanismEngine,
} from "../shared/gurgur/engine-api.ts";
import { cloneNetworkState } from "../shared/gurgur/network-state.ts";
import { PhysicsWorld } from "../shared/gurgur/physics.ts";
import {
  createRuntimeBodies,
  runtimeBodyRef,
  type RuntimeBody,
} from "../shared/gurgur/runtime-bodies.ts";
import {
  createGameSimulation,
  type GameSimulation,
} from "../shared/gurgur/simulation.ts";
import type {
  BundleInputCommand,
  ManipulationChangedMessage,
  ManipulationDeniedMessage,
  ManipulationDropMessage,
  ManipulationRequestMessage,
  ManipulationStatePacket,
  NetworkBodyState,
  NetworkObjectState,
  Quat,
  RuntimeId,
  UseRequestMessage,
  Vec3,
} from "../shared/gurgur/types.ts";
import type { BundleWorldMessage } from "../shared/gurgur/wire.ts";
import { decodeWorldBundle, type WorldBundle } from "../shared/gurgur/world.ts";

export interface BundleRoomRuntime {
  readonly bundle: WorldBundle;
  readonly revision: string;
  readonly worldEpoch: number;
  readonly serverTick: number;
  join(
    peerId: string,
    spawnName?: string,
  ): {
    playerId: RuntimeId;
    world: BundleWorldMessage;
    playerRef: BundleWorldMessage["runtimeEntities"][number];
  };
  leave(peerId: string): {
    removedId: RuntimeId | null;
    manipulations: ManipulationChangedMessage[];
  };
  respawn(peerId: string): {
    removedId: RuntimeId | null;
    playerId: RuntimeId;
    playerRef: BundleWorldMessage["runtimeEntities"][number];
    manipulations: ManipulationChangedMessage[];
  } | null;
  playerPosition(peerId: string): Vec3 | null;
  acceptInput(peerId: string, command: BundleInputCommand): boolean;
  use(peerId: string, request: UseRequestMessage): boolean;
  beginManipulation(
    peerId: string,
    request: ManipulationRequestMessage,
  ): ManipulationChangedMessage | ManipulationDeniedMessage;
  updateManipulation(peerId: string, state: ManipulationStatePacket): boolean;
  dropManipulation(
    peerId: string,
    request: ManipulationDropMessage,
  ): ManipulationChangedMessage | null;
  step(): { timedOutManipulations: ManipulationChangedMessage[] };
  snapshotStates(full?: boolean): NetworkObjectState[];
  playerAcks(): Record<string, number>;
  dispose(): void;
}

export async function createBundleRoomRuntime(
  bytes: ArrayBuffer | ArrayBufferView,
  runtimeOptions?: {
    createBox3D?: NonNullable<
      Parameters<typeof PhysicsWorld.create>[0]
    >["createBox3D"];
    instantiateWasm?: (
      imports: WebAssembly.Imports,
      receiveInstance: (instance: WebAssembly.Instance) => void,
    ) => void;
  },
): Promise<BundleRoomRuntime> {
  const bundle = decodeWorldBundle(bytes);
  const physics = await PhysicsWorld.create({
    gravity: bundle.settings.gravity,
    ...(runtimeOptions?.createBox3D
      ? { createBox3D: runtimeOptions.createBox3D }
      : {}),
    ...(runtimeOptions?.instantiateWasm
      ? { instantiateWasm: runtimeOptions.instantiateWasm }
      : {}),
  });
  physics.createStaticMesh({
    vertices: bundle.staticCollision.vertices,
    triangles: bundle.staticCollision.triangles,
  });

  const worldEpoch = 1;
  let serverTick = 0;
  let disposed = false;
  const runtimeBodies: RuntimeBody[] = createRuntimeBodies(
    physics,
    bundle,
    null,
  );
  const peerPlayers = new Map<string, RuntimeId>();
  const lastPublishedBodies = new Map<string, NetworkBodyState>();
  const manipulationVersions = new Map<string, number>();

  const findBody = (id: RuntimeId) =>
    runtimeBodies.find((candidate) => sameId(candidate.id, id)) ?? null;

  const engine: GameEngine = {
    get tick() {
      return serverTick;
    },
    dt: PHYSICS_DT,
    bodies: {
      forEntity: (entityIndex) => {
        const body = runtimeBodies.find(
          (candidate) => candidate.entityIndex === entityIndex,
        );
        return body ? { id: body.handle, entityIndex: body.entityIndex } : null;
      },
      resolve: (id) => {
        const body = runtimeBodies.find(
          (candidate) => key(candidate.handle) === key(id),
        );
        return body ? { id: body.handle, entityIndex: body.entityIndex } : null;
      },
      state: (id) => physics.state(id),
    },
    setKinematicTarget: (id, position) =>
      physics.setKinematicTarget(id, position, PHYSICS_DT),
    setBodyAwake: (id, awake) => physics.setBodyAwake(id, awake),
    raycast: (origin, displacement, options) =>
      physics.raycastClosest(origin, displacement, options),
    createPlayerProxy: (position, shape) =>
      physics.createPlayerProxy(position, shape),
    updatePlayerProxy: (id, position, yaw) =>
      physics.setKinematicTargetTransform(
        id,
        position,
        yawRotation(yaw),
        PHYSICS_DT,
      ),
    destroyBody: (id) => {
      physics.destroy(id);
    },
    driveBodyToTarget: (id, options) =>
      physics.driveBodyToTarget(id, { ...options, seconds: PHYSICS_DT }),
    requestSave: () => {},
  };

  const mechanisms: HostMechanismEngine = {
    createControl: (options) => physics.createControlConstraint(options),
    setControlTarget: (id, position, rotation) =>
      physics.setControlTarget(id, position, rotation),
    destroyConstraint: (id) => physics.destroyConstraint(id),
    createRevolute: (options) => physics.createRevoluteConstraint(options),
    setRevoluteMotor: (id, motor) => physics.setRevoluteMotor(id, motor),
    createPrismatic: (options) => physics.createPrismaticConstraint(options),
    setPrismaticMotor: (id, motor) => physics.setPrismaticMotor(id, motor),
    createSpherical: (options) => physics.createSphericalConstraint(options),
    createWeld: (options) => physics.createWeldConstraint(options),
    createDistance: (options) =>
      physics.createConfigurableDistanceConstraint(options),
    setSurfaceVelocity: (id, velocity) =>
      physics.setSurfaceVelocity(id, velocity),
    setGravityScale: (id, scale) => physics.setGravityScale(id, scale),
  };

  let simulation!: GameSimulation;
  simulation = createGameSimulation({
    engine,
    mechanisms,
    bundle,
    restored: null,
    players: {
      restored: [],
      stepController: (state, input, proxy) =>
        stepPlayerController(
          physics,
          state,
          input,
          PHYSICS_DT,
          Math.max(0, -bundle.settings.gravity.y) *
            (simulation?.gravityFactor(proxy) ?? 1),
        ),
    },
  });

  const isHeldByPlayer = (id: RuntimeId) =>
    simulation.players
      .views()
      .some(
        (player) => player.grabTarget !== null && sameId(player.grabTarget, id),
      );

  const networkBodyState = (
    body: RuntimeBody,
    advanceHostSequence: boolean,
  ): { state: NetworkBodyState; changed: boolean } => {
    const { awake, ...state } = physics.state(body.handle);
    const candidate: NetworkBodyState = {
      kind: "body",
      ...state,
      id: { ...body.id },
      authorityVersion: body.authorityVersion,
      stateSequence: body.stateSequence,
      sourceTick: serverTick >>> 0,
      flags:
        (body.ownerPlayerId ||
        simulation.manipulationOwner(body.id) ||
        isHeldByPlayer(body.id)
          ? NETWORK_FLAG_HELD
          : 0) |
        (awake ? NETWORK_FLAG_AWAKE : 0) |
        simulation.networkFlags(body.entityIndex),
    };
    const previous = lastPublishedBodies.get(key(body.id));
    const changed = !previous || bodyNetworkStateChanged(previous, candidate);
    if (advanceHostSequence && body.ownerPlayerId === null && changed) {
      body.stateSequence = (body.stateSequence + 1) & 0xffff;
      candidate.stateSequence = body.stateSequence;
      lastPublishedBodies.set(key(body.id), cloneNetworkState(candidate));
    }
    return { state: candidate, changed };
  };

  const allNetworkStates = (full: boolean): NetworkObjectState[] => {
    const bodyStates: NetworkObjectState[] = [];
    for (const body of runtimeBodies) {
      const { state, changed } = networkBodyState(body, true);
      if (full || changed) bodyStates.push(state);
    }
    return [...bodyStates, ...simulation.players.networkStates()];
  };

  const manipulationChanged = (
    body: RuntimeBody,
    requestId: number | null,
    claimVersion: number,
    manipulatorPlayerId: RuntimeId | null,
  ): ManipulationChangedMessage => ({
    type: "manipulation-changed",
    protocolVersion: PROTOCOL_VERSION,
    worldEpoch,
    requestId,
    target: { ...body.id },
    authorityVersion: body.authorityVersion,
    claimVersion,
    manipulatorPlayerId: manipulatorPlayerId
      ? { ...manipulatorPlayerId }
      : null,
  });

  const manipulationDenied = (
    request: ManipulationRequestMessage,
    reason: ManipulationDeniedMessage["reason"],
  ): ManipulationDeniedMessage => ({
    type: "manipulation-denied",
    protocolVersion: PROTOCOL_VERSION,
    worldEpoch,
    requestId: request.requestId,
    target: { ...request.target },
    reason,
  });

  const endManipulationsFor = (
    playerId: RuntimeId,
  ): ManipulationChangedMessage[] => {
    return simulation.endManipulationsForPlayer(playerId).flatMap((claim) => {
      const body = findBody(claim.target);
      return body
        ? [manipulationChanged(body, null, claim.claimVersion, null)]
        : [];
    });
  };

  return {
    bundle,
    revision: bundle.mapRevision,
    worldEpoch,
    get serverTick() {
      return serverTick;
    },
    join(peerId, spawnName) {
      if (disposed) throw new Error("Bundle room is disposed");
      let playerId = peerPlayers.get(peerId);
      if (!playerId) {
        const namedSpawn =
          spawnName && spawnName !== "default"
            ? bundle.playerSpawns.find(
                (candidate) => candidate.name === spawnName,
              )
            : undefined;
        const initial = namedSpawn
          ? {
              position: {
                x: namedSpawn.position.x,
                y: namedSpawn.position.y + PLAYER_HALF_HEIGHT,
                z: namedSpawn.position.z,
              },
              yaw: namedSpawn.yaw,
            }
          : undefined;
        playerId = simulation.players.connect(peerId, initial);
        peerPlayers.set(peerId, playerId);
      }
      const runtimeEntities = [
        ...runtimeBodies.map(runtimeBodyRef),
        ...simulation.players.runtimeRefs(),
      ];
      const playerRef = runtimeEntities.find(
        (ref) => ref.kind === "player" && sameId(ref.id, playerId),
      )!;
      return {
        playerId,
        playerRef,
        world: {
          type: "bundle-world",
          protocolVersion: PROTOCOL_VERSION,
          worldEpoch,
          playerId,
          mapRevision: bundle.mapRevision,
          runtimeEntities,
          states: allNetworkStates(true),
        },
      };
    },
    leave(peerId) {
      const playerId = peerPlayers.get(peerId);
      if (!playerId) return { removedId: null, manipulations: [] };
      const manipulations = endManipulationsFor(playerId);
      peerPlayers.delete(peerId);
      simulation.players.disconnect(playerId, { persist: false });
      return { removedId: playerId, manipulations };
    },
    respawn(peerId) {
      const existing = peerPlayers.get(peerId);
      if (!existing) return null;
      const manipulations = endManipulationsFor(existing);
      peerPlayers.delete(peerId);
      simulation.players.disconnect(existing, { persist: false });
      const playerId = simulation.players.connect(peerId);
      peerPlayers.set(peerId, playerId);
      const playerRef = simulation.players
        .runtimeRefs()
        .find((ref) => sameId(ref.id, playerId))!;
      return { removedId: existing, playerId, playerRef, manipulations };
    },
    playerPosition(peerId) {
      const playerId = peerPlayers.get(peerId);
      if (!playerId) return null;
      return simulation.players.position(playerId);
    },
    acceptInput(peerId, command) {
      const playerId = peerPlayers.get(peerId);
      if (!playerId) return false;
      return simulation.players.acceptInput(playerId, command, worldEpoch);
    },
    use(peerId, request) {
      if (request.worldEpoch !== worldEpoch) return false;
      const playerId = peerPlayers.get(peerId);
      if (!playerId) return false;
      const playerPosition = simulation.players.position(playerId);
      const body = findBody(request.target);
      if (!playerPosition || !body) return false;
      const origin = {
        x: playerPosition.x,
        y: playerPosition.y + 0.4,
        z: playerPosition.z,
      };
      const targetPosition = physics.state(body.handle).position;
      const displacement = {
        x: targetPosition.x - origin.x,
        y: targetPosition.y - origin.y,
        z: targetPosition.z - origin.z,
      };
      if (Math.hypot(displacement.x, displacement.y, displacement.z) > 3.25)
        return false;
      return simulation.use(request.target, origin, displacement);
    },
    beginManipulation(peerId, request) {
      const playerId = peerPlayers.get(peerId);
      if (!playerId) return manipulationDenied(request, "unavailable");
      if (request.worldEpoch !== worldEpoch)
        return manipulationDenied(request, "stale");
      const body = findBody(request.target);
      const entity = body ? bundle.entities[body.entityIndex] : null;
      if (
        !body ||
        body.authorityVersion !== request.authorityVersion ||
        body.ownerPlayerId !== null
      )
        return manipulationDenied(request, "stale");
      if (
        body.transferPolicy !== "fixed" ||
        entity?.kind !== "physics-prop" ||
        (entity.interaction !== "grab" &&
          entity.interaction !== "manipulate") ||
        !Number.isFinite(request.holdDistance) ||
        request.holdDistance < 0.25 ||
        request.holdDistance > 10
      )
        return manipulationDenied(request, "unavailable");
      const claimVersion = nextVersion(
        manipulationVersions.get(key(body.id)) ?? 0,
      );
      const result = simulation.beginManipulation(
        playerId,
        request.target,
        claimVersion,
        request.localAnchor,
      );
      if (result !== true) return manipulationDenied(request, result);
      manipulationVersions.set(key(body.id), claimVersion);
      return manipulationChanged(
        body,
        request.requestId,
        claimVersion,
        playerId,
      );
    },
    updateManipulation(peerId, state) {
      if (state.worldEpoch !== worldEpoch) return false;
      const playerId = peerPlayers.get(peerId);
      const body = findBody(state.target);
      if (
        !playerId ||
        !body ||
        state.authorityVersion !== body.authorityVersion
      )
        return false;
      return simulation.updateManipulation(playerId, state);
    },
    dropManipulation(peerId, request) {
      if (request.worldEpoch !== worldEpoch) return null;
      const playerId = peerPlayers.get(peerId);
      const body = findBody(request.target);
      if (
        !playerId ||
        !body ||
        request.authorityVersion !== body.authorityVersion
      )
        return null;
      const claim = simulation.endManipulation(
        playerId,
        request.target,
        request.claimVersion,
      );
      if (!claim) return null;
      return manipulationChanged(body, null, claim.claimVersion, null);
    },
    step() {
      if (disposed) throw new Error("Bundle room is disposed");
      simulation.step();
      const timedOutManipulations = simulation
        .takeTimedOutManipulations()
        .flatMap((claim) => {
          const body = findBody(claim.target);
          return body
            ? [manipulationChanged(body, null, claim.claimVersion, null)]
            : [];
        });
      const events = physics.step(PHYSICS_DT, PHYSICS_SUBSTEPS);
      simulation.processSensorEvents(events.sensorBegin, events.sensorEnd);
      serverTick += 1;
      return { timedOutManipulations };
    },
    snapshotStates(full = false) {
      return allNetworkStates(full);
    },
    playerAcks() {
      const acks: Record<string, number> = {};
      for (const view of simulation.players.views()) {
        acks[key(view.id)] = view.lastProcessedInputSequence;
      }
      return acks;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      peerPlayers.clear();
      physics.dispose();
    },
  };
}

function yawRotation(yaw: number): Quat {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function key(id: RuntimeId): string {
  return `${id.index}:${id.generation}`;
}

function sameId(a: RuntimeId, b: RuntimeId): boolean {
  return a.index === b.index && a.generation === b.generation;
}

function nextVersion(version: number): number {
  const next = (version + 1) >>> 0;
  return next === 0 ? 1 : next;
}

function bodyNetworkStateChanged(
  a: NetworkBodyState,
  b: NetworkBodyState,
): boolean {
  return (
    a.authorityVersion !== b.authorityVersion ||
    a.flags !== b.flags ||
    a.position.x !== b.position.x ||
    a.position.y !== b.position.y ||
    a.position.z !== b.position.z ||
    a.rotation.x !== b.rotation.x ||
    a.rotation.y !== b.rotation.y ||
    a.rotation.z !== b.rotation.z ||
    a.rotation.w !== b.rotation.w ||
    a.linearVelocity.x !== b.linearVelocity.x ||
    a.linearVelocity.y !== b.linearVelocity.y ||
    a.linearVelocity.z !== b.linearVelocity.z
  );
}
