import type { PieceSymbol, Color, Square } from "chess.js";
import type { TablePlacement } from "./table-placement.ts";

export const chessBot = "random-bot";
export type ChessState = {
  type: "chess";
  table: TablePlacement & { houseBot: boolean };
  seats: string[];
  turn: string | null;
  turnToken: number;
  pieces: { square: Square; type: PieceSymbol; color: Color }[];
  legal: string[];
  check: boolean;
  checkSquare?: Square;
  result: string | null;
  lastMove?: string;
  lastMoveSquares?: [Square, Square];
  moves: string[];
  captured: { w: PieceSymbol[]; b: PieceSymbol[] };
  materialDiff: number;
  drawOffer: string | null;
  rematchReady: string[];
};
export type ChessCommand =
  | { type: "chess-join"; tableId: string; withBot?: boolean }
  | { type: "chess-leave"; tableId: string }
  | {
      type: "chess-bot";
      tableId: string;
      turnToken: number;
      enabled: boolean;
    }
  | {
      type: "chess-rematch" | "chess-resign" | "chess-draw-offer";
      tableId: string;
      turnToken: number;
    }
  | {
      type: "chess-draw-respond";
      tableId: string;
      turnToken: number;
      accept: boolean;
    }
  | { type: "chess-move"; tableId: string; turnToken: number; move: string };

export function validateChessCommand(value: unknown): ChessCommand | null {
  if (!value || typeof value !== "object") return null;
  const { type, tableId, move, turnToken, withBot, enabled, accept } =
    value as Record<string, unknown>;
  if (typeof tableId !== "string" || !/^[a-z0-9-]{1,48}$/.test(tableId))
    return null;
  if (type === "chess-leave") return { type, tableId };
  if (
    type === "chess-join" &&
    (withBot === undefined || typeof withBot === "boolean")
  )
    return {
      type,
      tableId,
      ...(withBot !== undefined ? { withBot } : {}),
    };
  if (
    typeof turnToken !== "number" ||
    !Number.isSafeInteger(turnToken) ||
    turnToken < 0
  )
    return null;
  if (
    type === "chess-rematch" ||
    type === "chess-resign" ||
    type === "chess-draw-offer"
  )
    return { type, tableId, turnToken };
  if (type === "chess-bot" && typeof enabled === "boolean")
    return { type, tableId, turnToken, enabled };
  if (type === "chess-draw-respond" && typeof accept === "boolean")
    return { type, tableId, turnToken, accept };
  if (
    type === "chess-move" &&
    typeof move === "string" &&
    /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)
  )
    return { type, tableId, turnToken, move };
  return null;
}
