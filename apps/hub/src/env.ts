import {
  AtprotoPdsClient,
  BLOG_ENTRY_COLLECTION,
  SESSION_COOKIE_RE,
  SITE_PAGE_COLLECTION,
  SITE_SPACE_TYPE,
  buildBlogEntryRecord,
  buildSitePageSpaceRecord,
  createAtprotoOAuthClient,
  createJsonKvSessionStore,
  createJsonKvStateStore,
  createOAuthSiteAtprotoSync,
  type AsyncKvAdapter,
  type AtprotoJsonObject,
  type DidString,
  type OAuthClient,
  type PdsSession,
  type SiteAtprotoSync,
} from "@harrhy/atproto";
import {
  createCrossOriginGuard,
  resolvePublicRequestUrl,
} from "@harrhy/orbit/http";
import type { SiteId } from "@harrhy/teacms";
import { createRemoteR2Bucket } from "@harrhy/orbit/remote-r2";
import { BASE_DOMAIN, SITE_BRANDS, type SiteBrandId } from "@harrhy/spec/brand";
import { extractFourmUserSubdomain } from "./fourm/subdomain.ts";
import { getAuthStoreStub, type HubOrbBindings } from "./orb-bindings.gen.ts";
import {
  REMOTE_BACKED_BUCKETS,
  REMOTE_DEFAULT_S3_ENDPOINT,
  type HubBucketBindings,
  type RemoteBackedBucketBinding,
} from "./buckets.gen.ts";

export interface HubEnv extends HubOrbBindings, HubBucketBindings {
  ASSETS: Fetcher;
  NODE_ENV?: string;
  BASE_URL?: string;
  ORBIT_PDS_URL?: string;
  ORBIT_PDS_ADMIN_PASSWORD?: string;
  ORBIT_HANDLE_DOMAIN?: string;
  ORBIT_SESSION_SECRET?: string;
  ORBIT_DEV_LOCAL_PDS?: string;
  ORBIT_HUB_OWNER_DID?: string;
  ATPROTO_HANDLE_RESOLVER?: string;
  ATPROTO_MANAGING_APP_DID?: string;
  ATPROTO_SPACE_HOST_DID?: string;
  JACKHARRHY_LASTFM_API_KEY?: string;
  TELEMETRY_OTLP_URL?: string;
  TELEMETRY_TOKEN?: string;
  /** Nightmail API key (Send + manage contacts); without it plow mail goes to an in-memory outbox. */
  NIGHTMAIL_API_KEY?: string;
  /** Nightmail list that confirmed Where the Plow subscribers join. */
  NIGHTMAIL_PLOW_LIST_ID?: string;
  PLOW_NIGHTMAIL_LIST_ID?: string;
  /** Verified sender for plow mail (defaults to plow@harrhy.xyz). */
  PLOW_MAIL_FROM?: string;
  /** 511 NL developer API key: cameras in one call, plus winter road conditions and events. */
  NL511_API_KEY?: string;
  /** Default remote S3 endpoint over Tailscale (e.g. VersityGW on `newport` terrabud or `stash`). */
  REMOTE_S3_URL?: string;
  /** Remote S3 access key ID for `remote`-tier R2 buckets (e.g. `ARTBIN_BUCKET`). */
  REMOTE_S3_ACCESS_KEY?: string;
  /** Remote S3 secret access key for `remote`-tier R2 buckets. */
  REMOTE_S3_SECRET_KEY?: string;
}

/**
 * Wrap any Lean-declared `remote`-tier R2 bucket bindings (currently `ARTBIN_BUCKET`)
 * with `createRemoteR2Bucket` when `REMOTE_S3_ACCESS_KEY` + `REMOTE_S3_SECRET_KEY` are configured.
 * Supports optional per-bucket endpoint overrides via `REMOTE_S3_URL_<BINDING>` so different
 * buckets can target different backends (e.g. `newport` terrabud vs `stash`).
 * Leaves all `vps`-tier buckets on local `workerd` R2 for low-latency realtime access,
 * and falls back to local `workerd` R2 in dev/test when remote credentials are unset.
 */
export function resolveHubEnv(
  env: HubEnv,
  waitUntil?: (promise: Promise<unknown>) => void,
): HubEnv {
  const accessKeyId = env.REMOTE_S3_ACCESS_KEY?.trim();
  const secretAccessKey = env.REMOTE_S3_SECRET_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return env;

  const defaultEndpoint =
    env.REMOTE_S3_URL?.trim() || REMOTE_DEFAULT_S3_ENDPOINT;
  const rawVars = env as unknown as Record<string, string | undefined>;
  const cache =
    typeof caches !== "undefined"
      ? (caches as unknown as { default?: Cache }).default
      : undefined;

  const overrides: Partial<Record<RemoteBackedBucketBinding, R2Bucket>> = {};
  for (const [binding, bucketName] of Object.entries(REMOTE_BACKED_BUCKETS) as [
    RemoteBackedBucketBinding,
    string,
  ][]) {
    const endpoint =
      rawVars[`REMOTE_S3_URL_${binding}`]?.trim() || defaultEndpoint;
    overrides[binding] = createRemoteR2Bucket({
      endpoint,
      bucket: bucketName,
      accessKeyId,
      secretAccessKey,
      cache,
      waitUntil,
    }) as unknown as R2Bucket;
  }

  return { ...env, ...overrides };
}

/**
 * Cold archive bucket for `PLOW_BUCKET` (`harrhy-plow`) on Newport VersityGW.
 * Warm writes land on local VPS `PLOW_BUCKET`, then `CameraOrb` tiers frames
 * older than 24h here and deletes the local copy; reads fall back here with
 * edge caching. Returns `null` when remote S3 credentials are not configured.
 */
export function createPlowColdBucket(
  env: HubEnv,
  waitUntil?: (promise: Promise<unknown>) => void,
): R2Bucket | null {
  const accessKeyId = env.REMOTE_S3_ACCESS_KEY?.trim();
  const secretAccessKey = env.REMOTE_S3_SECRET_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return null;

  const rawVars = env as unknown as Record<string, string | undefined>;
  const endpoint =
    rawVars.REMOTE_S3_URL_PLOW_BUCKET?.trim() ||
    env.REMOTE_S3_URL?.trim() ||
    REMOTE_DEFAULT_S3_ENDPOINT;
  const cache =
    typeof caches !== "undefined"
      ? (caches as unknown as { default?: Cache }).default
      : undefined;

  return createRemoteR2Bucket({
    endpoint,
    bucket: "harrhy-plow",
    accessKeyId,
    secretAccessKey,
    cache,
    waitUntil,
  }) as unknown as R2Bucket;
}

export type HostTarget =
  | { app: "api" }
  | { app: "artbin" }
  | { app: "auth" }
  | { app: "cms" }
  | { app: "fourm" }
  | { app: "garden" }
  | { app: "harbour" }
  | { app: "lists" }
  | { app: "plow" }
  | { app: "ui" }
  | { app: "site"; siteId: SiteId };

export function getLocalDomain(env: HubEnv): string {
  return env.ORBIT_HANDLE_DOMAIN ?? "harrhy.xyz";
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1";
}

function isProductionEnv(env: Pick<HubEnv, "NODE_ENV" | "BASE_URL">): boolean {
  if (env.NODE_ENV?.trim().toLowerCase() === "production") return true;
  const baseUrl = env.BASE_URL?.trim();
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (!isLocalHostname(parsed.hostname)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

export function isDevLocalPds(
  env: Pick<HubEnv, "NODE_ENV" | "BASE_URL" | "ORBIT_DEV_LOCAL_PDS">,
): boolean {
  if (isProductionEnv(env)) return false;
  return env.ORBIT_DEV_LOCAL_PDS === "1";
}

export function getSessionSecret(env: HubEnv): string {
  const secret = env.ORBIT_SESSION_SECRET?.trim();
  if (secret) return secret;
  if (isDevLocalPds(env)) {
    return "orbit-dev-secret-do-not-use-in-prod";
  }
  throw new Error("ORBIT_SESSION_SECRET is required outside local dev mode");
}

function devDidForShortName(name: string, localDomain: string): string {
  const handle = `${name}.${localDomain}`.toLowerCase();
  const slug = handle.replace(/[^a-z0-9]+/g, "").slice(0, 20);
  return `did:plc:orbitdev${slug}`;
}

export function getOperatorDid(env: HubEnv): string | null {
  if (env.ORBIT_HUB_OWNER_DID?.trim()) {
    return env.ORBIT_HUB_OWNER_DID.trim();
  }
  if (isDevLocalPds(env)) {
    return devDidForShortName("jack", getLocalDomain(env));
  }
  return null;
}

export function getConfiguredSiteOwner(
  env: HubEnv,
  siteId: string,
): { did: string; handle: string } | null {
  const domain = getLocalDomain(env);
  if (siteId === "jack") {
    const did = getOperatorDid(env);
    return did ? { did, handle: `jack.${domain}` } : null;
  }
  if (isDevLocalPds(env)) {
    return {
      did: devDidForShortName(siteId, domain),
      handle: `${siteId}.${domain}`,
    };
  }
  return null;
}

export function getSiteMediaBucket(env: HubEnv, siteId: SiteId): R2Bucket {
  if (siteId === "andrew") return env.ANDREW_MEDIA_BUCKET;
  if (siteId === "luke") return env.LUKE_MEDIA_BUCKET;
  return env.MEDIA_BUCKET;
}

export function siteMediaKey(siteId: SiteId, assetPath: string): string {
  const clean = assetPath.replace(/^\/+/, "");
  // MEDIA_BUCKET holds Jack's assets, shared-bucket sites, and `_runtime/8mb/*`,
  // so shared-bucket sites stay namespaced while dedicated buckets store clean keys.
  return siteId === "jack" || siteId === "steve" || siteId === "rotund"
    ? `${siteId}/${clean}`
    : clean;
}

export { resolvePublicRequestUrl };

export const hubCrossOriginGuard = createCrossOriginGuard({
  cookiePattern: SESSION_COOKIE_RE,
  insecureBypassPatterns: [
    "/_telemetry/vitals",
    "/_telemetry/error",
    "/_telemetry/perf",
    "/api/contact",
    "/api/guestbook",
    "/api/subscribe",
    "/confirm",
    "/unsubscribe",
    "/oauth/callback",
    "/_auth/callback",
  ],
});

export const checkCsrfOrigin = hubCrossOriginGuard.check;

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
  { brandId: "app:cms", target: { app: "cms" }, subdomainAliases: ["cms"] },
  {
    brandId: "hub:siliconharbour",
    target: { app: "harbour" },
    subdomainAliases: ["harbour"],
  },
  { brandId: "hub:andrew", target: { app: "site", siteId: "andrew" } },
  { brandId: "hub:plow", target: { app: "plow" } },
  { brandId: "hub:lists", target: { app: "lists" } },
  {
    brandId: "hub:fourm",
    target: { app: "fourm" },
    subdomainAliases: ["4orm-next"],
  },
  { brandId: "hub:artbin", target: { app: "artbin" } },
  { brandId: "hub:luke", target: { app: "site", siteId: "luke" } },
  { brandId: "hub:steve", target: { app: "site", siteId: "steve" } },
  { brandId: "hub:rotund", target: { app: "site", siteId: "rotund" } },
];

export function resolveHostTarget(url: URL): HostTarget {
  const host = url.hostname.toLowerCase();
  if (extractFourmUserSubdomain(host)) return { app: "fourm" };
  const isLocal = host === "localhost" || host.endsWith(".localhost");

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
  if (host === local || host.endsWith(`.${local}`)) {
    return true;
  }
  for (const brand of Object.values(SITE_BRANDS)) {
    if (!brand.customDomain) continue;
    const domain = brand.customDomain.toLowerCase();
    if (host === domain || host === `www.${domain}`) return true;
  }
  return false;
}

export const API_ORIGIN = `https://${SITE_BRANDS["app:api"].subdomain}.${BASE_DOMAIN}`;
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

export function createAuthStoreKv(env: HubEnv): AsyncKvAdapter {
  const store = getAuthStoreStub(env);
  return {
    get: (key) => store.kvGet(key),
    put: (key, value) => store.kvPut(key, value),
    del: (key) => store.kvDel(key),
  };
}

export function createHubOAuthClient(env: HubEnv, origin: string): OAuthClient {
  const kv = createAuthStoreKv(env);
  const handleResolver =
    env.ATPROTO_HANDLE_RESOLVER ?? env.ORBIT_PDS_URL ?? "https://bsky.social";
  const allowHttp =
    origin.startsWith("http://127.0.0.1") ||
    origin.startsWith("http://localhost") ||
    new URL(origin).hostname.endsWith(".localhost");
  return createAtprotoOAuthClient({
    origin,
    handleResolver,
    stateStore: createJsonKvStateStore(kv),
    sessionStore: createJsonKvSessionStore(kv),
    allowHttp,
  });
}

/**
 * Builds the `SiteAtprotoSync` adapter for a signed-in session:
 * - In dev mode (`ORBIT_DEV_LOCAL_PDS=1`), writes both public records and
 *   private ATProto Space records via `AuthStoreOrbObject` native DO RPC.
 * - For OAuth sessions, uses official `@atproto/lex-client` + `@atproto/lex-space`.
 * - For legacy password sessions against a real PDS, syncs public records via `AtprotoPdsClient`.
 */
export async function resolveSiteAtprotoSync(
  env: HubEnv,
  session: PdsSession,
  authOrigin: string,
): Promise<SiteAtprotoSync | null> {
  if (isDevLocalPds(env)) {
    const store = getAuthStoreStub(env);
    return {
      async putPublicPage(input) {
        const collection = input.collection ?? BLOG_ENTRY_COLLECTION;
        const record = buildBlogEntryRecord({
          collection,
          title: input.title,
          content: input.content,
          subtitle: input.subtitle,
          path: input.path,
          ogImage: input.ogImage,
          customLayout: input.customLayout,
          createdAt: input.createdAt,
        });
        return store.devPdsPutRecord({
          did: session.did,
          handle: session.handle,
          collection,
          record,
          rkey: input.rkey,
        });
      },

      async putPrivateSpacePage(input) {
        const record = buildSitePageSpaceRecord({
          path: input.path,
          title: input.title,
          content: input.content,
          subtitle: input.subtitle,
          ogImage: input.ogImage,
          customLayout: input.customLayout,
          visibility: "private",
          theme: input.theme,
          createdAt: input.createdAt,
        }) as unknown as AtprotoJsonObject;
        return store.devPdsSpacePutRecord({
          authority: session.did,
          spaceType: SITE_SPACE_TYPE,
          skey: input.siteId,
          author: session.did,
          collection: SITE_PAGE_COLLECTION,
          rkey: input.rkey,
          record,
        });
      },

      async deletePrivateSpacePage(siteId, rkey) {
        await store.devPdsSpaceDeleteRecord({
          authority: session.did,
          spaceType: SITE_SPACE_TYPE,
          skey: siteId,
          collection: SITE_PAGE_COLLECTION,
          rkey,
        });
      },
    };
  }

  if (session.authMode === "oauth") {
    const oauth = createHubOAuthClient(env, authOrigin);
    const oauthSession = await oauth.restore(session.did);
    return createOAuthSiteAtprotoSync({
      agent: oauthSession,
      authorityDid: session.did as DidString,
      managingApp: env.ATPROTO_MANAGING_APP_DID,
    });
  }

  if (env.ORBIT_PDS_URL) {
    const tokenKey = `pds-session-tokens:${session.did}`;
    const authKv = env.AUTH_STORE ? createAuthStoreKv(env) : null;
    let accessJwt = session.accessJwt;
    let refreshJwt = session.refreshJwt;
    if (authKv) {
      try {
        const storedRaw = await authKv.get(tokenKey);
        if (storedRaw) {
          const stored = JSON.parse(storedRaw) as {
            accessJwt?: string;
            refreshJwt?: string;
          };
          if (stored.accessJwt) accessJwt = stored.accessJwt;
          if (stored.refreshJwt) refreshJwt = stored.refreshJwt;
        }
      } catch {
        // Fall back to tokens in the session cookie.
      }
    }
    if (!accessJwt && !refreshJwt) {
      return null;
    }
    const client = new AtprotoPdsClient({
      pdsUrl: session.pdsUrl || env.ORBIT_PDS_URL,
      accessJwt,
      refreshJwt,
      onSessionRefresh: authKv
        ? async (tokens) => {
            await authKv.put(
              tokenKey,
              JSON.stringify({
                accessJwt: tokens.accessJwt,
                refreshJwt: tokens.refreshJwt,
                updatedAt: Date.now(),
              }),
            );
          }
        : undefined,
    });
    return {
      async putPublicPage(input) {
        const collection = input.collection ?? BLOG_ENTRY_COLLECTION;
        const record = buildBlogEntryRecord({
          collection,
          title: input.title,
          content: input.content,
          subtitle: input.subtitle,
          path: input.path,
          ogImage: input.ogImage,
          customLayout: input.customLayout,
          createdAt: input.createdAt,
        });
        return client.putRecord(session.did, collection, record, input.rkey);
      },
      async putPrivateSpacePage() {
        throw new Error(
          "Private ATProto Space sync requires OAuth sign-in (app passwords cannot access ATProto Spaces)",
        );
      },
    };
  }

  return null;
}

export {
  getArtbinOrbStub,
  getFireOrbStub,
  getFourmOrbStub,
  getHarbourOrbStub,
  getListsOrbStub,
  getCameraStub,
  getClosuresStub,
  getPlowOrbStub,
  getPowerStub,
  getPlowSourceStub,
  getStreetsStub,
  getTransitStub,
  getWeatherStub,
} from "./orb-bindings.gen.ts";
