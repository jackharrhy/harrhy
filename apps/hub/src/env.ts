import { SESSION_COOKIE_RE } from "@harrhy/atproto";
import { createCrossOriginGuard } from "@harrhy/orbit/http";
import { createRemoteR2Bucket } from "@harrhy/orbit/remote-r2";
import type { SiteId } from "@harrhy/teacms";
import {
  REMOTE_BACKED_BUCKETS,
  REMOTE_DEFAULT_S3_ENDPOINT,
  type HubBucketBindings,
  type RemoteBackedBucketBinding,
} from "./buckets.gen.ts";
import type { HubOrbBindings } from "./orb-bindings.gen.ts";

export interface HubEnv extends HubOrbBindings, HubBucketBindings {
  ASSETS: Fetcher;
  WORLD_LOCAL_PORT?: string;
  WORLD_LOFT_PORT?: string;
  WORLD_LOCAL_SECRET?: string;
  WORLD_QUIC_HOST?: string;
  WORLD_WORKSHOP_OWNER_DID?: string;
  WORLD_LOFT_OWNER_DID?: string;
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
  /** RSA-2048 private JWK for auth.harrhy.xyz OIDC issuer (mints short-lived JWTs for AWS STS). */
  OIDC_SIGNING_JWK?: string;
  /** AWS IAM Role ARN assumed by AwsOrb via OIDC (defaults to jack-aws-orb in management account). */
  AWS_ORB_ROLE_ARN?: string;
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

export function getLocalDomain(env: HubEnv): string {
  return env.ORBIT_HANDLE_DOMAIN ?? "harrhy.xyz";
}

export function isLocalHostname(hostname: string): boolean {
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
  if (siteId === "jack" || siteId === "camera") {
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
  return siteId === "jack" ||
    siteId === "steve" ||
    siteId === "rotund" ||
    siteId === "camera"
    ? `${siteId}/${clean}`
    : clean;
}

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
    "/oauth/register",
    "/oauth/token",
    "/oauth/revoke",
    "/_auth/callback",
  ],
});

export const checkCsrfOrigin = hubCrossOriginGuard.check;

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
