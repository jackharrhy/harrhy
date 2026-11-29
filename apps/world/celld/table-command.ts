import { validateChessCommand, type ChessState } from "../shared/chess-wire.ts";
import { validatePoolCommand, type PoolState } from "../shared/pool-wire.ts";
import type { ServerMessage } from "../shared/protocol.ts";
import type { createChessTable } from "./chess-table.ts";
import type { createWorldTable } from "./world-table.ts";

type RoomPlayerPose = {
  id: string;
  x: number;
  y: number;
  z: number;
};

export type RoomTable =
  | Awaited<ReturnType<typeof createWorldTable>>
  | ReturnType<typeof createChessTable>;

function canJoinRoomTable(
  players: readonly RoomPlayerPose[],
  tables: Iterable<RoomTable>,
  id: string,
  host: RoomTable,
): boolean {
  const pose = players.find((player) => player.id === id);
  if (!pose) return false;
  const { table } = host;
  if (
    Math.hypot(pose.x - table.x, pose.z - table.z) > 3 ||
    Math.abs(pose.y - table.y) > 1.5
  )
    return false;
  for (const other of tables) {
    if (other !== host && other.hasSeat(id)) return false;
  }
  return true;
}

export function dispatchRoomTableCommand({
  players,
  tables,
  id,
  value,
}: {
  players: readonly RoomPlayerPose[];
  tables: ReadonlyMap<string, RoomTable>;
  id: string;
  value: unknown;
}): {
  update?: ChessState | PoolState;
  shotAck?: Extract<ServerMessage, { type: "pool-shot-ack" }>;
} | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("tableId" in value) ||
    typeof value.tableId !== "string"
  )
    return null;
  const host = tables.get(value.tableId);
  if (!host) return null;
  if (host.kind === "chess") {
    const command = validateChessCommand(value);
    if (
      !command ||
      (command.type === "chess-join" &&
        !canJoinRoomTable(players, tables.values(), id, host))
    )
      return null;
    return { update: host.command(id, command) };
  }
  const command = validatePoolCommand(value);
  if (!command) return null;
  if (
    (command.type === "pool-join" ||
      (command.type === "pool-bot" && !host.hasSeat(id))) &&
    !canJoinRoomTable(players, tables.values(), id, host)
  )
    return null;
  const update = host.command(id, command);
  const shotAck =
    command.type === "pool-shot"
      ? ({
          type: "pool-shot-ack",
          tableId: host.table.id,
          turnToken: command.turnToken,
          accepted: update !== undefined,
        } satisfies Extract<ServerMessage, { type: "pool-shot-ack" }>)
      : undefined;
  return { update, shotAck };
}
