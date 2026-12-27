import { brandTileSvg, createBrandUrlHelpers } from "@harrhy/ui/brand-tile";
import {
  BASE_DOMAIN,
  BRANDS,
  SITE_BRAND_IDS,
  SITE_BRANDS,
  type Brand,
  type SiteBrandId,
} from "@harrhy/spec/brand";

export { type Brand, type SiteBrandId };

/**
 * Favicons, home-screen icons, and typed cross-app URLs for every hub site,
 * derived from `@harrhy/spec/brand`.
 * Brand ids match telemetry/infra node ids: `hub:<site.id>`, `app:<id>`, or `infra`.
 */

export function brandIdFor(appId: string, siteId?: string): string {
  return siteId ? `hub:${siteId}` : `app:${appId}`;
}

export const API_ORIGIN = `https://${SITE_BRANDS["app:api"].subdomain}.${BASE_DOMAIN}`;

export function siteBrand(id: SiteBrandId): Brand {
  return SITE_BRANDS[id];
}

function brandFor(id: string): Brand | null {
  return BRANDS[id] ?? null;
}

export const {
  brandOrigin,
  brandHref,
  brandDomain,
  currentDomainLabel,
  buildDomainSwitcherItems,
} = createBrandUrlHelpers(SITE_BRANDS, SITE_BRAND_IDS);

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
