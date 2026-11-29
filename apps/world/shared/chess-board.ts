import type { ChessState } from "./chess-wire.ts";

export const CHESS_TILE = 0.15;

export function squareAt(x: number, z: number): string | undefined {
  const f = Math.floor(x / CHESS_TILE + 4);
  const r = Math.floor(4 - z / CHESS_TILE);
  if (f >= 0 && f < 8 && r >= 0 && r < 8) {
    return String.fromCharCode(97 + f) + (r + 1);
  }
  return undefined;
}

export function chessTileColor(
  state: Pick<ChessState, "legal" | "checkSquare" | "lastMoveSquares">,
  square: string,
  fileIndex: number,
  rankIndex: number,
  selected?: string,
): number {
  const isSelected = square === selected;
  const isCheck = square === state.checkSquare;
  if (isSelected && isCheck) return 0xe67e22;
  if (isSelected) return 0xffc05c;
  const isLegal =
    !!selected && state.legal.some((m) => m.startsWith(selected + square));
  if (isLegal) return 0x72b99b;
  if (isCheck) return 0xc93b3b;
  const isLastMove = state.lastMoveSquares?.some((s) => s === square);
  if (isLastMove) return (rankIndex + fileIndex) % 2 ? 0xd8c86c : 0x9b863e;
  return (rankIndex + fileIndex) % 2 ? 0xe7c796 : 0x704c3d;
}
