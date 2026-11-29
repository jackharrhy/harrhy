export { MapCell } from "./server/map-cell.ts";
export { MapsServiceCell } from "./server/maps-service-cell.ts";

import { newHttpBatchRpcResponse } from "capnweb";
import { documentRouter } from "#document-router";
import { parseMapSource } from "@harrhy/maps-editor/core";
import {
  MapCellCheckpointRequestSchema,
  MapCellInitializeRequestSchema,
  ReplaceHostedMapSourceRequestSchema,
} from "@harrhy/maps-protocol";
import { handleAuthRoute } from "./server/auth-routes.ts";
import { handleMcpRoute } from "./server/mcp-routes.ts";
import { verifyHostedRealtimeTicket } from "./server/realtime-ticket.ts";
import { handleResourceBinaryRoute } from "./server/resource-routes.ts";
import { WorldviewRpcTarget } from "./server/rpc-target.ts";
import {
  AUTOMATION_COOKIE,
  cookie,
  MAX_HOSTED_MAP_BYTES,
  rejectCrossOriginMutation,
  resolvePublicOrigin,
  SESSION_COOKIE,
  webError,
} from "./server/service-http.ts";

function decodeParam(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

async function handleMapSyncRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const match =
    /^\/sync\/maps\/([^/]+)\/(snapshot|live|initialize|checkpoints(?:\/([^/]+))?|source)$/.exec(
      url.pathname,
    );
  if (!match) return null;

  const mapId = decodeParam(match[1]!);
  if (mapId === null) {
    return Response.json({ error: "Invalid map ID" }, { status: 400 });
  }
  if (mapId.length > 128) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const tail = match[2]!;
  let checkpointId: string | undefined;
  if (match[3]) {
    const decoded = decodeParam(match[3]);
    if (decoded === null) {
      return Response.json({ error: "Invalid checkpoint ID" }, { status: 400 });
    }
    checkpointId = decoded;
  }
  const method = request.method;

  let action:
    | "snapshot"
    | "live"
    | "initialize"
    | "checkpoints"
    | "checkpointSource"
    | "createCheckpoint"
    | "source"
    | null = null;
  if (tail === "snapshot" && method === "GET") action = "snapshot";
  else if (tail === "live" && method === "GET") action = "live";
  else if (tail === "initialize" && method === "PUT") action = "initialize";
  else if (tail === "source" && method === "PUT") action = "source";
  else if (tail === "checkpoints" && method === "GET") action = "checkpoints";
  else if (tail === "checkpoints" && method === "POST")
    action = "createCheckpoint";
  else if (checkpointId && method === "GET") action = "checkpointSource";
  if (!action) return null;

  const authorization = request.headers.get("Authorization");
  const ticketValue = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : url.searchParams.get("access_token");
  const secret = env.HARRHY_MAPS_REALTIME_TICKET_SECRET ?? "";
  const ticket = ticketValue
    ? await verifyHostedRealtimeTicket(ticketValue, secret)
    : null;
  if (!ticket || ticket.mapId !== mapId) {
    return Response.json(
      { error: "A valid hosted-map ticket is required" },
      { status: 401 },
    );
  }
  const service = env.MAPS_SERVICE.getByName("main");
  const hostedFormat = await service.mapFormat(mapId);
  let effectiveRole = ticket.role;
  if (hostedFormat !== null) {
    const hostedMap = await service.map(mapId, ticket.principalId);
    if (!hostedMap) {
      return Response.json({ error: "Map access revoked" }, { status: 403 });
    }
    effectiveRole = hostedMap.role;
  }
  if (method !== "GET" && effectiveRole === "viewer") {
    return Response.json(
      { error: "Editor access is required" },
      { status: 403 },
    );
  }

  const stub = env.MAP_CELLS.getByName(mapId);
  if (action === "initialize") {
    const input = MapCellInitializeRequestSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!input.success) {
      return Response.json(
        { error: "Map source is required" },
        { status: 400 },
      );
    }
    try {
      return Response.json(await stub.initialize(mapId, input.data.source));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("limited to 2 MiB")) {
        return Response.json({ error: message }, { status: 413 });
      }
      return Response.json(
        { error: `Invalid map source: ${message}` },
        { status: 400 },
      );
    }
  }
  if (action === "snapshot") {
    return Response.json(await stub.snapshot(mapId));
  }
  if (action === "source") {
    const input = ReplaceHostedMapSourceRequestSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!input.success) {
      return Response.json(
        { error: "Valid map source and version are required" },
        { status: 400 },
      );
    }
    if (
      new TextEncoder().encode(input.data.source).byteLength >
      MAX_HOSTED_MAP_BYTES
    ) {
      return Response.json(
        { error: "Hosted maps are limited to 2 MiB of source" },
        { status: 413 },
      );
    }
    let document;
    try {
      document = parseMapSource(input.data.source).document;
    } catch (error) {
      return Response.json(
        {
          error: `Invalid map source: ${error instanceof Error ? error.message : String(error)}`,
        },
        { status: 400 },
      );
    }
    let expectedFormat = hostedFormat;
    if (!expectedFormat) {
      try {
        const snapshot = await stub.snapshot(mapId);
        const snapshotHasFaces = snapshot.document.entities.some((entity) =>
          entity.primitives.some(
            (primitive) =>
              primitive.kind === "brush" && primitive.faces.length > 0,
          ),
        );
        if (snapshotHasFaces) {
          expectedFormat = snapshot.document.faceSyntax;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (
          message.includes("not been initialized") ||
          message.includes("identity mismatch")
        ) {
          return Response.json({ error: "Map not found" }, { status: 404 });
        }
        throw error;
      }
    }
    const hasFaces = document.entities.some((entity) =>
      entity.primitives.some(
        (primitive) => primitive.kind === "brush" && primitive.faces.length > 0,
      ),
    );
    if (expectedFormat && hasFaces && document.faceSyntax !== expectedFormat) {
      return Response.json(
        { error: "Map face syntax does not match the hosted map" },
        { status: 400 },
      );
    }
    try {
      const result = await stub.replaceSource(
        mapId,
        ticket.actorId,
        input.data.expectedMapVersion,
        input.data.expectedSourceSha256,
        input.data.source,
        expectedFormat ?? undefined,
      );
      return Response.json(result, {
        status: result.status === "conflict" ? 409 : 200,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("limited to 2 MiB")) {
        return Response.json({ error: message }, { status: 413 });
      }
      if (
        message.includes("not been initialized") ||
        message.includes("identity mismatch")
      ) {
        return Response.json({ error: "Map not found" }, { status: 404 });
      }
      if (message.includes("face syntax does not match")) {
        return Response.json({ error: message }, { status: 400 });
      }
      return Response.json(
        { error: `Invalid map source: ${message}` },
        { status: 400 },
      );
    }
  }
  if (action === "checkpoints") {
    return Response.json({ checkpoints: await stub.listCheckpoints() });
  }
  if (action === "checkpointSource") {
    if (!checkpointId || checkpointId.length > 128) {
      return Response.json({ error: "Checkpoint not found" }, { status: 404 });
    }
    const snapshot = await stub.checkpointSource(checkpointId);
    return snapshot
      ? Response.json(snapshot)
      : Response.json({ error: "Checkpoint not found" }, { status: 404 });
  }
  if (action === "createCheckpoint") {
    const input = MapCellCheckpointRequestSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!input.success) {
      return Response.json(
        { error: "Checkpoint name is required" },
        { status: 400 },
      );
    }
    return Response.json({
      checkpoint: await stub.createCheckpoint(ticket.actorId, input.data.name),
    });
  }

  url.searchParams.delete("access_token");
  url.searchParams.set("actor", ticket.actorId);
  url.searchParams.set("role", effectiveRole);
  url.searchParams.set("map", mapId);
  return stub.fetch(new Request(url, request));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    const authResponse = await handleAuthRoute(request, env);
    if (authResponse) return authResponse;

    const mcpResponse = await handleMcpRoute(request, env);
    if (mcpResponse) return mcpResponse;

    const resourceResponse = await handleResourceBinaryRoute(request, env);
    if (resourceResponse) return resourceResponse;

    if (pathname === "/rpc") {
      if (request.method !== "POST") {
        return webError(405, "Method not allowed");
      }
      const publicOrigin = resolvePublicOrigin(request, env);
      const denied = rejectCrossOriginMutation(request, publicOrigin);
      if (denied) return denied;
      const service = env.MAPS_SERVICE.getByName("main");
      const auth = await service.resolveAuth(
        cookie(request, SESSION_COOKIE),
        cookie(request, AUTOMATION_COOKIE),
      );
      return newHttpBatchRpcResponse(
        request,
        new WorldviewRpcTarget(env, auth),
      );
    }

    if (pathname === "/rpc/live") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return webError(426, "WebSocket upgrade required");
      }
      const publicOrigin = resolvePublicOrigin(request, env);
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin && origin !== publicOrigin) {
        return webError(403, "Cross-origin WebSocket rejected");
      }
      const sessionToken = cookie(request, SESSION_COOKIE);
      const automationToken = cookie(request, AUTOMATION_COOKIE);
      const service = env.MAPS_SERVICE.getByName("main");
      const auth = await service.resolveAuth(sessionToken, automationToken);
      if (!auth) {
        return webError(401, "Authentication required");
      }
      const headers = new Headers(request.headers);
      headers.set(
        "x-worldview-session-kind",
        auth.automationProjectId ? "automation" : "session",
      );
      headers.set("x-worldview-token", auth.sessionToken);
      return service.fetch(
        new Request(request.url, {
          headers,
        }),
      );
    }

    const syncResponse = await handleMapSyncRoute(request, env);
    if (syncResponse) return syncResponse;

    if (
      env.MAPS_LOCAL_FIXTURE_ORIGIN &&
      (pathname === "/local-fixtures.json" || pathname.startsWith("/local/"))
    ) {
      const destination = new URL(request.url);
      destination.host = new URL(env.MAPS_LOCAL_FIXTURE_ORIGIN).host;
      destination.protocol = new URL(env.MAPS_LOCAL_FIXTURE_ORIGIN).protocol;
      return fetch(new Request(destination, request));
    }

    if (
      pathname.startsWith("/assets/") ||
      pathname.startsWith("/icons/") ||
      pathname === "/favicon.svg"
    ) {
      return env.ASSETS.fetch(request);
    }

    return documentRouter.fetch(request);
  },
};
