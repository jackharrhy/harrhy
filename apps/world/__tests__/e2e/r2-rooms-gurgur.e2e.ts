import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  connectRawWorldSocket,
  expectWsRejection,
  extractRoomRevision,
  fetchRoomRevision,
  httpGetStatus,
  joinWorldRoom,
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

function findEntities(client: WorldRoomClient): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  for (let i = client.messages.length - 1; i >= 0; i -= 1) {
    const msg = client.messages[i]!;
    if (Array.isArray(msg.entities)) {
      return msg.entities as Record<string, unknown>[];
    }
    if (Array.isArray(msg.doors)) {
      results.push(...(msg.doors as Record<string, unknown>[]));
    }
    if (Array.isArray(msg.props)) {
      results.push(...(msg.props as Record<string, unknown>[]));
    }
    if (results.length > 0) return results;
  }
  return results;
}

function findEntityByName(
  client: WorldRoomClient,
  nameOrId: string,
): Record<string, unknown> | undefined {
  return findEntities(client).find(
    (e) =>
      e.id === nameOrId ||
      e.name === nameOrId ||
      e.targetname === nameOrId ||
      e.classname === nameOrId,
  );
}

describe("Tier 1: R2.1–R2.2 Multi-Room Routing & Gurgur Mechanics Coverage", () => {
  it("R2.1-T1-01: home and /rooms/hall return nonce-protected HTML shell and static assets", async () => {
    const worker = await getWorker();
    for (const path of ["/", "/rooms/hall"]) {
      const res = await fetch(`${worker.baseUrl}${path}`);
      assert.equal(res.status, 200, `Expected 200 for ${path}`);
      assert.match(res.headers.get("cache-control") ?? "", /no-store/);
      const csp = res.headers.get("content-security-policy") ?? "";
      const nonceMatch = /script-src [^;]*'nonce-([^']+)'/.exec(csp);
      assert.ok(nonceMatch?.[1], `Missing script-src nonce in CSP for ${path}`);
      const html = await res.text();
      assert.ok(
        html.includes(`nonce="${nonceMatch[1]}" src="/assets/boot.js"`),
        `HTML missing nonce-tagged boot script on ${path}`,
      );
    }
    const bootRes = await fetch(`${worker.baseUrl}/assets/boot.js`);
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.headers.get("x-content-type-options"), "nosniff");
  });

  it("R2.1-T1-02: /rooms/street and /rooms/systems-garden serve room-scoped HTML documents", async () => {
    const worker = await getWorker();
    for (const roomId of ["street", "systems-garden"]) {
      const res = await fetch(`${worker.baseUrl}/rooms/${roomId}`);
      assert.equal(
        res.status,
        200,
        `Expected 200 for /rooms/${roomId}, got ${res.status}`,
      );
      assert.match(res.headers.get("cache-control") ?? "", /no-store/);
      const csp = res.headers.get("content-security-policy") ?? "";
      assert.match(csp, /script-src [^;]*'nonce-[^']+'/);
      const html = await res.text();
      assert.ok(
        html.includes(roomId),
        `/rooms/${roomId} HTML shell should reference room '${roomId}'`,
      );
    }
  });

  it("R2.1-T1-03: /healthz and /maps/:roomId.bsp serve valid BSP30 revisions and binary bytes", async () => {
    const worker = await getWorker();
    const healthRes = await fetch(`${worker.baseUrl}/healthz`, {
      cache: "no-store",
    });
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(health.status, "ready");
    for (const roomId of ["hall", "systems-garden"]) {
      const rev = extractRoomRevision(health, roomId);
      assert.ok(rev, `Missing revision for ${roomId} in /healthz`);
      assert.match(rev, /^bsp30-/);
      const bspPath = `/maps/${roomId}.bsp`;
      const bspRes = await fetch(`${worker.baseUrl}${bspPath}`);
      assert.equal(bspRes.status, 200, `Expected 200 for ${bspPath}`);
      assert.equal(
        bspRes.headers.get("content-type")?.split(";")[0],
        "application/octet-stream",
      );
      assert.equal(bspRes.headers.get("x-content-type-options"), "nosniff");
      const bytes = Buffer.from(await bspRes.arrayBuffer());
      assert.ok(bytes.length > 100, `${bspPath} should be non-empty BSP30`);
      const headRes = await fetch(`${worker.baseUrl}${bspPath}`, {
        method: "HEAD",
      });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get("content-length"), String(bytes.length));
    }
  });

  it("R2.1-T1-04: room-scoped WebSocket admission delivers welcome, roster, motion, and tables", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      assert.ok(client.id.length > 0);
      assert.ok(client.roster.includes(client.id));
      assert.ok(client.pose !== null);
      assert.ok(client.tables.size > 0, "Expected hall table snapshots");
    } finally {
      client.close();
    }
  });

  it("R2.1-T1-05: separate rooms isolate Durable Object rosters and motion snapshots", async () => {
    const worker = await getWorker();
    const hallPeer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const gardenPeer = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await delay(150);
      assert.equal(
        hallPeer.roster.includes(gardenPeer.id),
        false,
        "hall roster must not include systems-garden peer",
      );
      assert.equal(
        gardenPeer.roster.includes(hallPeer.id),
        false,
        "systems-garden roster must not include hall peer",
      );
    } finally {
      hallPeer.close();
      gardenPeer.close();
    }
  });

  it("R2.2-T1-01: systems-garden loads systems-garden.map spawn and interactive entities", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      assert.ok(client.pose, "Expected initial pose in systems-garden");
      assert.equal(client.pose.grounded, true);
      assert.ok(Math.abs(client.pose.x) < 1.5, "Expected spawn near x=0");
      assert.ok(Math.abs(client.pose.z) < 1.5, "Expected spawn near z=0");
      await client.waitFor(
        () => findEntities(client).length > 0,
        "systems-garden entities snapshot",
        5_000,
      );
      const entities = findEntities(client);
      assert.ok(
        entities.some((e) => e.classname === "func_door" || e.id === "door_1"),
        "systems-garden must expose func_door entities",
      );
      assert.ok(
        entities.some((e) => e.classname === "func_physics"),
        "systems-garden must expose func_physics entities",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T1-02: activating func_button opens linked func_door and resets after wait", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const button = findEntities(client).find(
        (e) => e.classname === "func_button",
      );
      assert.ok(button, "Expected func_button in systems-garden");
      const bx = Number(button.x ?? 0);
      const bz = Number(button.z ?? 0);
      await client.walkTo(bx, bz, 2.0, 8_000);
      const targetName = String(button.target ?? "door_1");
      client.send({
        type: "use",
        target: button.id ?? button.name ?? targetName,
      });
      await client.waitFor(() => {
        const door = findEntityByName(client, targetName);
        return Number(door?.progress ?? 0) > 0.1 || door?.open === true;
      }, "func_door opens after button use");
    } finally {
      client.close();
    }
  });

  it("R2.2-T1-03: trigger_multiple fires on player entry and stops on exit", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const trigger = findEntities(client).find(
        (e) =>
          e.classname === "trigger_multiple" ||
          e.targetname === "trigger.audio.dylan",
      );
      assert.ok(trigger, "Expected trigger_multiple in systems-garden");
      await client.walkTo(
        Number(trigger.x ?? 0),
        Number(trigger.z ?? 0),
        1.2,
        8_000,
      );
      await client.waitFor(
        () =>
          client.messages.some(
            (m) =>
              (m.type === "trigger" || m.type === "audio-trigger") &&
              m.active === true,
          ),
        "trigger_multiple active on enter",
      );
      await client.walkTo(
        Number(trigger.x ?? 0) + 6,
        Number(trigger.z ?? 0) + 6,
        1.5,
        8_000,
      );
      await client.waitFor(
        () =>
          client.messages.some(
            (m) =>
              (m.type === "trigger" || m.type === "audio-trigger") &&
              m.active === false,
          ),
        "trigger_multiple inactive on exit",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T1-04: func_physics Box3D prop grab moves prop and releases cleanly", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const prop = findEntities(client).find(
        (e) => e.classname === "func_physics" && e.grabbable !== false,
      );
      assert.ok(prop, "Expected grabbable func_physics prop");
      const targetId = String(prop.id ?? prop.name);
      const px = Number(prop.x ?? 0);
      const pz = Number(prop.z ?? 0);
      await client.walkTo(px, pz, 2.5, 8_000);
      client.send({
        type: "beginManipulation",
        target: targetId,
        claimVersion: 1,
        localAnchor: [0, 0, 0],
      });
      await client.waitFor(() => {
        const current = findEntityByName(client, targetId);
        return (
          current?.holder === client.id || current?.claimedBy === client.id
        );
      }, "prop grab claim accepted");
      const nextY = Number(prop.y ?? 1) + 0.4;
      client.send({
        type: "updateManipulation",
        target: targetId,
        claimVersion: 1,
        stateSequence: 1,
        targetPosition: [px, nextY, pz],
        targetRotation: [0, 0, 0, 1],
      });
      await client.waitFor(() => {
        const current = findEntityByName(client, targetId);
        return Math.abs(Number(current?.y ?? 0) - nextY) < 0.25;
      }, "prop follows targetPosition");
      client.send({
        type: "endManipulation",
        target: targetId,
        claimVersion: 1,
      });
      await client.waitFor(() => {
        const current = findEntityByName(client, targetId);
        return !current?.holder && !current?.claimedBy;
      }, "prop released cleanly");
    } finally {
      client.close();
    }
  });

  it("R2.2-T1-05: trigger_gravity updates gravity factor inside volume and restores 1 on exit", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const grav = findEntities(client).find(
        (e) => e.classname === "trigger_gravity",
      );
      assert.ok(grav, "Expected trigger_gravity volume in systems-garden");
      await client.walkTo(Number(grav.x ?? 0), Number(grav.z ?? 0), 1.5, 8_000);
      await client.waitFor(
        () =>
          client.messages.some(
            (m) => m.type === "gravity" && Number(m.gravityFactor ?? 1) !== 1,
          ),
        "gravityFactor changes inside trigger_gravity",
      );
      await client.walkTo(
        Number(grav.x ?? 0) + 6,
        Number(grav.z ?? 0) + 6,
        1.5,
        8_000,
      );
      await client.waitFor(
        () =>
          client.messages.some(
            (m) => m.type === "gravity" && Number(m.gravityFactor) === 1,
          ),
        "gravityFactor restores to 1 outside trigger_gravity",
      );
    } finally {
      client.close();
    }
  });
});

describe("Tier 2: R2.1–R2.2 Multi-Room & Gurgur Boundary Cases", () => {
  it("R2.1-T2-01: unconfigured or trailing-slash HARRHY_WORLD_ORIGIN returns 503", async () => {
    const omitted = await startWorldWorker({
      omitWorldOrigin: true,
      allowUnconfiguredOrigin: true,
    });
    try {
      assert.equal((await fetch(`${omitted.baseUrl}/`)).status, 503);
      assert.equal((await fetch(`${omitted.baseUrl}/room`)).status, 503);
    } finally {
      await omitted.stop();
    }

    const trailing = await startWorldWorker({
      worldOriginOverride: "http://127.0.0.1:49999/",
      allowUnconfiguredOrigin: true,
    });
    try {
      assert.equal((await fetch(`${trailing.baseUrl}/`)).status, 503);
    } finally {
      await trailing.stop();
    }
  });

  it("R2.1-T2-02: unknown rooms, path traversal, and missing BSPs return 404 safely", async () => {
    const worker = await getWorker();
    for (const path of [
      "/rooms/nonexistent",
      "/rooms/..%2F..%2Fetc",
      "/maps/nonexistent.bsp",
    ]) {
      const res = await fetch(`${worker.baseUrl}${path}`);
      assert.equal(res.status, 404, `Expected 404 for ${path}`);
    }
    await expectWsRejection(
      worker.baseUrl,
      "/room?room=nonexistent&revision=x",
      {
        origin: worker.baseUrl,
        expectedStatus: 404,
      },
    );
  });

  it("R2.1-T2-03: WS /room rejects bad Origin (403), subprotocol (400), non-WS (426), and stale revision (409)", async () => {
    const worker = await getWorker();
    assert.equal(await httpGetStatus(`${worker.baseUrl}/room`), 426);
    const rev = await fetchRoomRevision(worker.baseUrl, "hall");
    await expectWsRejection(worker.baseUrl, `/room?room=hall&revision=${rev}`, {
      expectedStatus: 403,
    });
    await expectWsRejection(worker.baseUrl, `/room?room=hall&revision=${rev}`, {
      origin: `${worker.baseUrl}/`,
      expectedStatus: 403,
    });
    await expectWsRejection(worker.baseUrl, `/room?room=hall&revision=${rev}`, {
      origin: worker.baseUrl,
      protocols: ["unsupported"],
      expectedStatus: 400,
    });
    await expectWsRejection(worker.baseUrl, "/room?room=hall&revision=stale", {
      origin: worker.baseUrl,
      expectedStatus: 409,
    });
  });

  it(
    "R2.1-T2-04: WS closes with 4003 on bad/timed-out hello, 4009 on oversize (>512B), 4008 on >120 msg/s",
    { timeout: 20_000 },
    async () => {
      const worker = await getWorker();
      const rev = await fetchRoomRevision(worker.baseUrl, "hall");
      const badToken = await connectRawWorldSocket(
        worker.baseUrl,
        `/room?room=hall&revision=${rev}`,
      );
      try {
        badToken.send(JSON.stringify({ type: "hello", resumeToken: "bad-id" }));
        assert.equal((await badToken.waitClose()).code, 4003);
      } finally {
        badToken.close();
      }

      const silent = await connectRawWorldSocket(
        worker.baseUrl,
        `/room?room=hall&revision=${rev}`,
      );
      try {
        assert.equal((await silent.waitClose(8_000)).code, 4003);
      } finally {
        silent.close();
      }

      const oversize = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        revision: rev,
      });
      try {
        oversize.ws.send(Buffer.alloc(513));
        assert.equal((await oversize.waitClose()).code, 4009);
      } finally {
        oversize.close();
      }

      const flood = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        revision: rev,
      });
      try {
        for (let i = 0; i < 125; i += 1) {
          flood.sendInput({ forward: 0 });
        }
        assert.equal((await flood.waitClose()).code, 4008);
      } finally {
        flood.close();
      }
    },
  );

  it("R2.1-T2-05: 13th concurrent room peer closes 4012; duplicate resumeToken replaces with 4002", async () => {
    const worker = await getWorker();
    const rev = await fetchRoomRevision(worker.baseUrl, "hall");
    const peers: WorldRoomClient[] = [];
    try {
      for (let i = 0; i < 12; i += 1) {
        peers.push(
          await joinWorldRoom(worker.baseUrl, { room: "hall", revision: rev }),
        );
      }
      const thirteenth = await connectRawWorldSocket(
        worker.baseUrl,
        `/room?room=hall&revision=${rev}`,
      );
      try {
        thirteenth.send(
          JSON.stringify({ type: "hello", resumeToken: randomUUID() }),
        );
        assert.equal((await thirteenth.waitClose()).code, 4012);
      } finally {
        thirteenth.close();
      }

      const targetToken = peers[0]!.resumeToken;
      const oldClosePromise = peers[0]!.waitClose();
      const replacement = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        revision: rev,
        resumeToken: targetToken,
      });
      peers.push(replacement);
      assert.equal((await oldClosePromise).code, 4002);
      assert.equal(replacement.id, peers[0]!.id);
    } finally {
      for (const p of peers) p.close();
    }
  });

  it("R2.1-T2-06: unsupported HTTP methods return 405 and missing/internal paths return 404", async () => {
    const worker = await getWorker();
    assert.equal(
      (await fetch(`${worker.baseUrl}/`, { method: "POST" })).status,
      405,
    );
    assert.equal(
      (await fetch(`${worker.baseUrl}/healthz`, { method: "PUT" })).status,
      405,
    );
    for (const missing of ["/assets/absent.js", "/celld/worker.ts"]) {
      assert.equal((await fetch(`${worker.baseUrl}${missing}`)).status, 404);
    }
  });

  it("R2.2-T2-01: out-of-range (>4.25m) Box3D grab and distant func_button activation are rejected", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const prop = findEntities(client).find(
        (e) => e.classname === "func_physics",
      );
      assert.ok(prop, "Expected func_physics prop");
      const targetId = String(prop.id ?? prop.name);
      await client.walkTo(
        Number(prop.x ?? 0) + 6,
        Number(prop.z ?? 0) + 6,
        1.5,
        8_000,
      );
      client.send({
        type: "beginManipulation",
        target: targetId,
        claimVersion: 1,
        localAnchor: [0, 0, 0],
      });
      const err = await client.waitMessage(
        (m) =>
          (m.type === "manipulation-rejected" || m.type === "error") &&
          String(m.reason ?? m.code ?? m.message ?? "").includes("range"),
        "out-of-range rejection",
      );
      assert.ok(err);
    } finally {
      client.close();
    }
  });

  it("R2.2-T2-02: concurrent grab contention returns busy and preserves holder ownership", async () => {
    const worker = await getWorker();
    const a = await joinWorldRoom(worker.baseUrl, { room: "systems-garden" });
    const b = await joinWorldRoom(worker.baseUrl, { room: "systems-garden" });
    try {
      await a.waitFor(() => findEntities(a).length > 0, "entities loaded");
      const prop = findEntities(a).find((e) => e.classname === "func_physics");
      assert.ok(prop, "Expected func_physics prop");
      const targetId = String(prop.id ?? prop.name);
      await Promise.all([
        a.walkTo(Number(prop.x ?? 0), Number(prop.z ?? 0), 2.2, 8_000),
        b.walkTo(Number(prop.x ?? 0), Number(prop.z ?? 0), 2.2, 8_000),
      ]);
      a.send({
        type: "beginManipulation",
        target: targetId,
        claimVersion: 1,
        localAnchor: [0, 0, 0],
      });
      await a.waitFor(() => {
        const current = findEntityByName(a, targetId);
        return current?.holder === a.id || current?.claimedBy === a.id;
      }, "A claims prop");
      b.send({
        type: "beginManipulation",
        target: targetId,
        claimVersion: 1,
        localAnchor: [0, 0, 0],
      });
      const busyMsg = await b.waitMessage(
        (m) =>
          (m.type === "manipulation-rejected" || m.type === "error") &&
          String(m.reason ?? m.code ?? m.message ?? "").includes("busy"),
        "B receives busy rejection",
      );
      assert.ok(busyMsg);
    } finally {
      a.close();
      b.close();
    }
  });

  it("R2.2-T2-03: invalid localAnchor and out-of-bounds targetPosition are rejected safely", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const prop = findEntities(client).find(
        (e) => e.classname === "func_physics",
      );
      assert.ok(prop, "Expected func_physics prop");
      const targetId = String(prop.id ?? prop.name);
      await client.walkTo(Number(prop.x ?? 0), Number(prop.z ?? 0), 2.2, 8_000);
      client.send({
        type: "beginManipulation",
        target: targetId,
        claimVersion: 1,
        localAnchor: [99, 99, 99],
      });
      const rejected = await client.waitMessage(
        (m) => m.type === "manipulation-rejected" || m.type === "error",
        "invalid anchor rejected",
      );
      assert.ok(rejected);

      client.send({
        type: "beginManipulation",
        target: targetId,
        claimVersion: 2,
        localAnchor: [0, 0, 0],
      });
      await client.waitFor(() => {
        const current = findEntityByName(client, targetId);
        return (
          current?.holder === client.id || current?.claimedBy === client.id
        );
      }, "valid claim accepted");
      client.send({
        type: "updateManipulation",
        target: targetId,
        claimVersion: 2,
        stateSequence: 1,
        targetPosition: [25_000, 0, 0],
        targetRotation: [0, 0, 0, 1],
      });
      await delay(120);
      const updated = findEntityByName(client, targetId);
      assert.ok(
        Math.abs(Number(updated?.x ?? 0)) < 1000,
        "prop must reject out-of-bounds targetPosition > 10_000",
      );
    } finally {
      client.close();
    }
  });

  it("R2.2-T2-04: manipulation auto-releases after 1.5s update silence", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const prop = findEntities(client).find(
        (e) => e.classname === "func_physics",
      );
      assert.ok(prop, "Expected func_physics prop");
      const targetId = String(prop.id ?? prop.name);
      await client.walkTo(Number(prop.x ?? 0), Number(prop.z ?? 0), 2.2, 8_000);
      client.send({
        type: "beginManipulation",
        target: targetId,
        claimVersion: 1,
        localAnchor: [0, 0, 0],
      });
      await client.waitFor(() => {
        const current = findEntityByName(client, targetId);
        return (
          current?.holder === client.id || current?.claimedBy === client.id
        );
      }, "prop claimed");
      await delay(1_700);
      await client.waitFor(() => {
        const current = findEntityByName(client, targetId);
        return !current?.holder && !current?.claimedBy;
      }, "prop auto-released after 1.5s silence");
    } finally {
      client.close();
    }
  });

  it("R2.2-T2-05: trigger_once fires only once and func_button enforces cooldown", async () => {
    const worker = await getWorker();
    const client = await joinWorldRoom(worker.baseUrl, {
      room: "systems-garden",
    });
    try {
      await client.waitFor(
        () => findEntities(client).length > 0,
        "entities loaded",
      );
      const button = findEntities(client).find(
        (e) => e.classname === "func_button",
      );
      assert.ok(button, "Expected func_button");
      const buttonId = String(button.id ?? button.name);
      const targetDoorName = String(button.target ?? "door_1");
      const initialPressCount = Number(button.pressCount ?? 0);

      await client.walkTo(
        Number(button.x ?? 0),
        Number(button.z ?? 0),
        2.0,
        8_000,
      );
      client.send({
        type: "use",
        target: buttonId,
      });
      await client.waitFor(() => {
        const current = findEntityByName(client, buttonId);
        const door = findEntityByName(client, targetDoorName);
        return (
          Number(current?.pressCount ?? 0) === initialPressCount + 1 ||
          Number(door?.progress ?? 0) > 0.1 ||
          door?.open === true
        );
      }, "first use activates func_button and linked door");

      const afterFirst = findEntityByName(client, buttonId);
      assert.equal(
        Number(afterFirst?.pressCount ?? -1),
        initialPressCount + 1,
        "first use must increment func_button pressCount to 1",
      );

      client.send({
        type: "use",
        target: buttonId,
      });
      await delay(200);
      const afterCooldown = findEntityByName(client, buttonId);
      assert.equal(
        Number(afterCooldown?.pressCount ?? -1),
        initialPressCount + 1,
        "second immediate use during cooldown must not increment pressCount",
      );

      const triggerOnce = findEntities(client).find(
        (e) => e.classname === "trigger_once",
      );
      assert.ok(triggerOnce, "Expected trigger_once in systems-garden");
      const triggerId = String(
        triggerOnce.id ?? triggerOnce.name ?? triggerOnce.targetname ?? "",
      );
      const tx = Number(triggerOnce.x ?? 0);
      const tz = Number(triggerOnce.z ?? 0);
      const isTriggerOnceEvent = (m: Record<string, unknown>) =>
        (m.type === "trigger" || m.type === "audio-trigger") &&
        m.active === true &&
        (!triggerId ||
          m.target === triggerId ||
          m.triggerId === triggerId ||
          m.id === triggerId ||
          m.classname === "trigger_once");

      const priorCount = client.messages.filter(isTriggerOnceEvent).length;
      await client.walkTo(tx, tz, 1.2, 8_000);
      await client.waitFor(
        () =>
          client.messages.filter(isTriggerOnceEvent).length === priorCount + 1,
        "trigger_once fires on first entry",
      );
      await client.walkTo(tx + 6, tz + 6, 1.5, 8_000);
      await client.walkTo(tx, tz, 1.2, 8_000);
      await delay(200);
      assert.equal(
        client.messages.filter(isTriggerOnceEvent).length,
        priorCount + 1,
        "trigger_once must not re-fire on second entry",
      );
    } finally {
      client.close();
    }
  });
});
