import { newHttpBatchRpcSession } from "capnweb";
import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type { MapCell } from "../../server/map-cell.ts";
import {
  signRealtimeTicket,
  verifyHostedRealtimeTicket,
} from "../../server/realtime-ticket.ts";
import type { WorldviewApi } from "../../server/rpc-api.ts";

const SAMPLE_MAP = [
  "// Game: Quake",
  "// Format: Standard",
  "{",
  '"classname" "worldspawn"',
  '"message" "Initial Room"',
  "{",
  "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) GROUND1_6 0 0 0 1 1",
  "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) GROUND1_6 0 0 0 1 1",
  "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) GROUND1_6 0 0 0 1 1",
  "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) GROUND1_6 0 0 0 1 1",
  "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) GROUND1_6 0 0 0 1 1",
  "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) GROUND1_6 0 0 0 1 1",
  "}",
  "}",
  "{",
  '"classname" "info_player_start"',
  '"origin" "32 32 24"',
  "}",
  "",
].join("\n");

const SECRET = "test-maps-realtime-ticket-secret-0001";
const ORIGIN = "https://worldview.harrhy.xyz";

describe("MapCell Durable Object and realtime tickets", () => {
  it("signs and verifies realtime tickets with WebCrypto HMAC-SHA256", async () => {
    const token = await signRealtimeTicket(
      {
        version: 2,
        mapId: "map-123",
        principalId: "user-1",
        actorId: "actor-1",
        role: "editor",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
    const verified = await verifyHostedRealtimeTicket(token, SECRET);
    expect(verified).toMatchObject({
      version: 2,
      mapId: "map-123",
      principalId: "user-1",
      actorId: "actor-1",
      role: "editor",
    });

    expect(
      await verifyHostedRealtimeTicket(`${token}tampered`, SECRET),
    ).toBeNull();

    const expired = await signRealtimeTicket(
      {
        version: 2,
        mapId: "map-123",
        principalId: "user-1",
        actorId: "actor-1",
        role: "editor",
        expiresAt: Date.now() - 10_000,
      },
      SECRET,
    );
    expect(await verifyHostedRealtimeTicket(expired, SECRET)).toBeNull();
  });

  it("persists operations, enforces idempotency and base versions, and handles checkpoints and source replacement", async () => {
    const stub = env.MAP_CELLS.getByName("map-cell-unit-1");
    const initialized = await stub.initialize("map-cell-unit-1", SAMPLE_MAP);
    expect(initialized.mapVersion).toBe(0);
    expect(initialized.document.entities.length).toBe(2);

    const worldId = initialized.document.entities[0]!.id;
    const spawnId = initialized.document.entities[1]!.id;

    const first = await stub.submit("actor-a", {
      schemaVersion: 1,
      operationId: "op-1",
      transactionId: "tx-1",
      actorId: "actor-a",
      baseMapVersion: 0,
      label: "Move spawn",
      edits: [
        {
          kind: "replace-entity-properties",
          entityId: spawnId,
          baseProperties: {
            classname: "info_player_start",
            origin: "32 32 24",
          },
          properties: {
            classname: "info_player_start",
            origin: "40 40 24",
          },
        },
      ],
    });
    expect(first.type).toBe("ack");
    if (first.type === "ack") {
      expect(first.mapVersion).toBe(1);
    }

    const replay = await stub.submit("actor-a", {
      schemaVersion: 1,
      operationId: "op-1",
      transactionId: "tx-1",
      actorId: "actor-a",
      baseMapVersion: 0,
      label: "Move spawn",
      edits: [
        {
          kind: "replace-entity-properties",
          entityId: spawnId,
          baseProperties: {
            classname: "info_player_start",
            origin: "32 32 24",
          },
          properties: {
            classname: "info_player_start",
            origin: "40 40 24",
          },
        },
      ],
    });
    expect(replay.type).toBe("ack");
    if (replay.type === "ack") {
      expect(replay.mapVersion).toBe(1);
    }

    const stale = await stub.submit("actor-b", {
      schemaVersion: 1,
      operationId: "op-2",
      transactionId: "tx-2",
      actorId: "actor-b",
      baseMapVersion: 0,
      label: "Stale rename",
      edits: [
        {
          kind: "replace-entity-properties",
          entityId: worldId,
          baseProperties: {
            classname: "worldspawn",
            message: "Initial Room",
          },
          properties: {
            classname: "worldspawn",
            message: "Accepted concurrently",
          },
        },
      ],
    });
    expect(stale.type).toBe("ack");

    const conflictingSpawnEdit = await stub.submit("actor-b", {
      schemaVersion: 1,
      operationId: "op-3",
      transactionId: "tx-3",
      actorId: "actor-b",
      baseMapVersion: 1,
      label: "Conflicting spawn edit",
      edits: [
        {
          kind: "replace-entity-properties",
          entityId: spawnId,
          baseProperties: {
            classname: "info_player_start",
            origin: "32 32 24",
          },
          properties: {
            classname: "info_player_start",
            origin: "99 99 24",
          },
        },
      ],
    });
    expect(conflictingSpawnEdit.type).toBe("conflict");

    const checkpoint = await stub.createCheckpoint("actor-a", "Before edit");
    expect(checkpoint.mapVersion).toBe(2);
    const checkpoints = await stub.listCheckpoints();
    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0]!.name).toBe("Before edit");
    const checkpointSource = await stub.checkpointSource(checkpoint.id);
    expect(checkpointSource?.source).toContain('"40 40 24"');

    const snapshot = await stub.snapshot("map-cell-unit-1");
    const replaced = await stub.replaceSource(
      "map-cell-unit-1",
      "actor-a",
      snapshot.mapVersion,
      snapshot.sourceSha256,
      SAMPLE_MAP.replace("Initial Room", "Replaced Room"),
    );
    expect(replaced.status).toBe("replaced");
    if (replaced.status === "replaced") {
      expect(replaced.map.mapVersion).toBe(3);
      expect(replaced.map.source).toContain("Replaced Room");
    }
  });

  it("serves /sync/maps/:mapId/* HTTP and WebSocket collaboration routes and enforces viewer role", async () => {
    const mapId = "map-sync-route-1";
    const editorTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId,
        principalId: "user-editor",
        actorId: "editor-user",
        role: "editor",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
    const viewerTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId,
        principalId: "user-viewer",
        actorId: "viewer-user",
        role: "viewer",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );

    const unauth = await SELF.fetch(`${ORIGIN}/sync/maps/${mapId}/snapshot`);
    expect(unauth.status).toBe(401);

    const forbiddenWrite = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/initialize`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${viewerTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ source: SAMPLE_MAP }),
      },
    );
    expect(forbiddenWrite.status).toBe(403);

    const initResponse = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/initialize`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${editorTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ source: SAMPLE_MAP }),
      },
    );
    expect(initResponse.status).toBe(200);
    const initialized = (await initResponse.json()) as {
      document: { entities: Array<{ id: string }> };
    };
    const worldId = initialized.document.entities[0]!.id;

    const wsResponse = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/live?access_token=${encodeURIComponent(editorTicket)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(wsResponse.status).toBe(101);
    const ws = wsResponse.webSocket;
    expect(ws).toBeTruthy();
    ws!.accept();

    const received: unknown[] = [];
    const accepted = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for WebSocket ack")),
        5000,
      );
      ws!.addEventListener("message", (event) => {
        const frame = JSON.parse(String(event.data)) as { type?: string };
        received.push(frame);
        if (frame.type === "ack") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ws!.send(
      JSON.stringify({
        type: "operation",
        operation: {
          schemaVersion: 1,
          operationId: "ws-op-1",
          transactionId: "tx-ws-1",
          actorId: "editor-user",
          baseMapVersion: 0,
          label: "Rename worldspawn",
          edits: [
            {
              kind: "replace-entity-properties",
              entityId: worldId,
              baseProperties: {
                classname: "worldspawn",
                message: "Initial Room",
              },
              properties: {
                classname: "worldspawn",
                message: "Updated Over WS",
              },
            },
          ],
        },
      }),
    );

    await accepted;
    ws!.close();
    expect(
      received.some(
        (frame) =>
          typeof frame === "object" &&
          frame !== null &&
          (frame as { type?: string }).type === "ack",
      ),
    ).toBe(true);

    const snapAfter = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/snapshot`,
      {
        headers: { Authorization: `Bearer ${viewerTicket}` },
      },
    );
    expect(snapAfter.status).toBe(200);
    const snapJson = (await snapAfter.json()) as {
      mapVersion: number;
      source: string;
    };
    expect(snapJson.mapVersion).toBe(1);
    expect(snapJson.source).toContain("Updated Over WS");
  });

  it("returns 400 on malformed percent-encoding in /sync/maps/:mapId/* paths", async () => {
    const badMapId = await SELF.fetch(`${ORIGIN}/sync/maps/%E0%A4%A/snapshot`);
    expect(badMapId.status).toBe(400);

    const badCheckpointId = await SELF.fetch(
      `${ORIGIN}/sync/maps/valid-map/checkpoints/%E0%A4%A`,
    );
    expect(badCheckpointId.status).toBe(400);
  });

  it("rejects WebSocket operation frames whose operation.actorId spoofs another actor", async () => {
    const mapId = "map-sync-spoof-1";
    const ownerTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId,
        principalId: "user-owner",
        actorId: "owner-user",
        role: "owner",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
    const editorTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId,
        principalId: "user-editor",
        actorId: "editor-user",
        role: "editor",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );

    const initResponse = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/initialize`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${ownerTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ source: SAMPLE_MAP }),
      },
    );
    expect(initResponse.status).toBe(200);
    const initialized = (await initResponse.json()) as {
      document: { entities: Array<{ id: string }> };
    };
    const worldId = initialized.document.entities[0]!.id;

    const ownerWsResp = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/live?access_token=${encodeURIComponent(ownerTicket)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(ownerWsResp.status).toBe(101);
    const ownerWs = ownerWsResp.webSocket!;
    ownerWs.accept();
    const peerMessages: unknown[] = [];
    ownerWs.addEventListener("message", (event) => {
      peerMessages.push(JSON.parse(String(event.data)));
    });

    const editorWsResp = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/live?access_token=${encodeURIComponent(editorTicket)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(editorWsResp.status).toBe(101);
    const editorWs = editorWsResp.webSocket!;
    editorWs.accept();

    const errorFrame = await new Promise<{ type: string; message?: string }>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for spoof error frame")),
          5000,
        );
        editorWs.addEventListener("message", (event) => {
          const frame = JSON.parse(String(event.data)) as {
            type: string;
            message?: string;
          };
          if (frame.type === "ready") return;
          clearTimeout(timer);
          resolve(frame);
        });
        editorWs.send(
          JSON.stringify({
            type: "operation",
            operation: {
              schemaVersion: 1,
              operationId: "ws-spoof-op-1",
              transactionId: "tx-spoof-1",
              actorId: "owner-user",
              baseMapVersion: 0,
              label: "Spoofed edit",
              edits: [
                {
                  kind: "replace-entity-properties",
                  entityId: worldId,
                  baseProperties: {
                    classname: "worldspawn",
                    message: "Initial Room",
                  },
                  properties: {
                    classname: "worldspawn",
                    message: "Spoofed Room",
                  },
                },
              ],
            },
          }),
        );
      },
    );

    expect(errorFrame.type).toBe("error");
    expect(errorFrame.message).toContain("actor");

    ownerWs.close();
    editorWs.close();

    expect(
      peerMessages.some(
        (frame) =>
          typeof frame === "object" &&
          frame !== null &&
          (frame as { type?: string }).type === "operation",
      ),
    ).toBe(false);

    const snapAfter = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/snapshot`,
      {
        headers: { Authorization: `Bearer ${ownerTicket}` },
      },
    );
    const snapJson = (await snapAfter.json()) as {
      mapVersion: number;
      source: string;
    };
    expect(snapJson.mapVersion).toBe(0);
    expect(snapJson.source).toContain("Initial Room");
  });

  it("enforces map format parity, rejects malformed .map with 400, and accepts brush-less valve-220 on PUT /sync/maps/:mapId/source", async () => {
    const SAMPLE_VALVE_MAP = [
      "// Game: Half-Life",
      "// Format: Valve",
      "{",
      '"classname" "worldspawn"',
      '"mapversion" "220"',
      "{",
      "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) DEV_FLOOR [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) DEV_FLOOR [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) DEV_FLOOR [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1",
      "}",
      "}",
      "",
    ].join("\n");

    const BRUSHLESS_VALVE_SOURCE = [
      "{",
      '"classname" "worldspawn"',
      '"mapversion" "220"',
      '"message" "Brushless Valve 220"',
      "}",
      "",
    ].join("\n");

    // 1. Standalone MapCell (quake faces) rejects valve-220 faces and malformed .map with 400.
    const standaloneMapId = "map-sync-source-standalone";
    const standaloneTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId: standaloneMapId,
        principalId: "user-standalone",
        actorId: "actor-standalone",
        role: "editor",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
    const standaloneInit = await SELF.fetch(
      `${ORIGIN}/sync/maps/${standaloneMapId}/initialize`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${standaloneTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ source: SAMPLE_MAP }),
      },
    );
    expect(standaloneInit.status).toBe(200);
    const standaloneSnap = (await standaloneInit.json()) as {
      mapVersion: number;
      sourceSha256: string;
    };

    const standaloneMismatch = await SELF.fetch(
      `${ORIGIN}/sync/maps/${standaloneMapId}/source`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${standaloneTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expectedMapVersion: standaloneSnap.mapVersion,
          expectedSourceSha256: standaloneSnap.sourceSha256,
          source: SAMPLE_VALVE_MAP,
        }),
      },
    );
    expect(standaloneMismatch.status).toBe(400);
    expect((await standaloneMismatch.json()) as { error: string }).toEqual({
      error: "Map face syntax does not match the hosted map",
    });

    const standaloneMalformed = await SELF.fetch(
      `${ORIGIN}/sync/maps/${standaloneMapId}/source`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${standaloneTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expectedMapVersion: standaloneSnap.mapVersion,
          expectedSourceSha256: standaloneSnap.sourceSha256,
          source: "malformed {{{",
        }),
      },
    );
    expect(standaloneMalformed.status).toBe(400);
    const malformedBody = (await standaloneMalformed.json()) as {
      error: string;
    };
    expect(malformedBody.error).toContain("Invalid map source:");

    // 2. Hosted MapsServiceCell empty valve-220 map rejects quake faces (400)
    // and accepts brush-less valve-220 source (200).
    const originalFetch = globalThis.fetch;
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.startsWith(ORIGIN)) return SELF.fetch(input, init);
        return originalFetch(input, init);
      });
    try {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-sync-source-owner",
        username: "sync-source-owner",
        displayName: "Sync Source Owner",
        isAdmin: false,
      });
      const session = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;
      const rpc = () =>
        newHttpBatchRpcSession<WorldviewApi>(
          new Request(`${ORIGIN}/rpc`, {
            headers: { Cookie: cookieHeader },
          }),
        );

      const project = await rpc().createProject({
        name: "Sync Source Validation",
        game: "quake",
      });
      const hostedValveMap = await rpc().createMap(project.id, {
        name: "empty-valve",
        format: "valve-220",
      });
      const ticket = await rpc().createRealtimeTicket(hostedValveMap.id);

      const hostedMismatch = await SELF.fetch(
        `${ORIGIN}/sync/maps/${hostedValveMap.id}/source`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${ticket.ticket}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            expectedMapVersion: hostedValveMap.mapVersion,
            expectedSourceSha256: hostedValveMap.sourceSha256,
            source: SAMPLE_MAP,
          }),
        },
      );
      expect(hostedMismatch.status).toBe(400);
      expect((await hostedMismatch.json()) as { error: string }).toEqual({
        error: "Map face syntax does not match the hosted map",
      });

      const brushlessOk = await SELF.fetch(
        `${ORIGIN}/sync/maps/${hostedValveMap.id}/source`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${ticket.ticket}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            expectedMapVersion: hostedValveMap.mapVersion,
            expectedSourceSha256: hostedValveMap.sourceSha256,
            source: BRUSHLESS_VALVE_SOURCE,
          }),
        },
      );
      expect(brushlessOk.status).toBe(200);
      const replaced = (await brushlessOk.json()) as {
        status: string;
        map: { mapVersion: number; source: string };
      };
      expect(replaced.status).toBe("replaced");
      expect(replaced.map.mapVersion).toBe(1);
      expect(replaced.map.source).toContain("Brushless Valve 220");
    } finally {
      spy.mockRestore();
    }
  });

  it("isolates throwing peer WebSockets in MapCell.broadcast without dropping healthy peers or sending post-ack errors", async () => {
    const mapId = "map-broadcast-dead-peer";
    const ownerTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId,
        principalId: "user-b-owner",
        actorId: "actor-owner",
        role: "owner",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
    const deadTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId,
        principalId: "user-b-dead",
        actorId: "actor-dead",
        role: "editor",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
    const healthyTicket = await signRealtimeTicket(
      {
        version: 2,
        mapId,
        principalId: "user-b-healthy",
        actorId: "actor-healthy",
        role: "editor",
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );

    const initResp = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/initialize`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${ownerTicket}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ source: SAMPLE_MAP }),
      },
    );
    expect(initResp.status).toBe(200);
    const initJson = (await initResp.json()) as {
      document: { entities: Array<{ id: string }> };
    };
    const worldId = initJson.document.entities[0]!.id;

    const ownerResp = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/live?access_token=${encodeURIComponent(ownerTicket)}`,
      { headers: { Upgrade: "websocket" } },
    );
    const deadResp = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/live?access_token=${encodeURIComponent(deadTicket)}`,
      { headers: { Upgrade: "websocket" } },
    );
    const healthyResp = await SELF.fetch(
      `${ORIGIN}/sync/maps/${mapId}/live?access_token=${encodeURIComponent(healthyTicket)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(ownerResp.status).toBe(101);
    expect(deadResp.status).toBe(101);
    expect(healthyResp.status).toBe(101);

    const ownerWs = ownerResp.webSocket!;
    const deadWs = deadResp.webSocket!;
    const healthyWs = healthyResp.webSocket!;
    ownerWs.accept();
    deadWs.accept();
    healthyWs.accept();

    const stub = env.MAP_CELLS.getByName(mapId);
    await runInDurableObject<MapCell, void>(stub, (instance, state) => {
      void instance;
      const deadSocket = state.getWebSockets("actor:actor-dead")[0]!;
      vi.spyOn(deadSocket, "send").mockImplementation(() => {
        throw new Error("Simulated dead socket write failure");
      });
    });

    const ownerFrames: Array<{ type: string }> = [];
    const healthyFrames: Array<{ type: string }> = [];
    ownerWs.addEventListener("message", (event) => {
      ownerFrames.push(JSON.parse(String(event.data)) as { type: string });
    });
    const healthyReceived = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for healthy broadcast")),
        5000,
      );
      healthyWs.addEventListener("message", (event) => {
        const frame = JSON.parse(String(event.data)) as { type: string };
        healthyFrames.push(frame);
        if (frame.type === "operation") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ownerWs.send(
      JSON.stringify({
        type: "operation",
        operation: {
          schemaVersion: 1,
          operationId: "dead-peer-op-1",
          transactionId: "tx-dead-peer-1",
          actorId: "actor-owner",
          baseMapVersion: 0,
          label: "Broadcast across dead peer",
          edits: [
            {
              kind: "replace-entity-properties",
              entityId: worldId,
              baseProperties: {
                classname: "worldspawn",
                message: "Initial Room",
              },
              properties: {
                classname: "worldspawn",
                message: "Healthy Broadcast",
              },
            },
          ],
        },
      }),
    );

    await healthyReceived;
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(ownerFrames.filter((f) => f.type !== "ready")).toEqual([
      expect.objectContaining({ type: "ack" }),
    ]);
    expect(healthyFrames.some((f) => f.type === "operation")).toBe(true);

    ownerWs.close();
    deadWs.close();
    healthyWs.close();
  });

  it("downgrades and closes active MapCell WebSockets when member role changes or membership is removed", async () => {
    const originalFetch = globalThis.fetch;
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.startsWith(ORIGIN)) return SELF.fetch(input, init);
        return originalFetch(input, init);
      });
    try {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-revoke-owner",
        username: "revoke-owner",
        displayName: "Revoke Owner",
        isAdmin: false,
      });
      const editor = await service.upsertUser({
        authSubject: "sub-revoke-editor",
        username: "revoke-editor",
        displayName: "Revoke Editor",
        isAdmin: false,
      });
      const ownerSession = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const editorSession = await service.createSession(
        editor.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const ownerCookie = `tea_maps_session=${encodeURIComponent(ownerSession.token)}`;
      const editorCookie = `tea_maps_session=${encodeURIComponent(editorSession.token)}`;
      const rpc = (cookieHeader: string) =>
        newHttpBatchRpcSession<WorldviewApi>(
          new Request(`${ORIGIN}/rpc`, { headers: { Cookie: cookieHeader } }),
        );

      const project = await rpc(ownerCookie).createProject({
        name: "Live Revocation",
        game: "quake",
      });
      await rpc(ownerCookie).setProjectMemberRole(
        project.id,
        editor.id,
        "editor",
      );
      const createdMap = await rpc(ownerCookie).createMap(project.id, {
        name: "arena",
        format: "quake",
        source: SAMPLE_MAP,
      });

      const editorTicket = await rpc(editorCookie).createRealtimeTicket(
        createdMap.id,
      );
      const wsResp = await SELF.fetch(
        `${ORIGIN}/sync/maps/${createdMap.id}/live?access_token=${encodeURIComponent(editorTicket.ticket)}`,
        { headers: { Upgrade: "websocket" } },
      );
      expect(wsResp.status).toBe(101);
      const editorWs = wsResp.webSocket!;
      editorWs.accept();

      const snap = await rpc(ownerCookie).getMapSnapshot(createdMap.id);
      const worldId = snap.document.entities[0]!.id;

      // Downgrade editor -> viewer while WS is open.
      await rpc(ownerCookie).setProjectMemberRole(
        project.id,
        editor.id,
        "viewer",
      );

      const errorFrame = await new Promise<{ type: string; message?: string }>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Timed out waiting for viewer rejection")),
            5000,
          );
          editorWs.addEventListener("message", (event) => {
            const frame = JSON.parse(String(event.data)) as {
              type: string;
              message?: string;
            };
            if (frame.type === "ready") return;
            clearTimeout(timer);
            resolve(frame);
          });
          editorWs.send(
            JSON.stringify({
              type: "operation",
              operation: {
                schemaVersion: 1,
                operationId: "downgraded-op-1",
                transactionId: "tx-downgraded-1",
                actorId: editor.id,
                baseMapVersion: 0,
                label: "Should fail as viewer",
                edits: [
                  {
                    kind: "replace-entity-properties",
                    entityId: worldId,
                    baseProperties: {
                      classname: "worldspawn",
                      message: "Initial Room",
                    },
                    properties: {
                      classname: "worldspawn",
                      message: "DOWNGRADED_EDIT",
                    },
                  },
                ],
              },
            }),
          );
        },
      );
      expect(errorFrame.type).toBe("error");
      expect(errorFrame.message).toContain("Viewer");

      // Stale editor ticket cannot write over HTTP either.
      const staleHttp = await SELF.fetch(
        `${ORIGIN}/sync/maps/${createdMap.id}/checkpoints`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${editorTicket.ticket}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: "Should be forbidden" }),
        },
      );
      expect(staleHttp.status).toBe(403);

      // Remove member while WS is open -> WS must close.
      const closedPromise = new Promise<CloseEvent>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for MapCell WS close")),
          5000,
        );
        editorWs.addEventListener("close", (event) => {
          clearTimeout(timer);
          resolve(event as CloseEvent);
        });
      });
      await rpc(ownerCookie).removeProjectMember(project.id, editor.id);
      const closeEvent = await closedPromise;
      expect(closeEvent.code).toBe(4003);

      // Reconnect with previously issued ticket must be rejected.
      const reconnectResp = await SELF.fetch(
        `${ORIGIN}/sync/maps/${createdMap.id}/live?access_token=${encodeURIComponent(editorTicket.ticket)}`,
        { headers: { Upgrade: "websocket" } },
      );
      expect(reconnectResp.status).toBe(403);

      const after = await rpc(ownerCookie).getMapSnapshot(createdMap.id);
      expect(after.mapVersion).toBe(0);
      expect(after.source).not.toContain("DOWNGRADED_EDIT");
    } finally {
      spy.mockRestore();
    }
  });
});
