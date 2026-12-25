import { brandTileSvg } from "@harrhy/ui/brand-tile";
import { BRANDS, type Brand } from "./brand.gen.ts";

/**
 * Favicons and home-screen icons for every hub site, from the Lean brand list
 * (`formal/HarrhyFormal/Data/Brand.lean`, edited in `pnpm brand`). Brand ids
 * match telemetry node ids: `hub:<site.id>`, or `app:<id>` for apps without one.
 */

export function brandIdFor(appId: string, siteId?: string): string {
  return siteId ? `hub:${siteId}` : `app:${appId}`;
}

function brandFor(id: string): Brand | null {
  return BRANDS[id] ?? null;
}

/** `hub:plow` → `hub-plow`, the file name of its generated PNGs. */
export const brandSlug = (id: string) => id.replace(/[^a-z0-9]+/gi, "-");

const SVG_HEADERS = {
  "Content-Type": "image/svg+xml; charset=utf-8",
  "Cache-Control": "public, max-age=86400",
};

/**
 * Answers the icon paths browsers ask for on their own with the studio-rendered
 * PNG tiles: `/favicon.ico` and `/favicon.png` at 64px, Apple's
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
