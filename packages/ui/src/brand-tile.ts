export interface SiteBrandSpec {
  readonly label: string;
  readonly emoji: string;
  readonly color: string;
  readonly subdomain?: string;
  readonly customDomain?: string;
  readonly managePath?: string;
}

export interface BrandDomainSwitcherItem {
  readonly id: string;
  readonly domain: string;
  readonly label: string;
  readonly href: string;
  readonly iconUrl: string;
  readonly current: boolean;
}

/**
 * Shared typed origin/href/domain-switcher helpers backed by a Lean-generated
 * `SITE_BRANDS` map (`formal/HarrhyFormal/Data/Brand.lean`).
 */
export function createBrandUrlHelpers<Id extends string>(
  siteBrands: Readonly<Record<Id, SiteBrandSpec>>,
  switcherOrder: readonly Id[],
) {
  function brandOrigin(
    id: Id,
    requestUrl: URL,
    baseDomain = "harrhy.xyz",
  ): string {
    const brand = siteBrands[id];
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

  function brandHref(
    id: Id,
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
      (options?.manage ? (siteBrands[id].managePath ?? "") : "");
    return path
      ? `${origin}${path.startsWith("/") ? path : `/${path}`}`
      : origin;
  }

  function brandDomain(
    id: Id,
    requestUrl: URL,
    baseDomain = "harrhy.xyz",
  ): string {
    return new URL(brandOrigin(id, requestUrl, baseDomain)).hostname;
  }

  function currentDomainLabel(
    requestUrl: URL,
    fallbackId?: Id,
    baseDomain = "harrhy.xyz",
  ): string {
    const host = requestUrl.hostname.trim().toLowerCase();
    if (host) return host;
    return fallbackId
      ? brandDomain(fallbackId, requestUrl, baseDomain)
      : baseDomain;
  }

  function buildDomainSwitcherItems(
    requestUrl: URL,
    options?: {
      currentId?: Id;
      ids?: readonly Id[];
      baseDomain?: string;
    },
  ): BrandDomainSwitcherItem[] {
    const ids = options?.ids ?? switcherOrder;
    const activeHost = requestUrl.hostname.trim().toLowerCase();
    return ids.map((id) => {
      const brand = siteBrands[id];
      const origin = brandOrigin(id, requestUrl, options?.baseDomain);
      const domain = new URL(origin).hostname;
      const href = brandHref(id, requestUrl, {
        manage: true,
        baseDomain: options?.baseDomain,
      });
      return {
        id,
        domain,
        label: brand.label,
        href,
        iconUrl: `${origin}/favicon.png`,
        current:
          options?.currentId === id || domain.toLowerCase() === activeHost,
      };
    });
  }

  return {
    brandOrigin,
    brandHref,
    brandDomain,
    currentDomainLabel,
    buildDomainSwitcherItems,
  };
}

/**
 * A brand as an SVG app tile: a clean diagonal gradient of the brand colour
 * with a subtle top sheen and centered emoji. Uses transparent rounded squircle
 * corners by default (`rx=22`), or full-bleed square (`rx=0`) when `fullBleed`
 * is set (for iOS `apple-touch-icon` which applies its own squircle mask).
 */
export function brandTileSvg(
  brand: { emoji: string; color: string },
  options?: { fullBleed?: boolean },
): string {
  const c = brand.color;
  const rx = options?.fullBleed ? 0 : 22;
  const rxAttr = rx > 0 ? ` rx="${rx}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(c, 0.14)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, -0.14)}"/></linearGradient><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient><filter id="d" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-opacity=".18"/></filter></defs><rect width="100" height="100"${rxAttr} fill="url(#g)"/><rect width="100" height="100"${rxAttr} fill="url(#s)"/><text x="50" y="54" dy=".33em" text-anchor="middle" font-size="60" filter="url(#d)">${brand.emoji}</text></svg>`;
}

/** Mix `#rrggbb` toward white (t > 0) or black (t < 0). */
function shade(hex: string, t: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const target = t > 0 ? 255 : 0;
  const k = Math.abs(t);
  return `#${[16, 8, 0]
    .map((s) => Math.round(((n >> s) & 255) + (target - ((n >> s) & 255)) * k))
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}
