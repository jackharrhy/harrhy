import { BASE_DOMAIN, SITE_BRANDS, type SiteBrandId } from "@harrhy/spec/brand";
import type { SiteId } from "@harrhy/teacms";
import {
  getLocalDomain,
  isDevLocalPds,
  isLocalHostname,
  type HubEnv,
} from "./env.ts";
import { extractFourmUserSubdomain } from "./fourm/subdomain.ts";

export type HostTarget =
  | { app: "api" }
  | { app: "artbin" }
  | { app: "auth" }
  | { app: "cms" }
  | { app: "computer" }
  | { app: "world" }
  | { app: "fourm" }
  | { app: "garden" }
  | { app: "harbour" }
  | { app: "lists" }
  | { app: "map" }
  | { app: "plow" }
  | { app: "ref" }
  | { app: "sluggers" }
  | { app: "ui" }
  | { app: "site"; siteId: SiteId };

function getBaseDomainForRequest(url: URL, env: HubEnv): string {
  const host = url.hostname.toLowerCase();
  if (host === "harrhy.localhost" || host.endsWith(".harrhy.localhost")) {
    return "harrhy.localhost";
  }
  if (host === "localhost" || host.endsWith(".localhost")) {
    return "localhost";
  }
  return getLocalDomain(env);
}

/**
 * Always returns `undefined` so session cookies are host-only (`__Host-harrhy_session`
 * on HTTPS) and never shared with sibling subdomains such as `*.4orm.harrhy.xyz`.
 * Cross-origin sign-in uses the `/bounce` -> `/_auth/callback` flow.
 */
export function getCookieDomain(_url: URL, _env: HubEnv): string | undefined {
  return undefined;
}

export function buildSubdomainOrigin(
  url: URL,
  env: HubEnv,
  sub: string,
): string {
  const base = getBaseDomainForRequest(url, env);
  const port = url.port ? `:${url.port}` : "";
  return `${url.protocol}//${sub}.${base}${port}`;
}

const BRAND_HOST_TARGETS: ReadonlyArray<{
  readonly brandId: SiteBrandId;
  readonly target: HostTarget;
  readonly subdomainAliases?: readonly string[];
}> = [
  { brandId: "app:auth", target: { app: "auth" } },
  { brandId: "app:api", target: { app: "api" } },
  { brandId: "app:ui", target: { app: "ui" } },
  { brandId: "app:cms", target: { app: "cms" } },
  { brandId: "hub:siliconharbour", target: { app: "harbour" } },
  { brandId: "hub:andrew", target: { app: "site", siteId: "andrew" } },
  { brandId: "hub:plow", target: { app: "plow" } },
  { brandId: "hub:map", target: { app: "map" } },
  { brandId: "hub:ref", target: { app: "ref" } },
  { brandId: "hub:lists", target: { app: "lists" } },
  { brandId: "hub:fourm", target: { app: "fourm" } },
  { brandId: "hub:artbin", target: { app: "artbin" } },
  { brandId: "hub:luke", target: { app: "site", siteId: "luke" } },
  { brandId: "hub:steve", target: { app: "site", siteId: "steve" } },
  { brandId: "hub:rotund", target: { app: "site", siteId: "rotund" } },
  { brandId: "hub:camera", target: { app: "site", siteId: "camera" } },
];

export function resolveHostTarget(url: URL): HostTarget {
  const host = url.hostname.toLowerCase();
  // Local preview only. Public origins are registered at launch review.
  if (host === "world.localhost" || host === "world.harrhy.localhost")
    return { app: "world" };
  if (host === "computer.localhost" || host === "computer.harrhy.localhost")
    return { app: "computer" };
  if (extractFourmUserSubdomain(host)) return { app: "fourm" };
  const isLocal = host === "localhost" || host.endsWith(".localhost");
  if (
    host === `sluggers.${BASE_DOMAIN}` ||
    (isLocal &&
      (host === "sluggers.localhost" || host === "sluggers.harrhy.localhost"))
  ) {
    return { app: "sluggers" };
  }

  for (const rule of BRAND_HOST_TARGETS) {
    const brand = SITE_BRANDS[rule.brandId];
    if (brand.customDomain) {
      const custom = brand.customDomain.toLowerCase();
      if (host === custom || host === `www.${custom}`) return rule.target;
    }
    const sub = brand.subdomain?.toLowerCase();
    if (sub) {
      if (isLocal && host === `${sub}.localhost`) return rule.target;
      if (!brand.customDomain && (host === sub || host.startsWith(`${sub}.`))) {
        return rule.target;
      }
    }
    for (const alias of rule.subdomainAliases ?? []) {
      if (host === alias || host.startsWith(`${alias}.`)) return rule.target;
    }
  }
  return { app: "garden" };
}

export function isAllowedBounceOrigin(
  env: HubEnv,
  candidateOrigin: string,
  requestUrl: URL,
): boolean {
  let target: URL;
  try {
    target = new URL(candidateOrigin);
  } catch {
    return false;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return false;
  }
  if (!isDevLocalPds(env) && target.protocol !== "https:") {
    return false;
  }
  const host = target.hostname.toLowerCase();
  const local = getLocalDomain(env).toLowerCase();
  if (
    host.endsWith(`.4orm.${local}`) ||
    host.endsWith(".4orm.localhost") ||
    host.endsWith(".4orm.harrhy.localhost")
  ) {
    return false;
  }
  if (target.origin === requestUrl.origin) return true;
  if (isDevLocalPds(env) && isLocalHostname(host)) {
    return true;
  }
  if (host === local) {
    return true;
  }
  for (const brand of Object.values(SITE_BRANDS)) {
    if (
      brand.subdomain &&
      host === `${brand.subdomain.toLowerCase()}.${local}`
    ) {
      return true;
    }
    if (!brand.customDomain) continue;
    const domain = brand.customDomain.toLowerCase();
    if (host === domain || host === `www.${domain}`) return true;
  }
  return false;
}

export const PLOW_ORIGIN = `https://${SITE_BRANDS["hub:plow"].subdomain}.${BASE_DOMAIN}`;
const PLOW_LEGACY_HOSTS = new Set(["plow.jackharrhy.dev"]);

/** Where the Plow moved to plow.harrhy.xyz; the old host keeps working via 308. */
export function plowLegacyRedirect(url: URL): Response | null {
  if (!PLOW_LEGACY_HOSTS.has(url.hostname.toLowerCase())) return null;
  return Response.redirect(
    new URL(`${url.pathname}${url.search}`, PLOW_ORIGIN).toString(),
    308,
  );
}
