import assert from "node:assert/strict";
import test from "node:test";
import { chessTileColor, squareAt } from "../shared/chess-board.ts";
import {
  createChessHud,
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

function createMockHudDom() {
  const bySelector = new Map<string, MockElement>();
  class MockElement {
    hidden = false;
    disabled = false;
    textContent = "";
    className = "";
    scrollTop = 0;
    scrollHeight = 100;
    dataset: Record<string, string> = {};
    children: MockElement[] = [];
    private listeners = new Map<string, (() => void)[]>();

    addEventListener(type: string, handler: () => void) {
      const list = this.listeners.get(type) ?? [];
      list.push(handler);
      this.listeners.set(type, list);
    }
    click() {
      for (const handler of this.listeners.get("click") ?? []) handler();
    }
    append(...nodes: MockElement[]) {
      for (const node of nodes) {
        if (node instanceof MockFragment) this.children.push(...node.children);
        else this.children.push(node);
      }
    }
    replaceChildren(...nodes: MockElement[]) {
      this.children = [];
      this.append(...nodes);
    }
    querySelector<T>(selector: string): T {
      return bySelector.get(selector) as T;
    }
  }
  class MockFragment extends MockElement {}

  const ids = [
    "#chess-controls",
    "#chess-status",
    "#chess-captured",
    "#chess-moves",
    "#chess-join",
    "#chess-bot",
    "#chess-watch",
    "#chess-watch-exit",
    "#chess-draw-offer",
    "#chess-draw-accept",
    "#chess-draw-decline",
    "#chess-resign",
    "#chess-resign-confirm",
    "#chess-resign-cancel",
    "#chess-rematch",
    "#chess-leave",
  ];
  const root = new MockElement();
  for (const id of ids) bySelector.set(id, new MockElement());

  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: unknown }).document = {
    createElement: () => new MockElement(),
    createDocumentFragment: () => new MockFragment(),
  };

  return {
    root: root as unknown as HTMLElement,
    el: (selector: string) => bySelector.get(selector)!,
    restore() {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
    },
  };
}

test("createChessHud refreshes #chess-captured on roster update and delegates empty-table #chess-bot to onJoin", (t) => {
  const dom = createMockHudDom();
  t.after(dom.restore);

  const roster = new Map([
    ["p1", "Alice"],
    ["p2", "Bob"],
  ]);
  const joins: { tableId: string; withBot?: boolean }[] = [];
  const controller = new AbortController();
  const hud = createChessHud(dom.root, {
    signal: controller.signal,
    sendCommand: () => {},
    roster,
    onClearSelection: () => {},
    onWatch: () => {},
    onWatchExit: () => {},
    onJoin: (chess, withBot) => {
      joins.push({ tableId: chess.table.id, withBot });
    },
  });

  const chess: ChessState = {
    type: "chess",
    table: { id: "chess-table", x: 0, y: 0, z: 0, yaw: 0, houseBot: false },
    seats: ["p1", "p2"],
    turn: "p1",
    turnToken: 1,
    pieces: [],
    legal: [],
    check: false,
    result: null,
    moves: [],
    captured: { w: [], b: [] },
    materialDiff: 0,
    drawOffer: null,
    rematchReady: [],
  };

  hud.render({ chess, me: "watcher", visible: true, isWatching: true });
  const captured = dom.el("#chess-captured");
  assert.equal(captured.children[1]?.textContent, "Black (Bob): —");

  // Updating roster displayName refreshes #chess-captured even when ChessState is unchanged.
  roster.set("p2", "Robert");
  hud.render({ chess, me: "watcher", visible: true, isWatching: true });
  assert.equal(captured.children[1]?.textContent, "Black (Robert): —");

  // Clicking #chess-bot while unseated at an empty table calls onJoin(chess, true).
  hud.render({
    chess: { ...chess, seats: [], turn: null },
    me: "watcher",
    visible: true,
    isWatching: true,
  });
  dom.el("#chess-bot").click();
  assert.deepEqual(joins, [{ tableId: "chess-table", withBot: true }]);
});
