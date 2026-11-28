import { watch } from "@harrhy/live-state/watch";
import type { HostedProjectSummary } from "@harrhy/maps-protocol";
import { newHttpBatchRpcSession, newWebSocketRpcSession } from "capnweb";
import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type {
  HostedMapLiveState,
  WorldviewApi,
  WorldviewLiveApi,
} from "../../server/rpc-api.ts";

const ORIGIN = "https://worldview.harrhy.xyz";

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
});
