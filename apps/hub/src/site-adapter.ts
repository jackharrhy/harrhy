import type { PdsSession } from "@harrhy/atproto";
import { sanitizeAssetPath, type SiteId } from "@harrhy/teacms";
import type {
  SiteAssetRow,
  SiteOrbAssetsAdapter,
  SiteOrbSyncAdapter,
  SitePageRow,
  SitePickerAssetItem,
} from "@harrhy/teacms/site-orb";
import type { GardenNote } from "./shared/garden.ts";
import { getSiteKit, parseHubSiteId, type SiteChrome } from "./shared/sites.ts";
import {
  buildSubdomainOrigin,
  getOperatorDid,
  getSiteMediaBucket,
  resolvePublicRequestUrl,
  resolveSiteAtprotoSync,
  siteMediaKey,
  type HubEnv,
} from "./env.ts";
import { currentLog } from "@harrhy/logger";
import {
  scrubErrorContext,
  spanCurrentLog,
  warnCurrentLog,
} from "./logging.ts";

export { sanitizeAssetPath };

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
  return env.SITE_ORBS.get(env.SITE_ORBS.idFromName(`site:${siteId}`));
}

function siteBucketPeerService(siteId: SiteId): string {
  if (siteId === "andrew") return "r2:harrhy-media-andrew";
  if (siteId === "luke") return "r2:harrhy-media-luke";
  return "r2:harrhy-media";
}

export async function getSiteViews(
  env: HubEnv,
  siteId: SiteId,
): Promise<{
  pages: SitePageRow[];
  assets: SiteAssetRow[];
  settings: Record<string, string>;
}> {
  const orb = getSiteOrbStub(env, siteId);
  const views = await spanCurrentLog(
    "do.site.getViews",
    {
      "peer.service": "do:SiteOrbObject",
      "span.kind": "client",
      "site.id": siteId,
    },
    () => orb.getViews(siteId),
  );
  return {
    pages: views.pages,
    assets: views.assets,
    settings: views.settings,
  };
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
      "peer.service": "do:SiteOrbObject",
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
      "peer.service": "do:SiteOrbObject",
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
              "peer.service": "atproto:pds",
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
              "peer.service": "atproto:pds",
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
        const scrubbed = scrubErrorContext(err);
        warnCurrentLog("atproto.sync_save_failed", err, {
          "site.id": input.siteId,
          "page.rkey": input.rkey,
          "page.visibility": input.visibility,
        });
        return {
          warning: `ATProto sync failed (${scrubbed["error.message"]})`,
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
        const scrubbed = scrubErrorContext(err);
        warnCurrentLog("atproto.sync_delete_failed", err, {
          "site.id": input.siteId,
          "page.rkey": input.rkey,
        });
        return {
          warning: `ATProto space delete failed (${scrubbed["error.message"]})`,
        };
      }
    },
  };
}

export function buildSiteAssetUrl(siteId: SiteId, assetName: string): string {
  const encoded = assetName.split("/").map(encodeURIComponent).join("/");
  return siteId === "jack"
    ? `/asset/${encoded}`
    : `/asset/site/${encodeURIComponent(siteId)}/${encoded}`;
}

async function listMergedSiteAssets(
  env: HubEnv,
  siteId: SiteId,
  uploadedRows: SiteAssetRow[],
  origin: string,
): Promise<SitePickerAssetItem[]> {
  const byName = new Map<string, SitePickerAssetItem>();

  if (siteId === "jack" && uploadedRows.length === 0) {
    try {
      const manifestRes = await env.ASSETS.fetch(
        new Request(new URL("/asset-manifest.json", origin)),
      );
      if (manifestRes.ok) {
        const m = (await manifestRes.json()) as {
          assets?: Array<{
            name: string;
            kind: "image" | "video" | "audio" | "file";
            size?: number;
          }>;
        };
        for (const a of m.assets ?? []) {
          byName.set(a.name, {
            name: a.name,
            kind: a.kind,
            size: a.size ?? 0,
            url: `/asset/${a.name.split("/").map(encodeURIComponent).join("/")}`,
            source: "vault",
          });
        }
      }
    } catch (err) {
      warnCurrentLog("site.vault_manifest_failed", err, { "site.id": siteId });
    }
  }

  for (const row of uploadedRows) {
    byName.set(row.name, {
      name: row.name,
      kind: kindFromName(row.name),
      size: row.size_bytes,
      url: buildSiteAssetUrl(siteId, row.name),
      source: "uploaded",
      uploadedAt: row.uploaded_at,
    });
  }

  return [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

export function createSiteOrbAssetsAdapter(
  env: HubEnv,
  siteId: SiteId,
): SiteOrbAssetsAdapter {
  const bucket = getSiteMediaBucket(env, siteId);
  return {
    buildLocations(fromName, toName) {
      return {
        toR2Key: siteMediaKey(siteId, toName),
        oldUrl: buildSiteAssetUrl(siteId, fromName),
        newUrl: buildSiteAssetUrl(siteId, toName),
      };
    },
    async copyObject(fromR2Key, toR2Key, mimeTypeHint) {
      const obj = await bucket.get(fromR2Key);
      if (!obj) return false;
      await bucket.put(toR2Key, obj.body, {
        httpMetadata: {
          contentType:
            obj.httpMetadata?.contentType ??
            mimeTypeHint ??
            "application/octet-stream",
        },
      });
      return true;
    },
    async deleteObject(r2Key) {
      await bucket.delete(r2Key);
    },
    listPickerAssets(uploadedRows) {
      return listMergedSiteAssets(
        env,
        siteId,
        uploadedRows,
        "http://localhost",
      );
    },
  };
}

export async function getSiteStorageStats(
  env: HubEnv,
  siteId: SiteId,
  origin: string,
): Promise<SiteStorageStats> {
  const site = getSiteKit(siteId);
  const {
    pages,
    assets: uploadedRows,
    settings,
  } = await getSiteViews(env, siteId);

  const assets = await listMergedSiteAssets(env, siteId, uploadedRows, origin);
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

export async function serveAssetRequest(
  env: HubEnv,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  if (pathname.startsWith("/assets/")) {
    return env.ASSETS.fetch(request);
  }
  const siteAssetMatch = /^\/asset\/site\/([^/]+)\/(.+)$/.exec(pathname);
  if (siteAssetMatch && request.method === "GET") {
    const rawSiteId = decodeURIComponent(siteAssetMatch[1]!);
    const siteId = parseHubSiteId(rawSiteId);
    if (!siteId) return new Response("Not found", { status: 404 });
    const name = siteAssetMatch[2]!
      .split("/")
      .map(decodeURIComponent)
      .join("/");
    const bucket = getSiteMediaBucket(env, siteId);
    const obj = await spanCurrentLog(
      "r2.get",
      {
        "peer.service": siteBucketPeerService(siteId),
        "span.kind": "client",
        "site.id": siteId,
      },
      async () =>
        (await bucket.get(siteMediaKey(siteId, name))) ??
        (await bucket.get(siteMediaKey(siteId, sanitizeAssetPath(name)))),
    );
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body, {
      status: 200,
      headers: {
        "Content-Type":
          obj.httpMetadata?.contentType ?? "application/octet-stream",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }
  if (pathname.startsWith("/asset/") && request.method === "GET") {
    const staticRes = await env.ASSETS.fetch(request);
    if (staticRes.status !== 404) return staticRes;
    const name = pathname
      .slice("/asset/".length)
      .split("/")
      .map(decodeURIComponent)
      .join("/");
    const bucket = getSiteMediaBucket(env, "jack");
    const obj = await spanCurrentLog(
      "r2.get",
      {
        "peer.service": "r2:harrhy-media",
        "span.kind": "client",
        "site.id": "jack",
      },
      async () =>
        (await bucket.get(siteMediaKey("jack", name))) ??
        (await bucket.get(siteMediaKey("jack", sanitizeAssetPath(name)))),
    );
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body, {
      status: 200,
      headers: {
        "Content-Type":
          obj.httpMetadata?.contentType ?? "application/octet-stream",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }
  return null;
}
