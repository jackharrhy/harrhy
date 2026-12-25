import { brandTileSvg } from "@harrhy/ui/brand-tile";
import type { StudioDomainItem } from "@harrhy/ui/studio";
import {
  BRANDS,
  SITE_BRANDS,
  type Brand,
  type SiteBrandId,
} from "./brand.gen.ts";

export { SITE_BRANDS, type Brand, type SiteBrandId };

/**
 * Favicons, home-screen icons, and typed cross-app URLs for every hub site,
 * derived from the Lean brand list (`formal/HarrhyFormal/Data/Brand.lean`).
 * Brand ids match telemetry/infra node ids: `hub:<site.id>`, `app:<id>`, or `infra`.
 */

export function brandIdFor(appId: string, siteId?: string): string {
  return siteId ? `hub:${siteId}` : `app:${appId}`;
}

export function siteBrand(id: SiteBrandId): Brand {
  return SITE_BRANDS[id];
}

function brandFor(id: string): Brand | null {
  return BRANDS[id] ?? null;
}

/**
 * Resolve the canonical origin for a hosted site/app from its Lean Brand entry.
 * Uses `*.localhost:<port>` in local dev and `customDomain` or `<subdomain>.<baseDomain>`
 * in production so cross-app links can never drift or go stale.
 */
export function brandOrigin(
  id: SiteBrandId,
  requestUrl: URL,
  baseDomain = "harrhy.xyz",
): string {
  const brand = SITE_BRANDS[id];
  const host = requestUrl.hostname.toLowerCase();
  const isLocal = host === "localhost" || host.endsWith(".localhost");
  const port = requestUrl.port ? `:${requestUrl.port}` : "";
  if (isLocal) {
    return brand.subdomain
      ? `${requestUrl.protocol}//${brand.subdomain}.localhost${port}`
      : `${requestUrl.protocol}//localhost${port}`;
  }
  if (brand.customDomain) {
    return `https://${brand.customDomain}`;
  }
  return brand.subdomain
    ? `https://${brand.subdomain}.${baseDomain}`
    : `https://${baseDomain}`;
}

export function brandHref(
  id: SiteBrandId,
  requestUrl: URL,
  options?: {
    manage?: boolean;
    path?: string;
    baseDomain?: string;
  },
): string {
  const origin = brandOrigin(id, requestUrl, options?.baseDomain);
  const path =
    options?.path ??
    (options?.manage ? (SITE_BRANDS[id].managePath ?? "") : "");
  return path ? `${origin}${path.startsWith("/") ? path : `/${path}`}` : origin;
}

export const DOMAIN_SWITCHER_BRAND_IDS: readonly SiteBrandId[] = [
  "infra",
  "app:cms",
  "hub:lists",
  "hub:plow",
  "hub:siliconharbour",
  "hub:fourm",
  "app:ui",
  "app:auth",
  "hub:jack",
  "hub:andrew",
  "hub:luke",
];

export function brandDomain(
  id: SiteBrandId,
  requestUrl: URL,
  baseDomain = "harrhy.xyz",
): string {
  return new URL(brandOrigin(id, requestUrl, baseDomain)).hostname;
}

export function currentDomainLabel(
  requestUrl: URL,
  fallbackId?: SiteBrandId,
  baseDomain = "harrhy.xyz",
): string {
  const host = requestUrl.hostname.trim().toLowerCase();
  if (host) return host;
  return fallbackId ? brandDomain(fallbackId, requestUrl, baseDomain) : baseDomain;
}

export function buildDomainSwitcherItems(
  requestUrl: URL,
  options?: {
    currentId?: SiteBrandId;
    ids?: readonly SiteBrandId[];
    baseDomain?: string;
  },
): StudioDomainItem[] {
  const ids = options?.ids ?? DOMAIN_SWITCHER_BRAND_IDS;
  const activeHost = requestUrl.hostname.trim().toLowerCase();
  return ids.map((id) => {
    const brand = SITE_BRANDS[id];
    const domain = brandDomain(id, requestUrl, options?.baseDomain);
    const href = brandHref(id, requestUrl, {
      manage: true,
      baseDomain: options?.baseDomain,
    });
    return {
      id,
      domain,
      label: brand.label,
      href,
      emoji: brand.emoji,
      color: brand.color,
      current:
        options?.currentId === id || domain.toLowerCase() === activeHost,
    };
  });
}

/** `hub:plow` → `hub-plow`, the file name of its generated PNGs. */
const brandSlug = (id: string) => id.replace(/[^a-z0-9]+/gi, "-");

const SVG_HEADERS = {
  "Content-Type": "image/svg+xml; charset=utf-8",
  "Cache-Control": "public, max-age=86400",
};

/**
 * Answers the icon paths browsers ask for on their own with the rendered PNG
 * tiles when the site has them: `/favicon.ico` and `/favicon.png` at 64px, Apple's
 * `/apple-touch-icon*.png` at 180px. PNGs keep the emoji optically centred and
 * the same on every OS; the SVG tile is the fallback and `/favicon.svg`.
 * Null for anything else.
 */
export async function serveBrandIcon(
  pathname: string,
  brandId: string,
  fetchAsset: (path: string) => Promise<Response>,
): Promise<Response | null> {
  const brand = brandFor(brandId);
  if (!brand) return null;
  const size =
    pathname === "/favicon.ico" || pathname === "/favicon.png"
      ? 64
      : /^\/apple-touch-icon(-\d+x\d+)?(-precomposed)?\.png$/.test(pathname)
        ? 180
        : null;
  if (pathname === "/favicon.svg")
    return new Response(brandTileSvg(brand), { headers: SVG_HEADERS });
  if (!size) return null;
  const res = await fetchAsset(`/brand/${brandSlug(brandId)}-${size}.png`);
  return res.ok
    ? res
    : new Response(brandTileSvg(brand), { headers: SVG_HEADERS });
}
