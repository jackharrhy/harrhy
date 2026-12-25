import {
  AtprotoPdsClient,
  BLOG_ENTRY_COLLECTION,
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
import type { SiteId } from "@harrhy/teacms";
import type { AuthStoreOrbObject } from "./orbs/auth-store-orb.ts";
import type { FourmOrbObject } from "./orbs/fourm/index.ts";
import type { HarbourOrbObject } from "./orbs/harbour/index.ts";
import type { FireOrbObject } from "./orbs/fire/index.ts";
import type { ListsOrbObject } from "./orbs/lists/index.ts";
import type { PluginOrbObject } from "./orbs/plugin-orb.ts";
import type {
  PlowCameraOrbObject,
  PlowClosuresOrbObject,
  PlowOrbObject,
  PlowPowerOrbObject,
  PlowSourceOrbObject,
  PlowStreetsOrbObject,
  PlowTransitOrbObject,
  PlowWeatherOrbObject,
} from "./orbs/plow/index.ts";
import type { SiteOrbObject } from "./orbs/site-orb.ts";
import { getSiteKit, KNOWN_SITE_IDS } from "./shared/sites.ts";

export interface HubEnv {
  SITE_ORBS: DurableObjectNamespace<SiteOrbObject>;
  PLUGIN_ORBS: DurableObjectNamespace<PluginOrbObject>;
  AUTH_STORE: DurableObjectNamespace<AuthStoreOrbObject>;
  HARBOUR_ORBS: DurableObjectNamespace<HarbourOrbObject>;
  PLOW_ORBS: DurableObjectNamespace<PlowOrbObject>;
  PLOW_SOURCE_ORBS: DurableObjectNamespace<PlowSourceOrbObject>;
  PLOW_CAMERA_ORBS: DurableObjectNamespace<PlowCameraOrbObject>;
  PLOW_WEATHER_ORBS: DurableObjectNamespace<PlowWeatherOrbObject>;
  PLOW_STREETS_ORBS: DurableObjectNamespace<PlowStreetsOrbObject>;
  PLOW_POWER_ORBS: DurableObjectNamespace<PlowPowerOrbObject>;
  PLOW_CLOSURES_ORBS: DurableObjectNamespace<PlowClosuresOrbObject>;
  PLOW_TRANSIT_ORBS: DurableObjectNamespace<PlowTransitOrbObject>;
  FOURM_ORBS: DurableObjectNamespace<FourmOrbObject>;
  LISTS_ORBS: DurableObjectNamespace<ListsOrbObject>;
  FIRE_ORBS: DurableObjectNamespace<FireOrbObject>;
  MEDIA_BUCKET: R2Bucket;
  ANDREW_MEDIA_BUCKET: R2Bucket;
  LUKE_MEDIA_BUCKET: R2Bucket;
  /** Daily gzipped NDJSON plow position archives. */
  PLOW_BUCKET?: R2Bucket;
  /** 4orm community member media uploads. */
  FOURM_BUCKET?: R2Bucket;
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
}

export type HostTarget =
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
  // MEDIA_BUCKET holds Jack's assets plus shared `_runtime/8mb/*`, so Jack's
  // objects remain namespaced under `jack/` while dedicated buckets store clean keys.
  return siteId === "jack" ? `jack/${clean}` : clean;
}

export function resolvePublicRequestUrl(request: Request): URL {
  const url = new URL(request.url);
  const forwardedProto = request.headers
    .get("X-Forwarded-Proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") {
    url.protocol = "https:";
    if (url.port === "80" || url.port === "443") url.port = "";
  }
  return url;
}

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
 * Shared cookie domain for `*.harrhy.xyz` (prod).
 * Returns `undefined` for `*.localhost` and custom domains (e.g. `jackharrhy.com`)
 * so their cookie is scoped strictly to that host and handed off via `/bounce`.
 */
export function getCookieDomain(url: URL, env: HubEnv): string | undefined {
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) {
    return undefined;
  }
  const local = getLocalDomain(env).toLowerCase();
  if (host === local || host.endsWith(`.${local}`)) {
    return local;
  }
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

export function resolveHostTarget(url: URL): HostTarget {
  const host = url.hostname.toLowerCase();
  if (host.startsWith("auth.")) return { app: "auth" };
  if (host.startsWith("ui.")) return { app: "ui" };
  if (host.startsWith("cms.") || host.startsWith("teacms.")) {
    return { app: "cms" };
  }
  if (
    host === "siliconharbour.dev" ||
    host === "www.siliconharbour.dev" ||
    host === "siliconharbour.localhost" ||
    host.startsWith("harbour.")
  ) {
    return { app: "harbour" };
  }
  if (
    host.startsWith("andrew.") ||
    host === "andrewgossecomposer.com" ||
    host === "www.andrewgossecomposer.com"
  ) {
    return { app: "site", siteId: "andrew" };
  }
  if (host === "plow.localhost" || host.startsWith("plow.")) {
    return { app: "plow" };
  }
  if (host === "lists.localhost" || host.startsWith("lists.")) {
    return { app: "lists" };
  }
  if (
    host === "4orm.localhost" ||
    host.startsWith("4orm.") ||
    host.startsWith("4orm-next.")
  ) {
    return { app: "fourm" };
  }
  if (host.startsWith("luke.") || host === "luke.jackharrhy.dev") {
    return { app: "site", siteId: "luke" };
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
  if (target.origin === requestUrl.origin) return true;
  const host = target.hostname.toLowerCase();
  if (isDevLocalPds(env) && isLocalHostname(host)) {
    return true;
  }
  const local = getLocalDomain(env).toLowerCase();
  if (host === local || host.endsWith(`.${local}`)) {
    return true;
  }
  for (const id of KNOWN_SITE_IDS) {
    const domain = getSiteKit(id).domain.toLowerCase();
    if (host === domain || host === `www.${domain}`) return true;
  }
  if (host === "siliconharbour.dev" || host === "www.siliconharbour.dev") {
    return true;
  }
  return false;
}

export const PLOW_ORIGIN = "https://plow.harrhy.xyz";
const PLOW_LEGACY_HOSTS = new Set(["plow.jackharrhy.dev"]);

/** Where the Plow moved to plow.harrhy.xyz; the old host keeps working via 308. */
export function plowLegacyRedirect(url: URL): Response | null {
  if (!PLOW_LEGACY_HOSTS.has(url.hostname.toLowerCase())) return null;
  return Response.redirect(
    new URL(`${url.pathname}${url.search}`, PLOW_ORIGIN).toString(),
    308,
  );
}

export function getHarbourOrbStub(
  env: HubEnv,
): DurableObjectStub<HarbourOrbObject> {
  return env.HARBOUR_ORBS.getByName("singleton");
}

export function getPlowOrbStub(env: HubEnv): DurableObjectStub<PlowOrbObject> {
  return env.PLOW_ORBS.getByName("plow");
}

export function getFourmOrbStub(
  env: HubEnv,
): DurableObjectStub<FourmOrbObject> {
  return env.FOURM_ORBS.getByName("fourm");
}

export function getListsOrbStub(
  env: HubEnv,
): DurableObjectStub<ListsOrbObject> {
  return env.LISTS_ORBS.getByName("lists");
}

export function getPlowSourceStub(
  env: HubEnv,
  sourceId: string,
): DurableObjectStub<PlowSourceOrbObject> {
  return env.PLOW_SOURCE_ORBS.getByName(`source:${sourceId}`);
}

export function getPlowCameraStub(
  env: HubEnv,
): DurableObjectStub<PlowCameraOrbObject> {
  return env.PLOW_CAMERA_ORBS.getByName("cameras");
}

export function getPlowWeatherStub(
  env: HubEnv,
): DurableObjectStub<PlowWeatherOrbObject> {
  return env.PLOW_WEATHER_ORBS.getByName("weather");
}

export function getPlowStreetsStub(
  env: HubEnv,
): DurableObjectStub<PlowStreetsOrbObject> {
  return env.PLOW_STREETS_ORBS.getByName("streets");
}

export function getPlowPowerStub(
  env: HubEnv,
): DurableObjectStub<PlowPowerOrbObject> {
  return env.PLOW_POWER_ORBS.getByName("power");
}

export function getPlowClosuresStub(
  env: HubEnv,
): DurableObjectStub<PlowClosuresOrbObject> {
  return env.PLOW_CLOSURES_ORBS.getByName("closures");
}

export function getPlowTransitStub(
  env: HubEnv,
): DurableObjectStub<PlowTransitOrbObject> {
  return env.PLOW_TRANSIT_ORBS.getByName("metrobus");
}

export function createAuthStoreKv(env: HubEnv): AsyncKvAdapter {
  const store = env.AUTH_STORE.getByName("default");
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
    const store = env.AUTH_STORE.getByName("default");
    return {
      async putPublicPage(input) {
        const collection = input.collection ?? BLOG_ENTRY_COLLECTION;
        const record = buildBlogEntryRecord({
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

  if (env.ORBIT_PDS_URL && (session.accessJwt || session.refreshJwt)) {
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

export function getFireOrbStub(env: HubEnv): DurableObjectStub<FireOrbObject> {
  return env.FIRE_ORBS.getByName("fire");
}
