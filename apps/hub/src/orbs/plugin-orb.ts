import { DurableObject } from "cloudflare:workers";
import {
  hasRole,
  orbQuery,
  OrbRuntime,
  runOrbRpcEnvelope,
  z,
  type DurableSqlStorage,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbMethodDef,
  type OrbQueryDef,
  type OrbRole,
  type OrbViewsMap,
} from "@harrhy/orbit";
import { getOperatorDid, type HubEnv } from "../env.ts";
import { pluginOrbNode, runHubOrbOperationLog } from "../logging.ts";
import { PLUGIN_ORB_BY_ID } from "../plugins/registry.tsx";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_KEY = 10;

function parsePluginInstance(
  name: string | undefined | null,
): { siteId: string; pluginId: string } | null {
  if (!name) return null;
  const match = /^site:([^:]+):plugin:(.+)$/.exec(name);
  if (!match) return null;
  const [, siteId, pluginId] = match;
  if (!siteId || !pluginId || !(pluginId in PLUGIN_ORB_BY_ID)) return null;
  return { siteId, pluginId };
}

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
    const orb = pluginOrbNode(pluginId);
    if (!def || !orb) return null;
    const viewQueries: Record<string, OrbQueryDef<any, any, any, any>> = {};
    for (const [viewName, viewFn] of Object.entries(def.views)) {
      if (
        (!def.queries || !Object.hasOwn(def.queries, viewName)) &&
        !Object.hasOwn(def.methods, viewName)
      ) {
        viewQueries[viewName] = orbQuery(
          z.object({}),
          (ctx) => viewFn(ctx.db),
          { description: `Read ${viewName} view on ${def.id}` },
        );
      }
    }
    const orbDef =
      Object.keys(viewQueries).length > 0
        ? { ...def, queries: { ...viewQueries, ...def.queries } }
        : def;
    this.runtime = new OrbRuntime(
      this.ctx.storage.sql as unknown as DurableSqlStorage,
      orbDef,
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
              orb,
              op: info.method,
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
    if (!siteId || !this.env.SITE_ORBS) return "anon";
    const siteStub = this.env.SITE_ORBS.getByName(`site:${siteId}`);
    const member = await siteStub.getMember(siteId, did);
    return member?.role ?? "anon";
  }

  private rememberIdentity(siteId: string, pluginId: string): void {
    if (siteId) this.siteIdHint = siteId;
    const patch: Record<string, string> = { plugin_id: pluginId };
    if (siteId) patch.site_id = siteId;
    const putPromise = this.ctx.storage?.put?.(patch);
    if (putPromise) {
      this.ctx.waitUntil?.(putPromise);
    }
  }

  private async resolveIdentity(
    instanceHint?: string,
  ): Promise<{ siteId: string; pluginId: string }> {
    const parsed =
      parsePluginInstance(instanceHint) ??
      parsePluginInstance(this.ctx.id?.name);
    if (parsed) {
      this.rememberIdentity(parsed.siteId, parsed.pluginId);
      return parsed;
    }
    if (this.runtimePluginId) {
      return { siteId: this.siteIdHint, pluginId: this.runtimePluginId };
    }
    const saved = await this.ctx.storage?.get<string>(["site_id", "plugin_id"]);
    const pluginId = saved?.get("plugin_id");
    const siteId = saved?.get("site_id") ?? this.siteIdHint;
    if (pluginId && pluginId in PLUGIN_ORB_BY_ID) {
      if (siteId) this.siteIdHint = siteId;
      return { siteId, pluginId };
    }
    throw new Error(
      `Unknown plugin orb instance: ${instanceHint ?? this.ctx.id?.name ?? "(unset)"}`,
    );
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
    this.rememberIdentity(this.siteIdHint, pluginId);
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
    this.rememberIdentity(siteId, pluginId);
    const runtime = this.getRuntime(pluginId);
    if (!runtime) {
      return {
        ok: false,
        status: 404,
        error: `Unknown plugin orb: ${pluginId}`,
      };
    }
    const role = await this.resolveActorRole(siteId, actor.did);
    return runOrbRpcEnvelope(() =>
      runtime.callMethod(
        { did: actor.did, handle: actor.handle, role },
        method,
        arg,
      ),
    );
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
    this.rememberIdentity(siteId, pluginId);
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
    return runOrbRpcEnvelope(() =>
      runtime.callMethod(
        { did: "did:anon:public", handle: "public", role: "anon" },
        method,
        arg,
      ),
    );
  }

  async describeOrb(instance?: string): Promise<OrbManifest> {
    const { pluginId } = await this.resolveIdentity(instance);
    const runtime = this.getRuntime(pluginId);
    if (!runtime) throw new Error(`Unknown plugin orb: ${pluginId}`);
    return runtime.describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
    instance?: string,
  ): Promise<unknown> {
    const { siteId, pluginId } = await this.resolveIdentity(instance);
    const runtime = this.getRuntime(pluginId);
    if (!runtime) throw new Error(`Unknown plugin orb: ${pluginId}`);
    const cleanDid =
      principal && typeof principal.did === "string"
        ? principal.did.trim()
        : "";
    if (!cleanDid) {
      return runtime.invoke(
        op,
        input,
        principal
          ? ({
              ...principal,
              did: "",
              handle: principal.handle ?? "",
              role: "anon",
            } as OrbInvokePrincipal & PluginOrbPrincipal)
          : null,
      );
    }
    const role = await this.resolveActorRole(siteId, cleanDid);
    const pluginPrincipal: OrbInvokePrincipal & PluginOrbPrincipal = {
      ...principal!,
      did: cleanDid,
      handle: principal?.handle ?? "",
      role,
    };
    return runtime.invoke(op, input, pluginPrincipal);
  }
}
