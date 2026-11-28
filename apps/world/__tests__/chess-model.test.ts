import assert from "node:assert/strict";
import test from "node:test";
import { chessTileColor, squareAt } from "../shared/chess-board.ts";
import {
  formatCapturedRow,
  formatChessStatus,
  formatMovePairs,
} from "../app/chess-hud.ts";
import type { ChessState } from "../shared/chess-wire.ts";

test("squareAt maps board coordinates accurately and rejects out of bounds", () => {
  assert.equal(squareAt(-0.55, 0.55), "a1");
  assert.equal(squareAt(0.55, -0.55), "h8");
  assert.equal(squareAt(0.05, 0.05), "e4");
  assert.equal(squareAt(0.7, 0), undefined);
  assert.equal(squareAt(0, -0.7), undefined);
});

test("chessTileColor prioritizes selected+check > selected > legal > check > lastMove > base", () => {
  const state = {
    legal: ["e1g1", "e1e2"],
    checkSquare: "e1" as const,
    lastMoveSquares: ["d8", "e1"] as ["d8", "e1"],
  };
  assert.equal(chessTileColor(state, "e1", 4, 0, "e1"), 0xe67e22);
  assert.equal(chessTileColor(state, "d8", 3, 7, "d8"), 0xffc05c);
  assert.equal(chessTileColor(state, "e2", 4, 1, "e1"), 0x72b99b);
  assert.equal(chessTileColor(state, "e1", 4, 0, "d2"), 0xc93b3b);
  assert.equal(chessTileColor(state, "d8", 3, 7, "d2"), 0x9b863e);
  assert.equal(chessTileColor(state, "d8", 4, 7, "d2"), 0xd8c86c);
  assert.equal(chessTileColor(state, "a1", 0, 0, "d2"), 0x704c3d);
  assert.equal(chessTileColor(state, "a2", 0, 1, "d2"), 0xe7c796);
});

test("chess HUD formatting covers captured pieces, move pairs, spectator names, draw, and rematch", () => {
  assert.equal(formatCapturedRow(["q", "p"], "b", 4), "♛♟ +4");
  assert.equal(formatCapturedRow([], "w", -2), "—");
  assert.deepEqual(formatMovePairs(["e4", "e5", "Nf3"]), [
    { moveNumber: 1, white: "e4", black: "e5" },
    { moveNumber: 2, white: "Nf3" },
  ]);

  const roster = new Map([
    ["p1", "Alice"],
    ["p2", "Bob"],
  ]);
  const baseChess: ChessState = {
    type: "chess",
    table: { id: "chess-table", x: 0, y: 0, z: 0, yaw: 0, houseBot: false },
    seats: ["p1", "p2"],
    turn: "p2",
    turnToken: 3,
    pieces: [],
    legal: [],
    check: true,
    checkSquare: "e8",
    result: null,
    moves: ["e4", "e5"],
    captured: { w: [], b: [] },
    materialDiff: 0,
    drawOffer: "p1",
    rematchReady: [],
  };
  const spectatorText = formatChessStatus({
    chess: baseChess,
    me: "watcher",
    isSeated: false,
    roster,
  });
  assert.match(spectatorText, /Black \(Bob\) to move/);
  assert.match(spectatorText, /Check/);

  const opponentDrawText = formatChessStatus({
    chess: baseChess,
    me: "p2",
    isSeated: true,
    roster,
  });
  assert.match(opponentDrawText, /Opponent offered a draw/);

  const rematchText = formatChessStatus({
    chess: {
      ...baseChess,
      turn: null,
      check: false,
      result: "Checkmate · White wins",
      drawOffer: null,
      rematchReady: ["p1"],
    },
    me: "p2",
    isSeated: true,
    roster,
  });
  assert.match(rematchText, /Opponent wants a rematch/);
});
