import type { HubContext } from "../context.ts";
import type { InspectQuery } from "@harrhy/orbit/inspect";
import { ORB_CATALOG, type OrbCatalogEntry } from "../orbs/orb-catalog.gen.ts";
import { PLOW_SOURCES } from "../plow/sources.ts";
import { KNOWN_SITE_IDS } from "../shared/sites.ts";
import { operatorFromBearer } from "./operator.ts";

/**
 * Read-only Orb inspection for infra.harrhy.xyz, on the auth host:
 *   GET /api/orbs                                   instances of every hub Orb
 *   GET /api/orbs/:nodeId/:instance                 summary
 *   GET /api/orbs/:nodeId/:instance/tables/:table   rows (?offset, ?limit)
 * Served outside the request log: infra calls it, and logging it would feed
 * events straight back into infra.
 */

interface InspectableStub {
  inspect(q: InspectQuery): Promise<unknown>;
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

function stubFor(
  entry: OrbCatalogEntry,
  instance: string,
  env: HubContext["env"],
): InspectableStub | null {
  const ns = (env as unknown as Record<string, unknown>)[entry.binding] as
    | DurableObjectNamespace
    | undefined;
  if (!ns) return null;
  return ns.getByName(instance) as unknown as InspectableStub;
}

export async function handleOrbsApi(
  request: Request,
  url: URL,
  hub: HubContext,
): Promise<Response> {
  if (!(await operatorFromBearer(request, hub))) {
    return Response.json({ error: "operator token required" }, { status: 401 });
  }
  if (request.method !== "GET") {
    return Response.json({ error: "read only" }, { status: 405 });
  }
  const parts = url.pathname
    .replace(/^\/api\/orbs\/?/, "")
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
  const hubOrbs = ORB_CATALOG.filter((o) => o.worker === "hub");

  if (parts.length === 0) {
    const out = await Promise.all(
      hubOrbs.map(async (o) => ({
        nodeId: o.nodeId,
        instances: await instancesOf(o, hub),
      })),
    );
    return Response.json({ orbs: out });
  }

  const [nodeId, instance, sub, table] = parts;
  const entry = hubOrbs.find((o) => o.nodeId === nodeId);
  if (!entry || !instance) {
    return Response.json({ error: "unknown orb" }, { status: 404 });
  }
  // Only instances we list, so this can't be used to spin up arbitrary ones.
  if (!(await instancesOf(entry, hub)).includes(instance)) {
    return Response.json({ error: "unknown instance" }, { status: 404 });
  }
  const stub = stubFor(entry, instance, hub.env);
  if (!stub) return Response.json({ error: "no binding" }, { status: 500 });

  try {
    if (!sub) return Response.json(await stub.inspect({ kind: "summary" }));
    if (sub === "tables" && table) {
      return Response.json(
        await stub.inspect({
          kind: "rows",
          table,
          offset: Number(url.searchParams.get("offset") ?? 0),
          limit: Number(url.searchParams.get("limit") ?? 50),
        }),
      );
    }
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 400 },
    );
  }
  return Response.json({ error: "not found" }, { status: 404 });
}
