import type { PoolState } from "../shared/pool-wire.ts";
import { poolWorldPoint } from "./audio-listener.ts";

/** Feed snapshots (not repeated render frames) to the audio watchdog. */
export function observePoolRolling(state: PoolState) {
  return state.balls.flatMap((ball) => {
    if (ball.vx === undefined || ball.vy === undefined || ball.vz === undefined)
      return [];
    return [
      {
        key: `${state.table.id}:${ball.id}`,
        point: poolWorldPoint(state.table, ball),
        ball: {
          vx: ball.vx,
          vy: ball.vy,
          vz: ball.vz,
          stage: ball.stage ?? "table",
        },
      },
    ];
  });
}
