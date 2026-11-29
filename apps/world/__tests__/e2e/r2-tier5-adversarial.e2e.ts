import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  connectRadioSocket,
  createWavBytes,
  joinWorldRoom,
  launchWorldBrowser,
  startMock4ormServer,
  startMockRefServer,
  startMockSlidesServer,
  startWorldWorker,
  type Mock4ormServer,
  type MockRefServer,
  type MockSlidesServer,
  type WorldRoomClient,
  type WorldWorkerHandle,
} from "./lib/harness.ts";

interface Tier5Context {
  readonly mock4orm: Mock4ormServer;
  readonly mockRef: MockRefServer;
  readonly mockSlides: MockSlidesServer;
  readonly worker: WorldWorkerHandle;
}

let contextPromise: Promise<Tier5Context> | null = null;

function getTier5Context(): Promise<Tier5Context> {
  contextPromise ??= (async () => {
    const mock4orm = await startMock4ormServer();
    const mockRef = await startMockRefServer();
    const mockSlides = await startMockSlidesServer();
    try {
      const worker = await startWorldWorker({
        origin4orm: mock4orm.origin,
        originRef: mockRef.origin,
        originSlides: mockSlides.origin,
      });
      return { mock4orm, mockRef, mockSlides, worker };
    } catch (error) {
      await mock4orm.close();
      await mockRef.close();
      await mockSlides.close();
      throw error;
    }
  })();
  return contextPromise;
}

after(async () => {
  if (!contextPromise) return;
  const ctx = await contextPromise.catch(() => null);
  if (!ctx) return;
  await ctx.worker.stop();
  await ctx.mock4orm.close();
  await ctx.mockRef.close();
  await ctx.mockSlides.close();
});

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Failed to allocate port")));
        return;
      }
      server.close(() => resolve(addr.port));
    });
  });
}

async function createAndReserveTrack(
  baseUrl: string,
  slug: string,
  sizeBytes: number,
  name = "t5-track.wav",
  mediaType = "audio/wav",
): Promise<string> {
  await fetch(`${baseUrl}/radio/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ slug, name: `Room ${slug}` }),
  });
  const reserve = await fetch(
    `${baseUrl}/radio/rooms/${encodeURIComponent(slug)}/tracks`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({ name, mediaType, sizeBytes }),
    },
  );
  assert.equal(reserve.status, 201);
  const { track } = (await reserve.json()) as {
    readonly track: { readonly id: string };
  };
  return track.id;
}

function getPool(
  client: WorldRoomClient,
  tableId: string,
): {
  readonly table: {
    readonly id: string;
    readonly x: number;
    readonly z: number;
  };
  readonly seats: readonly string[];
  readonly phase: string;
} {
  const raw = client.tables.get(tableId);
  assert.ok(raw && raw.type === "pool", `Missing pool table '${tableId}'`);
  return raw as unknown as {
    readonly table: {
      readonly id: string;
      readonly x: number;
      readonly z: number;
    };
    readonly seats: readonly string[];
    readonly phase: string;
  };
}

function getChess(
  client: WorldRoomClient,
  tableId: string,
): {
  readonly table: {
    readonly id: string;
    readonly x: number;
    readonly z: number;
  };
  readonly seats: readonly string[];
  readonly turn: string | null;
  readonly turnToken: number;
  readonly moves: readonly string[];
} {
  const raw = client.tables.get(tableId);
  assert.ok(raw && raw.type === "chess", `Missing chess table '${tableId}'`);
  return raw as unknown as {
    readonly table: {
      readonly id: string;
      readonly x: number;
      readonly z: number;
    };
    readonly seats: readonly string[];
    readonly turn: string | null;
    readonly turnToken: number;
    readonly moves: readonly string[];
  };
}

describe("Tier 5: R2 Adversarial Security, Concurrency, Lifecycle & DOM Hardening", () => {
  it("T5-R2-01 (Tier 5): Radio bounds NTP DoS probes, blocks premature TRACK_ENDED, and 4009 kick unblocks SCHEDULED_PLAY immediately", async () => {
    const { worker } = await getTier5Context();
    const slug = `t5-radio-${randomUUID().slice(0, 8)}`;
    const wav = createWavBytes(250);
    const trackId = await createAndReserveTrack(
      worker.baseUrl,
      slug,
      wav.byteLength,
    );
    const put = await fetch(
      `${worker.baseUrl}/radio/rooms/${slug}/tracks/${trackId}/content`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "audio/wav",
          "Content-Length": String(wav.byteLength),
          Origin: worker.baseUrl,
        },
        body: new Uint8Array(wav),
      },
    );
    assert.equal(put.status, 200);

    const c1 = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    const c2 = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    try {
      c1.send({ type: "JOIN", clientId: "t5-c1" });
      await c1.waitMessage((m) => m.type === "ROOM_STATE", "c1 ROOM_STATE");

      // Send extreme NTP probe values while c1 is alone and verify SCHEDULED_PLAY stays bounded
      c1.send({
        type: "NTP_REQUEST",
        t0: Date.now(),
        clientRTT: 1e15,
        clientCompensationMs: 1e15,
        clientNudgeMs: -1e15,
        probeGroupId: 1,
        probeGroupIndex: 0,
      });
      await c1.waitMessage((m) => m.type === "NTP_RESPONSE", "NTP_RESPONSE");
      c1.send({ type: "PLAY", trackId, trackTimeSeconds: 0 });
      await c1.waitMessage((m) => m.type === "LOAD_TRACK", "c1 LOAD_TRACK");
      c1.send({ type: "TRACK_READY", trackId });
      const boundedPlay = await c1.waitMessage(
        (m) => m.type === "SCHEDULED_PLAY",
        "bounded SCHEDULED_PLAY",
      );
      const execDelta = Number(boundedPlay.serverTimeToExecute) - Date.now();
      assert.ok(
        execDelta < 15_000,
        `Expected serverTimeToExecute within 15s, got delta=${execDelta}ms`,
      );

      // Premature TRACK_ENDED before serverTimeToExecute must be ignored
      c1.send({ type: "TRACK_ENDED", trackId, trackTimeSeconds: 0 });
      await delay(120);
      const snapRes = await fetch(`${worker.baseUrl}/radio/rooms/${slug}`);
      const snap = (await snapRes.json()) as {
        readonly playback?: { readonly type?: string };
      };
      assert.equal(snap.playback?.type, "playing");

      // Now connect c2, start a new PLAY where only c1 acks TRACK_READY, then kick c2 via >16 KiB frame (4009)
      c2.send({ type: "JOIN", clientId: "t5-c2" });
      await c2.waitMessage((m) => m.type === "ROOM_STATE", "c2 ROOM_STATE");

      c1.messages.length = 0;
      c1.send({ type: "PLAY", trackId, trackTimeSeconds: 0 });
      await c1.waitMessage((m) => m.type === "LOAD_TRACK", "second LOAD_TRACK");
      c1.send({ type: "TRACK_READY", trackId });
      await c1.waitMessage(
        (m) => m.type === "TRACK_BUFFERING",
        "TRACK_BUFFERING before kick",
      );
      c1.messages.length = 0;

      const kickStart = Date.now();
      c2.ws.send("x".repeat(16 * 1024 + 1));
      const closeEv = await c2.waitClose(3_000);
      assert.equal(closeEv.code, 4009);

      const presenceAfterKick = await c1.waitMessage(
        (m) =>
          m.type === "PRESENCE" &&
          Array.isArray(m.clients) &&
          m.clients.length === 1,
        "PRESENCE drops kicked socket immediately",
        1_200,
      );
      assert.equal((presenceAfterKick.clients as unknown[]).length, 1);

      const flushedPlay = await c1.waitMessage(
        (m) => m.type === "SCHEDULED_PLAY",
        "SCHEDULED_PLAY flushes immediately on 4009 kick before 3s alarm",
        1_200,
      );
      const flushMs = Date.now() - kickStart;
      assert.equal(flushedPlay.trackId, trackId);
      assert.ok(
        flushMs < 1_500,
        `Expected immediate SCHEDULED_PLAY flush (<1500ms), took ${flushMs}ms`,
      );
    } finally {
      c1.close();
      c2.close();
    }
  });

  it("T5-R2-02 (Tier 5): Radio concurrent PUT race, chunked oversized PUT rejection, and malformed Range resilience", async () => {
    const { worker } = await getTier5Context();
    const slug = `t5-put-${randomUUID().slice(0, 8)}`;
    const wav = createWavBytes(200);

    // 1. Concurrent valid + invalid PUT /content never leaves a completed track with missing R2 media
    for (let i = 0; i < 3; i++) {
      const trackId = await createAndReserveTrack(
        worker.baseUrl,
        slug,
        wav.byteLength,
        `race-${i}.wav`,
      );
      const url = `${worker.baseUrl}/radio/rooms/${slug}/tracks/${trackId}/content`;
      const [validRes, invalidRes] = await Promise.all([
        fetch(url, {
          method: "PUT",
          headers: {
            "Content-Type": "audio/wav",
            "Content-Length": String(wav.byteLength),
            Origin: worker.baseUrl,
          },
          body: new Uint8Array(wav),
        }),
        fetch(url, {
          method: "PUT",
          headers: {
            "Content-Type": "audio/wav",
            Origin: worker.baseUrl,
          },
          body: new Uint8Array([1, 2, 3, 4]),
        }),
      ]);
      assert.ok(validRes.status < 500 && invalidRes.status < 500);
      const snap = (await (
        await fetch(`${worker.baseUrl}/radio/rooms/${slug}`)
      ).json()) as {
        readonly tracks: readonly {
          readonly id: string;
          readonly upload?: { readonly status?: string };
        }[];
      };
      const record = snap.tracks.find((t) => t.id === trackId);
      assert.ok(record, "Track must exist in room snapshot");
      if (!record.upload) {
        const mediaRes = await fetch(
          `${worker.baseUrl}/radio/media/${slug}/${trackId}`,
        );
        assert.equal(
          mediaRes.status,
          200,
          "Completed track must never lose its R2 object to a concurrent failing PUT",
        );
        assert.deepEqual(Buffer.from(await mediaRes.arrayBuffer()), wav);
      }
    }

    // 2. Chunked PUT exceeding sizeBytes without Content-Length returns 400 and leaves no R2 object
    const chunkedId = await createAndReserveTrack(
      worker.baseUrl,
      slug,
      64,
      "chunked.wav",
    );
    const oversizedChunked = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(64));
        controller.enqueue(new Uint8Array(64));
        controller.close();
      },
    });
    const chunkedPut = await fetch(
      `${worker.baseUrl}/radio/rooms/${slug}/tracks/${chunkedId}/content`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "audio/wav",
          Origin: worker.baseUrl,
        },
        body: oversizedChunked,
        duplex: "half",
      } as RequestInit,
    );
    assert.equal(chunkedPut.status, 400);
    const chunkedMedia = await fetch(
      `${worker.baseUrl}/radio/media/${slug}/${chunkedId}`,
    );
    assert.equal(chunkedMedia.status, 404);

    // 3. Malformed Range headers never return 500
    const rangeTrackId = await createAndReserveTrack(
      worker.baseUrl,
      slug,
      wav.byteLength,
      "range.wav",
    );
    const rangePut = await fetch(
      `${worker.baseUrl}/radio/rooms/${slug}/tracks/${rangeTrackId}/content`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "audio/wav",
          "Content-Length": String(wav.byteLength),
          Origin: worker.baseUrl,
        },
        body: new Uint8Array(wav),
      },
    );
    assert.equal(rangePut.status, 200);
    for (const badRange of [
      "bytes=abc-def",
      "bytes=0-1, 2-3",
      "bytes=-0",
      "bytes=5-2",
      "items=0-5",
    ]) {
      const res = await fetch(
        `${worker.baseUrl}/radio/media/${slug}/${rangeTrackId}`,
        { headers: { Range: badRange } },
      );
      assert.ok(
        res.status === 416 || res.status === 200 || res.status === 206,
        `Unexpected status ${res.status} for Range: ${badRange}`,
      );
      await res.arrayBuffer();
    }
  });

  it("T5-R2-03 (Tier 5): surfaces.ts enforces media byte cap on 21 MiB chunked stream without Content-Length", async () => {
    const port = await getFreePort();
    const originRef = `http://127.0.0.1:${port}`;
    const bigServer = createHttpServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "image/png" });
      const chunk = Buffer.alloc(1024 * 1024, 0x41);
      let sent = 0;
      const push = () => {
        while (sent < 21) {
          sent += 1;
          if (!res.write(chunk)) {
            res.once("drain", push);
            return;
          }
        }
        res.end();
      };
      push();
    });
    await new Promise<void>((resolve) =>
      bigServer.listen(port, "127.0.0.1", resolve),
    );
    const isolated = await startWorldWorker({ originRef });
    try {
      let receivedBytes = 0;
      let rejectedOrAborted = false;
      try {
        const res = await fetch(
          `${isolated.baseUrl}/surfaces/ref/media/default/a1`,
          { signal: AbortSignal.timeout(15_000) },
        );
        if (res.status === 502) {
          rejectedOrAborted = true;
        } else {
          const buf = new Uint8Array(await res.arrayBuffer());
          receivedBytes = buf.byteLength;
          if (receivedBytes <= 20 * 1024 * 1024) {
            rejectedOrAborted = true;
          }
        }
      } catch {
        rejectedOrAborted = true;
      }
      assert.equal(
        rejectedOrAborted,
        true,
        `Expected 502 or aborted/truncated stream (<21 MiB), got 200 with ${receivedBytes} bytes`,
      );
      assert.ok(
        receivedBytes <= 20 * 1024 * 1024,
        `Must never stream >20 MiB (${receivedBytes} bytes)`,
      );
    } finally {
      await isolated.stop();
      bigServer.closeAllConnections();
      await new Promise<void>((resolve) => bigServer.close(() => resolve()));
    }
  });

  it("T5-R2-04 (Tier 5): browser #surface-drawer reflects mid-session 503 outage, initial 503 (never stuck on Loading), and recovery", async () => {
    const { mock4orm, mockRef, mockSlides, worker } = await getTier5Context();
    mock4orm.setMode("ok");
    mockRef.setMode("ok");
    mockSlides.setMode("ok");

    const browser = await launchWorldBrowser();
    try {
      // 1. Mid-session upstream 503 in Hall: opening drawer within <5s shows Offline (not stale Live) and recovers on refresh
      const { page, errors } = await browser.newTrackedPage();
      await page.goto(`${worker.baseUrl}/?renderer=webgl`);
      await page
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });

      mock4orm.setMode("error503");
      mockRef.setMode("error503");

      const canvas = page.locator("canvas[aria-label]");
      await canvas.focus();
      await page.keyboard.down("a");
      try {
        await page
          .locator("#interact-hint")
          .filter({ hasText: /4orm/i })
          .waitFor({ state: "visible", timeout: 10_000 });
      } finally {
        await page.keyboard.up("a");
      }
      await page.keyboard.press("e");
      await page
        .locator("#surface-drawer")
        .waitFor({ state: "visible", timeout: 8_000 });
      await page.waitForFunction(
        () =>
          document.querySelector("#surface-status")?.textContent === "Offline",
        undefined,
        { timeout: 12_000 },
      );
      assert.match(
        (await page.locator("#surface-body").textContent()) ?? "",
        /could not be reached/i,
      );

      await page.locator("#surface-refresh").click();
      await page.waitForFunction(
        () =>
          document.querySelector("#surface-status")?.textContent === "Offline",
        undefined,
        { timeout: 12_000 },
      );

      mock4orm.setMode("ok");
      mockRef.setMode("ok");
      await page.locator("#surface-refresh").click();
      await page.waitForFunction(
        () =>
          (
            document.querySelector("#surface-status")?.textContent ?? ""
          ).startsWith("Live") &&
          /Alice Zine Poster|zine|@alice/i.test(
            document.querySelector("#surface-body")?.textContent ?? "",
          ),
        undefined,
        { timeout: 8_000 },
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);

      // 2. Initial /surfaces/4orm HTTP 503 on /rooms/street must flip #surface-status to Offline (never stuck on Loading…)
      const { page: streetPage, errors: streetErrors } =
        await browser.newTrackedPage();
      await streetPage.route("**/surfaces/4orm*", (route) =>
        route.fulfill({ status: 503, body: "Service Unavailable" }),
      );
      await streetPage.goto(`${worker.baseUrl}/rooms/street?renderer=webgl`);
      await streetPage
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });
      const streetCanvas = streetPage.locator(".world-street-layer");
      await streetCanvas.focus();
      await streetPage.keyboard.down("w");
      try {
        await streetPage
          .locator("#interact-hint")
          .filter({ hasText: /4orm/i })
          .waitFor({ state: "visible", timeout: 10_000 });
      } finally {
        await streetPage.keyboard.up("w");
      }
      await streetPage.keyboard.press("e");
      await streetPage
        .locator("#surface-drawer")
        .waitFor({ state: "visible", timeout: 8_000 });
      await streetPage.waitForFunction(
        () =>
          document.querySelector("#surface-status")?.textContent === "Offline",
        undefined,
        { timeout: 8_000 },
      );
      assert.match(
        (await streetPage.locator("#surface-body").textContent()) ?? "",
        /could not be reached/i,
      );
      assert.deepEqual(streetErrors.pageErrors, []);
      assert.deepEqual(streetErrors.cspErrors, []);
    } finally {
      mock4orm.setMode("ok");
      mockRef.setMode("ok");
      mockSlides.setMode("ok");
      await browser.close();
    }
  });

  it(
    "T5-R2-05 (Tier 5): WorldRoomCell 30s ungraceful-close seat retention on chess-table + moss-table, #room-nav seat leave, and malformed bundle/table WS frames",
    { timeout: 60_000 },
    async () => {
      const { worker } = await getTier5Context();

      // 1. Concurrent 30s ungraceful-close seat retention & expiry on chess-table + moss-table
      const chessA = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const chessB = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const mossPlayer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      const mossObs = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      let chessBRejoin: WorldRoomClient | undefined;
      let mossRejoin: WorldRoomClient | undefined;
      try {
        const chessTable = getChess(chessA, "chess-table").table;
        const mossTable = getPool(mossPlayer, "moss-table").table;
        await Promise.all([
          chessA.walkTo(chessTable.x, chessTable.z, 2.5, 8_000),
          chessB.walkTo(chessTable.x, chessTable.z, 2.5, 8_000),
          mossPlayer.walkTo(mossTable.x, mossTable.z, 2.5, 8_000),
        ]);

        chessA.send({ type: "chess-join", tableId: "chess-table" });
        await chessA.waitFor(
          () => getChess(chessA, "chess-table").seats.includes(chessA.id),
          "chessA seated",
        );
        chessB.send({ type: "chess-join", tableId: "chess-table" });
        await chessA.waitFor(
          () => getChess(chessA, "chess-table").turn === chessA.id,
          "chess match active",
        );
        const token = getChess(chessA, "chess-table").turnToken;
        chessA.send({
          type: "chess-move",
          tableId: "chess-table",
          turnToken: token,
          move: "e2e4",
        });
        await chessB.waitFor(
          () => getChess(chessB, "chess-table").moves.length === 1,
          "e4 recorded",
        );

        mossPlayer.send({
          type: "pool-join",
          tableId: "moss-table",
          withBot: true,
        });
        await mossObs.waitFor(
          () =>
            getPool(mossObs, "moss-table").seats.includes(mossPlayer.id) &&
            getPool(mossObs, "moss-table").seats.length === 2,
          "mossPlayer seated with Moss",
        );

        // Ungraceful close and reconnect <30s
        const chessBToken = chessB.resumeToken;
        const chessBId = chessB.id;
        const mossToken = mossPlayer.resumeToken;
        const mossId = mossPlayer.id;
        chessB.close();
        mossPlayer.close();
        await delay(400);

        [chessBRejoin, mossRejoin] = await Promise.all([
          joinWorldRoom(worker.baseUrl, {
            room: "hall",
            resumeToken: chessBToken,
          }),
          joinWorldRoom(worker.baseUrl, {
            room: "hall",
            resumeToken: mossToken,
          }),
        ]);
        assert.equal(chessBRejoin.id, chessBId);
        assert.ok(
          getChess(chessBRejoin, "chess-table").seats.includes(chessBId),
        );
        assert.deepEqual(getChess(chessBRejoin, "chess-table").moves, ["e4"]);
        assert.equal(mossRejoin.id, mossId);
        assert.ok(getPool(mossRejoin, "moss-table").seats.includes(mossId));

        // Ungraceful close and wait >30s -> both reservations expire
        chessBRejoin.close();
        mossRejoin.close();
        await Promise.all([
          chessA.waitFor(
            () => {
              const state = getChess(chessA, "chess-table");
              return (
                state.seats.length === 1 &&
                state.seats[0] === chessA.id &&
                state.moves.length === 0 &&
                state.turn === null
              );
            },
            "chess-table seat reservation expires after 30s",
            34_000,
          ),
          mossObs.waitFor(
            () => getPool(mossObs, "moss-table").seats.length === 0,
            "moss-table seat reservation expires after 30s",
            34_000,
          ),
        ]);
      } finally {
        if (chessA.ws.readyState === chessA.ws.OPEN) {
          chessA.send({ type: "chess-leave", tableId: "chess-table" });
          await chessA
            .waitFor(
              () => !getChess(chessA, "chess-table").seats.includes(chessA.id),
              "chessA left chess-table",
              3_000,
            )
            .catch(() => {});
        }
        chessB.close();
        chessBRejoin?.close();
        chessA.close();
        mossPlayer.close();
        mossRejoin?.close();
        mossObs.close();
      }

      // 2. Browser #room-nav navigation while seated at chess-table cleanly releases seat immediately
      const browser = await launchWorldBrowser();
      const navObs = await joinWorldRoom(worker.baseUrl, { room: "hall" });
      try {
        const chessTable = getChess(navObs, "chess-table").table;
        const { page, errors } = await browser.newTrackedPage();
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
        await page.keyboard.down("w");
        try {
          const deadline = Date.now() + 10_000;
          while (
            Date.now() < deadline &&
            (!getPose() || getPose()!.z > chessTable.z + 0.5)
          ) {
            await delay(40);
          }
        } finally {
          await page.keyboard.up("w");
        }
        await page.keyboard.down("a");
        try {
          const deadline = Date.now() + 8_000;
          while (
            Date.now() < deadline &&
            (!getPose() ||
              Math.hypot(
                getPose()!.x - chessTable.x,
                getPose()!.z - chessTable.z,
              ) > 2.4)
          ) {
            await delay(40);
          }
        } finally {
          await page.keyboard.up("a");
        }
        await page
          .locator("#chess-controls")
          .waitFor({ state: "visible", timeout: 10_000 });
        await page.locator("#chess-join").click();
        await page.waitForFunction(
          () =>
            !(document.querySelector("#chess-leave") as HTMLElement | null)
              ?.hidden,
          undefined,
          { timeout: 10_000 },
        );
        await navObs.waitFor(
          () => getChess(navObs, "chess-table").seats.length === 1,
          "browser player seated at chess-table",
          10_000,
        );
        await page.locator('#room-nav a[data-room-target="street"]').click();
        await page
          .locator("#status")
          .filter({ hasText: /Street/i })
          .waitFor({ timeout: 15_000 });
        await navObs.waitFor(
          () => getChess(navObs, "chess-table").seats.length === 0,
          "#room-nav navigation cleanly leaves seated table immediately",
          5_000,
        );
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
      } finally {
        navObs.close();
        await browser.close();
      }

      // 3. Malformed manipulation-request / portal-enter / invalid JSON + rapid systems-garden disconnect
      const gardenTransient = await joinWorldRoom(worker.baseUrl, {
        room: "systems-garden",
      });
      gardenTransient.close();
      await delay(50);

      const garden = await joinWorldRoom(worker.baseUrl, {
        room: "systems-garden",
      });
      try {
        garden.ws.send("{invalid-json");
        garden.ws.send(
          JSON.stringify({
            type: "manipulation-request",
            protocolVersion: 7,
            worldEpoch: garden.worldEpoch,
            requestId: 101,
            target: { index: 1, generation: 1 },
            authorityVersion: 1,
            localAnchor: { x: null, y: 0, z: 0 },
            holdDistance: null,
          }),
        );
        garden.ws.send(
          JSON.stringify({
            type: "manipulation-request",
            protocolVersion: 7,
            worldEpoch: 999,
            requestId: 102,
            target: { index: 1, generation: 1 },
            authorityVersion: 1,
            localAnchor: { x: 0, y: 0, z: 0 },
            holdDistance: 1.5,
          }),
        );
        const denied = await garden.waitMessage(
          (m) => m.type === "manipulation-denied" && m.requestId === 102,
          "worldEpoch mismatch yields manipulation-denied",
        );
        assert.equal(denied.reason, "stale");

        garden.ws.send(
          JSON.stringify({
            type: "portal-enter",
            portalId: 123,
            targetRoom: "../etc",
          }),
        );
        const seq = garden.sendInput({ forward: 0.3 });
        await garden.waitMessage(
          (m) =>
            m.type === "bundle-states" &&
            typeof m.acks === "object" &&
            m.acks !== null &&
            Object.values(m.acks as Record<string, number>).some(
              (ack) => ack >= seq,
            ),
          "systems-garden remains responsive after malformed WS frames",
        );
      } finally {
        garden.close();
      }
    },
  );

  it(
    "T5-R2-06 (Tier 5): browser slides projector auto-recovers via pollSlidesPosition() after mid-session 503 outage without manual refresh",
    { timeout: 45_000 },
    async () => {
      const { mock4orm, mockRef, mockSlides, worker } = await getTier5Context();
      mock4orm.setMode("ok");
      mockRef.setMode("ok");
      mockSlides.setMode("ok");
      mockSlides.pushPosition({
        position: 0,
        slideId: "s1",
        revision: 1,
        alternate: false,
      });

      const browser = await launchWorldBrowser();
      try {
        const { page, errors } = await browser.newTrackedPage();
        const initStart = mockSlides.requests.length;
        await page.goto(`${worker.baseUrl}/?renderer=webgl`);
        await page
          .locator("#status")
          .filter({ hasText: /player/i })
          .waitFor({ timeout: 25_000 });

        // Wait for initial /position + / fetch from refreshSlides()
        const initDeadline = Date.now() + 10_000;
        while (Date.now() < initDeadline) {
          const seen = mockSlides.requests.slice(initStart);
          if (seen.includes("/position") && seen.includes("/")) break;
          await delay(50);
        }
        const initReqs = mockSlides.requests.slice(initStart);
        assert.ok(initReqs.includes("/position"), "Expected initial /position");
        assert.ok(initReqs.includes("/"), "Expected initial /");

        // Flip mockSlides to error503 for >2s so pollSlidesPosition() marks state.slides offline
        mockSlides.setMode("error503");
        const outageStart = mockSlides.requests.length;
        const outageResponsePromise = page.waitForResponse(
          async (res) => {
            if (!res.url().includes("/surfaces/slides/position")) return false;
            try {
              const json = (await res.json()) as { ok?: boolean };
              return json.ok === false;
            } catch {
              return false;
            }
          },
          { timeout: 8_000 },
        );
        await delay(2_200);
        await outageResponsePromise;
        await delay(100);
        const outageReqs = mockSlides.requests.slice(outageStart);
        assert.ok(
          outageReqs.includes("/position"),
          "Expected /position hits during 503 outage",
        );

        // Restore mockSlides to ok at the SAME revision=1, position=0 without clicking #surface-refresh
        const recoveryStart = mockSlides.requests.length;
        const recoveryDeckPromise = page.waitForResponse(
          async (res) => {
            if (!res.url().includes("/surfaces/slides?refresh=1")) return false;
            try {
              const json = (await res.json()) as {
                ok?: boolean;
                status?: string;
              };
              return json.ok === true && json.status === "ok";
            } catch {
              return false;
            }
          },
          { timeout: 8_000 },
        );
        mockSlides.setMode("ok");
        await recoveryDeckPromise;
        const recoveryReqs = mockSlides.requests.slice(recoveryStart);
        assert.ok(
          recoveryReqs.includes("/"),
          `Expected automatic recovery / fetch without manual refresh; got ${JSON.stringify(recoveryReqs)}`,
        );

        // Advance slide position (same revision=1) and confirm projector renders s2 (/media/m2)
        const advanceStart = mockSlides.requests.length;
        mockSlides.pushPosition({ position: 1, slideId: "s2" });
        const advanceDeadline = Date.now() + 6_000;
        while (Date.now() < advanceDeadline) {
          if (mockSlides.requests.slice(advanceStart).includes("/media/m2")) {
            break;
          }
          await delay(50);
        }
        assert.ok(
          mockSlides.requests.slice(advanceStart).includes("/media/m2"),
          `Expected /media/m2 fetch after pushPosition({ position: 1 }); got ${JSON.stringify(mockSlides.requests.slice(advanceStart))}`,
        );
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
      } finally {
        mockSlides.setMode("ok");
        mockSlides.pushPosition({
          position: 0,
          slideId: "s1",
          revision: 1,
          alternate: false,
        });
        await browser.close();
      }
    },
  );
});
