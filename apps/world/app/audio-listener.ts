import type { PoolTable } from "../shared/pool-wire.ts";

type Point = { x: number; z: number };
type Point3 = { x: number; y: number; z: number };

export function poolWorldPoint(table: PoolTable, point: Point3): Point3 {
  const c = Math.cos(table.yaw);
  const s = Math.sin(table.yaw);
  return {
    x: table.x + point.x * c + point.z * s,
    y: table.y + point.y,
    z: table.z - point.x * s + point.z * c,
  };
}

export function listenerPose(
  player: Point & { y?: number },
  table: (Point & { y?: number }) | null,
  cameraForward: Point3,
  feltHeight: number,
) {
  const horizontal = Math.hypot(cameraForward.x, cameraForward.z);
  const forward =
    horizontal > 0.001
      ? {
          x: cameraForward.x / horizontal,
          y: 0,
          z: cameraForward.z / horizontal,
        }
      : { x: 0, y: 0, z: -1 };
  return {
    position: table
      ? {
          x: table.x - forward.x * 0.35,
          y: (table.y ?? 0) + feltHeight + 0.55,
          z: table.z - forward.z * 0.35,
        }
      : { x: player.x, y: (player.y ?? 0) + 1.65, z: player.z },
    forward,
  };
}
