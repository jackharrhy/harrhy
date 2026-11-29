import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { getRoomPortals } from "../../shared/portals.ts";
import type { RoomId } from "../../shared/rooms.ts";
import {
  connectRawWorldSocket,
  fetchRoomRevision,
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

async function waitTransitionMessage(
  client: WorldRoomClient,
  targetRoom: string,
): Promise<Record<string, unknown>> {
  return client.waitMessage(
    (m) =>
      (m.type === "room-transition" || m.type === "transition") &&
      (m.room === targetRoom || m.targetRoom === targetRoom),
    `transition to ${targetRoom}`,
    6_000,
  );
}

async function releaseHallPoolSeat(
  client: WorldRoomClient,
  tableId: string,
): Promise<void> {
  if (client.ws.readyState !== client.ws.OPEN) return;
  try {
    client.send({ type: "pool-leave", tableId });
    await client.waitFor(
      () =>
        !(
          (client.tables.get(tableId)?.seats as string[] | undefined) ?? []
        ).includes(client.id),
      `pool seat released on ${tableId}`,
      3_000,
    );
  } catch {
    // Best-effort cleanup before closing socket.
  }
}

describe("Tier 1: R2.4 Burger Street View & Building-Door Transitions Coverage", () => {
  it("R2.4-T1-01: street room serves document and admits WebSocket peer with building portals", async () => {
    const worker = await getWorker();
    const doc = await fetch(`${worker.baseUrl}/rooms/street`);
    assert.equal(doc.status, 200);
    const html = await doc.text();
    assert.match(html, /street/i);

    const peer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      assert.ok(peer.pose !== null);
      const portals = getRoomPortals("street");
      assert.ok(portals.length > 0, "street must define building portals");
      assert.ok(
        portals.some((p) => p.targetRoom === "hall"),
        "street must expose portal to hall",
      );
      assert.ok(
        portals.some((p) => p.targetRoom === "systems-garden"),
        "street must expose portal to systems-garden",
      );
    } finally {
      peer.close();
    }
  });

  it("R2.4-T1-02: door transition street -> hall admits player into hall preserving identity", async () => {
    const worker = await getWorker();
    const streetPeer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      const portal = getRoomPortals("street").find(
        (p) => p.targetRoom === "hall",
      )!;
      assert.ok(portal, "hall portal on street");
      await streetPeer.walkTo(portal.stand.x, portal.stand.z, 1.5, 8_000);
      streetPeer.send({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: "hall",
      });
      const directive = await waitTransitionMessage(streetPeer, "hall");
      assert.equal(directive.targetRoom, "hall");
      assert.equal(directive.spawn, "street-door");
      streetPeer.close();

      const hallPeer = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        resumeToken: streetPeer.resumeToken,
        spawn: directive.spawn,
      });
      try {
        assert.equal(hallPeer.resumeToken, streetPeer.resumeToken);
        assert.ok(hallPeer.pose !== null);
      } finally {
        hallPeer.close();
      }
    } finally {
      streetPeer.close();
    }
  });

  it("R2.4-T1-03: door transition hall -> street returns player to street doorway", async () => {
    const worker = await getWorker();
    const hallPeer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    try {
      const portal = getRoomPortals("hall").find(
        (p) => p.targetRoom === "street",
      )!;
      assert.ok(portal, "street exit portal in hall");
      await hallPeer.walkTo(portal.stand.x, portal.stand.z, 1.5, 8_000);
      hallPeer.send({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: "street",
      });
      const directive = await waitTransitionMessage(hallPeer, "street");
      assert.equal(directive.targetRoom, "street");
      assert.equal(directive.spawn, "hall-door");
      hallPeer.close();

      const streetPeer = await joinWorldRoom(worker.baseUrl, {
        room: "street",
        resumeToken: hallPeer.resumeToken,
        spawn: directive.spawn,
      });
      try {
        assert.equal(streetPeer.resumeToken, hallPeer.resumeToken);
        assert.ok(streetPeer.pose !== null);
      } finally {
        streetPeer.close();
      }
    } finally {
      hallPeer.close();
    }
  });

  it("R2.4-T1-04: door transition street -> systems-garden admits player to easter egg room", async () => {
    const worker = await getWorker();
    const streetPeer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      const portal = getRoomPortals("street").find(
        (p) => p.targetRoom === "systems-garden",
      )!;
      assert.ok(portal, "systems-garden portal on street");
      await streetPeer.walkTo(portal.stand.x, portal.stand.z, 1.5, 8_000);
      streetPeer.send({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: "systems-garden",
      });
      const directive = await waitTransitionMessage(
        streetPeer,
        "systems-garden",
      );
      assert.equal(directive.targetRoom, "systems-garden");
      assert.equal(directive.spawn, "street-door");
      streetPeer.close();

      const gardenPeer = await joinWorldRoom(worker.baseUrl, {
        room: "systems-garden",
        resumeToken: streetPeer.resumeToken,
        spawn: directive.spawn,
      });
      try {
        assert.equal(gardenPeer.resumeToken, streetPeer.resumeToken);
        assert.ok(gardenPeer.pose !== null);
      } finally {
        gardenPeer.close();
      }
    } finally {
      streetPeer.close();
    }
  });

  it("R2.4-T1-05: bystander observes departed peer leave roster on street -> hall -> street round-trip", async () => {
    const worker = await getWorker();
    const bystander = await joinWorldRoom(worker.baseUrl, { room: "street" });
    const traveler = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      await bystander.waitFor(
        () => bystander.roster.includes(traveler.id),
        "bystander sees traveler in street",
      );
      const portal = getRoomPortals("street" as RoomId).find(
        (p) => p.targetRoom === "hall",
      )!;
      assert.ok(portal, "hall portal on street");
      await traveler.walkTo(portal.stand.x, portal.stand.z, 1.5, 8_000);
      traveler.send({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: "hall",
      });
      await waitTransitionMessage(traveler, "hall");
      traveler.close();

      await bystander.waitFor(
        () => !bystander.roster.includes(traveler.id),
        "bystander sees traveler removed from street roster",
      );

      const inHall = await joinWorldRoom(worker.baseUrl, {
        room: "hall",
        resumeToken: traveler.resumeToken,
      });
      inHall.close();

      const returned = await joinWorldRoom(worker.baseUrl, {
        room: "street",
        resumeToken: traveler.resumeToken,
      });
      try {
        await bystander.waitFor(
          () => bystander.roster.includes(returned.id),
          "bystander sees traveler rejoin street",
        );
      } finally {
        returned.close();
      }
    } finally {
      bystander.close();
      traveler.close();
    }
  });
});

describe("Tier 2: R2.4 Street & Door Transition Boundary Cases", () => {
  it("R2.4-T2-01: invalid transition target rooms (nonexistent / traversal) are rejected cleanly", async () => {
    const worker = await getWorker();
    const peer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      const portal = getRoomPortals("street").find(
        (p) => p.targetRoom === "hall",
      )!;
      await peer.walkTo(portal.stand.x, portal.stand.z, 1.5, 8_000);
      peer.send({
        type: "portal-enter",
        portalId: "bad-door",
        targetRoom: "../hall",
      });
      peer.send({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: "../hall",
      });
      peer.send({
        type: "portal-enter",
        targetRoom: "nonexistent-room",
      });
      await delay(150);
      assert.equal(
        peer.messages.some(
          (m) => m.type === "room-transition" || m.type === "transition",
        ),
        false,
        "invalid targetRoom must never emit transition",
      );
      const seq = peer.sendInput({ forward: 0.5 });
      await peer.waitFor(
        () => (peer.pose?.ack ?? 0) >= seq,
        "session remains alive after rejected transition",
      );
    } finally {
      peer.close();
    }
  });

  it("R2.4-T2-02: distant door activation (>3m away) is rejected without transitioning", async () => {
    const worker = await getWorker();
    const peer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      const portal = getRoomPortals("street").find(
        (p) => p.targetRoom === "hall",
      )!;
      assert.ok(portal, "hall portal defined on street");
      await peer.walkTo(
        portal.position.x + 6,
        portal.position.z + 6,
        1.5,
        8_000,
      );
      peer.send({
        type: "portal-enter",
        portalId: portal.id,
        targetRoom: "hall",
      });
      await delay(150);
      assert.equal(
        peer.messages.some(
          (m) => m.type === "room-transition" || m.type === "transition",
        ),
        false,
        "distant door activation (>3m) must be rejected",
      );
    } finally {
      peer.close();
    }
  });

  it("R2.4-T2-03: seated player at pool table in hall cannot transition until leaving seat", async () => {
    const worker = await getWorker();
    const peer = await joinWorldRoom(worker.baseUrl, { room: "hall" });
    const tableId = "hall-table";
    try {
      const pool = peer.tables.get("east") ?? peer.tables.get(tableId);
      assert.ok(pool, "Expected pool table in hall");
      const table = pool.table as {
        readonly id: string;
        readonly x: number;
        readonly z: number;
      };
      const exitPortal = getRoomPortals("hall").find(
        (p) => p.targetRoom === "street",
      )!;
      assert.ok(exitPortal, "Expected street exit portal in hall");

      await peer.walkTo(table.x, table.z, 2.5, 8_000);
      peer.send({ type: "pool-join", tableId: table.id });
      await peer.waitFor(
        () =>
          (peer.tables.get(table.id)?.seats as string[] | undefined)?.includes(
            peer.id,
          ) ?? false,
        "seated at pool table",
      );

      // Even after moving into portal range while seated, portal-enter must be rejected.
      await peer.walkTo(exitPortal.stand.x, exitPortal.stand.z, 1.5, 8_000);
      peer.send({
        type: "portal-enter",
        portalId: exitPortal.id,
        targetRoom: "street",
      });
      await delay(150);
      assert.equal(
        peer.messages.some(
          (m) => m.type === "room-transition" || m.type === "transition",
        ),
        false,
        "seated player must be blocked from door transition",
      );

      // Leaving the pool seat allows the portal transition to succeed.
      await releaseHallPoolSeat(peer, table.id);
      peer.send({
        type: "portal-enter",
        portalId: exitPortal.id,
        targetRoom: "street",
      });
      const directive = await waitTransitionMessage(peer, "street");
      assert.equal(directive.targetRoom, "street");
    } finally {
      await releaseHallPoolSeat(peer, tableId);
      peer.close();
    }
  });

  it("R2.4-T2-04: transitioning into a full destination room fails 4012 while source street stays intact", async () => {
    const worker = await getWorker();
    const hallRev = await fetchRoomRevision(worker.baseUrl, "hall");
    const hallPeers: WorldRoomClient[] = [];
    const streetPeer = await joinWorldRoom(worker.baseUrl, { room: "street" });
    try {
      for (let i = 0; i < 12; i += 1) {
        hallPeers.push(
          await joinWorldRoom(worker.baseUrl, {
            room: "hall",
            revision: hallRev,
          }),
        );
      }
      const thirteenth = await connectRawWorldSocket(
        worker.baseUrl,
        `/room?room=hall&revision=${hallRev}`,
      );
      try {
        thirteenth.send(
          JSON.stringify({
            type: "hello",
            resumeToken: streetPeer.resumeToken,
          }),
        );
        const closed = await thirteenth.waitClose();
        assert.equal(closed.code, 4012);
      } finally {
        thirteenth.close();
      }
      const seq = streetPeer.sendInput({ forward: 0 });
      await streetPeer.waitFor(
        () => (streetPeer.pose?.ack ?? 0) >= seq,
        "street peer unaffected by full hall",
      );
    } finally {
      streetPeer.close();
      for (const p of hallPeers) p.close();
    }
  });

  it("R2.4-T2-05: rapid back-and-forth portal transitions leave no duplicate peers", async () => {
    const worker = await getWorker();
    const token = crypto.randomUUID();
    const a = await joinWorldRoom(worker.baseUrl, {
      room: "street",
      resumeToken: token,
    });
    a.close();
    const b = await joinWorldRoom(worker.baseUrl, {
      room: "hall",
      resumeToken: token,
    });
    b.close();
    const c = await joinWorldRoom(worker.baseUrl, {
      room: "street",
      resumeToken: token,
    });
    try {
      const unique = new Set(c.roster);
      assert.equal(unique.size, c.roster.length, "No duplicate roster IDs");
      assert.ok(c.roster.includes(c.id));
    } finally {
      c.close();
    }
  });
});
