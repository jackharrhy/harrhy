import { DurableObject } from "cloudflare:workers";
import {
  hasRole,
  OrbAuthError,
  OrbRuntime,
  type DurableSqlStorage,
  type OrbMethodDef,
  type OrbRole,
  type OrbViewsMap,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../env.ts";
import { runHubOrbOperationLog } from "../logging.ts";
import { PLUGIN_ORB_BY_ID } from "../plugins/registry.tsx";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_KEY = 10;

export interface PluginOrbPrincipal {
  readonly did: string;
  readonly handle: string;
  readonly role: OrbRole | "anon";
}

/**
 * One TeaCMS Site Plugin instance = one SQLite Durable Object keyed by
 * `site:<siteId>:plugin:<pluginId>`, running `OrbRuntime(plugin.orb)`.
 * Exposed purely over native Cloudflare DO RPC; authorizes non-public mutations
 * via `SiteOrbObject.getMember(...)` rather than hardcoded dev DIDs.
 */
export class PluginOrbObject extends DurableObject<HubEnv> {
  private runtime: OrbRuntime<
    any,
    OrbViewsMap,
    Record<string, OrbMethodDef>,
    PluginOrbPrincipal
  > | null = null;
  private runtimePluginId: string | null = null;
  private siteIdHint = "";
  private readonly rateHits = new Map<string, number[]>();

  private getRuntime(
    pluginId: string,
  ): OrbRuntime<
    any,
    OrbViewsMap,
    Record<string, OrbMethodDef>,
    PluginOrbPrincipal
  > | null {
    if (this.runtime && this.runtimePluginId === pluginId) {
      return this.runtime;
    }
    const def = PLUGIN_ORB_BY_ID[pluginId];
    if (!def) return null;
    this.runtime = new OrbRuntime(
      this.ctx.storage.sql as unknown as DurableSqlStorage,
      def,
      {
        waitUntil: (p) => this.ctx.waitUntil(p),
        authorize: (principal: PluginOrbPrincipal, action) => {
          if (action.kind === "method" && action.isPublic) return true;
          return principal.role !== "anon" && hasRole(principal.role, "editor");
        },
        aroundCall: (info, next) =>
          runHubOrbOperationLog(
            this.env,
            (p) => this.ctx.waitUntil(p),
            {
              operation: `orb.plugin.${pluginId}.${info.method}`,
              "orb.id": def.id,
              "orb.transport": info.via,
              "plugin.id": pluginId,
              "site.id": this.siteIdHint || undefined,
              "actor.did": info.principal.did,
              "actor.role": info.principal.role,
            },
            next,
          ),
      },
    );
    this.runtimePluginId = pluginId;
    return this.runtime;
  }

  private async resolveActorRole(
    siteId: string,
    did: string,
  ): Promise<OrbRole | "anon"> {
    if (!did) return "anon";
    const operatorDid = getOperatorDid(this.env);
    if (operatorDid && did === operatorDid) return "owner";
    const siteStub = this.env.SITE_ORBS.get(
      this.env.SITE_ORBS.idFromName(`site:${siteId}`),
    );
    const member = await siteStub.getMember(siteId, did);
    return member?.role ?? "anon";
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

  async readViews(pluginId: string): Promise<Record<string, unknown>> {
    const runtime = this.getRuntime(pluginId);
    if (!runtime) throw new Error(`Unknown plugin orb: ${pluginId}`);
    return runtime.readAllViews();
  }

  async callRpc(
    siteId: string,
    pluginId: string,
    actor: { did: string; handle: string },
    method: string,
    arg: Record<string, unknown> = {},
  ): Promise<{
    ok: boolean;
    status: number;
    result?: unknown;
    error?: string;
  }> {
    this.siteIdHint = siteId;
    const runtime = this.getRuntime(pluginId);
    if (!runtime) {
      return {
        ok: false,
        status: 404,
        error: `Unknown plugin orb: ${pluginId}`,
      };
    }
    const role = await this.resolveActorRole(siteId, actor.did);
    try {
      const result = await runtime.callMethod(
        { did: actor.did, handle: actor.handle, role },
        method,
        arg,
      );
      return { ok: true, status: 200, result };
    } catch (err) {
      if (err instanceof OrbAuthError) {
        return { ok: false, status: 403, error: err.message };
      }
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : "Plugin RPC failed",
      };
    }
  }

  async callPublicRpc(
    siteId: string,
    pluginId: string,
    method: string,
    arg: Record<string, unknown> = {},
    rateLimitKey = "global",
  ): Promise<{
    ok: boolean;
    status: number;
    result?: unknown;
    error?: string;
  }> {
    this.siteIdHint = siteId;
    const runtime = this.getRuntime(pluginId);
    if (!runtime) {
      return {
        ok: false,
        status: 404,
        error: `Unknown plugin orb: ${pluginId}`,
      };
    }
    if (!this.allowRate(rateLimitKey)) {
      return {
        ok: false,
        status: 429,
        error: "Too many submissions — please wait a moment.",
      };
    }
    try {
      const result = await runtime.callMethod(
        { did: "did:anon:public", handle: "public", role: "anon" },
        method,
        arg,
      );
      return { ok: true, status: 200, result };
    } catch (err) {
      if (err instanceof OrbAuthError) {
        return { ok: false, status: 403, error: err.message };
      }
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : "Submission failed",
      };
    }
  }
}
