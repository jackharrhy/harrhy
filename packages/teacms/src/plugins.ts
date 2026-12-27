import type { PdsSession } from "@harrhy/atproto";
import type { OrbDefinition, OrbMethodDef, OrbViewsMap } from "@harrhy/orbit";
import { createCrossOriginGuard } from "@harrhy/orbit/http";
import type { SiteId } from "./router.ts";

export interface SitePluginComponentSpec {
  /** Component name inside ```component fences (e.g. "RisoImage", "ContactForm"). */
  name: string;
  /** Human-friendly label shown in the @harrhy/prose + Insert / slash palette. */
  label: string;
  /** Short description shown in the insert palette. */
  description?: string;
  /** Default props inserted when added from the palette. */
  defaultProps?: Record<string, string>;
  /**
   * When true, any public page mounting this component receives
   * Cross-Origin-Opener-Policy: same-origin and
   * Cross-Origin-Embedder-Policy: require-corp (e.g. for FFmpeg WASM in 8mb).
   */
  isolated?: boolean;
}

export interface SitePluginOrbClient {
  readViews(): Promise<Record<string, unknown>>;
  callRpc(
    session: PdsSession,
    method: string,
    arg?: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number; result?: unknown; error?: string }>;
  callPublicRpc(
    method: string,
    arg?: Record<string, unknown>,
    rateLimitKey?: string,
  ): Promise<{ ok: boolean; status: number; result?: unknown; error?: string }>;
}

export interface SitePluginUploadedAsset {
  name: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
}

export interface SitePluginAdminContext {
  request: Request;
  url: URL;
  siteId: SiteId;
  siteIds: SiteId[];
  session: PdsSession;
  localDomain: string;
  sitePublicOrigin: string;
  authOrigin: string;
  orb?: SitePluginOrbClient;
  fetchSiteAnalytics?(days?: number): Promise<unknown>;
  getSiteChrome?(): Promise<unknown>;
  setSiteChrome?(chrome: unknown): Promise<void>;
  renderSiteHomePreview?(): Promise<string>;
  uploadSiteAsset?(
    file: File,
    folder?: string,
  ): Promise<{
    ok: boolean;
    status: number;
    asset?: SitePluginUploadedAsset;
    error?: string;
  }>;
}

export type SitePluginAdminSlot = "main" | "sidebar" | "full";

export interface SitePluginAdminTabSpec {
  id: string;
  label: string;
  /**
   * Which TeaCMS shell pane this plugin owns:
   * - "main" (default): renders inside the main workspace pane while keeping the top bar and collapsible file tree.
   * - "sidebar": swaps the left sidebar pane while keeping the main workspace visible.
   * - "full": takes the full workspace under the TeaCMS top bar (sidebar collapsed).
   */
  slot?: SitePluginAdminSlot;
  badge?(ctx: {
    siteId: SiteId;
    orb?: SitePluginOrbClient;
  }): Promise<string | number | null>;
  render(ctx: SitePluginAdminContext): Promise<Response>;
  handleAction?(ctx: SitePluginAdminContext): Promise<Response>;
}

export interface SitePluginPageInspectorSpec {
  id: string;
  label: string;
  /** Brief hint/controls rendered in the TeaCMS editor page-inspector strip. */
  render(ctx: { siteId: SiteId; routeId: string }): string;
}

export interface SitePluginPublicContext {
  request: Request;
  url: URL;
  siteId: SiteId;
  subpath: string;
  orb?: SitePluginOrbClient;
  getRuntimeAsset?(
    key: string,
  ): Promise<{ body: ReadableStream | null; contentType?: string } | null>;
}

export interface SitePluginDefinition {
  id: string;
  name: string;
  description: string;
  /** Sites that enable this plugin by default (overridable via site_settings["plugins"]). */
  defaultSites: SiteId[];
  /** Optional child Orbit Orb (hosted in PluginOrbObject at site:<siteId>:plugin:<id>). */
  orb?: OrbDefinition<any, OrbViewsMap, Record<string, OrbMethodDef>>;
  /** Components exposed to @harrhy/prose and public site rendering. */
  components?: SitePluginComponentSpec[];
  /** Optional TeaCMS admin UI hooks (sidebar tabs + editor page inspector). */
  cms?: {
    tabs?: SitePluginAdminTabSpec[];
    pageInspector?: SitePluginPageInspectorSpec;
  };
  /** Optional public HTTP handler mounted at /_plugins/<id>/* on public sites. */
  public?: {
    handleRequest(ctx: SitePluginPublicContext): Promise<Response>;
  };
}

export function defineSitePlugin(
  def: SitePluginDefinition,
): SitePluginDefinition {
  return def;
}

/**
 * Resolves enabled plugins for a site from `site_settings["plugins"]` (JSON array
 * of plugin IDs) or falls back to each plugin's `defaultSites`.
 */
export function resolveEnabledPlugins(
  allPlugins: readonly SitePluginDefinition[],
  siteId: SiteId,
  siteSettings?: Record<string, string>,
): SitePluginDefinition[] {
  const raw = siteSettings?.plugins;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const allow = new Set(
          parsed.filter((x): x is string => typeof x === "string"),
        );
        return allPlugins.filter((p) => allow.has(p.id));
      }
    } catch {
      // Fall back to defaultSites if malformed
    }
  }
  return allPlugins.filter((p) => p.defaultSites.includes(siteId));
}

/**
 * Scans Markdown for ```component fences and returns true if any matched
 * enabled plugin component declares `isolated: true` (requiring COOP/COEP).
 */
export function pageNeedsCrossOriginIsolation(
  markdown: string,
  enabledPlugins: readonly SitePluginDefinition[],
): boolean {
  const isolatedNames = new Set<string>();
  for (const plugin of enabledPlugins) {
    for (const comp of plugin.components ?? []) {
      if (comp.isolated) isolatedNames.add(comp.name);
    }
  }
  if (isolatedNames.size === 0) return false;
  const re = /^```component\s*\n\s*([A-Za-z0-9_-]+)/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    if (match[1] && isolatedNames.has(match[1])) {
      return true;
    }
  }
  return false;
}

const publicFormOriginGuard = createCrossOriginGuard({ allowBearer: false });

/**
 * Built-in cross-origin (`Sec-Fetch-Site` + `Origin`) check + honeypot guard for public plugin POST endpoints.
 */
export function verifyPublicFormPost(
  request: Request,
  url: URL,
  honeypotValue?: string | null,
): { ok: true } | { ok: false; status: number; error: string } {
  if (publicFormOriginGuard.check(request, url)) {
    return {
      ok: false,
      status: 403,
      error: "Cross-origin submission rejected",
    };
  }
  if (honeypotValue && honeypotValue.trim() !== "") {
    return { ok: false, status: 400, error: "Spam check failed" };
  }
  return { ok: true };
}
