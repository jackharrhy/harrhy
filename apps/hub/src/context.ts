import { getAuthStoreStub } from "./orb-bindings.gen.ts";
import {
  readSessionFromRequest,
  type OAuthClient,
  type PdsSession,
} from "@harrhy/atproto";
import { currentLog } from "@harrhy/logger";
import type { SiteId } from "@harrhy/teacms";
import {
  resolveEnabledPlugins,
  type SitePluginDefinition,
  type SitePluginOrbClient,
} from "@harrhy/teacms/plugins";
import { createAuthStoreKv, createHubOAuthClient } from "./atproto-sync.ts";
import {
  getLocalDomain,
  getOperatorDid,
  getSessionSecret,
  getSiteMediaBucket,
  isDevLocalPds,
  siteMediaKey,
  type HubEnv,
} from "./env.ts";
import {
  buildSubdomainOrigin,
  getCookieDomain,
  isAllowedBounceOrigin,
} from "./host-routing.ts";
import {
  createHubStorageContract,
  type HubStorageContract,
} from "./storage/contract.ts";
import { createPluginOrbClient } from "./plugins/orbs.ts";
import { ALL_SITE_PLUGINS } from "./plugins/registry.tsx";
import {
  callSiteOrbRpc,
  canMemberAccessSite,
  checkSiteManagedSpaceAccess,
  connectSiteOrbWs,
  getSiteChromeFromOrb,
  getSiteStorageStats,
  getSiteThemeTokensFromOrb,
  getSiteViews,
  serveR2SiteAsset,
} from "./site-adapter.ts";

type SiteViews = Awaited<ReturnType<typeof getSiteViews>>;

const REDACTED_MARKER = "[REDACTED]";
const SECRET_VALUE = Symbol("harrhy.redacted.value");

/**
 * Opaque wrapper for secret values (inspired by Effect's `Redacted`).
 * Prevents accidental serialization into OTLP logs, JSON payloads, or error strings.
 */
export interface Redacted<T = string> {
  readonly [SECRET_VALUE]: T;
  toString(): string;
  toJSON(): string;
}

export function redact<T>(value: T): Redacted<T> {
  return Object.freeze({
    [SECRET_VALUE]: value,
    toString: () => REDACTED_MARKER,
    toJSON: () => REDACTED_MARKER,
    [Symbol.for("nodejs.util.inspect.custom")]: () =>
      `Redacted(${REDACTED_MARKER})`,
  }) as Redacted<T>;
}

export function reveal<T>(secret: Redacted<T>): T {
  return secret[SECRET_VALUE];
}

export interface HubContext {
  readonly env: HubEnv;
  readonly storage: HubStorageContract;
  readonly secrets: {
    readonly sessionSecret: Redacted;
    readonly lastFmApiKey: Redacted | null;
    readonly telemetryToken: Redacted | null;
  };
  readonly config: {
    readonly localDomain: string;
    readonly isDevLocalPds: boolean;
    readonly operatorDid: string | null;
    readonly pdsUrl: string | undefined;
    readonly managingAppDid: string | undefined;
    readonly spaceHostDid: string | undefined;
    readonly telemetryOtlpUrl: string | undefined;
  };
  readonly sites: {
    getViews(siteId: SiteId): Promise<SiteViews>;
    invalidateViews(siteId: SiteId): void;
    getChrome: (siteId: SiteId) => ReturnType<typeof getSiteChromeFromOrb>;
    getThemeTokens: (
      siteId: SiteId,
    ) => ReturnType<typeof getSiteThemeTokensFromOrb>;
    getStorageStats: (
      siteId: SiteId,
      origin: string,
    ) => ReturnType<typeof getSiteStorageStats>;
    canAccess(session: PdsSession | null, siteId: SiteId): Promise<boolean>;
    checkManagedSpaceAccess(
      siteId: SiteId,
      repo: string,
    ): ReturnType<typeof checkSiteManagedSpaceAccess>;
    callRpc(
      siteId: SiteId,
      actor: { did: string; handle: string },
      method: string,
      args: Record<string, unknown>,
    ): ReturnType<typeof callSiteOrbRpc>;
    connectWs(
      siteId: SiteId,
      session: PdsSession,
      request: Request,
    ): Promise<Response>;
  };
  readonly plugins: {
    getClient(siteId: SiteId, pluginId: string): SitePluginOrbClient;
    getEnabled(siteId: SiteId): Promise<SitePluginDefinition[]>;
  };
  readonly media: {
    serveR2Asset(siteId: SiteId, name: string): Promise<Response>;
    fetchStaticAsset(request: Request): Promise<Response>;
    getBucket(siteId: SiteId): R2Bucket;
    mediaKey(siteId: SiteId, safeName: string): string;
  };
  readonly auth: {
    readSession(request: Request): Promise<PdsSession | null>;
    getKv(): ReturnType<typeof createAuthStoreKv>;
    createOAuthClient(origin: string): OAuthClient;
    getCookieDomain(url: URL): string | undefined;
    buildSubdomainOrigin(url: URL, subdomain: string): string;
    isAllowedBounceOrigin(origin: string, url: URL): boolean;
    createDevSession(handle: string, password: string): Promise<PdsSession>;
  };
}

/**
 * Per-request capability container constructed once at the Worker `fetch`
 * composition root. Memoizes repeated `getSiteViews`, `readSession`, and
 * plugin client lookups within a single request without retaining DO stubs
 * across invocations.
 */
export function createHubContext(env: HubEnv): HubContext {
  const siteViewsMemo = new Map<SiteId, Promise<SiteViews>>();
  const pluginClientsMemo = new Map<string, SitePluginOrbClient>();
  const sessionMemo = new WeakMap<Request, Promise<PdsSession | null>>();

  const sessionSecret = redact(getSessionSecret(env));
  const lastFmApiKey = env.JACKHARRHY_LASTFM_API_KEY
    ? redact(env.JACKHARRHY_LASTFM_API_KEY)
    : null;
  const telemetryToken = env.TELEMETRY_TOKEN
    ? redact(env.TELEMETRY_TOKEN)
    : null;

  const devLocal = isDevLocalPds(env);
  const localDomain = getLocalDomain(env);
  const operatorDid = getOperatorDid(env);

  function getMemoizedSiteViews(siteId: SiteId): Promise<SiteViews> {
    let pending = siteViewsMemo.get(siteId);
    if (!pending) {
      pending = getSiteViews(env, siteId).catch((err) => {
        siteViewsMemo.delete(siteId);
        throw err;
      });
      siteViewsMemo.set(siteId, pending);
    }
    return pending;
  }

  function readAnnotatedSession(request: Request): Promise<PdsSession | null> {
    let pending = sessionMemo.get(request);
    if (!pending) {
      pending = readSessionFromRequest(request, reveal(sessionSecret)).then(
        (session) => {
          if (session) {
            currentLog()?.set({
              "actor.did": session.did,
              "auth.mode": session.authMode ?? "password",
            });
          }
          return session;
        },
      );
      sessionMemo.set(request, pending);
    }
    return pending;
  }

  return {
    env,
    secrets: {
      sessionSecret,
      lastFmApiKey,
      telemetryToken,
    },
    config: {
      localDomain,
      isDevLocalPds: devLocal,
      operatorDid,
      pdsUrl: env.ORBIT_PDS_URL,
      managingAppDid: env.ATPROTO_MANAGING_APP_DID,
      spaceHostDid: env.ATPROTO_SPACE_HOST_DID,
      telemetryOtlpUrl: env.TELEMETRY_OTLP_URL,
    },
    sites: {
      getViews: getMemoizedSiteViews,
      invalidateViews(siteId) {
        siteViewsMemo.delete(siteId);
      },
      getChrome: (siteId) => getSiteChromeFromOrb(env, siteId),
      getThemeTokens: (siteId) => getSiteThemeTokensFromOrb(env, siteId),
      getStorageStats: (siteId, origin) =>
        getSiteStorageStats(env, siteId, origin),
      canAccess: (session, siteId) =>
        session
          ? canMemberAccessSite(env, session, siteId)
          : Promise.resolve(false),
      checkManagedSpaceAccess: (siteId, repo) =>
        checkSiteManagedSpaceAccess(env, siteId, repo),
      async callRpc(siteId, actor, method, args) {
        const res = await callSiteOrbRpc(env, siteId, actor, method, args);
        siteViewsMemo.delete(siteId);
        return res;
      },
      connectWs: (siteId, session, request) =>
        connectSiteOrbWs(env, siteId, session, request),
    },
    plugins: {
      getClient(siteId, pluginId) {
        const key = `${siteId}:${pluginId}`;
        let client = pluginClientsMemo.get(key);
        if (!client) {
          client = createPluginOrbClient(env, siteId, pluginId);
          pluginClientsMemo.set(key, client);
        }
        return client;
      },
      async getEnabled(siteId) {
        const views = await getMemoizedSiteViews(siteId);
        return resolveEnabledPlugins(ALL_SITE_PLUGINS, siteId, views.settings);
      },
    },
    media: {
      serveR2Asset: (siteId, name) => serveR2SiteAsset(env, siteId, name),
      fetchStaticAsset: (request) => env.ASSETS.fetch(request),
      getBucket: (siteId) => getSiteMediaBucket(env, siteId),
      mediaKey: (siteId, safeName) => siteMediaKey(siteId, safeName),
    },
    storage: createHubStorageContract(env),
    auth: {
      readSession: readAnnotatedSession,
      getKv: () => createAuthStoreKv(env),
      createOAuthClient: (origin) => createHubOAuthClient(env, origin),
      getCookieDomain: (url) => getCookieDomain(url, env),
      buildSubdomainOrigin: (url, subdomain) =>
        buildSubdomainOrigin(url, env, subdomain),
      isAllowedBounceOrigin: (origin, url) =>
        isAllowedBounceOrigin(env, origin, url),
      async createDevSession(handle, password) {
        const store = getAuthStoreStub(env);
        const res = await store.devPdsSession(handle, password);
        if (!res.ok) {
          throw new Error(res.error);
        }
        return res.session;
      },
    },
  };
}
