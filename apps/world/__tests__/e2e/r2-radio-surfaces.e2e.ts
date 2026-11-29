import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  connectRadioSocket,
  createWavBytes,
  httpGetStatus,
  launchWorldBrowser,
  resolveTargetDir,
  runCommand,
  startMock4ormServer,
  startMockRefServer,
  startMockSlidesServer,
  startWorldWorker,
  type Mock4ormServer,
  type MockRefServer,
  type MockSlidesServer,
  type WorldWorkerHandle,
} from "./lib/harness.ts";

interface RadioSurfacesContext {
  readonly mock4orm: Mock4ormServer;
  readonly mockRef: MockRefServer;
  readonly mockSlides: MockSlidesServer;
  readonly worker: WorldWorkerHandle;
}

let contextPromise: Promise<RadioSurfacesContext> | null = null;
const targetDir = resolveTargetDir();

function getTestContext(): Promise<RadioSurfacesContext> {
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

function stripJsonComments(text: string): string {
  return text
    .replaceAll(/\/\/[^\n]*/g, "")
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
    .replaceAll(/,\s*([}\]])/g, "$1");
}

async function createRadioRoom(
  baseUrl: string,
  slug: string,
): Promise<Response> {
  return fetch(`${baseUrl}/radio/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ slug, name: `Room ${slug}` }),
  });
}

async function reserveAndUploadTrack(
  baseUrl: string,
  slug: string,
  wav: Buffer,
  name = "e2e-track.wav",
  mediaType = "audio/wav",
): Promise<{ readonly trackId: string; readonly mediaUrl: string }> {
  const reserve = await fetch(
    `${baseUrl}/radio/rooms/${encodeURIComponent(slug)}/tracks`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({ name, mediaType, sizeBytes: wav.byteLength }),
    },
  );
  assert.ok(
    reserve.status === 200 || reserve.status === 201,
    `Expected 200/201 reserving track, got ${reserve.status}`,
  );
  const body = (await reserve.json()) as {
    readonly track?: { readonly id: string; readonly url?: string };
    readonly id?: string;
    readonly trackId?: string;
    readonly uploadUrl?: string;
  };
  const trackId = body.track?.id ?? body.trackId ?? body.id;
  assert.ok(trackId, "Reserve response missing trackId");
  const uploadPath =
    body.uploadUrl ??
    `/radio/rooms/${encodeURIComponent(slug)}/tracks/${encodeURIComponent(trackId)}/content`;
  const put = await fetch(
    uploadPath.startsWith("http") ? uploadPath : `${baseUrl}${uploadPath}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": mediaType,
        "Content-Length": String(wav.byteLength),
        Origin: baseUrl,
      },
      body: new Uint8Array(wav),
    },
  );
  assert.equal(
    put.status,
    200,
    `Expected 200 uploading track content, got ${put.status}`,
  );
  return {
    trackId,
    mediaUrl:
      body.track?.url ??
      `/radio/media/${encodeURIComponent(slug)}/${encodeURIComponent(trackId)}`,
  };
}

describe("Tier 1: R2.8–R2.10 Radio & External Surfaces Coverage", () => {
  it("R2.8-T1-01: apps/world/wrangler.jsonc binds TRACKS R2, RADIO_ROOMS, ROOM_DIRECTORY and creates radio room", async () => {
    const { worker } = await getTestContext();
    const raw = await readFile(
      join(targetDir, "apps/world/wrangler.jsonc"),
      "utf8",
    );
    const config = JSON.parse(stripJsonComments(raw)) as {
      readonly durable_objects?: {
        readonly bindings?: readonly {
          readonly name?: string;
          readonly class_name?: string;
        }[];
      };
      readonly r2_buckets?: readonly { readonly binding?: string }[];
    };
    const doNames = new Set(
      (config.durable_objects?.bindings ?? []).map((b) => b.name),
    );
    assert.ok(doNames.has("RADIO_ROOMS"), "Missing RADIO_ROOMS DO binding");
    assert.ok(
      doNames.has("ROOM_DIRECTORY"),
      "Missing ROOM_DIRECTORY DO binding",
    );
    assert.ok(
      (config.r2_buckets ?? []).some((b) => b.binding === "TRACKS"),
      "Missing TRACKS R2 bucket binding",
    );

    const slug = `e2e-radio-${randomUUID().slice(0, 8)}`;
    const created = await createRadioRoom(worker.baseUrl, slug);
    assert.ok(
      created.status === 200 || created.status === 201,
      `Expected 200/201 creating radio room, got ${created.status}`,
    );
    const listRes = await fetch(`${worker.baseUrl}/radio/rooms`);
    assert.equal(listRes.status, 200);
    assert.ok((await listRes.text()).includes(slug));
  });

  it("R2.8-T1-02: radio track upload stores in TRACKS R2 and serves 206 byte-range stream", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-stream-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    const wav = createWavBytes(250);
    const { mediaUrl } = await reserveAndUploadTrack(worker.baseUrl, slug, wav);
    const full = await fetch(`${worker.baseUrl}${mediaUrl}`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("accept-ranges"), "bytes");
    assert.ok(full.headers.get("etag"), "Missing ETag on radio track");
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), wav);

    const ranged = await fetch(`${worker.baseUrl}${mediaUrl}`, {
      headers: { Range: "bytes=0-63" },
    });
    assert.equal(ranged.status, 206);
    assert.equal(
      ranged.headers.get("content-range"),
      `bytes 0-63/${wav.byteLength}`,
    );
    assert.deepEqual(
      Buffer.from(await ranged.arrayBuffer()),
      wav.subarray(0, 64),
    );
  });

  it("R2.8-T1-03: radio Beatsync WS handles JOIN, NTP_REQUEST, PLAY, TRACK_READY, and SCHEDULED_PLAY", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-sync-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    const wav = createWavBytes(250);
    const { trackId } = await reserveAndUploadTrack(worker.baseUrl, slug, wav);
    const ws = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    try {
      ws.send({ type: "JOIN", clientId: "listener-1" });
      await ws.waitMessage((m) => m.type === "ROOM_STATE", "ROOM_STATE");
      const t0 = Date.now();
      ws.send({
        type: "NTP_REQUEST",
        t0,
        probeGroupId: 1,
        probeGroupIndex: 0,
      });
      const ntp = await ws.waitMessage(
        (m) => m.type === "NTP_RESPONSE",
        "NTP_RESPONSE",
      );
      assert.equal(ntp.t0, t0);
      assert.equal(typeof ntp.t1, "number");
      assert.equal(typeof ntp.t2, "number");

      ws.send({ type: "PLAY", trackId, trackTimeSeconds: 0 });
      await ws.waitMessage((m) => m.type === "LOAD_TRACK", "LOAD_TRACK");
      ws.send({ type: "TRACK_READY", trackId });
      const play = await ws.waitMessage(
        (m) => m.type === "SCHEDULED_PLAY",
        "SCHEDULED_PLAY",
      );
      assert.equal(play.trackId, trackId);
      assert.equal(typeof play.serverTimeToExecute, "number");
    } finally {
      ws.close();
    }
  });

  it("R2.8-T1-04: radio broadcasts SCHEDULED_PAUSE, VOLUME_UPDATED, and QUEUE_UPDATED", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-ctrl-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    const wav = createWavBytes(200);
    const t1 = await reserveAndUploadTrack(worker.baseUrl, slug, wav, "a.wav");
    const t2 = await reserveAndUploadTrack(worker.baseUrl, slug, wav, "b.wav");
    const ws = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    try {
      ws.send({ type: "JOIN", clientId: "listener-ctrl" });
      await ws.waitMessage((m) => m.type === "ROOM_STATE", "ROOM_STATE");
      ws.send({ type: "SET_VOLUME", volume: 0.4 });
      const vol = await ws.waitMessage(
        (m) => m.type === "VOLUME_UPDATED",
        "VOLUME_UPDATED",
      );
      assert.equal(vol.volume, 0.4);

      ws.send({ type: "PAUSE", trackId: t1.trackId, trackTimeSeconds: 0.1 });
      const pause = await ws.waitMessage(
        (m) => m.type === "SCHEDULED_PAUSE",
        "SCHEDULED_PAUSE",
      );
      assert.equal(pause.trackId, t1.trackId);

      ws.send({
        type: "REORDER_TRACKS",
        trackIds: [t2.trackId, t1.trackId],
      });
      const queue = await ws.waitMessage(
        (m) => m.type === "QUEUE_UPDATED",
        "QUEUE_UPDATED",
      );
      assert.ok(Array.isArray(queue.tracks));
    } finally {
      ws.close();
    }
  });

  it("R2.8-T1-05: world HTML CSP permits mediaSrc ('self' / blob:) for in-world Radio audio", async () => {
    const { worker } = await getTestContext();
    const res = await fetch(`${worker.baseUrl}/`);
    assert.equal(res.status, 200);
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.match(
      csp,
      /media-src [^;]*'self'/,
      "CSP must include media-src 'self' for Radio playback",
    );
  });

  it("R2.9-T1-01: 4orm posters load metadata from HARRHY_WORLD_4ORM_ORIGIN while apps/4orm stays intact", async () => {
    const { mock4orm, worker } = await getTestContext();
    mock4orm.setMode("ok");
    mock4orm.requests.length = 0;
    const browser = await launchWorldBrowser();
    try {
      const { page, errors } = await browser.newTrackedPage();
      await page.goto(`${worker.baseUrl}/?renderer=webgl`);
      await page
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && mock4orm.requests.length === 0) {
        await delay(50);
      }
      assert.ok(
        mock4orm.requests.length > 0,
        "Expected apps/world to query HARRHY_WORLD_4ORM_ORIGIN for poster/place content",
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
    } finally {
      await browser.close();
    }
    assert.equal(
      existsSync(join(targetDir, "apps/4orm/package.json")),
      true,
      "apps/4orm must remain standalone",
    );
  });

  it("R2.9-T1-02: world surfaces endpoint exposes 4orm place/poster references", async () => {
    const { mock4orm, worker } = await getTestContext();
    mock4orm.setMode("ok");
    const res = await fetch(`${worker.baseUrl}/surfaces/4orm`);
    assert.equal(
      res.status,
      200,
      `Expected 200 for /surfaces/4orm, got ${res.status}`,
    );
    const body = await res.text();
    assert.match(body, /Alice Zine Poster|zine|forum/i);
  });

  it("R2.9-T1-03: interacting with 4orm poster surface in browser opens drawer with live content and zero page or CSP errors", async () => {
    const { mock4orm, worker } = await getTestContext();
    mock4orm.setMode("ok");
    const browser = await launchWorldBrowser();
    try {
      const { page, errors } = await browser.newTrackedPage();
      await page.goto(`${worker.baseUrl}/?renderer=webgl`);
      await page
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });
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
      await page.locator("#surface-drawer").waitFor({
        state: "visible",
        timeout: 8_000,
      });
      await page.waitForFunction(
        () =>
          /Alice Zine Poster|zine|@alice/i.test(
            document.querySelector("#surface-body")?.textContent ?? "",
          ),
        undefined,
        { timeout: 8_000 },
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
    } finally {
      await browser.close();
    }
  });

  it("R2.9-T1-04: standalone apps/4orm passes typecheck cleanly", async () => {
    assert.equal(existsSync(join(targetDir, "apps/4orm/package.json")), true);
    const result = await runCommand(
      "pnpm",
      ["--filter", "@harrhy/4orm", "run", "typecheck"],
      targetDir,
    );
    assert.equal(
      result.code,
      0,
      `@harrhy/4orm typecheck failed:\n${result.output}`,
    );
  });

  it("R2.9-T1-05: 4orm surface CSP remains strict without unsafe-inline script regression", async () => {
    const { worker } = await getTestContext();
    const res = await fetch(`${worker.baseUrl}/`);
    assert.equal(res.status, 200);
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.equal(
      /script-src [^;]*'unsafe-inline'/.test(csp),
      false,
      "CSP script-src must not permit unsafe-inline",
    );
    assert.match(csp, /img-src /);
  });

  it("R2.10-T1-01: ref wall projection fetches board snapshot and media from HARRHY_WORLD_REF_ORIGIN", async () => {
    const { mockRef, worker } = await getTestContext();
    mockRef.setMode("ok");
    mockRef.requests.length = 0;
    const res = await fetch(`${worker.baseUrl}/surfaces/ref`);
    assert.equal(
      res.status,
      200,
      `Expected 200 for /surfaces/ref, got ${res.status}`,
    );
    const json = (await res.json()) as {
      readonly ok?: boolean;
      readonly boardId?: string;
      readonly sequence?: number;
      readonly items?: readonly {
        readonly filename?: string;
        readonly mediaUrl?: string;
      }[];
    };
    assert.equal(json.ok, true);
    assert.equal(json.boardId, "default");
    const firstItem = (json.items ?? []).find(
      (item) => item.filename === "Reference Moodboard 1",
    );
    assert.ok(firstItem, "Expected ref board item in wall projection");
    assert.ok(
      mockRef.requests.some((r) => r.includes("/api/boards/default/snapshot")),
    );
    assert.ok(firstItem.mediaUrl, "Expected proxied ref mediaUrl");
    const mediaRes = await fetch(`${worker.baseUrl}${firstItem.mediaUrl}`);
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.headers.get("content-type"), "image/png");
  });

  it("R2.10-T1-02: updating mock ref board items reflects on subsequent wall projection refresh", async () => {
    const { mockRef, worker } = await getTestContext();
    mockRef.setMode("ok");
    mockRef.setBoardItems("default", [
      {
        id: "item-2",
        kind: "image",
        filename: "Updated Board Item",
        title: "Updated Board Item",
        assetId: "a2",
      },
    ]);
    const res = await fetch(`${worker.baseUrl}/surfaces/ref`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /Updated Board Item/);
  });

  it("R2.10-T1-03: slides projector loads initial /position and /media from HARRHY_WORLD_SLIDES_ORIGIN", async () => {
    const { mockSlides, worker } = await getTestContext();
    mockSlides.setMode("ok");
    mockSlides.requests.length = 0;
    const res = await fetch(`${worker.baseUrl}/surfaces/slides`);
    assert.equal(
      res.status,
      200,
      `Expected 200 for /surfaces/slides, got ${res.status}`,
    );
    const data = (await res.json()) as {
      readonly ok?: boolean;
      readonly position?: { readonly slideId?: string | null } | null;
      readonly slides?: readonly {
        readonly id?: string;
        readonly mediaUrl?: string | null;
      }[];
    };
    assert.equal(data.ok, true);
    assert.equal(data.position?.slideId, "s1");
    assert.ok((data.slides ?? []).some((s) => s.id === "s1"));
    assert.ok(mockSlides.requests.some((r) => r.startsWith("/position")));
    assert.ok(mockSlides.requests.some((r) => r === "/"));
    const mediaRes = await fetch(`${worker.baseUrl}/surfaces/slides/media/m1`);
    assert.equal(mediaRes.status, 200);
  });

  it("R2.10-T1-04: slides live advance updates world projector surface and drawer", async () => {
    const { mockSlides, worker } = await getTestContext();
    mockSlides.setMode("ok");
    const browser = await launchWorldBrowser();
    try {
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

      const getPose = () => browserPose;
      await page.goto(`${worker.baseUrl}/?renderer=webgl`);
      await page
        .locator("#status")
        .filter({ hasText: /player/i })
        .waitFor({ timeout: 25_000 });
      const canvas = page.locator("canvas[aria-label]");
      await canvas.focus();
      // Walk down center aisle to z <= -5.2, then right toward slides-projector at (3.55, -7.23).
      await page.keyboard.down("w");
      try {
        const deadline = Date.now() + 12_000;
        while (Date.now() < deadline && (!getPose() || getPose()!.z > -5.2)) {
          await delay(40);
        }
      } finally {
        await page.keyboard.up("w");
      }
      await page.keyboard.down("d");
      try {
        await page
          .locator("#interact-hint")
          .filter({ hasText: /Slides Projector/i })
          .waitFor({ state: "visible", timeout: 10_000 });
      } finally {
        await page.keyboard.up("d");
      }

      await page.keyboard.press("e");
      await page.locator("#surface-drawer").waitFor({
        state: "visible",
        timeout: 8_000,
      });
      await page.waitForFunction(
        () =>
          (document.querySelector("#surface-body")?.textContent ?? "").includes(
            "Slide s1",
          ),
        undefined,
        { timeout: 8_000 },
      );

      mockSlides.requests.length = 0;
      mockSlides.pushPosition({ position: 1, slideId: "s2", mediaId: "m2" });
      // Wait for automatic /surfaces/slides/position polling in surfaces-layer.ts, then refresh drawer.
      const pollDeadline = Date.now() + 6_000;
      while (
        Date.now() < pollDeadline &&
        !mockSlides.requests.some((r) => r.startsWith("/position"))
      ) {
        await delay(100);
      }
      assert.ok(
        mockSlides.requests.some((r) => r.startsWith("/position")),
        "Expected world client to poll /surfaces/slides/position",
      );
      await page.locator("#surface-refresh").click();
      await page.waitForFunction(
        () =>
          (document.querySelector("#surface-body")?.textContent ?? "").includes(
            "Updated slide s2",
          ),
        undefined,
        { timeout: 8_000 },
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
    } finally {
      await browser.close();
    }
  });

  it("R2.10-T1-05: standalone apps/ref and apps/slides remain intact and pass typecheck", async () => {
    const refManifestPath = join(
      targetDir,
      "apps/ref/app/assets/build-manifest.ts",
    );
    const refManifestBefore = existsSync(refManifestPath)
      ? await readFile(refManifestPath, "utf8")
      : null;
    try {
      for (const pkg of ["@harrhy/ref", "@harrhy/slides"]) {
        const folder = pkg.replace("@harrhy/", "apps/");
        assert.equal(existsSync(join(targetDir, folder, "package.json")), true);
        const buildRes = await runCommand(
          "pnpm",
          ["--filter", pkg, "run", "build"],
          targetDir,
        );
        assert.equal(
          buildRes.code,
          0,
          `${pkg} build failed:\n${buildRes.output}`,
        );
        const res = await runCommand(
          "pnpm",
          ["--filter", pkg, "run", "typecheck"],
          targetDir,
        );
        assert.equal(res.code, 0, `${pkg} typecheck failed:\n${res.output}`);
      }
    } finally {
      if (refManifestBefore !== null && existsSync(refManifestPath)) {
        const refManifestAfter = await readFile(refManifestPath, "utf8");
        if (refManifestAfter !== refManifestBefore) {
          await writeFile(refManifestPath, refManifestBefore, "utf8");
        }
      }
    }
  });
});

describe("Tier 2: R2.8–R2.10 Radio & External Surfaces Boundary Cases", () => {
  it("R2.8-T2-01: radio rejects >1 GiB, 0-byte, and unsupported MIME track uploads with 400", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-val-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    for (const payload of [
      { name: "huge.wav", mediaType: "audio/wav", sizeBytes: 1024 ** 3 + 1 },
      { name: "empty.wav", mediaType: "audio/wav", sizeBytes: 0 },
      {
        name: "bad.exe",
        mediaType: "application/x-msdownload",
        sizeBytes: 128,
      },
    ]) {
      const res = await fetch(`${worker.baseUrl}/radio/rooms/${slug}/tracks`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: worker.baseUrl,
        },
        body: JSON.stringify(payload),
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for invalid metadata ${payload.name}, got ${res.status}`,
      );
    }
  });

  it("R2.8-T2-02: actual upload byte mismatch returns 400 and cleans partial TRACKS R2 object", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-mismatch-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    const reserve = await fetch(
      `${worker.baseUrl}/radio/rooms/${slug}/tracks`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: worker.baseUrl },
        body: JSON.stringify({
          name: "mismatch.wav",
          mediaType: "audio/wav",
          sizeBytes: 1000,
        }),
      },
    );
    assert.ok(reserve.status === 200 || reserve.status === 201);
    const body = (await reserve.json()) as {
      readonly track?: { readonly id: string };
      readonly trackId?: string;
    };
    const trackId = body.track?.id ?? body.trackId!;
    const put = await fetch(
      `${worker.baseUrl}/radio/rooms/${slug}/tracks/${trackId}/content`,
      {
        method: "PUT",
        headers: { "Content-Type": "audio/wav", Origin: worker.baseUrl },
        body: Buffer.alloc(400),
      },
    );
    assert.equal(put.status, 400);
    const media = await fetch(
      `${worker.baseUrl}/radio/media/${slug}/${trackId}`,
    );
    assert.equal(media.status, 404);
  });

  it("R2.8-T2-03: out-of-bounds Range header and missing track return 416/404 without 500", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-range-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    const wav = createWavBytes(100);
    const { mediaUrl } = await reserveAndUploadTrack(worker.baseUrl, slug, wav);
    const badRange = await fetch(`${worker.baseUrl}${mediaUrl}`, {
      headers: { Range: "bytes=9999999-" },
    });
    assert.ok(
      badRange.status === 416 ||
        badRange.status === 400 ||
        badRange.status === 200,
      `Unexpected status ${badRange.status} on out-of-bounds Range`,
    );
    const missing = await fetch(
      `${worker.baseUrl}/radio/media/${slug}/missing-track`,
    );
    assert.equal(missing.status, 404);
  });

  it("R2.8-T2-04: 3s buffering alarm flushes SCHEDULED_PLAY even when one listener never sends TRACK_READY", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-alarm-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    const wav = createWavBytes(200);
    const { trackId } = await reserveAndUploadTrack(worker.baseUrl, slug, wav);
    const ws1 = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    const ws2 = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    try {
      ws1.send({ type: "JOIN", clientId: "listener-a" });
      ws2.send({ type: "JOIN", clientId: "listener-b" });
      await ws1.waitMessage((m) => m.type === "ROOM_STATE", "A ROOM_STATE");
      await ws2.waitMessage((m) => m.type === "ROOM_STATE", "B ROOM_STATE");
      ws1.send({ type: "PLAY", trackId, trackTimeSeconds: 0 });
      await ws1.waitMessage((m) => m.type === "LOAD_TRACK", "A LOAD_TRACK");
      ws1.send({ type: "TRACK_READY", trackId });
      const play = await ws1.waitMessage(
        (m) => m.type === "SCHEDULED_PLAY",
        "alarm flushes SCHEDULED_PLAY after ~3s",
        6_000,
      );
      assert.equal(play.trackId, trackId);
    } finally {
      ws1.close();
      ws2.close();
    }
  });

  it("R2.8-T2-05: radio WS rejects unjoined PLAY command and non-WS request returns 426", async () => {
    const { worker } = await getTestContext();
    const slug = `e2e-unjoined-${randomUUID().slice(0, 8)}`;
    await createRadioRoom(worker.baseUrl, slug);
    const nonWsStatus = await httpGetStatus(
      `${worker.baseUrl}/radio/ws/${slug}`,
    );
    assert.equal(nonWsStatus, 426);

    const ws = await connectRadioSocket(worker.baseUrl, slug, {
      path: `/radio/ws/${slug}`,
    });
    try {
      ws.send({ type: "PLAY", trackId: "t1", trackTimeSeconds: 0 });
      const err = await ws.waitMessage(
        (m) => m.type === "ERROR",
        "ERROR on unjoined PLAY",
      );
      assert.ok(err.message);
    } finally {
      ws.close();
    }
  });

  it("R2.9-T2-01: unconfigured HARRHY_WORLD_4ORM_ORIGIN serves world normally with offline poster slate", async () => {
    const isolated = await startWorldWorker({ isolated: true });
    try {
      const home = await fetch(`${isolated.baseUrl}/`);
      assert.equal(home.status, 200);
      const surface = await fetch(`${isolated.baseUrl}/surfaces/4orm`);
      assert.equal(surface.status, 200);
      const data = (await surface.json()) as { readonly status?: string };
      assert.ok(
        data.status === "offline" || data.status === "unconfigured",
        "Expected offline/unconfigured status when 4orm origin unset",
      );
    } finally {
      await isolated.stop();
    }
  });

  it("R2.9-T2-02: 4orm upstream 503/404 degrades gracefully without failing world", async () => {
    const { mock4orm, worker } = await getTestContext();
    mock4orm.setMode("error503");
    mock4orm.requests.length = 0;
    try {
      assert.equal((await fetch(`${worker.baseUrl}/`)).status, 200);
      const surface = await fetch(`${worker.baseUrl}/surfaces/4orm`, {
        headers: { "Cache-Control": "no-cache" },
      });
      assert.equal(surface.status, 200);
      const data = (await surface.json()) as { readonly status?: string };
      assert.match(data.status ?? "", /offline|unavailable|error/i);
      assert.ok(
        mock4orm.requests.length > 0,
        "Expected /surfaces/4orm to contact HARRHY_WORLD_4ORM_ORIGIN",
      );
    } finally {
      mock4orm.setMode("ok");
    }
  });

  it("R2.9-T2-03: 4orm malformed JSON and XSS payloads are sanitized and never execute script", async () => {
    const { mock4orm, worker } = await getTestContext();
    mock4orm.setMode("malformedJson");
    mock4orm.requests.length = 0;
    try {
      const badJsonRes = await fetch(`${worker.baseUrl}/surfaces/4orm`, {
        headers: { "Cache-Control": "no-cache" },
      });
      assert.equal(badJsonRes.status, 200);
      const badJsonBody = (await badJsonRes.json()) as {
        readonly status?: string;
      };
      assert.match(badJsonBody.status ?? "", /offline|unavailable|error/i);
      assert.ok(
        mock4orm.requests.length > 0,
        "Expected /surfaces/4orm to contact upstream on malformed JSON",
      );

      mock4orm.setMode("xssPayload");
      mock4orm.requests.length = 0;
      const xssSurfaceRes = await fetch(`${worker.baseUrl}/surfaces/4orm`, {
        headers: { "Cache-Control": "no-cache" },
      });
      assert.equal(xssSurfaceRes.status, 200);
      const xssSurfaceText = await xssSurfaceRes.text();
      assert.equal(
        /<script|onerror=/i.test(xssSurfaceText),
        false,
        "Sanitized /surfaces/4orm response must not include raw <script> or onerror=",
      );
      assert.ok(
        mock4orm.requests.length > 0,
        "Expected /surfaces/4orm to contact upstream on XSS payload",
      );

      await worker.restart();
      mock4orm.requests.length = 0;
      const browser = await launchWorldBrowser();
      try {
        const { page, errors } = await browser.newTrackedPage();
        await page.goto(`${worker.baseUrl}/?renderer=webgl`);
        await page
          .locator("#status")
          .filter({ hasText: /player/i })
          .waitFor({ timeout: 25_000 });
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
        await page.locator("#surface-drawer").waitFor({
          state: "visible",
          timeout: 8_000,
        });
        await page.waitForFunction(
          () =>
            /zine|@alice/i.test(
              document.querySelector("#surface-body")?.textContent ?? "",
            ),
          undefined,
          { timeout: 8_000 },
        );
        const drawerHtml = await page.evaluate(
          () => document.querySelector("#surface-body")?.innerHTML ?? "",
        );
        assert.equal(
          /<script|onerror=/i.test(drawerHtml),
          false,
          "4orm surface drawer HTML must not contain raw <script> or onerror=",
        );
        const xssFired = await page.evaluate(
          () =>
            (window as unknown as { xssFiredForTest?: boolean })
              .xssFiredForTest === true,
        );
        assert.equal(xssFired, false, "4orm XSS payload must never execute");
        assert.ok(
          mock4orm.requests.length > 0,
          "Expected browser world load to fetch 4orm surface",
        );
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
      } finally {
        await browser.close();
      }
    } finally {
      mock4orm.setMode("ok");
    }
  });

  it("R2.9-T2-04: hanging 4orm upstream times out cleanly without stalling world requests", async () => {
    const { mock4orm, worker } = await getTestContext();
    mock4orm.setMode("hang");
    mock4orm.requests.length = 0;
    try {
      const started = performance.now();
      const res = await fetch(`${worker.baseUrl}/surfaces/4orm`, {
        headers: { "Cache-Control": "no-cache" },
      });
      const elapsed = performance.now() - started;
      assert.equal(res.status, 200);
      const data = (await res.json()) as { readonly status?: string };
      assert.match(data.status ?? "", /offline|unavailable|timeout|error/i);
      assert.ok(
        mock4orm.requests.length > 0,
        "Expected /surfaces/4orm to attempt upstream request before timing out",
      );
      assert.ok(
        elapsed < 8_000,
        `4orm timeout guard took too long (${elapsed}ms)`,
      );
    } finally {
      mock4orm.setMode("ok");
    }
  });

  it("R2.9-T2-05: malformed HARRHY_WORLD_4ORM_ORIGIN is treated as unconfigured rather than throwing 500", async () => {
    const badOrigin = await startWorldWorker({ origin4orm: "not-a-valid-url" });
    try {
      assert.equal((await fetch(`${badOrigin.baseUrl}/`)).status, 200);
      const res = await fetch(`${badOrigin.baseUrl}/surfaces/4orm`);
      assert.equal(res.status, 200);
      const data = (await res.json()) as { readonly status?: string };
      assert.match(data.status ?? "", /offline|unconfigured|invalid/i);
    } finally {
      await badOrigin.stop();
    }
  });

  it("R2.10-T2-01: unconfigured ref and slides origins render offline slates with zero console errors", async () => {
    const isolated = await startWorldWorker({ isolated: true });
    try {
      const refRes = await fetch(`${isolated.baseUrl}/surfaces/ref`);
      assert.equal(refRes.status, 200);
      const refBody = (await refRes.json()) as { readonly status?: string };
      assert.match(refBody.status ?? "", /offline|unconfigured/i);
      const slidesRes = await fetch(`${isolated.baseUrl}/surfaces/slides`);
      assert.equal(slidesRes.status, 200);
      const slidesBody = (await slidesRes.json()) as {
        readonly status?: string;
      };
      assert.match(slidesBody.status ?? "", /offline|unconfigured/i);
      const browser = await launchWorldBrowser();
      try {
        const { page, errors } = await browser.newTrackedPage();
        await page.goto(`${isolated.baseUrl}/?renderer=webgl`);
        await page.getByRole("status").waitFor({ timeout: 15_000 });
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.serverErrors, []);
      } finally {
        await browser.close();
      }
    } finally {
      await isolated.stop();
    }
  });

  it("R2.10-T2-02: ref upstream 401/403 degrades to auth-required/offline slate without 500", async () => {
    const { mockRef, worker } = await getTestContext();
    mockRef.setMode("unauthorized401");
    mockRef.requests.length = 0;
    try {
      const res = await fetch(`${worker.baseUrl}/surfaces/ref`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { readonly status?: string };
      assert.match(body.status ?? "", /offline|unauthorized|unavailable/i);
      assert.ok(
        mockRef.requests.length > 0,
        "Expected /surfaces/ref to contact HARRHY_WORLD_REF_ORIGIN",
      );
    } finally {
      mockRef.setMode("ok");
    }
  });

  it("R2.10-T2-03: slides /watch 409 scope mismatch recovers via fresh /position or offline slate", async () => {
    const { mockSlides, worker } = await getTestContext();
    mockSlides.setMode("scopeMismatch409");
    mockSlides.requests.length = 0;
    try {
      const res = await fetch(`${worker.baseUrl}/surfaces/slides`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        readonly status?: string;
        readonly position?: { readonly slideId?: string | null } | null;
      };
      assert.ok(
        Boolean(body.position?.slideId) ||
          /offline|unavailable|mismatch|error/i.test(body.status ?? ""),
        "Expected recovered slideId or degraded/offline status from /surfaces/slides",
      );
      assert.ok(
        mockSlides.requests.length > 0,
        "Expected /surfaces/slides to contact HARRHY_WORLD_SLIDES_ORIGIN",
      );
    } finally {
      mockSlides.setMode("ok");
    }
  });

  it("R2.10-T2-04: slides media 404 renders fallback slide without WebGPU texture crash", async () => {
    const { mockSlides, worker } = await getTestContext();
    mockSlides.setMode("mediaNotFound404");
    mockSlides.requests.length = 0;
    try {
      const surfaceRes = await fetch(`${worker.baseUrl}/surfaces/slides`);
      assert.equal(surfaceRes.status, 200);
      const surfaceBody = (await surfaceRes.json()) as {
        readonly ok?: boolean;
        readonly status?: string;
        readonly position?: { readonly slideId?: string | null } | null;
      };
      assert.ok(
        surfaceBody.ok === true && Boolean(surfaceBody.position?.slideId),
        "Expected valid /surfaces/slides JSON response with position.slideId",
      );

      const browser = await launchWorldBrowser();
      try {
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

        const getPose = () => browserPose;
        await page.goto(`${worker.baseUrl}/?renderer=webgl`);
        await page
          .locator("#status")
          .filter({ hasText: /player/i })
          .waitFor({ timeout: 25_000 });
        const canvas = page.locator("canvas[aria-label]");
        await canvas.focus();
        await page.keyboard.down("w");
        try {
          const deadline = Date.now() + 12_000;
          while (Date.now() < deadline && (!getPose() || getPose()!.z > -5.2)) {
            await delay(40);
          }
        } finally {
          await page.keyboard.up("w");
        }
        await page.keyboard.down("d");
        try {
          await page
            .locator("#interact-hint")
            .filter({ hasText: /Slides Projector/i })
            .waitFor({ state: "visible", timeout: 10_000 });
        } finally {
          await page.keyboard.up("d");
        }

        await page.keyboard.press("e");
        await page.locator("#surface-drawer").waitFor({
          state: "visible",
          timeout: 8_000,
        });
        await page.waitForFunction(
          () =>
            (
              document.querySelector("#surface-body")?.textContent ?? ""
            ).includes("Slide s1"),
          undefined,
          { timeout: 8_000 },
        );
        assert.ok(
          mockSlides.requests.length > 0,
          "Expected slides upstream requests during media 404 fallback test",
        );
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
      } finally {
        await browser.close();
      }
    } finally {
      mockSlides.setMode("ok");
    }
  });

  it("R2.10-T2-05: ref oversized payload and hanging response are bounded safely", async () => {
    const { mockRef, worker } = await getTestContext();
    mockRef.setMode("oversized");
    mockRef.requests.length = 0;
    try {
      const res = await fetch(`${worker.baseUrl}/surfaces/ref`);
      assert.equal(res.status, 200);
      const oversizedBody = (await res.json()) as { readonly status?: string };
      assert.match(
        oversizedBody.status ?? "",
        /offline|unavailable|oversized|error/i,
      );
      assert.ok(
        mockRef.requests.length > 0,
        "Expected /surfaces/ref to contact HARRHY_WORLD_REF_ORIGIN on oversized payload",
      );

      mockRef.setMode("hang");
      mockRef.requests.length = 0;
      const started = performance.now();
      const timedOut = await fetch(`${worker.baseUrl}/surfaces/ref`);
      assert.equal(timedOut.status, 200);
      const timedOutBody = (await timedOut.json()) as {
        readonly status?: string;
      };
      assert.match(
        timedOutBody.status ?? "",
        /offline|unavailable|timeout|error/i,
      );
      assert.ok(
        mockRef.requests.length > 0,
        "Expected /surfaces/ref to contact HARRHY_WORLD_REF_ORIGIN on hang",
      );
      assert.ok(performance.now() - started < 8_000);
    } finally {
      mockRef.setMode("ok");
    }
  });
});
