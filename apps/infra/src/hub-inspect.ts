import type { InspectQuery } from "@harrhy/orbit/inspect";
import type { OrbManifest } from "@harrhy/orbit/rpc";
import { authOrigin, sessionToken } from "./auth.ts";
import { getInfraOrbStub, type TelemetryEnv } from "./env.ts";
import type { OrbCatalogEntry } from "./orb-catalog.gen.ts";

/**
 * Reads Orb storage for the Orb pages. Hub Orbs go through the hub's
 * operator-only `/api/orbs` with the viewer's own session; infra's own Orb is
 * read in place.
 */

export type InspectResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

interface OrbInstances {
  orbs: { nodeId: string; instances: string[] }[];
}

function hubBase(url: URL, env: TelemetryEnv): string {
  return env.INFRA_HUB_URL?.trim() || authOrigin(url, env);
}

async function hubGet<T>(
  request: Request,
  env: TelemetryEnv,
  path: string,
): Promise<InspectResult<T>> {
  const url = new URL(request.url);
  const token =
    sessionToken(request) ??
    (env.NODE_ENV !== "production" ? env.INFRA_DEV_HUB_TOKEN : undefined);
  if (!token) return { ok: false, error: "no session to send to the hub" };
  try {
    const res = await fetch(`${hubBase(url, env)}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    const body = (await res.json().catch(() => null)) as
      | (T & { error?: string })
      | null;
    if (!res.ok || !body) {
      return { ok: false, error: body?.error ?? `hub answered ${res.status}` };
    }
    return { ok: true, data: body };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function listInstances(
  request: Request,
  env: TelemetryEnv,
  entry: OrbCatalogEntry,
): Promise<InspectResult<string[]>> {
  if (entry.worker === "infra") return { ok: true, data: ["default"] };
  const res = await hubGet<OrbInstances>(request, env, "/api/orbs");
  if (!res.ok) return res;
  return {
    ok: true,
    data: res.data.orbs.find((o) => o.nodeId === entry.nodeId)?.instances ?? [],
  };
}

export async function inspectOrb<T>(
  request: Request,
  env: TelemetryEnv,
  entry: OrbCatalogEntry,
  instance: string,
  q: InspectQuery,
): Promise<InspectResult<T>> {
  if (entry.worker === "infra") {
    try {
      return {
        ok: true,
        // The RPC stub's type for `unknown` cells isn't a plain Promise.
        data: (await Promise.resolve(getInfraOrbStub(env).inspect(q))) as T,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  const base = `/api/orbs/${encodeURIComponent(entry.nodeId)}/${encodeURIComponent(instance)}`;
  const path =
    q.kind === "summary"
      ? base
      : `${base}/tables/${encodeURIComponent(q.table)}?offset=${q.offset}&limit=${q.limit}`;
  return hubGet<T>(request, env, path);
}

export async function inspectOrbOps(
  request: Request,
  env: TelemetryEnv,
  entry: OrbCatalogEntry,
  instance: string,
): Promise<InspectResult<OrbManifest> | null> {
  if (!entry.callable || entry.worker !== "hub") return null;
  const path = `/api/orbs/${encodeURIComponent(entry.nodeId)}/${encodeURIComponent(instance)}/ops`;
  return hubGet<OrbManifest>(request, env, path);
}
