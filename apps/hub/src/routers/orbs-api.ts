import {
  OrbAuthError,
  OrbUnknownOperationError,
  OrbValidationError,
} from "@harrhy/orbit";
import {
  BucketAccessError,
  buildSandboxedObjectHeaders,
  toObjectInfo,
  validateBucketKey,
} from "@harrhy/orbit/buckets";
import type { HubContext } from "../context.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import { resolveHubBucket } from "../storage/buckets.ts";
import { resolveOperatorFromBearer } from "./operator.ts";
import {
  errorMessage,
  handleOrbsRpc,
  hubCatalogOrbs,
  instancesOf,
  isErrorNamed,
  isMissingRpcMethodError,
  resolveAllowedInstance,
  stubFor,
} from "./orbs-rpc.ts";

/**
 * Operator-only Orb inspection, schema-driven RPC, and Cap'n Web / Psychoscript
 * Code Mode on the auth host:
 *   POST /api/orbs/rpc                               Cap'n Web batch RPC (list, describe, inspect, call, types, eval)
 *   GET  /api/orbs                                   instances of every hub Orb
 *   GET  /api/orbs/:nodeId/:instance                 summary
 *   GET  /api/orbs/:nodeId/:instance/tables/:table   rows (?offset, ?limit)
 *   GET  /api/orbs/:nodeId/:instance/ops             OrbManifest (queries, methods, ops)
 *   POST /api/orbs/:nodeId/:instance/call/:op        invoke an Orb operation
 * Served outside the request log: infra calls it, and logging it would feed
 * events straight back into infra.
 */

export function isOrbsApiPath(pathname: string): boolean {
  return pathname === "/api/orbs" || pathname.startsWith("/api/orbs/");
}

export async function handleOrbsApi(
  request: Request,
  url: URL,
  hub: HubContext,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<Response> {
  const auth = await resolveOperatorFromBearer(request, hub);
  if (auth.status === "unauthenticated") {
    return Response.json(
      { error: "operator bearer token required" },
      { status: 401 },
    );
  }
  if (auth.status === "forbidden") {
    return Response.json(
      { error: "operator access required" },
      { status: 403 },
    );
  }

  let parts: string[];
  try {
    parts = url.pathname
      .replace(/^\/api\/orbs\/?/, "")
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
  } catch {
    return Response.json({ error: "malformed path" }, { status: 400 });
  }

  // Binary data plane for operator bucket downloads/uploads:
  //   GET /api/orbs/buckets/:bucket/object?key=...(&inline=1)
  //   PUT /api/orbs/buckets/:bucket/object?key=...
  if (parts.length === 3 && parts[0] === "buckets" && parts[2] === "object") {
    if (request.method !== "GET" && request.method !== "PUT") {
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    const rawKey = url.searchParams.get("key") ?? "";
    try {
      const { descriptor, bucket } = resolveHubBucket(hub.env, parts[1]!);
      if (request.method === "GET") {
        const key = validateBucketKey(rawKey, "read");
        const obj = await bucket.get(key);
        if (!obj) {
          return Response.json({ error: "object not found" }, { status: 404 });
        }
        const headers = buildSandboxedObjectHeaders(key, obj, {
          inline: url.searchParams.get("inline") === "1",
        });
        return new Response(obj.body, { status: 200, headers });
      }
      const key = validateBucketKey(rawKey, "write");
      const contentType =
        request.headers.get("Content-Type")?.trim() ||
        "application/octet-stream";
      const putResult = await runHubOrbOperationLog(
        hub.env,
        waitUntil,
        {
          orb: "do:SiteOrbObject",
          op: "bucket.put",
          "actor.did": auth.session.did,
          "bucket.name": descriptor.bucketName,
          "bucket.key": key,
        },
        async () => {
          const putObj = await bucket.put(key, request.body, {
            httpMetadata: { contentType },
          });
          if (!putObj) {
            throw new BucketAccessError(500, "Failed to store object");
          }
          return toObjectInfo(putObj);
        },
      );
      return Response.json(putResult, { status: 200 });
    } catch (error) {
      if (error instanceof BucketAccessError) {
        return Response.json(
          { error: error.message },
          { status: error.status },
        );
      }
      return Response.json({ error: errorMessage(error) }, { status: 500 });
    }
  }

  if (request.method !== "GET" && request.method !== "POST") {
    return Response.json({ error: "method not allowed" }, { status: 405 });
  }

  const hubOrbs = hubCatalogOrbs();

  if (parts.length === 1 && parts[0] === "rpc") {
    if (request.method !== "POST") {
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    return handleOrbsRpc(
      request,
      hub,
      {
        did: auth.session.did,
        handle: auth.session.handle,
        channel: "cli",
      },
      waitUntil,
    );
  }

  if (parts.length === 0) {
    if (request.method !== "GET") {
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    const out = await Promise.all(
      hubOrbs.map(async (o) => ({
        nodeId: o.nodeId,
        instances: await instancesOf(o, hub),
        callable: o.callable,
      })),
    );
    return Response.json({ orbs: out });
  }

  const [nodeId, requestedInstance, sub, arg, ...extra] = parts;
  if (extra.length > 0) {
    return Response.json({ error: "not found" }, { status: 404 });
  }
  const entry = hubOrbs.find((o) => o.nodeId === nodeId);
  if (!entry || !requestedInstance) {
    return Response.json({ error: "unknown orb" }, { status: 404 });
  }
  // Only instances we list, so this can't be used to spin up arbitrary ones.
  const canonicalInstance = await resolveAllowedInstance(
    entry,
    requestedInstance,
    hub,
  );
  if (!canonicalInstance) {
    return Response.json({ error: "unknown instance" }, { status: 404 });
  }
  const stub = stubFor(entry, canonicalInstance, hub.env);
  if (!stub) return Response.json({ error: "no binding" }, { status: 500 });

  if (!sub) {
    if (request.method !== "GET") {
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    try {
      return Response.json(await stub.inspect({ kind: "summary" }));
    } catch (error) {
      return Response.json({ error: errorMessage(error) }, { status: 400 });
    }
  }

  if (sub === "tables" && arg) {
    if (request.method !== "GET") {
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    if (nodeId === "do:AuthStoreOrbObject") {
      return Response.json(
        { error: "secret store tables are not inspectable via HTTP" },
        { status: 403 },
      );
    }
    try {
      return Response.json(
        await stub.inspect({
          kind: "rows",
          table: arg,
          offset: Number(url.searchParams.get("offset") ?? 0),
          limit: Number(url.searchParams.get("limit") ?? 50),
        }),
      );
    } catch (error) {
      return Response.json({ error: errorMessage(error) }, { status: 400 });
    }
  }

  if (sub === "ops" && !arg) {
    if (request.method !== "GET") {
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    if (typeof stub.describeOrb !== "function") {
      return Response.json(
        { error: "orb does not expose RPC operations" },
        { status: 404 },
      );
    }
    try {
      return Response.json(await stub.describeOrb(canonicalInstance));
    } catch (error) {
      if (isMissingRpcMethodError(error, "describeOrb")) {
        return Response.json(
          { error: "orb does not expose RPC operations" },
          { status: 404 },
        );
      }
      return Response.json({ error: errorMessage(error) }, { status: 500 });
    }
  }

  if (sub === "call") {
    if (!arg) {
      return Response.json({ error: "unknown operation" }, { status: 404 });
    }
    if (request.method !== "POST") {
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    const rawBody = await request.text();
    let input: unknown = {};
    if (rawBody.trim().length > 0) {
      try {
        input = JSON.parse(rawBody);
      } catch {
        return Response.json({ error: "invalid JSON body" }, { status: 400 });
      }
    }
    if (typeof stub.invokeOrb !== "function") {
      return Response.json(
        { error: "orb does not expose RPC operations" },
        { status: 404 },
      );
    }
    try {
      const result = await stub.invokeOrb(
        arg,
        input,
        {
          did: auth.session.did,
          handle: auth.session.handle,
          channel: "cli",
        },
        canonicalInstance,
      );
      return Response.json({ ok: true, result });
    } catch (error) {
      if (isMissingRpcMethodError(error, "invokeOrb")) {
        return Response.json(
          { error: "orb does not expose RPC operations" },
          { status: 404 },
        );
      }
      if (
        isErrorNamed(
          error,
          OrbUnknownOperationError,
          "OrbUnknownOperationError",
        )
      ) {
        return Response.json({ error: errorMessage(error) }, { status: 404 });
      }
      if (isErrorNamed(error, OrbAuthError, "OrbAuthError")) {
        return Response.json({ error: errorMessage(error) }, { status: 403 });
      }
      if (isErrorNamed(error, OrbValidationError, "OrbValidationError")) {
        return Response.json({ error: errorMessage(error) }, { status: 400 });
      }
      return Response.json({ error: errorMessage(error) }, { status: 500 });
    }
  }

  return Response.json({ error: "not found" }, { status: 404 });
}
