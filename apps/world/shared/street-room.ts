import {
  isFiniteSpawnPose,
  resolveRoomSpawn,
  type SpawnPose,
} from "./portals.ts";
import {
  TICK_SECONDS,
  validateInput,
  type InputCommand,
  type Pose,
  type Snapshot,
} from "./protocol.ts";
import { isStreetPositionClear, moveStreetAndSlide } from "./street.ts";

type StreetPlayerState = {
  pose: Pose;
  pending: InputCommand[];
};

export type StreetRoomRuntime = {
  join(id: string, spawnPose?: SpawnPose): Pose;
  respawn(id: string): Pose | undefined;
  leave(id: string): boolean;
  input(id: string, value: unknown): boolean;
  step(dt?: number): void;
  snapshot(): Snapshot;
  getPose(id: string): Pose | undefined;
  dispose(): void;
};

function makeSpawnPose(id: string, ack: number, spawn: SpawnPose): Pose {
  const safe =
    isFiniteSpawnPose(spawn) && isStreetPositionClear(spawn.x, spawn.z)
      ? spawn
      : resolveRoomSpawn("street", "default");
  return {
    id,
    x: safe.x,
    y: safe.y,
    z: safe.z,
    yaw: safe.yaw,
    pitch: 0,
    ack,
    velocityX: 0,
    velocityZ: 0,
    verticalVelocity: 0,
    grounded: true,
    jumpHeld: false,
    stepCooldown: 0,
  };
}

export function createStreetRoom(): StreetRoomRuntime {
  const players = new Map<string, StreetPlayerState>();
  let tick = 0;
  let disposed = false;

  return {
    join(id: string, spawnPose?: SpawnPose): Pose {
      if (disposed) throw new Error("Street room is disposed");
      const existing = players.get(id);
      if (existing) return { ...existing.pose };
      const initial = spawnPose ?? resolveRoomSpawn("street", "default");
      const pose = makeSpawnPose(id, 0, initial);
      players.set(id, { pose, pending: [] });
      return { ...pose };
    },
    respawn(id: string): Pose | undefined {
      const player = players.get(id);
      if (!player) return undefined;
      const ack = player.pending.at(-1)?.seq ?? player.pose.ack;
      player.pending = [];
      player.pose = makeSpawnPose(
        id,
        ack,
        resolveRoomSpawn("street", "default"),
      );
      return { ...player.pose };
    },
    leave(id: string): boolean {
      return players.delete(id);
    },
    input(id: string, value: unknown): boolean {
      const player = players.get(id);
      if (!player) return false;
      const cmd = validateInput(value);
      if (!cmd || cmd.seq <= (player.pending.at(-1)?.seq ?? player.pose.ack)) {
        return false;
      }
      if (player.pending.length >= 16) player.pending.shift();
      player.pending.push(cmd);
      return true;
    },
    step(dt = TICK_SECONDS): void {
      if (disposed) throw new Error("Street room is disposed");
      for (const player of players.values()) {
        // Drain up to 2 commands when client clock runs slightly ahead of server setTimeout
        // so normal clock drift never overflows the queue and drops inputs.
        const count = player.pending.length > 2 ? 2 : 1;
        for (let i = 0; i < count; i += 1) {
          const cmd = player.pending.shift();
          const stepped = moveStreetAndSlide(player.pose, cmd, dt);
          player.pose = {
            ...player.pose,
            x: stepped.x,
            z: stepped.z,
            yaw: cmd ? cmd.yaw : player.pose.yaw,
            pitch: cmd ? cmd.pitch : player.pose.pitch,
            ack: cmd ? cmd.seq : player.pose.ack,
            velocityX: stepped.vx,
            velocityZ: stepped.vz,
            jumpHeld: cmd ? cmd.jump : false,
          };
        }
      }
      tick += 1;
    },
    snapshot(): Snapshot {
      return {
        tick,
        players: disposed
          ? []
          : Array.from(players.values(), (player) => ({ ...player.pose })),
      };
    },
    getPose(id: string): Pose | undefined {
      const player = players.get(id);
      return player ? { ...player.pose } : undefined;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      players.clear();
    },
  };
}
