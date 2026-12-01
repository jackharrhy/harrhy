import { DurableObject } from "cloudflare:workers";
import type { PdsSession } from "@harrhy/atproto";
import {
  OrbitAuthError,
  SchemaSpaceRuntime,
  type DurableSqlStorage,
  type SpaceMethodDef,
  type SpaceViewsMap,
} from "@harrhy/orbit";
import {
  devDidForShortName,
  getLocalDomain,
  getOperatorDid,
  makePdsBridge,
  type HubEnv,
} from "../env.ts";
import { PLUGIN_SPACE_BY_ID } from "../plugins/registry.tsx";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_KEY = 10;

/**
 * One TeaCMS Site Plugin instance = one SQLite Durable Object keyed by
 * `site:<siteId>:plugin:<pluginId>`, running `SchemaSpaceRuntime(plugin.space)`.
 * Enforces per-DO sliding-window rate limits on public submissions and DID
 * role checks (`owner`/`editor`/`operator`) on admin mutations.
 */
export class PluginSpaceCell extends DurableObject<HubEnv> {
  private runtime: SchemaSpaceRuntime<
    SpaceViewsMap,
    Record<string, SpaceMethodDef>
  > | null = null;
  private runtimePluginId: string | null = null;
  private readonly rateHits = new Map<string, number[]>();

  private getRuntime(
    pluginId: string,
  ): SchemaSpaceRuntime<SpaceViewsMap, Record<string, SpaceMethodDef>> | null {
    if (this.runtime && this.runtimePluginId === pluginId) {
      return this.runtime;
    }
    const def = PLUGIN_SPACE_BY_ID[pluginId];
    if (!def) return null;
    this.runtime = new SchemaSpaceRuntime(
      this.ctx.storage.sql as unknown as DurableSqlStorage,
      def,
      { operatorDid: getOperatorDid(this.env) },
    );
    this.runtimePluginId = pluginId;
    return this.runtime;
  }

  private async ensureBootstrapped(
    runtime: SchemaSpaceRuntime<SpaceViewsMap, Record<string, SpaceMethodDef>>,
    siteId: string,
    pluginId: string,
  ): Promise<void> {
    const existing = await runtime.getMeta();
    if (existing) return;
    const ownerDid =
      siteId === "jack"
        ? getOperatorDid(this.env)
        : devDidForShortName(siteId, getLocalDomain(this.env));
    await runtime.create({
      id: `site:${siteId}:plugin:${pluginId}`,
      title: `${siteId}:${pluginId}`,
      owner: { did: ownerDid, handle: `${siteId}.harrhy.xyz` },
    });
  }

  private allowRate(key: string): boolean {
    const now = Date.now();
    const prev = this.rateHits.get(key) ?? [];
    const recent = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (recent.length >= RATE_MAX_PER_KEY) {
      this.rateHits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.rateHits.set(key, recent);
    return true;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const siteId = url.searchParams.get("siteId") ?? "jack";
    const pluginId = url.searchParams.get("pluginId") ?? "";
    const runtime = this.getRuntime(pluginId);
    if (!runtime) {
      return Response.json(
        { error: `Unknown plugin space: ${pluginId}` },
        { status: 404 },
      );
    }
    await this.ensureBootstrapped(runtime, siteId, pluginId);

    if (pathname === "/views" && request.method === "GET") {
      const views = await runtime.readAllViews();
      return Response.json({ views });
    }

    if (pathname === "/rpc" && request.method === "POST") {
      const body = (await request.json()) as {
        actor: { did: string; handle: string };
        session?: PdsSession;
        method: string;
        arg?: unknown;
      };
      try {
        const pds = body.session
          ? makePdsBridge(this.env, body.session)
          : undefined;
        const result = await runtime.callMethod(
          body.actor,
          body.method,
          body.arg ?? {},
          pds,
        );
        return Response.json({ ok: true, result });
      } catch (err) {
        if (err instanceof OrbitAuthError) {
          return Response.json({ error: err.message }, { status: 403 });
        }
        return Response.json(
          { error: err instanceof Error ? err.message : "Plugin RPC failed" },
          { status: 400 },
        );
      }
    }

    if (pathname === "/public-rpc" && request.method === "POST") {
      const body = (await request.json()) as {
        method: string;
        arg?: unknown;
        rateLimitKey?: string;
      };
      if (!this.allowRate(body.rateLimitKey ?? "global")) {
        return Response.json(
          { error: "Too many submissions — please wait a moment." },
          { status: 429 },
        );
      }
      try {
        const result = await runtime.callMethod(
          { did: "did:anon:public", handle: "public" },
          body.method,
          body.arg ?? {},
        );
        return Response.json({ ok: true, result });
      } catch (err) {
        if (err instanceof OrbitAuthError) {
          return Response.json({ error: err.message }, { status: 403 });
        }
        return Response.json(
          { error: err instanceof Error ? err.message : "Submission failed" },
          { status: 400 },
        );
      }
    }

    return new Response("Not found", { status: 404 });
  }
}
