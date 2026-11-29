import { watch } from "@harrhy/live-state/watch";
import type { HostedProjectSummary } from "@harrhy/maps-protocol";
import { newHttpBatchRpcSession, newWebSocketRpcSession } from "capnweb";
import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { R2BlobStore } from "../../server/blob-store.ts";
import { sha256Hex } from "../../server/crypto-helpers.ts";
import { handleResourceBinaryRoute } from "../../server/resource-routes.ts";
import {
  MAX_PROJECT_ASSET_BYTES,
  MAX_RESOURCE_FILE_BYTES,
} from "../../server/resource-limits.ts";
import type {
  HostedMapLiveState,
  WorldviewApi,
  WorldviewLiveApi,
} from "../../server/rpc-api.ts";

const ORIGIN = "https://worldview.harrhy.xyz";

const SAMPLE_QUAKE_MAP = [
  "// Game: Quake",
  "// Format: Standard",
  "{",
  '"classname" "worldspawn"',
  "{",
  "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) GROUND1_6 0 0 0 1 1",
  "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) GROUND1_6 0 0 0 1 1",
  "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) GROUND1_6 0 0 0 1 1",
  "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) GROUND1_6 0 0 0 1 1",
  "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) GROUND1_6 0 0 0 1 1",
  "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) GROUND1_6 0 0 0 1 1",
  "}",
  "}",
  "",
].join("\n");

async function withSelfFetch<T>(run: () => Promise<T>): Promise<T> {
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
      if (url.startsWith(ORIGIN)) {
        return SELF.fetch(input, init);
      }
      return originalFetch(input, init);
    });
  try {
    return await run();
  } finally {
    spy.mockRestore();
  }
}

function rpcClient(cookieHeader?: string) {
  return newHttpBatchRpcSession<WorldviewApi>(
    new Request(`${ORIGIN}/rpc`, {
      headers: cookieHeader ? { Cookie: cookieHeader } : undefined,
    }),
  );
}

describe("Worldview Cap'n Web RPC and @harrhy/live-state", () => {
  it("rejects cross-origin RPC and live WebSocket requests", async () => {
    const crossRpc = await SELF.fetch(`${ORIGIN}/rpc`, {
      method: "POST",
      headers: {
        Origin: "https://evil.example.test",
        "Content-Type": "text/plain",
      },
      body: "[]",
    });
    expect(crossRpc.status).toBe(403);

    const crossLive = await SELF.fetch(`${ORIGIN}/rpc/live`, {
      headers: {
        Upgrade: "websocket",
        Origin: "https://evil.example.test",
      },
    });
    expect(crossLive.status).toBe(403);

    const unauthLive = await SELF.fetch(`${ORIGIN}/rpc/live`, {
      headers: { Upgrade: "websocket" },
    });
    expect(unauthLive.status).toBe(401);
  });

  it("handles unauthenticated session() and authenticated project/map RPC + live watches", async () => {
    await withSelfFetch(async () => {
      const anon = await rpcClient().session();
      expect(anon).toEqual({ user: null });

      const service = env.MAPS_SERVICE.getByName("main");
      const user = await service.upsertUser({
        authSubject: "sub-rpc-user",
        username: "rpc-user",
        displayName: "RPC User",
        isAdmin: false,
      });
      const session = await service.createSession(
        user.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;

      const created = await rpcClient(cookieHeader).createProject({
        name: "Live Arena",
        game: "quake",
      });
      expect(created.name).toBe("Live Arena");

      const wsResponse = await SELF.fetch(`${ORIGIN}/rpc/live`, {
        headers: {
          Upgrade: "websocket",
          Cookie: cookieHeader,
        },
      });
      expect(wsResponse.status).toBe(101);
      const ws = wsResponse.webSocket!;
      ws.accept();

      const live = newWebSocketRpcSession<WorldviewLiveApi>(ws);
      const projectSnapshots: Array<readonly HostedProjectSummary[]> = [];

      const sawSecondProject = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for live project watch")),
          5000,
        );
        const projectsWatch = watch<HostedProjectSummary>((items) => {
          if (!items) return;
          projectSnapshots.push(items);
          if (items.some((project) => project.name === "Live Arena Two")) {
            clearTimeout(timer);
            void projectsWatch.dispose();
            resolve();
          }
        });
        void projectsWatch
          .reconnect(live.projects(), "projects")
          .catch((error: unknown) => {
            clearTimeout(timer);
            reject(error);
          });
      });

      const createdTwo = await rpcClient(cookieHeader).createProject({
        name: "Live Arena Two",
        game: "goldsrc",
      });
      expect(createdTwo.name).toBe("Live Arena Two");
      await sawSecondProject;
      expect(projectSnapshots.length).toBeGreaterThanOrEqual(2);

      const createdMap = await rpcClient(cookieHeader).createMap(created.id, {
        name: "dm1",
        format: "quake",
      });

      const mapWatchUpdated = new Promise<HostedMapLiveState>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Timed out waiting for live map watch")),
            5000,
          );
          const mapWatch = watch<HostedMapLiveState>((items) => {
            const state = items?.[0];
            if (state && state.checkpoints.length > 0) {
              clearTimeout(timer);
              void mapWatch.dispose();
              resolve(state);
            }
          });
          void mapWatch
            .reconnect(live.mapState(createdMap.id), `map:${createdMap.id}`)
            .catch((error: unknown) => {
              clearTimeout(timer);
              reject(error);
            });
        },
      );

      await rpcClient(cookieHeader).createCheckpoint(
        createdMap.id,
        "Checkpoint Alpha",
      );
      const mapState = await mapWatchUpdated;
      expect(mapState.checkpoints[0]?.name).toBe("Checkpoint Alpha");

      const ticket = await rpcClient(cookieHeader).createRealtimeTicket(
        createdMap.id,
      );
      expect(ticket.ticket).toBeTruthy();
      expect(ticket.actorId).toBe(user.id);

      live[Symbol.dispose]();
      ws.close();
    });
  });

  it("restricts automation sessions to their granted project", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-auto-rpc",
        username: "auto-rpc",
        displayName: "Auto RPC",
        isAdmin: true,
      });
      const allowedProject = await service.createProject(
        owner.id,
        "Allowed Project",
        "quake",
      );
      const otherProject = await service.createProject(
        owner.id,
        "Other Project",
        "quake",
      );
      const grant = await service.createAutomationGrant(
        owner.id,
        allowedProject.id,
      );
      const redeemed = await service.redeemAutomationGrant(grant!.code);
      const autoCookie = `tea_maps_automation=${encodeURIComponent(redeemed!.token)}`;

      const okProject = await rpcClient(autoCookie).getProject(
        allowedProject.id,
      );
      expect(okProject.id).toBe(allowedProject.id);

      await expect(
        rpcClient(autoCookie).getProject(otherProject.id),
      ).rejects.toThrow();
    });
  });

  it("validates startBuild, searchArtbinAssets, and createMap faceSyntax inputs and pre-checks R2 quota", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-validation-owner",
        username: "validation-owner",
        displayName: "Validation Owner",
        isAdmin: false,
      });
      const session = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;

      const project = await rpcClient(cookieHeader).createProject({
        name: "Validation Project",
        game: "quake",
      });
      const map = await rpcClient(cookieHeader).createMap(project.id, {
        name: "dm2",
        format: "quake",
      });

      // Default EMPTY_MAP still succeeds for valve-220 when no brush faces exist.
      const valveEmpty = await rpcClient(cookieHeader).createMap(project.id, {
        name: "dm2-valve-empty",
        format: "valve-220",
      });
      expect(valveEmpty.format).toBe("valve-220");

      // replaceMapSource also accepts brush-less valve-220 source and rejects mismatched brush faces.
      const replacedEmpty = await rpcClient(cookieHeader).replaceMapSource(
        project.id,
        valveEmpty.id,
        {
          expectedMapVersion: valveEmpty.mapVersion,
          expectedSourceSha256: valveEmpty.sourceSha256,
          source:
            '{\n"classname" "worldspawn"\n"message" "Updated empty map"\n}\n',
        },
      );
      expect(replacedEmpty.status).toBe("replaced");
      if (replacedEmpty.status !== "replaced") {
        throw new Error("Expected replaceMapSource to succeed");
      }

      await expect(
        rpcClient(cookieHeader).replaceMapSource(project.id, valveEmpty.id, {
          expectedMapVersion: replacedEmpty.map.mapVersion,
          expectedSourceSha256: replacedEmpty.map.sourceSha256,
          source: SAMPLE_QUAKE_MAP,
        }),
      ).rejects.toThrow("Map face syntax does not match the hosted map");

      // Mismatched faceSyntax with brush faces must be rejected.
      await expect(
        rpcClient(cookieHeader).createMap(project.id, {
          name: "mismatch-format",
          format: "valve-220",
          source: SAMPLE_QUAKE_MAP,
        }),
      ).rejects.toThrow("Map face syntax does not match the hosted map");

      // Unparseable source must be rejected cleanly.
      await expect(
        rpcClient(cookieHeader).createMap(project.id, {
          name: "bad-source",
          format: "quake",
          source: "not a valid map",
        }),
      ).rejects.toThrow("Invalid map source");

      // Duplicate map name must be rejected.
      await expect(
        rpcClient(cookieHeader).createMap(project.id, {
          name: "dm2",
          format: "quake",
        }),
      ).rejects.toThrow("A map with this name already exists");

      // startBuild invalid inputs.
      await expect(
        rpcClient(cookieHeader).startBuild(map.id, {
          quality: "bogus",
        } as never),
      ).rejects.toThrow("Request field quality is invalid");

      await expect(
        rpcClient(cookieHeader).startBuild(map.id, null as never),
      ).rejects.toThrow("Request input is invalid");

      await expect(
        rpcClient(cookieHeader).startBuild(map.id, {
          quality: "preview",
          expectedMapVersion: -1,
        }),
      ).rejects.toThrow("Request field expectedMapVersion is invalid");

      // searchArtbinAssets invalid inputs.
      await expect(
        rpcClient(cookieHeader).searchArtbinAssets({ limit: 0 }),
      ).rejects.toThrow("Request field limit is invalid");

      await expect(
        rpcClient(cookieHeader).searchArtbinAssets({ limit: 101 }),
      ).rejects.toThrow("Request field limit is invalid");

      await expect(
        rpcClient(cookieHeader).searchArtbinAssets(null as never),
      ).rejects.toThrow("Request input is invalid");

      // Resource upload pre-checks Content-Length against remaining 1 GiB quota before writing to R2.
      const chunkSize = MAX_RESOURCE_FILE_BYTES;
      await service.createResourceMount({
        projectId: project.id,
        userId: owner.id,
        provider: "upload",
        providerAssetId: "quota-fill-1",
        expectedSha256: await sha256Hex("quota-fill-1"),
        kind: "wad",
        displayName: "textures/fill1.wad",
        size: chunkSize,
        metadata: { mimeType: "application/octet-stream" },
      });
      await service.createResourceMount({
        projectId: project.id,
        userId: owner.id,
        provider: "upload",
        providerAssetId: "quota-fill-2",
        expectedSha256: await sha256Hex("quota-fill-2"),
        kind: "wad",
        displayName: "textures/fill2.wad",
        size: MAX_PROJECT_ASSET_BYTES - chunkSize,
        metadata: { mimeType: "application/octet-stream" },
      });

      const overQuotaPayload = new TextEncoder().encode("over-quota-blob-123");
      const overQuotaSha = await sha256Hex(overQuotaPayload);
      const uploadResponse = await SELF.fetch(
        `${ORIGIN}/api/projects/${project.id}/resources/upload?name=${encodeURIComponent("textures/overflow.wad")}&kind=wad`,
        {
          method: "PUT",
          headers: {
            Origin: ORIGIN,
            Cookie: cookieHeader,
            "Content-Length": String(overQuotaPayload.byteLength),
          },
          body: overQuotaPayload,
        },
      );
      expect(uploadResponse.status).toBe(413);
      expect(await env.BLOBS.head(`blobs/${overQuotaSha}`)).toBeNull();

      // Chunked ReadableStream upload without Content-Length also enforces remaining quota before persisting R2 blobs.
      const chunkedBody = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(overQuotaPayload);
          controller.close();
        },
      });
      const chunkedRequest = new Request(
        `${ORIGIN}/api/projects/${project.id}/resources/upload?name=${encodeURIComponent("textures/chunked-overflow.wad")}&kind=wad`,
        {
          method: "PUT",
          headers: {
            Origin: ORIGIN,
            Cookie: cookieHeader,
          },
          body: chunkedBody,
          duplex: "half",
        } as RequestInit,
      );
      const chunkedResponse = await handleResourceBinaryRoute(
        chunkedRequest,
        env,
      );
      expect(chunkedResponse?.status).toBe(413);
      expect(await env.BLOBS.head(`blobs/${overQuotaSha}`)).toBeNull();
      const listedUploads = await env.BLOBS.list({ prefix: "uploads/" });
      expect(listedUploads.objects).toEqual([]);
    });
  });

  it("enforces folder uniqueness across root folders and stops watchMap when membership is revoked", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-folder-owner",
        username: "folder-owner",
        displayName: "Folder Owner",
        isAdmin: false,
      });
      const member = await service.upsertUser({
        authSubject: "sub-folder-member",
        username: "folder-member",
        displayName: "Folder Member",
        isAdmin: false,
      });
      const ownerSession = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const memberSession = await service.createSession(
        member.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const ownerCookie = `tea_maps_session=${encodeURIComponent(ownerSession.token)}`;
      const memberCookie = `tea_maps_session=${encodeURIComponent(memberSession.token)}`;

      const project = await rpcClient(ownerCookie).createProject({
        name: "Folder & Revoke Project",
        game: "quake",
      });

      const rootA = await rpcClient(ownerCookie).createFolder({ name: "Root" });
      await expect(
        rpcClient(ownerCookie).createFolder({ name: "Root" }),
      ).rejects.toThrow("already exists");
      const rootB = await rpcClient(ownerCookie).createFolder({
        name: "Other",
      });
      await expect(
        rpcClient(ownerCookie).renameFolder(rootB.id, "Root"),
      ).rejects.toThrow("already exists");
      const renamed = await rpcClient(ownerCookie).renameFolder(
        rootB.id,
        "Renamed",
      );
      expect(renamed.name).toBe("Renamed");

      await rpcClient(ownerCookie).setProjectFolder(project.id, rootA.id);
      const folders = await rpcClient(ownerCookie).listFolders();
      expect(folders.find((f) => f.id === rootA.id)?.projectIds).toContain(
        project.id,
      );
      await rpcClient(ownerCookie).setProjectFolder(project.id, null);
      await rpcClient(ownerCookie).deleteFolder(rootA.id);
      await rpcClient(ownerCookie).deleteFolder(rootB.id);

      await rpcClient(ownerCookie).setProjectMemberRole(
        project.id,
        member.id,
        "editor",
      );
      const createdMap = await rpcClient(ownerCookie).createMap(project.id, {
        name: "e1m2",
        format: "quake",
      });

      const wsResp = await SELF.fetch(`${ORIGIN}/rpc/live`, {
        headers: { Upgrade: "websocket", Cookie: memberCookie },
      });
      expect(wsResp.status).toBe(101);
      const ws = wsResp.webSocket!;
      ws.accept();
      const live = newWebSocketRpcSession<WorldviewLiveApi>(ws);

      const events: Array<HostedMapLiveState | null> = [];
      let sawInitial = false;
      let settled = false;
      let mapWatch!: ReturnType<typeof watch<HostedMapLiveState>>;
      const sawRevocation = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for watchMap revocation")),
          5000,
        );
        mapWatch = watch<HostedMapLiveState>((items) => {
          const next = items?.[0] ?? null;
          events.push(next);
          if (next) sawInitial = true;
          else if (!settled && sawInitial && next === null) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        });
        void mapWatch
          .reconnect(live.mapState(createdMap.id), `map:${createdMap.id}`)
          .catch((error: unknown) => {
            clearTimeout(timer);
            reject(error);
          });
      });

      await vi.waitFor(() => expect(sawInitial).toBe(true));
      const wsClosed = new Promise<void>((resolve) => {
        ws.addEventListener("close", () => resolve(), { once: true });
      });
      await rpcClient(ownerCookie).removeProjectMember(project.id, member.id);
      await sawRevocation;
      await wsClosed;
      await mapWatch.dispose();
      expect(events.at(-1)).toBeNull();
      live[Symbol.dispose]();
    });
  });

  it("cancels unread upload request bodies on early 413 rejection without draining", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-upload-cancel-owner",
        username: "upload-cancel-owner",
        displayName: "Upload Cancel Owner",
        isAdmin: false,
      });
      const session = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;
      const project = await rpcClient(cookieHeader).createProject({
        name: "Upload Cancel Guard",
        game: "quake",
      });

      let pulledChunks = 0;
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulledChunks += 1;
            controller.enqueue(new Uint8Array(1024));
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      const request = new Request(
        `${ORIGIN}/api/projects/${project.id}/resources/upload?name=${encodeURIComponent("textures/huge.wad")}&kind=wad`,
        {
          method: "PUT",
          headers: {
            Origin: ORIGIN,
            Cookie: cookieHeader,
            "Content-Length": String(MAX_RESOURCE_FILE_BYTES + 1024),
          },
          body,
          duplex: "half",
        } as RequestInit,
      );

      const response = await handleResourceBinaryRoute(request, env);
      expect(response?.status).toBe(413);
      expect(request.bodyUsed).toBe(true);
      expect(cancelled).toBe(true);
      expect(pulledChunks).toBe(0);
    });
  });

  it("rejects blank or non-digit Content-Length with 400 without draining while keeping 413 for oversized integers", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-upload-cl-owner",
        username: "upload-cl-owner",
        displayName: "Upload CL Owner",
        isAdmin: false,
      });
      const session = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;
      const project = await rpcClient(cookieHeader).createProject({
        name: "Upload CL Guard",
        game: "quake",
      });

      for (const badHeader of ["", "   ", "-10", "12.5", "not-a-number"]) {
        let pulledChunks = 0;
        let cancelled = false;
        const body = new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              pulledChunks += 1;
              controller.enqueue(new Uint8Array(16));
            },
            cancel() {
              cancelled = true;
            },
          },
          { highWaterMark: 0 },
        );
        const request = new Request(
          `${ORIGIN}/api/projects/${project.id}/resources/upload?name=${encodeURIComponent("textures/bad-cl.wad")}&kind=wad`,
          {
            method: "PUT",
            headers: {
              Origin: ORIGIN,
              Cookie: cookieHeader,
              "Content-Length": badHeader,
            },
            body,
            duplex: "half",
          } as RequestInit,
        );
        const response = await handleResourceBinaryRoute(request, env);
        expect(response?.status).toBe(400);
        expect(request.bodyUsed).toBe(true);
        expect(cancelled).toBe(true);
        expect(pulledChunks).toBe(0);
      }

      const hugeBody = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            controller.enqueue(new Uint8Array(16));
          },
        },
        { highWaterMark: 0 },
      );
      const oversizedRequest = new Request(
        `${ORIGIN}/api/projects/${project.id}/resources/upload?name=${encodeURIComponent("textures/oversize-cl.wad")}&kind=wad`,
        {
          method: "PUT",
          headers: {
            Origin: ORIGIN,
            Cookie: cookieHeader,
            "Content-Length": "9999999999999999999999999",
          },
          body: hugeBody,
          duplex: "half",
        } as RequestInit,
      );
      const oversizedResponse = await handleResourceBinaryRoute(
        oversizedRequest,
        env,
      );
      expect(oversizedResponse?.status).toBe(413);
      expect(oversizedRequest.bodyUsed).toBe(true);
    });
  });

  it("neutralizes active web MIME types and enforces nosniff, sandbox CSP, and attachment headers on resource and artifact downloads", async () => {
    await withSelfFetch(async () => {
      const service = env.MAPS_SERVICE.getByName("main");
      const owner = await service.upsertUser({
        authSubject: "sub-xss-owner",
        username: "xss-owner",
        displayName: "XSS Owner",
        isAdmin: false,
      });
      const session = await service.createSession(
        owner.id,
        Math.floor(Date.now() / 1000) + 3600,
      );
      const cookieHeader = `tea_maps_session=${encodeURIComponent(session.token)}`;

      const project = await rpcClient(cookieHeader).createProject({
        name: "XSS Defense Project",
        game: "quake",
      });
      const map = await rpcClient(cookieHeader).createMap(project.id, {
        name: "xss-map",
        format: "quake",
      });

      const xssPayload = new TextEncoder().encode(
        "<script>window.__xss=1</script>",
      );
      const uploadResp = await SELF.fetch(
        `${ORIGIN}/api/projects/${project.id}/resources/upload?name=${encodeURIComponent("textures/evil.wad")}&kind=wad`,
        {
          method: "PUT",
          headers: {
            Origin: ORIGIN,
            Cookie: cookieHeader,
            "Content-Type": "text/html; charset=utf-8",
          },
          body: xssPayload,
        },
      );
      expect(uploadResp.status).toBe(201);
      const { mount } = (await uploadResp.json()) as {
        mount: { id: string };
      };

      const resourceDownload = await SELF.fetch(
        `${ORIGIN}/api/projects/${project.id}/resources/${mount.id}/content`,
        {
          headers: { Cookie: cookieHeader },
        },
      );
      expect(resourceDownload.status).toBe(200);
      expect(resourceDownload.headers.get("content-type")).toBe(
        "application/octet-stream",
      );
      expect(resourceDownload.headers.get("x-content-type-options")).toBe(
        "nosniff",
      );
      expect(resourceDownload.headers.get("content-security-policy")).toBe(
        "default-src 'none'; sandbox",
      );
      expect(resourceDownload.headers.get("content-disposition")).toMatch(
        /^attachment; filename="evil\.wad"$/,
      );

      // Build artifact stored with active SVG/HTML mediaType is sanitized on download too.
      const svgBytes = new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
      );
      const storedArtifact = await new R2BlobStore(env.BLOBS).put(svgBytes);
      const build = await service.createBuild({
        mapId: map.id,
        userId: owner.id,
        mapVersion: 0,
        profileId: "default",
        quality: "preview",
      });
      await service.updateBuild(build.id, map.id, "succeeded", {
        diagnostics: [],
        logs: [],
        elapsedMilliseconds: 5,
        artifacts: [
          {
            name: "evil.svg",
            kind: "other",
            mediaType: "image/svg+xml",
            sha256: storedArtifact.sha256,
            size: storedArtifact.size,
          },
        ],
      });

      const artifactDownload = await SELF.fetch(
        `${ORIGIN}/api/maps/${map.id}/builds/${build.id}/artifacts/${storedArtifact.sha256}`,
        {
          headers: { Cookie: cookieHeader },
        },
      );
      expect(artifactDownload.status).toBe(200);
      expect(artifactDownload.headers.get("content-type")).toBe(
        "application/octet-stream",
      );
      expect(artifactDownload.headers.get("x-content-type-options")).toBe(
        "nosniff",
      );
      expect(artifactDownload.headers.get("content-security-policy")).toBe(
        "default-src 'none'; sandbox",
      );
      expect(artifactDownload.headers.get("content-disposition")).toMatch(
        /^attachment; filename="evil\.svg"$/,
      );
    });
  });
});
