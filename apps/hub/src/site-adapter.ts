import {
  createHubStorageContract,
  siteMediaRuleId,
} from "./storage/contract.ts";
import { AtprotoAuthExpiredError, type PdsSession } from "@harrhy/atproto";
import {
  applySandboxedAssetHeaders,
  resolvePublicRequestUrl,
} from "@harrhy/orbit/http";
import { sanitizeAssetPath, type SiteId } from "@harrhy/teacms";
import { parseSiteThemeTokens, type SiteThemeTokens } from "@harrhy/ui/theme";
import type {
  SiteAssetRow,
  SiteOrbAssetsAdapter,
  SiteOrbSyncAdapter,
  SitePageRow,
  SitePickerAssetItem,
} from "@harrhy/teacms/site-orb";
import type { GardenNote } from "./shared/garden.ts";
import { getSiteKit, type SiteChrome } from "./shared/sites.ts";
import { resolveSiteAtprotoSync } from "./atproto-sync.ts";
import {
  getOperatorDid,
  getSiteMediaBucket,
  siteMediaKey,
  type HubEnv,
} from "./env.ts";
import { buildSubdomainOrigin } from "./host-routing.ts";
import { currentLog } from "@harrhy/logger";
import {
  peer,
  formatUserErrorWithRef,
  spanCurrentLog,
  warnCurrentLog,
} from "./logging.ts";

export interface SiteStorageStats {
  assets: SitePickerAssetItem[];
  assetBytes: number;
  pageBytes: number;
  totalBytes: number;
  quotaBytes: number;
  pageCount: number;
  assetCount: number;
}

export function kindFromName(
  name: string,
): "image" | "video" | "audio" | "file" {
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  if ([".mp4", ".webm", ".mov", ".m4v"].includes(ext)) return "video";
  if ([".mp3", ".wav", ".ogg", ".m4a"].includes(ext)) return "audio";
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif"].includes(ext))
    return "image";
  return "file";
}

export function sitePageRowToGardenNote(row: SitePageRow): GardenNote {
  return {
    uri: row.published_uri || row.space_uri || `orb://${row.rkey}`,
    cid: String(row.updated_at),
    rkey: row.rkey,
    path: row.path,
    title: row.title,
    subtitle: row.subtitle || undefined,
    ogImage: row.og_image || undefined,
    customLayout: row.custom_layout || undefined,
    content: row.content,
    createdAt: row.created_at,
    visibility: row.visibility === "private" ? "private" : "public",
    theme: row.theme || undefined,
  };
}

function getSiteOrbStub(env: HubEnv, siteId: SiteId) {
  return env.SITE_ORBS.getByName(`site:${siteId}`);
}

type CachedSiteViews = {
  pages: SitePageRow[];
  assets: SiteAssetRow[];
  settings: Record<string, string>;
};

const SITE_VIEWS_CACHE_TTL_MS = 5_000;
const siteViewsCache = new Map<
  SiteId,
  { value: CachedSiteViews; expiresAt: number }
>();

export async function getSiteViews(
  env: HubEnv,
  siteId: SiteId,
): Promise<CachedSiteViews> {
  const useCache = env.NODE_ENV?.trim().toLowerCase() === "production";
  if (useCache) {
    const cached = siteViewsCache.get(siteId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }
  const orb = getSiteOrbStub(env, siteId);
  const views = await spanCurrentLog(
    "do.site.getViews",
    {
      ...peer("do:SiteOrbObject"),
      "span.kind": "client",
      "site.id": siteId,
    },
    () => orb.getViews(siteId),
  );
  const result: CachedSiteViews = {
    pages: views.pages,
    assets: views.assets,
    settings: views.settings,
  };
  if (useCache) {
    siteViewsCache.set(siteId, {
      value: result,
      expiresAt: Date.now() + SITE_VIEWS_CACHE_TTL_MS,
    });
  }
  return result;
}

export async function canMemberAccessSite(
  env: HubEnv,
  session: PdsSession,
  siteId: SiteId,
): Promise<boolean> {
  const operatorDid = getOperatorDid(env);
  if (operatorDid && session.did === operatorDid) return true;
  const orb = getSiteOrbStub(env, siteId);
  const member = await spanCurrentLog(
    "do.site.getMember",
    {
      ...peer("do:SiteOrbObject"),
      "span.kind": "client",
      "site.id": siteId,
    },
    () => orb.getMember(siteId, session.did),
  );
  return Boolean(member);
}

export async function checkSiteManagedSpaceAccess(
  env: HubEnv,
  siteId: SiteId,
  repoDid: string,
): Promise<{ read: boolean; write: boolean }> {
  const orb = getSiteOrbStub(env, siteId);
  return spanCurrentLog(
    "do.site.checkAccess",
    {
      ...peer("do:SiteOrbObject"),
      "span.kind": "client",
      "site.id": siteId,
    },
    () => orb.checkAccess(siteId, repoDid),
  );
}

export async function connectSiteOrbWs(
  env: HubEnv,
  siteId: SiteId,
  session: PdsSession,
  request: Request,
): Promise<Response> {
  const incomingUrl = resolvePublicRequestUrl(request);
  const peerId = incomingUrl.searchParams.get("peerId") || crypto.randomUUID();
  const authOrigin = buildSubdomainOrigin(incomingUrl, env, "auth");
  const orb = getSiteOrbStub(env, siteId);
  const headers = new Headers(request.headers);
  headers.set("x-orbit-session", JSON.stringify(session));
  headers.set("x-orbit-auth-origin", authOrigin);
  return orb.fetch(
    new Request(
      `http://site/ws?siteId=${encodeURIComponent(siteId)}&peerId=${encodeURIComponent(peerId)}`,
      {
        method: request.method,
        headers,
      },
    ),
  );
}

export async function callSiteOrbRpc(
  env: HubEnv,
  siteId: SiteId,
  actor: { did: string; handle: string },
  method: string,
  arg: Record<string, unknown> = {},
  options?: { session?: PdsSession; authOrigin?: string },
): Promise<{ ok: boolean; status: number; result?: unknown; error?: string }> {
  siteViewsCache.delete(siteId);
  const orb = getSiteOrbStub(env, siteId);
  return orb.callRpc(siteId, actor, method, arg, options);
}

export function createSiteOrbSyncAdapter(
  env: HubEnv,
  session: PdsSession,
  authOrigin: string,
): SiteOrbSyncAdapter {
  return {
    async mirrorPageSave(input) {
      const site = getSiteKit(input.siteId);
      const log = currentLog();
      log?.set({
        "atproto.sync.visibility": input.visibility,
        "atproto.sync.collection": site.collection,
      });
      try {
        const sync = await resolveSiteAtprotoSync(env, session, authOrigin);
        if (!sync) {
          log?.set({ "atproto.sync.status": "skipped" });
          warnCurrentLog("atproto.sync_skipped", undefined, {
            reason: "no_sync_client",
          });
          return { warning: "No ATProto sync client available for session" };
        }
        if (input.visibility === "public") {
          const res = await spanCurrentLog(
            "atproto.putPublicPage",
            {
              ...peer("atproto:pds"),
              "span.kind": "client",
              "site.id": input.siteId,
            },
            () =>
              sync.putPublicPage({
                rkey: input.rkey,
                collection: site.collection,
                title: input.title,
                subtitle: input.subtitle || undefined,
                path: input.path,
                content: input.content,
                createdAt: input.createdAt,
              }),
          );
          log?.set({ "atproto.sync.status": "ok" });
          return { publishedUri: res.uri };
        }
        if (session.authMode === "oauth" || session.authMode === "dev") {
          const res = await spanCurrentLog(
            "atproto.putPrivateSpacePage",
            {
              ...peer("atproto:pds"),
              "span.kind": "client",
              "site.id": input.siteId,
            },
            () =>
              sync.putPrivateSpacePage({
                siteId: input.siteId,
                rkey: input.rkey,
                path: input.path,
                title: input.title,
                subtitle: input.subtitle || undefined,
                content: input.content,
                theme: input.theme,
                createdAt: input.createdAt,
              }),
          );
          log?.set({ "atproto.sync.status": "ok" });
          return { spaceUri: res.uri };
        }
        log?.set({ "atproto.sync.status": "skipped" });
        warnCurrentLog("atproto.sync_skipped", undefined, {
          reason: "private_space_requires_oauth",
        });
        return {
          warning: "Private ATProto Space sync requires OAuth or dev sign-in",
        };
      } catch (err) {
        log?.set({ "atproto.sync.status": "warning" });
        warnCurrentLog("atproto.sync_save_failed", err, {
          "site.id": input.siteId,
          "page.rkey": input.rkey,
          "page.visibility": input.visibility,
        });
        if (err instanceof AtprotoAuthExpiredError) {
          return {
            warning: formatUserErrorWithRef(
              "ATProto session expired — saved locally; sign in again to sync",
            ),
          };
        }
        return {
          warning: formatUserErrorWithRef(
            "ATProto sync failed — saved locally",
          ),
        };
      }
    },

    async mirrorPageDelete(input) {
      const log = currentLog();
      try {
        const sync = await resolveSiteAtprotoSync(env, session, authOrigin);
        if (sync?.deletePrivateSpacePage) {
          await sync.deletePrivateSpacePage(input.siteId, input.rkey);
          log?.set({ "atproto.sync.delete_status": "ok" });
        }
      } catch (err) {
        log?.set({ "atproto.sync.delete_status": "warning" });
        warnCurrentLog("atproto.sync_delete_failed", err, {
          "site.id": input.siteId,
          "page.rkey": input.rkey,
        });
        if (err instanceof AtprotoAuthExpiredError) {
          return {
            warning: formatUserErrorWithRef(
              "ATProto session expired — deleted locally; sign in again to sync",
            ),
          };
        }
        return {
          warning: formatUserErrorWithRef(
            "ATProto space delete failed — deleted locally",
          ),
        };
      }
    },
  };
}

export function buildSiteAssetUrl(siteId: SiteId, assetName: string): string {
  const encoded = assetName.split("/").map(encodeURIComponent).join("/");
  return `/asset/site/${encodeURIComponent(siteId)}/${encoded}`;
}

function listUploadedSiteAssets(
  siteId: SiteId,
  uploadedRows: SiteAssetRow[],
): SitePickerAssetItem[] {
  return uploadedRows
    .map((row): SitePickerAssetItem => ({
      name: row.name,
      kind: kindFromName(row.name),
      size: row.size_bytes,
      url: buildSiteAssetUrl(siteId, row.name),
      source: "uploaded",
      uploadedAt: row.uploaded_at,
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

export function createSiteOrbAssetsAdapter(
  env: HubEnv,
  siteId: SiteId,
): SiteOrbAssetsAdapter {
  const bucket = getSiteMediaBucket(env, siteId);
  return {
    defaultQuotaBytes: getSiteKit(siteId).defaultQuotaBytes,
    buildLocations(fromName, toName) {
      return {
        toR2Key: siteMediaKey(siteId, toName),
        oldUrl: buildSiteAssetUrl(siteId, fromName),
        newUrl: buildSiteAssetUrl(siteId, toName),
      };
    },
    async copyObject(fromR2Key, toR2Key) {
      const bucketName =
        siteId === "andrew"
          ? "andrew-media"
          : siteId === "luke"
            ? "luke-media"
            : "harrhy-media";
      const storage = createHubStorageContract(env, {
        bucketOverrides: { [bucketName]: bucket },
      });
      const ruleId =
        siteId === "jack" && fromR2Key.startsWith("jack/ref/")
          ? "ref-board-media"
          : siteMediaRuleId(siteId);
      const scope = storage.openScope(ruleId, {
        did: "did:teacms:site-orb",
        hasCapability: true,
      });
      const head = await scope.head(fromR2Key);
      if (!head) return false;
      await scope.copyObject(fromR2Key, toR2Key, { overwrite: true });
      return true;
    },
    async deleteObject(r2Key) {
      await bucket.delete(r2Key);
    },
    listPickerAssets(uploadedRows) {
      return Promise.resolve(listUploadedSiteAssets(siteId, uploadedRows));
    },
  };
}

export async function getSiteStorageStats(
  env: HubEnv,
  siteId: SiteId,
  _origin: string,
): Promise<SiteStorageStats> {
  const site = getSiteKit(siteId);
  const {
    pages,
    assets: uploadedRows,
    settings,
  } = await getSiteViews(env, siteId);

  const assets = listUploadedSiteAssets(siteId, uploadedRows);
  const assetBytes = assets.reduce((sum, a) => sum + a.size, 0);
  const encoder = new TextEncoder();
  const pageBytes = pages.reduce(
    (sum, p) =>
      sum +
      encoder.encode(`${p.title}\n${p.subtitle}\n${p.content}`).byteLength,
    0,
  );
  const quotaBytes = settings.quota_bytes
    ? Number(settings.quota_bytes)
    : site.defaultQuotaBytes;

  return {
    assets,
    assetBytes,
    pageBytes,
    totalBytes: assetBytes + pageBytes,
    quotaBytes,
    pageCount: pages.length,
    assetCount: assets.length,
  };
}

export async function getSiteChromeFromOrb(
  env: HubEnv,
  siteId: SiteId,
): Promise<SiteChrome | undefined> {
  if (siteId === "jack") return undefined;
  const { settings } = await getSiteViews(env, siteId);
  if (!settings.chrome_json) return undefined;
  try {
    return JSON.parse(settings.chrome_json) as SiteChrome;
  } catch (err) {
    warnCurrentLog("site.chrome_json_invalid", err, { "site.id": siteId });
    return undefined;
  }
}

export async function getSiteThemeTokensFromOrb(
  env: HubEnv,
  siteId: SiteId,
): Promise<SiteThemeTokens> {
  const { settings } = await getSiteViews(env, siteId);
  return parseSiteThemeTokens(settings.theme_tokens);
}

export async function serveR2SiteAsset(
  env: HubEnv,
  siteId: SiteId,
  name: string,
): Promise<Response> {
  if (
    !name ||
    name.includes("\0") ||
    name
      .replaceAll("\\", "/")
      .split("/")
      .some((seg) => seg === "..")
  ) {
    return new Response("Bad path", { status: 400 });
  }
  const bucket = getSiteMediaBucket(env, siteId);
  const sanitizedName = sanitizeAssetPath(name);
  let resolvedFilename = name;
  const obj = await spanCurrentLog(
    "r2.get",
    {
      ...peer("r2:site_media"),
      "span.kind": "client",
      "site.id": siteId,
    },
    async () => {
      const direct = await bucket.get(siteMediaKey(siteId, name));
      if (direct) return direct;
      if (!sanitizedName || sanitizedName === name) return null;
      const fallback = await bucket.get(siteMediaKey(siteId, sanitizedName));
      if (fallback) {
        resolvedFilename = sanitizedName;
      }
      return fallback;
    },
  );
  if (!obj) return new Response("Not found", { status: 404 });
  const headers = applySandboxedAssetHeaders(new Headers(), {
    filename: resolvedFilename,
    contentType: obj.httpMetadata?.contentType,
    cacheControl: { public: true, maxAge: 3600 },
  });
  return new Response(obj.body, {
    status: 200,
    headers,
  });
}
