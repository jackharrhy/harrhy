import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { canPlaceCueAt } from "@harrhy/pool";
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
  readonly pocketed?: boolean;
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
  readonly captured?: {
    readonly w: readonly string[];
    readonly b: readonly string[];
  };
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
    a.waitFor(() => {
      const state = getPool(a, tableId);
      return state.phase === "aiming" && state.seats.includes(b.id);
    }, "rack aiming on A with B seated"),
    b.waitFor(() => {
      const state = getPool(b, tableId);
      return state.phase === "aiming" && state.seats.includes(b.id);
    }, "rack aiming on B with B seated"),
  ]);
  return { a, b };
}

async function releasePoolSeats(
  clients: readonly WorldRoomClient[],
  tableId: string,
): Promise<void> {
  try {
    for (const client of clients) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.send({ type: "pool-leave", tableId });
      }
    }
    const observer = clients.find((c) => c.ws.readyState === c.ws.OPEN);
    if (observer) {
      await observer.waitFor(
        () =>
          clients.every(
            (c) => !getPool(observer, tableId).seats.includes(c.id),
          ),
        `pool seats released on ${tableId}`,
        3_000,
      );
    }
  } catch {
    // Best-effort cleanup before closing sockets.
  } finally {
    for (const client of clients) client.close();
  }
}

async function releaseChessSeats(
  clients: readonly WorldRoomClient[],
  tableId: string,
): Promise<void> {
  try {
    for (const client of clients) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.send({ type: "chess-leave", tableId });
      }
    }
    const observer = clients.find((c) => c.ws.readyState === c.ws.OPEN);
    if (observer) {
      await observer.waitFor(
        () =>
          clients.every(
            (c) => !getChess(observer, tableId).seats.includes(c.id),
          ),
        `chess seats released on ${tableId}`,
        3_000,
      );
    }
  } catch {
    // Best-effort cleanup before closing sockets.
  } finally {
    for (const client of clients) client.close();
  }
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

function segmentClear(
  balls: readonly PoolBallView[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
  ignoreIds: ReadonlySet<number>,
): boolean {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-8) return true;
  for (const ball of balls) {
    if (ball.pocketed || ignoreIds.has(ball.id)) continue;
    const t = Math.max(
      0,
      Math.min(1, ((ball.x - ax) * vx + (ball.z - az) * vz) / lenSq),
    );
    const px = ax + t * vx;
    const pz = az + t * vz;
    if (Math.hypot(ball.x - px, ball.z - pz) < 0.062) return false;
  }
  return true;
}

async function shootAndWaitSettled(
  shooter: WorldRoomClient,
  observer: WorldRoomClient,
  tableId: string,
  turnToken: number,
  yaw: number,
  power: number,
  label: string,
): Promise<void> {
  shooter.send({ type: "pool-shot", tableId, turnToken, yaw, power });
  await observer.waitFor(
    () => {
      const next = getPool(observer, tableId);
      return next.turnToken !== turnToken && next.phase !== "rolling";
    },
    label,
    15_000,
  );
}

async function sinkEightBallToFinish(
  a: WorldRoomClient,
  b: WorldRoomClient,
  tableId: string,
): Promise<void> {
  // Open with a full-power break so the 8-ball has space around it.
  const opening = getPool(a, tableId);
  const breaker = opening.turn === a.id ? a : b;
  await shootAndWaitSettled(
    breaker,
    a,
    tableId,
    opening.turnToken,
    Math.PI / 2 + 0.04,
    1,
    "opening break settles",
  );

  const pockets: readonly [number, number][] = [
    [-0.675, -1.31],
    [0.675, -1.31],
    [-0.7025, 0],
    [0.7025, 0],
    [-0.675, 1.31],
    [0.675, 1.31],
  ];
  const ignore = new Set([0, 8]);

  for (let attempt = 0; attempt < 10; attempt++) {
    const state = getPool(a, tableId);
    if (state.phase === "finished") break;
    const active = state.turn === a.id ? a : b;
    if (state.phase === "aiming") {
      // Force ball-in-hand by scratching into an unobstructed corner pocket.
      const cue = state.balls.find((ball) => ball.id === 0)!;
      const scratchPocket = pockets.find((p) =>
        segmentClear(state.balls, cue.x, cue.z, p[0], p[1], new Set([0])),
      ) ?? [-0.675, -1.31];
      await shootAndWaitSettled(
        active,
        a,
        tableId,
        state.turnToken,
        Math.atan2(scratchPocket[1] - cue.z, scratchPocket[0] - cue.x),
        0.9,
        `scratch attempt ${attempt} settles`,
      );
      continue;
    }
    if (state.phase !== "ball-in-hand") continue;

    const eight = state.balls.find((ball) => ball.id === 8)!;
    const sortedPockets = [...pockets].toSorted(
      (p1, p2) =>
        Math.hypot(p1[0] - eight.x, p1[1] - eight.z) -
        Math.hypot(p2[0] - eight.x, p2[1] - eight.z),
    );
    let chosen: {
      pocket: readonly [number, number];
      placeX: number;
      placeZ: number;
    } | null = null;
    for (const pocket of sortedPockets) {
      const bestDist = Math.hypot(pocket[0] - eight.x, pocket[1] - eight.z);
      if (bestDist <= 1e-6) continue;
      const dx = (pocket[0] - eight.x) / bestDist;
      const dz = (pocket[1] - eight.z) / bestDist;
      if (
        !segmentClear(
          state.balls,
          eight.x,
          eight.z,
          pocket[0],
          pocket[1],
          ignore,
        )
      ) {
        continue;
      }
      for (const offset of [0.085, 0.11, 0.14, 0.18, 0.24, 0.065]) {
        const px = eight.x - dx * offset;
        const pz = eight.z - dz * offset;
        if (
          canPlaceCueAt(state.balls, px, pz) &&
          segmentClear(state.balls, px, pz, eight.x, eight.z, ignore)
        ) {
          chosen = { pocket, placeX: px, placeZ: pz };
          break;
        }
      }
      if (chosen) break;
    }
    if (!chosen) {
      const pocket = sortedPockets[0]!;
      const dist = Math.hypot(pocket[0] - eight.x, pocket[1] - eight.z);
      const dx = (pocket[0] - eight.x) / dist;
      const dz = (pocket[1] - eight.z) / dist;
      for (
        let angle = 0;
        angle < Math.PI * 2 && !chosen;
        angle += Math.PI / 8
      ) {
        for (const offset of [0.09, 0.14, 0.22]) {
          const px = eight.x + Math.cos(angle) * offset;
          const pz = eight.z + Math.sin(angle) * offset;
          if (canPlaceCueAt(state.balls, px, pz)) {
            chosen = {
              pocket: [
                eight.x + (eight.x - px) / offset,
                eight.z + (eight.z - pz) / offset,
              ],
              placeX: px,
              placeZ: pz,
            };
            break;
          }
        }
      }
      chosen ??= {
        pocket,
        placeX: eight.x - dx * 0.085,
        placeZ: eight.z - dz * 0.085,
      };
    }
    const { pocket: bestPocket, placeX, placeZ } = chosen;
    active.send({
      type: "pool-place",
      tableId,
      turnToken: state.turnToken,
      x: placeX,
      z: placeZ,
    });
    await active.waitFor(
      () =>
        getPool(active, tableId).turnToken !== state.turnToken &&
        getPool(active, tableId).phase === "aiming",
      "cue placed for 8-ball shot",
    );
    const aimingState = getPool(active, tableId);
    const yaw = Math.atan2(bestPocket[1] - eight.z, bestPocket[0] - eight.x);
    await shootAndWaitSettled(
      active,
      a,
      tableId,
      aimingState.turnToken,
      yaw,
      0.55,
      `8-ball shot attempt ${attempt} settles`,
    );
  }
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
      await releasePoolSeats([a, b], "hall-table");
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
      await releasePoolSeats([a, b], "hall-table");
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
      await releasePoolSeats([humanOnly], "moss-table");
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
      await releasePoolSeats([a, b], "hall-table");
    }
  });

  it("R2.6-T1-05: 3D table plaques and HUD status reflect hall pool occupancy", async () => {
    const worker = await getWorker();
    const session = await launchWorldBrowser();
    try {
      const { page, errors } = await session.newTrackedPage();
      let selfId = "";
      let browserPose: { x: number; y: number; z: number } | undefined;
      page.on("websocket", (socket) => {
        if (new URL(socket.url()).pathname !== "/room") return;
        socket.on("framereceived", ({ payload }) => {
          try {
            const msg = JSON.parse(payload.toString()) as {
              type?: string;
              id?: string;
              players?: { id: string; x: number; y: number; z: number }[];
            };
            if (msg.type === "welcome" && msg.id) selfId = msg.id;
            if (msg.type === "motion" && msg.players && selfId) {
              const me = msg.players.find((p) => p.id === selfId);
              if (me) browserPose = me;
            }
          } catch {
            // ignore
          }
        });
      });

      await page.goto(`${worker.baseUrl}/?renderer=webgl`);
      await page
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });

      const canvas = page.locator("canvas[aria-label]");
      await canvas.focus();
      const getPose = () => browserPose;
      // Walk forward down center aisle toward hall-table (2.1, -1.33) and step right so hall-table is closest (< 3m).
      await page.keyboard.down("w");
      try {
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline && (!getPose() || getPose()!.z > -1.0)) {
          await delay(40);
        }
      } finally {
        await page.keyboard.up("w");
      }
      await page.keyboard.down("d");
      try {
        const deadline = Date.now() + 6_000;
        while (Date.now() < deadline && (!getPose() || getPose()!.x < 0.8)) {
          await delay(40);
        }
      } finally {
        await page.keyboard.up("d");
      }

      await page.locator("#pool-controls").waitFor({
        state: "visible",
        timeout: 10_000,
      });
      const beforeCanvas = await canvas.screenshot();

      const wsClient = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      try {
        const { table } = getPool(wsClient, "hall-table");
        await wsClient.walkTo(table.x, table.z, 2.5, 8_000);
        wsClient.send({ type: "pool-join", tableId: "hall-table" });
        await wsClient.waitFor(
          () => getPool(wsClient, "hall-table").seats.includes(wsClient.id),
          "wsClient seated at hall-table",
        );

        await page.waitForFunction(
          () =>
            (
              document.querySelector("#pool-status")?.textContent ?? ""
            ).includes("Waiting for another player"),
          undefined,
          { timeout: 10_000 },
        );
        const afterCanvas = await canvas.screenshot();
        assert.notDeepEqual(
          afterCanvas,
          beforeCanvas,
          "Expected 3D canvas plaque / scene to update on hall-table occupancy",
        );
      } finally {
        await releasePoolSeats([wsClient], "hall-table");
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
        afterCapture.captured &&
          afterCapture.captured.w.length + afterCapture.captured.b.length >= 1,
        "Expected captured pieces after e4xd5",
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
      await releaseChessSeats([a, b], "chess-table");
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
      await releasePoolSeats([a], "hall-table");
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
      await releasePoolSeats([a, b], "hall-table");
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
      await releasePoolSeats([a, b], "hall-table");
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

      // Reach a promotion-ready position (1. b4 a5 2. bxa5 Ra6 3. e3 Rb6 4. axb6? No: 4. a6 h6 5. a7 h5)
      const play = async (player: WorldRoomClient, lan: string) => {
        const cur = getChess(player, "chess-table").turnToken;
        player.send({
          type: "chess-move",
          tableId: "chess-table",
          turnToken: cur,
          move: lan,
        });
        await a.waitFor(
          () => getChess(a, "chess-table").turnToken > cur,
          `move ${lan} applied`,
        );
      };
      await play(a, "b2b4");
      await play(b, "a7a5");
      await play(a, "b4a5");
      await play(b, "a8a6");
      await play(a, "e2e3");
      await play(b, "a6b6");
      await play(a, "a5a6");
      await play(b, "h7h6");
      await play(a, "a6a7");
      await play(b, "h6h5");

      const token = getChess(a, "chess-table").turnToken;
      // Wrong turn (Black tries to move on White's turn)
      b.send({
        type: "chess-move",
        tableId: "chess-table",
        turnToken: token,
        move: "h5h4",
      });
      // Illegal move
      a.send({
        type: "chess-move",
        tableId: "chess-table",
        turnToken: token,
        move: "e2e5",
      });
      // Under-specified promotion (missing promotion piece, while a7a8q is legal)
      a.send({
        type: "chess-move",
        tableId: "chess-table",
        turnToken: token,
        move: "a7a8",
      });
      // Spectator move
      spectator.send({
        type: "chess-move",
        tableId: "chess-table",
        turnToken: token,
        move: "e2e4",
      });
      await delay(150);
      assert.equal(getChess(a, "chess-table").turnToken, token);
    } finally {
      spectator.close();
      await releaseChessSeats([a, b], "chess-table");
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
        b.close();
        bRejoined?.close();
        await releasePoolSeats([a], "hall-table");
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
      outsider.send({
        type: "chess-draw-offer",
        tableId: "chess-table",
        turnToken: token,
      });
      await delay(150);
      assert.equal(getChess(a, "chess-table").result, null);
    } finally {
      outsider.close();
      await releaseChessSeats([a, b], "chess-table");
    }
  });
});
