import {
  OrbAuthError,
  OrbUnknownOperationError,
  OrbValidationError,
  type OrbInvokePrincipal,
  type OrbManifest,
} from "@harrhy/orbit";
import type { InspectQuery } from "@harrhy/orbit/inspect";
import type { HubContext } from "../context.ts";
import { ORB_CATALOG, type OrbCatalogEntry } from "../orbs/orb-catalog.gen.ts";
import { PLOW_SOURCES } from "../plow/sources.ts";
import { KNOWN_SITE_IDS } from "../shared/sites.ts";
import { resolveOperatorFromBearer } from "./operator.ts";

/**
 * Operator-only Orb inspection & schema-driven RPC on the auth host:
 *   GET  /api/orbs                                   instances of every hub Orb
 *   GET  /api/orbs/:nodeId/:instance                 summary
 *   GET  /api/orbs/:nodeId/:instance/tables/:table   rows (?offset, ?limit)
 *   GET  /api/orbs/:nodeId/:instance/ops             OrbManifest (queries, methods, ops)
 *   POST /api/orbs/:nodeId/:instance/call/:op        invoke an Orb operation
 * Served outside the request log: infra calls it, and logging it would feed
 * events straight back into infra.
 */

interface OrbApiStub {
  inspect(q: InspectQuery): Promise<unknown>;
  describeOrb?(instance?: string): Promise<OrbManifest>;
  invokeOrb?(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
    instance?: string,
  ): Promise<unknown>;
}

export function isOrbsApiPath(pathname: string): boolean {
  return pathname === "/api/orbs" || pathname.startsWith("/api/orbs/");
}

async function instancesOf(
  entry: OrbCatalogEntry,
  hub: HubContext,
): Promise<string[]> {
  const inst = entry.instancing;
  switch (inst.kind) {
    case "singleton":
      return [inst.name];
    case "keyed":
      return entry.className === "PlowSourceOrbObject"
        ? PLOW_SOURCES.map((s) => `${inst.prefix}${s.id}`)
        : [];
    case "custom": {
      if (entry.className === "SiteOrbObject") {
        return KNOWN_SITE_IDS.map((id) => `site:${id}`);
      }
      const pluginId = entry.pluginId;
      if (!pluginId) return [];
      const out: string[] = [];
      for (const siteId of KNOWN_SITE_IDS) {
        const enabled = await hub.plugins.getEnabled(siteId);
        if (enabled.some((p) => p.id === pluginId)) {
          out.push(`site:${siteId}:plugin:${pluginId}`);
        }
      }
      return out;
    }
  }
}

async function resolveAllowedInstance(
  entry: OrbCatalogEntry,
  requested: string,
  hub: HubContext,
): Promise<string | null> {
  const allowed = await instancesOf(entry, hub);
  if (allowed.includes(requested)) return requested;
  if (entry.instancing.kind === "singleton") {
    const canonical = entry.instancing.name;
    if (
      requested === `${entry.telemetryId}:default` ||
      requested === `${canonical}:default`
    ) {
      return canonical;
    }
  }
  return null;
}

function stubFor(
  entry: OrbCatalogEntry,
  instance: string,
  env: HubContext["env"],
): OrbApiStub | null {
  const ns = (env as unknown as Record<string, unknown>)[entry.binding] as
    | DurableObjectNamespace
    | undefined;
  if (!ns) return null;
  return ns.getByName(instance) as unknown as OrbApiStub;
}

function isErrorNamed(
  error: unknown,
  ctor: abstract new (...args: never[]) => Error,
  name: string,
): boolean {
  if (error instanceof ctor) return true;
  if (typeof error !== "object" || error === null) return false;
  if ("name" in error && (error as { name?: unknown }).name === name) {
    return true;
  }
  // Cloudflare workerd DO RPC serializes custom Error subclasses as plain
  // Error instances with "<ClassName>: <message>" in error.message.
  const msg =
    "message" in error ? (error as { message?: unknown }).message : undefined;
  return (
    typeof msg === "string" && (msg === name || msg.startsWith(`${name}:`))
  );
}

function isMissingRpcMethodError(error: unknown, methodName: string): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message.includes("does not implement the method") &&
    error.message.includes(methodName)
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function handleOrbsApi(
  request: Request,
  url: URL,
  hub: HubContext,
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

  if (request.method !== "GET" && request.method !== "POST") {
    return Response.json({ error: "method not allowed" }, { status: 405 });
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

  const hubOrbs = ORB_CATALOG.filter((o) => o.worker === "hub");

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
