import type { PdsSession } from "@harrhy/atproto";
import type { SiteId } from "@harrhy/teacms";
import type { SiteAssetRow, SitePageRow } from "@harrhy/teacms/site-space";
import type { GardenNote } from "./shared/garden.ts";
import { getSiteKit, type SiteChrome } from "./shared/sites.ts";
import { getOperatorDid, type HubEnv } from "./env.ts";

interface SiteAssetItem {
  name: string;
  kind: "image" | "video" | "audio" | "file";
  size: number;
  url: string;
  source: "vault" | "uploaded";
  uploadedAt?: string;
}

export interface SiteStorageStats {
  assets: SiteAssetItem[];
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
    uri: row.published_uri || `space://${row.rkey}`,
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

function getSiteCell(env: HubEnv, siteId: SiteId) {
  return env.SITE_SPACES.get(env.SITE_SPACES.idFromName(`site:${siteId}`));
}

export async function getSiteViews(
  env: HubEnv,
  siteId: SiteId,
): Promise<{
  pages: SitePageRow[];
  assets: SiteAssetRow[];
  settings: Record<string, string>;
}> {
  const cell = getSiteCell(env, siteId);
  const res = await cell.fetch(
    `http://site/views?siteId=${encodeURIComponent(siteId)}`,
  );
  if (!res.ok) return { pages: [], assets: [], settings: {} };
  return (await res.json()) as {
    pages: SitePageRow[];
    assets: SiteAssetRow[];
    settings: Record<string, string>;
  };
}

export async function canMemberAccessSite(
  env: HubEnv,
  session: PdsSession,
  siteId: SiteId,
): Promise<boolean> {
  if (session.did === getOperatorDid(env)) return true;
  const cell = getSiteCell(env, siteId);
  const res = await cell.fetch(
    `http://site/member?siteId=${encodeURIComponent(siteId)}&did=${encodeURIComponent(session.did)}`,
  );
  if (!res.ok) return false;
  const { member } = (await res.json()) as { member: unknown };
  return Boolean(member);
}

export async function connectSiteSpaceWs(
  env: HubEnv,
  siteId: SiteId,
  session: PdsSession,
  request: Request,
): Promise<Response> {
  const incomingUrl = new URL(request.url);
  const peerId = incomingUrl.searchParams.get("peerId") || crypto.randomUUID();
  const cell = getSiteCell(env, siteId);
  const headers = new Headers(request.headers);
  headers.set("x-orbit-session", JSON.stringify(session));
  return cell.fetch(
    new Request(
      `http://site/ws?siteId=${encodeURIComponent(siteId)}&peerId=${encodeURIComponent(peerId)}`,
      {
        method: request.method,
        headers,
      },
    ),
  );
}

export async function callSiteSpaceRpc(
  env: HubEnv,
  siteId: SiteId,
  actor: { did: string; handle: string },
  method: string,
  arg: Record<string, unknown>,
  session?: PdsSession,
): Promise<{ ok: boolean; status: number; result?: unknown; error?: string }> {
  const cell = getSiteCell(env, siteId);
  const res = await cell.fetch(
    `http://site/rpc?siteId=${encodeURIComponent(siteId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor, session, method, arg }),
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: unknown;
    error?: string;
  };
  return {
    ok: res.ok,
    status: res.status,
    result: data.result,
    error: data.error,
  };
}

export function sanitizeAssetPath(raw: string): string {
  const parts = raw
    .replaceAll("\\", "/")
    .split("/")
    .map((seg) =>
      seg
        .trim()
        .replace(/[^a-zA-Z0-9._ -]+/g, "-")
        .replace(/\s+/g, "_"),
    )
    .filter((seg) => seg && seg !== "." && seg !== "..");
  return parts.join("/").slice(0, 180);
}

export function buildSiteAssetUrl(siteId: SiteId, assetName: string): string {
  const encoded = assetName.split("/").map(encodeURIComponent).join("/");
  return siteId === "jack"
    ? `/asset/${encoded}`
    : `/asset/site/${encodeURIComponent(siteId)}/${encoded}`;
}

export async function getSiteStorageStats(
  env: HubEnv,
  siteId: SiteId,
  origin: string,
) {
  const site = getSiteKit(siteId);
  const {
    pages,
    assets: uploadedRows,
    settings,
  } = await getSiteViews(env, siteId);

  const byName = new Map<
    string,
    {
      name: string;
      kind: "image" | "video" | "audio" | "file";
      size: number;
      url: string;
      source: "vault" | "uploaded";
      uploadedAt?: string;
    }
  >();

  if (siteId === "jack" && uploadedRows.length === 0) {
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

  const assets = [...byName.values()].toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );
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

export async function getSiteChromeFromSpace(
  env: HubEnv,
  siteId: SiteId,
): Promise<SiteChrome | undefined> {
  if (siteId === "jack") return undefined;
  const { settings } = await getSiteViews(env, siteId);
  if (!settings.chrome_json) return undefined;
  try {
    return JSON.parse(settings.chrome_json) as SiteChrome;
  } catch {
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
    const siteId = decodeURIComponent(siteAssetMatch[1]!);
    const name = siteAssetMatch[2]!
      .split("/")
      .map(decodeURIComponent)
      .join("/");
    const obj = await env.MEDIA_BUCKET.get(`${siteId}/${name}`);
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
    const obj =
      (await env.MEDIA_BUCKET.get(`jack/${name}`)) ??
      (await env.MEDIA_BUCKET.get(`jack/${sanitizeAssetPath(name)}`));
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
