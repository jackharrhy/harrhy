import { escapeXml } from "@harrhy/orbit/http";
import { brandTileSvg } from "@harrhy/ui/brand-tile";
import type { SiteId } from "@harrhy/teacms";
import { brandIdFor } from "../brand.ts";
import { BRANDS, type Brand } from "@harrhy/spec/brand";
import type { HubContext } from "../context.ts";
import {
  getArtbinOrbStub,
  getFourmOrbStub,
  getListsOrbStub,
} from "../orb-bindings.gen.ts";
import { KNOWN_SITE_IDS } from "../shared/sites.ts";

const INTERNAL_APPS = new Set(["auth", "cms", "ui"]);

const WELL_KNOWN_PATHS = new Set([
  "/robots.txt",
  "/humans.txt",
  "/.well-known/security.txt",
  "/llms.txt",
  "/sitemap.xml",
  "/og.png",
]);

function brandSlug(id: string): string {
  return id.replace(/[^a-z0-9]+/gi, "-");
}

function textResponse(
  body: string,
  contentType = "text/plain; charset=utf-8",
  maxAge = 3600,
): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": `public, max-age=${maxAge}`,
    },
  });
}

function buildRobotsTxt(url: URL, appId: string): string {
  if (INTERNAL_APPS.has(appId)) {
    return "User-agent: *\nDisallow: /\n";
  }
  const lines = ["User-agent: *", "Allow: /"];
  if (appId === "harbour") {
    // Prevent crawlers from exploring combinatorial multi-select filter URLs.
    lines.push(
      "Disallow: /jobs?*",
      "Disallow: /events?*",
      "Disallow: /directory?*",
    );
  }
  lines.push("", `Sitemap: ${url.origin}/sitemap.xml`, "");
  return lines.join("\n");
}

async function buildHumansTxt(
  url: URL,
  brand: Brand | null,
  siteId: string | undefined,
  hub: HubContext,
): Promise<string> {
  const lines: string[] = ["/* TEAM */"];
  const chrome = siteId
    ? await hub.sites.getChrome(siteId as SiteId).catch(() => null)
    : null;

  if (brand?.author) {
    lines.push(`Author: ${brand.author}`);
    lines.push(`Site: ${url.origin}`);
    if (chrome?.footerEmail) lines.push(`Contact: ${chrome.footerEmail}`);
    for (const link of chrome?.socialLinks ?? []) {
      lines.push(`${link.service}: ${link.url}`);
    }
    lines.push("");
    lines.push("Webmaster & Hosting: Jack Harrhy");
    lines.push("Site: https://harrhy.xyz");
    lines.push("Location: St. John's, Newfoundland & Labrador, Canada");
  } else {
    lines.push("Maintainer: Jack Harrhy");
    lines.push("Site: https://harrhy.xyz");
    lines.push("Bluesky: https://bsky.app/profile/jack.harrhy.xyz");
    lines.push("GitHub: https://github.com/jackharrhy");
    lines.push("Location: St. John's, Newfoundland & Labrador, Canada");
  }
  lines.push("");
  lines.push("/* SITE */");
  if (brand) lines.push(`Name: ${brand.label}`);
  if (brand?.description) lines.push(`Description: ${brand.description}`);
  lines.push(`URL: ${url.origin}`);
  lines.push("Stack: Remix 3, Cloudflare workerd, Durable Objects, Lean 4");
  lines.push("");
  return lines.join("\n");
}

function buildSecurityTxt(url: URL): string {
  // RFC 9116 requires an Expires timestamp (set 180 days ahead).
  const expires = new Date(Date.now() + 180 * 86_400_000).toISOString();
  return [
    "Contact: mailto:security@harrhy.xyz",
    "Contact: https://harrhy.xyz",
    `Canonical: ${url.origin}/.well-known/security.txt`,
    "Preferred-Languages: en",
    `Expires: ${expires}`,
    "",
  ].join("\n");
}

interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

async function collectSitemapEntries(
  url: URL,
  appId: string,
  siteId: string | undefined,
  hub: HubContext,
): Promise<SitemapEntry[]> {
  const origin = url.origin;
  const entries: SitemapEntry[] = [{ loc: `${origin}/` }];

  try {
    if ((appId === "site" || appId === "garden") && siteId) {
      const views = await hub.sites.getViews(siteId as SiteId);
      const seen = new Set<string>(["/"]);
      for (const page of views.pages) {
        if (page.visibility !== "public") continue;
        const clean = page.path.startsWith("/") ? page.path : `/${page.path}`;
        if (clean === "/index" || seen.has(clean)) continue;
        seen.add(clean);
        entries.push({ loc: `${origin}${clean}` });
      }
      return entries;
    }

    if (appId === "artbin") {
      const folders = await getArtbinOrbStub(hub.env).listFolders({});
      for (const folder of folders) {
        entries.push({
          loc: `${origin}/folder/${encodeURI(folder.slug)}`,
        });
      }
      return entries;
    }

    if (appId === "fourm") {
      const idx = await getFourmOrbStub(hub.env).invoke(
        "forumIndex",
        [1],
        null,
      );
      if (idx.ok && "value" in idx) {
        const data = idx.value as { threads?: Array<{ id: number | string }> };
        for (const thread of data.threads ?? []) {
          entries.push({ loc: `${origin}/t/${thread.id}` });
        }
      }
      return entries;
    }

    if (appId === "lists") {
      const lists = await getListsOrbStub(hub.env).listLists({
        publicOnly: true,
      });
      for (const list of lists) {
        entries.push({
          loc: `${origin}/${encodeURIComponent(list.list_id)}`,
        });
      }
      return entries;
    }

    if (appId === "plow") {
      entries.push({ loc: `${origin}/replay` });
      return entries;
    }
  } catch {
    // Return at least the root URL if a DO is unavailable.
  }

  return entries;
}

function renderSitemapXml(entries: readonly SitemapEntry[]): string {
  const urls = entries
    .map((entry) => {
      const mod = entry.lastmod
        ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>`
        : "";
      return `  <url><loc>${escapeXml(entry.loc)}</loc>${mod}</url>`;
    })
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    "</urlset>",
    "",
  ].join("\n");
}

async function buildLlmsTxt(
  url: URL,
  appId: string,
  siteId: string | undefined,
  brand: Brand | null,
  hub: HubContext,
): Promise<string> {
  const origin = url.origin;
  const title = brand?.label ?? url.hostname;
  const summary = brand?.description ?? `${title} on harrhy.xyz.`;
  const lines: string[] = [`# ${title}`, "", `> ${summary}`, ""];

  if (appId === "plow") {
    lines.push(
      "## Key Routes",
      `- [Live Map](${origin}/): Live plows, 24h coverage heatmap, road cameras, weather radar, and power outages`,
      `- [Replay](${origin}/replay): Historical storm replay`,
      `- [Plow API](${origin}/api/plows): Live vehicle positions (JSON)`,
      `- [Weather API](${origin}/api/weather): Conditions, alerts, and radar timestamps (JSON)`,
      `- [Power API](${origin}/api/power): Newfoundland Power outage snapshot (JSON)`,
      `- [Cameras API](${origin}/api/cameras): Live road and NTV camera registry (JSON)`,
      `- [Sitemap](${origin}/sitemap.xml)`,
    );
  } else if (appId === "artbin") {
    lines.push(
      "## Key Routes",
      `- [Browse Folders](${origin}/): Top-level curated collections`,
      `- [All Files](${origin}/?view=all): Full searchable archive`,
      `- [Textures](${origin}/?view=textures) · [Models](${origin}/?view=models) · [Sounds](${origin}/?view=sounds) · [Maps](${origin}/?view=maps)`,
      `- [Sitemap](${origin}/sitemap.xml)`,
    );
  } else if (appId === "fourm") {
    lines.push(
      "## Key Routes",
      `- [Forum Index](${origin}/)`,
      `- [Sitemap](${origin}/sitemap.xml)`,
    );
  } else if (appId === "lists") {
    lines.push(
      "## Key Routes",
      `- [Directory](${origin}/): Browse and subscribe to public mailing lists`,
      `- [Sitemap](${origin}/sitemap.xml)`,
    );
  } else if ((appId === "site" || appId === "garden") && siteId) {
    lines.push("## Pages");
    try {
      const views = await hub.sites.getViews(siteId as SiteId);
      const pages = views.pages
        .filter((p) => p.visibility === "public")
        .slice(0, 40);
      for (const page of pages) {
        const clean = page.path.startsWith("/") ? page.path : `/${page.path}`;
        const href = clean === "/index" ? `${origin}/` : `${origin}${clean}`;
        lines.push(`- [${page.title || clean}](${href})`);
      }
    } catch {
      lines.push(`- [Home](${origin}/)`);
    }
    lines.push("", `- [Sitemap](${origin}/sitemap.xml)`);
  } else {
    lines.push(`- [Home](${origin}/)`, `- [Sitemap](${origin}/sitemap.xml)`);
  }

  lines.push("");
  return lines.join("\n");
}

async function serveOgImage(
  url: URL,
  appId: string,
  siteId: string | undefined,
  brandId: string,
  hub: HubContext,
  request: Request,
): Promise<Response | null> {
  const fetchAsset = (path: string) => {
    const assetUrl = new URL(url.toString());
    assetUrl.pathname = path;
    return hub.media.fetchStaticAsset(new Request(assetUrl, request));
  };

  if (siteId && (KNOWN_SITE_IDS as readonly string[]).includes(siteId)) {
    const knownSite = siteId as SiteId;
    const obj = await hub.media
      .getBucket(knownSite)
      .get(hub.media.mediaKey(knownSite, "og.png"));
    if (obj) {
      return new Response(obj.body, {
        status: 200,
        headers: {
          "Content-Type": obj.httpMetadata?.contentType ?? "image/png",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
  }

  const ogKey = siteId ?? appId;
  const ogRes = await fetchAsset(`/${ogKey}/og.png`);
  if (ogRes.ok) return ogRes;

  const brand = BRANDS[brandId] ?? null;
  if (!brand) return null;

  const pngRes = await fetchAsset(`/brand/${brandSlug(brandId)}-180.png`);
  if (pngRes.ok) return pngRes;

  return new Response(brandTileSvg(brand), {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

/**
 * Shared Hub-level discovery, metadata, and default OG image endpoints:
 *   /robots.txt
 *   /humans.txt
 *   /.well-known/security.txt
 *   /llms.txt        (deferred to Silicon Harbour's own handler on harbour)
 *   /sitemap.xml     (deferred to Silicon Harbour's own handler on harbour)
 *   /og.png
 */
export async function serveWellKnown(params: {
  url: URL;
  appId: string;
  siteId?: string;
  hub: HubContext;
  request: Request;
}): Promise<Response | null> {
  const { url, appId, siteId, hub, request } = params;
  const pathname = url.pathname;
  if (!WELL_KNOWN_PATHS.has(pathname)) return null;

  const brandId = brandIdFor(appId, siteId);
  const brand = BRANDS[brandId] ?? null;

  if (pathname === "/robots.txt") {
    return textResponse(buildRobotsTxt(url, appId));
  }

  if (pathname === "/humans.txt") {
    return textResponse(
      await buildHumansTxt(url, brand, siteId, hub),
      "text/plain; charset=utf-8",
      86400,
    );
  }

  if (pathname === "/.well-known/security.txt") {
    return textResponse(
      buildSecurityTxt(url),
      "text/plain; charset=utf-8",
      86400,
    );
  }

  if (pathname === "/og.png") {
    return serveOgImage(url, appId, siteId, brandId, hub, request);
  }

  // Silicon Harbour owns its richer domain-specific /sitemap.xml and /llms.txt.
  if (appId === "harbour" || INTERNAL_APPS.has(appId)) {
    return null;
  }

  if (pathname === "/sitemap.xml") {
    const entries = await collectSitemapEntries(url, appId, siteId, hub);
    return textResponse(
      renderSitemapXml(entries),
      "application/xml; charset=utf-8",
      3600,
    );
  }

  if (pathname === "/llms.txt") {
    // Plow owns its canonical domain-specific /llms.txt (pointing to /api/vehicles, etc.).
    if (appId === "plow") return null;
    const md = await buildLlmsTxt(url, appId, siteId, brand, hub);
    return textResponse(md, "text/markdown; charset=utf-8", 3600);
  }

  return null;
}
