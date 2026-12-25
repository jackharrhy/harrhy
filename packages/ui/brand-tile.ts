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
  readonly emoji: string;
  readonly color: string;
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

  return {
    brandOrigin,
    brandHref,
    brandDomain,
    currentDomainLabel,
    buildDomainSwitcherItems,
  };
}

/**
 * A brand as an SVG app tile: a diagonal gradient of the brand colour with a
 * top sheen, a light inner border and a dark outer edge, and the emoji with a
 * soft shadow. Favicon fallback for sites without rendered PNG tiles.
 */
export function brandTileSvg(brand: { emoji: string; color: string }): string {
  const c = brand.color;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(c, 0.16)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, -0.14)}"/></linearGradient><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".14"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></linearGradient><filter id="d" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-opacity=".18"/></filter></defs><rect width="100" height="100" rx="22" fill="url(#g)"/><rect width="100" height="100" rx="22" fill="url(#s)"/><rect x="3.5" y="3.5" width="93" height="93" rx="19" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="2.5"/><rect x="1" y="1" width="98" height="98" rx="21" fill="none" stroke="#000" stroke-opacity=".12" stroke-width="2"/><text x="50" y="54" dy=".33em" text-anchor="middle" font-size="64" filter="url(#d)">${brand.emoji}</text></svg>`;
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
