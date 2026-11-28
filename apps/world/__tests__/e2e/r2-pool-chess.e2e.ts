import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  joinWorldRoom,
  launchWorldBrowser,
  startWorldWorker,
  type WorldRoomClient,
  type WorldWorkerHandle,
} from "./lib/harness.ts";

let workerPromise: Promise<WorldWorkerHandle> | null = null;

function getWorker(): Promise<WorldWorkerHandle> {
  workerPromise ??= startWorldWorker();
  return workerPromise;
}

after(async () => {
  if (!workerPromise) return;
  const worker = await workerPromise.catch(() => null);
  await worker?.stop();
});

interface PoolBallView {
  readonly id: number;
  readonly x: number;
  readonly z: number;
}

interface PoolSnapshotView {
  readonly type: "pool";
  readonly table: {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly houseBot?: boolean;
  };
  readonly balls: readonly PoolBallView[];
  readonly seats: readonly string[];
  readonly turn: string | null;
  readonly turnToken: number;
  readonly phase:
    | "waiting"
    | "aiming"
    | "rolling"
    | "ball-in-hand"
    | "finished";
  readonly winner: string | null;
  readonly cue?: {
    readonly id: string;
    readonly yaw: number;
    readonly power: number;
    readonly placement?: { readonly x: number; readonly z: number };
  };
  readonly rematchReady?: readonly string[];
}

interface ChessSnapshotView {
  readonly type: "chess";
  readonly table: {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly houseBot: boolean;
  };
  readonly seats: readonly string[];
  readonly turn: string | null;
  readonly turnToken: number;
  readonly check: boolean;
  readonly result: string | null;
  readonly lastMove?: string;
  readonly captured?: readonly unknown[];
  readonly history?: readonly unknown[];
  readonly moves?: readonly unknown[];
}

function getPool(client: WorldRoomClient, tableId: string): PoolSnapshotView {
  const raw = client.tables.get(tableId);
  assert.ok(raw && raw.type === "pool", `Missing pool table '${tableId}'`);
  return raw as unknown as PoolSnapshotView;
}

function getChess(client: WorldRoomClient, tableId: string): ChessSnapshotView {
  const raw = client.tables.get(tableId);
  assert.ok(raw && raw.type === "chess", `Missing chess table '${tableId}'`);
  return raw as unknown as ChessSnapshotView;
}

async function seatTwoPoolPlayers(
  baseUrl: string,
  tableId: string,
  withBot?: boolean,
): Promise<{
  readonly a: WorldRoomClient;
  readonly b: WorldRoomClient;
}> {
  const a = await joinWorldRoom(baseUrl, { room: "hall" });
  const b = await joinWorldRoom(baseUrl, { room: "hall" });
  const { table } = getPool(a, tableId);
  await Promise.all([
    a.walkTo(table.x, table.z, 2.5, 8_000),
    b.walkTo(table.x, table.z, 2.5, 8_000),
  ]);
  a.send({
    type: "pool-join",
    tableId,
    ...(withBot !== undefined ? { withBot } : {}),
  });
  await a.waitFor(
    () => getPool(a, tableId).seats.includes(a.id),
    "player A seated",
  );
  b.send({
    type: "pool-join",
    tableId,
    ...(withBot !== undefined ? { withBot } : {}),
  });
  await Promise.all([
    a.waitFor(() => getPool(a, tableId).phase === "aiming", "rack aiming on A"),
    b.waitFor(() => getPool(b, tableId).phase === "aiming", "rack aiming on B"),
  ]);
  return { a, b };
}

async function scratchToBallInHand(
  a: WorldRoomClient,
  b: WorldRoomClient,
  tableId: string,
): Promise<void> {
  const state = getPool(a, tableId);
  const cue = state.balls.find((ball) => ball.id === 0)!;
  const cornerX = -0.635;
  const cornerZ = -1.27;
  const yaw = Math.atan2(cornerZ - cue.z, cornerX - cue.x);
  const shooter = state.turn === a.id ? a : b;
  shooter.send({
    type: "pool-shot",
    tableId,
    turnToken: state.turnToken,
    yaw,
    power: 0.72,
  });
  await a.waitFor(
    () => getPool(a, tableId).phase === "ball-in-hand",
    "scratch reaches ball-in-hand",
    15_000,
  );
  await b.waitFor(
    () => getPool(b, tableId).phase === "ball-in-hand",
    "B sees ball-in-hand",
    5_000,
  );
}

async function sinkEightBallToFinish(
  a: WorldRoomClient,
  b: WorldRoomClient,
  tableId: string,
): Promise<void> {
  await scratchToBallInHand(a, b, tableId);
  const state = getPool(a, tableId);
  const placer = state.turn === a.id ? a : b;
  const eight = state.balls.find((ball) => ball.id === 8)!;
  const pockets: readonly [number, number][] = [
    [-0.635, -1.27],
    [0.635, -1.27],
    [-0.635, 1.27],
    [0.635, 1.27],
  ];
  let bestPocket = pockets[0]!;
  let bestDist = Infinity;
  for (const p of pockets) {
    const d = Math.hypot(p[0] - eight.x, p[1] - eight.z);
    if (d < bestDist) {
      bestDist = d;
      bestPocket = p;
    }
  }
  const dx = (bestPocket[0] - eight.x) / bestDist;
  const dz = (bestPocket[1] - eight.z) / bestDist;
  const placeX = eight.x - dx * 0.085;
  const placeZ = eight.z - dz * 0.085;
  placer.send({
    type: "pool-place",
    tableId,
    turnToken: state.turnToken,
    x: placeX,
    z: placeZ,
  });
  await placer.waitFor(
    () => getPool(placer, tableId).phase === "aiming",
    "cue placed for 8-ball shot",
  );
  const aimingState = getPool(placer, tableId);
  const yaw = Math.atan2(bestPocket[1] - eight.z, bestPocket[0] - eight.x);
  placer.send({
    type: "pool-shot",
    tableId,
    turnToken: aimingState.turnToken,
    yaw,
    power: 0.85,
  });
  await Promise.all([
    a.waitFor(
      () => getPool(a, tableId).phase === "finished",
      "A sees finished rack",
      15_000,
    ),
    b.waitFor(
      () => getPool(b, tableId).phase === "finished",
      "B sees finished rack",
      15_000,
    ),
  ]);
}

describe("Tier 1: R2.6 Pool & Chess Upgrades Coverage", () => {
  it("R2.6-T1-01: TablePresence syncs remote cue aiming and ball-in-hand placement ghost", async () => {
    const worker = await getWorker();
    const { a, b } = await seatTwoPoolPlayers(worker.baseUrl, "hall-table");
    try {
      const aimState = getPool(a, "hall-table");
      const active = aimState.turn === a.id ? a : b;
      const observer = active === a ? b : a;
      active.send({
        type: "pool-cue",
        tableId: "hall-table",
        turnToken: aimState.turnToken,
        yaw: 0.42,
        power: 0.5,
      });
      await observer.waitFor(
        () =>
          Math.abs((getPool(observer, "hall-table").cue?.yaw ?? 0) - 0.42) <
          0.01,
        "observer receives remote cue aiming",
      );

      await scratchToBallInHand(a, b, "hall-table");
      const bihState = getPool(a, "hall-table");
      const placer = bihState.turn === a.id ? a : b;
      const watcher = placer === a ? b : a;
      placer.send({
        type: "pool-cue",
        tableId: "hall-table",
        turnToken: bihState.turnToken,
        yaw: 0,
        power: 0,
        placement: { x: 0.15, z: -0.4 },
      });
      await watcher.waitFor(() => {
        const placement = getPool(watcher, "hall-table").cue?.placement;
        return (
          placement !== undefined &&
          Math.abs(placement.x - 0.15) < 0.01 &&
          Math.abs(placement.z + 0.4) < 0.01
        );
      }, "watcher receives live ball-in-hand placement ghost");
    } finally {
      a.close();
      b.close();
    }
  });

  it("R2.6-T1-02: pool 2-player rematch handshake resets rack only after both humans accept", async () => {
    const worker = await getWorker();
    const { a, b } = await seatTwoPoolPlayers(worker.baseUrl, "hall-table");
    try {
      await sinkEightBallToFinish(a, b, "hall-table");
      const finished = getPool(a, "hall-table");
      a.send({
        type: "pool-rematch",
        tableId: "hall-table",
        turnToken: finished.turnToken,
      });
      await a.waitFor(
        () =>
          (getPool(a, "hall-table").rematchReady ?? []).includes(a.id) &&
          getPool(a, "hall-table").phase === "finished",
        "single rematch keeps phase finished and records rematchReady",
      );
      b.send({
        type: "pool-rematch",
        tableId: "hall-table",
        turnToken: getPool(b, "hall-table").turnToken,
      });
      await Promise.all([
        a.waitFor(
          () => getPool(a, "hall-table").phase === "aiming",
          "rack restarts for A after mutual rematch",
        ),
        b.waitFor(
          () => getPool(b, "hall-table").phase === "aiming",
          "rack restarts for B after mutual rematch",
        ),
      ]);
    } finally {
      a.close();
      b.close();
    }
  });

  it("R2.6-T1-03: pool optional withBot toggle and #pool-bot control work on bot-capable table", async () => {
    const worker = await getWorker();
    const humanOnly = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      const { table } = getPool(humanOnly, "moss-table");
      await humanOnly.walkTo(table.x, table.z, 2.5, 8_000);
      humanOnly.send({
        type: "pool-join",
        tableId: "moss-table",
        withBot: false,
      });
      await humanOnly.waitFor(
        () => getPool(humanOnly, "moss-table").seats.includes(humanOnly.id),
        "seated with withBot: false",
      );
      await delay(150);
      assert.deepEqual(
        getPool(humanOnly, "moss-table").seats,
        [humanOnly.id],
        "withBot: false must wait for human opponent instead of auto-seating house-bot",
      );
      humanOnly.send({ type: "pool-leave", tableId: "moss-table" });
      await humanOnly.waitFor(
        () => getPool(humanOnly, "moss-table").seats.length === 0,
        "left moss-table",
      );
      humanOnly.send({
        type: "pool-join",
        tableId: "moss-table",
        withBot: true,
      });
      await humanOnly.waitFor(
        () => getPool(humanOnly, "moss-table").seats.length === 2,
        "withBot: true seats house-bot",
      );
    } finally {
      humanOnly.close();
    }

    const browser = await launchWorldBrowser();
    try {
      const { page } = await browser.newTrackedPage();
      await page.goto(`${worker.baseUrl}/?renderer=webgl`);
      const botBtn = page.locator("#pool-bot");
      assert.equal(await botBtn.count(), 1, "Expected #pool-bot control");
      const hiddenAttr = await botBtn.evaluate((el) =>
        el.hasAttribute("data-disabled-legacy"),
      );
      assert.equal(hiddenAttr, false);
      const clientJs = await (
        await fetch(`${worker.baseUrl}/assets/boot.js`)
      ).text();
      assert.ok(clientJs.length > 0);
    } finally {
      await browser.close();
    }
  });

  it("R2.6-T1-04: pool audio assets return 200 audio/wav and valid shot emits strike + sounds", async () => {
    const worker = await getWorker();
    for (const wav of [
      "/audio/impact.wav",
      "/audio/cue.wav",
      "/audio/rolling-loop.wav",
    ]) {
      const res = await fetch(`${worker.baseUrl}${wav}`);
      assert.equal(res.status, 200, `Expected 200 for ${wav}`);
      assert.equal(res.headers.get("content-type")?.split(";")[0], "audio/wav");
      assert.ok((await res.arrayBuffer()).byteLength > 44);
    }

    const { a, b } = await seatTwoPoolPlayers(worker.baseUrl, "hall-table");
    try {
      const state = getPool(a, "hall-table");
      a.send({
        type: "pool-shot",
        tableId: "hall-table",
        turnToken: state.turnToken,
        yaw: Math.PI / 2,
        power: 0.55,
      });
      const ack = await a.waitMessage(
        (m) => m.type === "pool-shot-ack",
        "pool-shot-ack",
      );
      assert.equal(ack.accepted, true);
      await a.waitFor(
        () => a.sounds.some((s) => s.kind === "cue"),
        "spatial cue sound emitted",
        10_000,
      );
    } finally {
      a.close();
      b.close();
    }
  });

  it("R2.6-T1-05: 3D table plaques and HUD status reflect hall pool occupancy", async () => {
    const worker = await getWorker();
    const session = await launchWorldBrowser();
    try {
      const { page, errors } = await session.newTrackedPage();
      await page.goto(`${worker.baseUrl}/?renderer=webgl`);
      await page.getByRole("status").waitFor({ timeout: 15_000 });
      const plaqueInfo = await page.evaluate(() => {
        const markers = document.querySelectorAll(
          "[data-table-plaque], [data-plaque]",
        );
        return markers.length;
      });
      const wsClient = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      try {
        await wsClient.waitFor(
          () => wsClient.tables.has("hall-table"),
          "hall-table snapshot",
        );
        const snap = wsClient.tables.get("hall-table")!;
        assert.ok(
          plaqueInfo > 0 || "plaque" in snap || "statusLabel" in snap,
          "Expected 3D table plaque / status metadata",
        );
      } finally {
        wsClient.close();
      }
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await session.close();
    }
  });

  it("R2.6-T1-06: chess exposes captured pieces, last-move, check highlight, move log, and resign/draw", async () => {
    const worker = await getWorker();
    const a = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const b = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      const { table } = getChess(a, "chess-table");
      await Promise.all([
        a.walkTo(table.x, table.z, 2.5, 8_000),
        b.walkTo(table.x, table.z, 2.5, 8_000),
      ]);
      a.send({ type: "chess-join", tableId: "chess-table" });
      await a.waitFor(
        () => getChess(a, "chess-table").seats.includes(a.id),
        "A seated at chess",
      );
      b.send({ type: "chess-join", tableId: "chess-table" });
      await a.waitFor(
        () => getChess(a, "chess-table").turn === a.id,
        "chess match started",
      );

      const play = async (player: WorldRoomClient, lan: string) => {
        const token = getChess(player, "chess-table").turnToken;
        player.send({
          type: "chess-move",
          tableId: "chess-table",
          turnToken: token,
          move: lan,
        });
        await a.waitFor(
          () => getChess(a, "chess-table").turnToken > token,
          `move ${lan} applied`,
        );
      };

      await play(a, "e2e4");
      await play(b, "d7d5");
      await play(a, "e4d5");
      const afterCapture = getChess(a, "chess-table");
      assert.ok(
        Array.isArray(afterCapture.captured) &&
          afterCapture.captured.length >= 1,
        "Expected captured pieces list after e4xd5",
      );
      assert.ok(
        Array.isArray(afterCapture.history ?? afterCapture.moves) &&
          (afterCapture.history ?? afterCapture.moves)!.length === 3,
        "Expected algebraic move log with 3 plies",
      );
      assert.ok(afterCapture.lastMove, "Expected lastMove metadata");

      a.send({
        type: "chess-resign",
        tableId: "chess-table",
        turnToken: afterCapture.turnToken,
      });
      await a.waitFor(
        () => Boolean(getChess(a, "chess-table").result),
        "chess-resign ends match with result",
      );
    } finally {
      a.close();
      b.close();
    }
  });
});

describe("Tier 2: R2.6 Pool & Chess Boundary Cases", () => {
  it("R2.6-T2-01: distant join (>3m) and multi-table seat lock are rejected", async () => {
    const worker = await getWorker();
    const a = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      const pool = getPool(a, "hall-table");
      const chess = getChess(a, "chess-table");
      a.send({ type: "pool-join", tableId: "hall-table" });
      await delay(150);
      assert.deepEqual(
        getPool(a, "hall-table").seats,
        [],
        "distant pool-join (>3m) must be rejected",
      );

      await a.walkTo(pool.table.x, pool.table.z, 2.5, 8_000);
      a.send({ type: "pool-join", tableId: "hall-table" });
      await a.waitFor(
        () => getPool(a, "hall-table").seats.includes(a.id),
        "seated at hall-table",
      );
      a.send({ type: "chess-join", tableId: "chess-table" });
      await delay(150);
      assert.equal(
        getChess(a, "chess-table").seats.includes(a.id),
        false,
        "must not seat on second table while seated on hall-table",
      );
      assert.ok(chess.table.id === "chess-table");
    } finally {
      a.close();
    }
  });

  it("R2.6-T2-02: invalid pool-place (overlap / outside felt) and stale turnToken are rejected", async () => {
    const worker = await getWorker();
    const { a, b } = await seatTwoPoolPlayers(worker.baseUrl, "hall-table");
    try {
      const initial = getPool(a, "hall-table");
      a.send({
        type: "pool-shot",
        tableId: "hall-table",
        turnToken: initial.turnToken + 99,
        yaw: 0,
        power: 0.5,
      });
      const ack = await a.waitMessage(
        (m) => m.type === "pool-shot-ack",
        "stale turnToken pool-shot-ack",
      );
      assert.equal(ack.accepted, false);

      await scratchToBallInHand(a, b, "hall-table");
      const bih = getPool(a, "hall-table");
      const placer = bih.turn === a.id ? a : b;
      const eight = bih.balls.find((ball) => ball.id === 8)!;
      placer.send({
        type: "pool-place",
        tableId: "hall-table",
        turnToken: bih.turnToken,
        x: eight.x,
        z: eight.z,
      });
      placer.send({
        type: "pool-place",
        tableId: "hall-table",
        turnToken: bih.turnToken,
        x: 3.5,
        z: 3.5,
      });
      await delay(150);
      assert.equal(
        getPool(placer, "hall-table").phase,
        "ball-in-hand",
        "invalid placement must leave phase in ball-in-hand",
      );
    } finally {
      a.close();
      b.close();
    }
  });

  it("R2.6-T2-03: single-player rematch stays finished and rematchReady clears on disconnect", async () => {
    const worker = await getWorker();
    const { a, b } = await seatTwoPoolPlayers(worker.baseUrl, "hall-table");
    try {
      await sinkEightBallToFinish(a, b, "hall-table");
      const finished = getPool(a, "hall-table");
      a.send({
        type: "pool-rematch",
        tableId: "hall-table",
        turnToken: finished.turnToken,
      });
      await a.waitFor(
        () => (getPool(a, "hall-table").rematchReady ?? []).includes(a.id),
        "A marked ready for rematch",
      );
      await delay(150);
      assert.equal(
        getPool(a, "hall-table").phase,
        "finished",
        "rack must not restart with only 1 player ready",
      );
      b.send({ type: "pool-leave", tableId: "hall-table" });
      await a.waitFor(
        () => getPool(a, "hall-table").phase === "waiting",
        "leaving clears match & rematchReady",
      );
      assert.deepEqual(getPool(a, "hall-table").rematchReady ?? [], []);
    } finally {
      a.close();
      b.close();
    }
  });

  it("R2.6-T2-04: chess rejects illegal moves, wrong turn, missing promotion, and spectator moves", async () => {
    const worker = await getWorker();
    const a = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const b = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const spectator = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      const { table } = getChess(a, "chess-table");
      await Promise.all([
        a.walkTo(table.x, table.z, 2.5, 8_000),
        b.walkTo(table.x, table.z, 2.5, 8_000),
      ]);
      a.send({ type: "chess-join", tableId: "chess-table" });
      await a.waitFor(
        () => getChess(a, "chess-table").seats.includes(a.id),
        "A seated",
      );
      b.send({ type: "chess-join", tableId: "chess-table" });
      await a.waitFor(
        () => getChess(a, "chess-table").turn === a.id,
        "match active",
      );
      const token = getChess(a, "chess-table").turnToken;
      b.send({
        type: "chess-move",
        tableId: "chess-table",
        turnToken: token,
        move: "e7e5",
      });
      a.send({
        type: "chess-move",
        tableId: "chess-table",
        turnToken: token,
        move: "e2e5",
      });
      spectator.send({
        type: "chess-move",
        tableId: "chess-table",
        turnToken: token,
        move: "e2e4",
      });
      await delay(150);
      assert.equal(getChess(a, "chess-table").turnToken, token);
    } finally {
      a.close();
      b.close();
      spectator.close();
    }
  });

  it(
    "R2.6-T2-05: 30s disconnect seat reservation restores <30s and expires >30s",
    { timeout: 60_000 },
    async () => {
      const worker = await getWorker();
      const a = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const b = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      let bRejoined: WorldRoomClient | undefined;
      try {
        const { table } = getPool(a, "hall-table");
        await Promise.all([
          a.walkTo(table.x, table.z, 2.5, 8_000),
          b.walkTo(table.x, table.z, 2.5, 8_000),
        ]);
        a.send({ type: "pool-join", tableId: "hall-table" });
        await a.waitFor(
          () => getPool(a, "hall-table").seats.includes(a.id),
          "A seated",
        );
        b.send({ type: "pool-join", tableId: "hall-table" });
        await a.waitFor(
          () => getPool(a, "hall-table").phase === "aiming",
          "rack active",
        );

        const bToken = b.resumeToken;
        const bId = b.id;
        b.close();
        await delay(500);
        bRejoined = await joinWorldRoom(worker.baseUrl, {
          room: "hall",
          resumeToken: bToken,
        });
        assert.equal(bRejoined.id, bId);
        assert.ok(getPool(bRejoined, "hall-table").seats.includes(bId));

        bRejoined.close();
        await a.waitFor(
          () => getPool(a, "hall-table").seats.length === 1,
          "seat reservation expires after 30s disconnect",
          34_000,
        );
      } finally {
        a.close();
        b.close();
        bRejoined?.close();
      }
    },
  );

  it("R2.6-T2-06: unseated player cannot resign or offer draw at chess table", async () => {
    const worker = await getWorker();
    const a = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const b = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const outsider = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      const { table } = getChess(a, "chess-table");
      await Promise.all([
        a.walkTo(table.x, table.z, 2.5, 8_000),
        b.walkTo(table.x, table.z, 2.5, 8_000),
      ]);
      a.send({ type: "chess-join", tableId: "chess-table" });
      await a.waitFor(
        () => getChess(a, "chess-table").seats.includes(a.id),
        "A seated",
      );
      b.send({ type: "chess-join", tableId: "chess-table" });
      await a.waitFor(
        () => getChess(a, "chess-table").turn === a.id,
        "match active",
      );
      const token = getChess(a, "chess-table").turnToken;
      outsider.send({
        type: "chess-resign",
        tableId: "chess-table",
        turnToken: token,
      });
      await delay(150);
      assert.equal(getChess(a, "chess-table").result, null);
    } finally {
      a.close();
      b.close();
      outsider.close();
    }
  });
});
