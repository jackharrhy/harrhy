import {
  HOST_COOKIE_NAME,
  LEGACY_COOKIE_NAME,
  readCookie,
  readSessionFromRequest,
  unsealSession,
} from "@harrhy/atproto/session";
import type { TelemetryEnv } from "./env.ts";

/**
 * Two kinds of caller:
 * - People: signed in to harrhy.xyz like every other site (the shared session
 *   cookie, or the CLI's session token as a bearer), and must be the operator.
 * - The hub's event exporter: a shared bearer token on /v1/* ingest only.
 */

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

function bearer(request: Request): string | null {
  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

function isDevUnauth(env: TelemetryEnv): boolean {
  return (
    env.INFRA_DEV_ALLOW_UNAUTH === "1" &&
    env.NODE_ENV?.trim().toLowerCase() !== "production"
  );
}

export type OperatorCheck =
  | { ok: true }
  | { ok: false; reason: "signin" | "forbidden" | "misconfigured" };

function safeReadCookie(request: Request, name: string): string | null {
  try {
    return readCookie(request, name) || null;
  } catch {
    return null;
  }
}

/** The signed-in operator, from the session cookie or a CLI session bearer. */
export async function verifyOperator(
  request: Request,
  env: TelemetryEnv,
): Promise<OperatorCheck> {
  if (isDevUnauth(env)) return { ok: true };
  const secret = env.ORBIT_SESSION_SECRET?.trim();
  const operator = env.ORBIT_HUB_OWNER_DID?.trim();
  if (!secret || !operator) return { ok: false, reason: "misconfigured" };

  const token = bearer(request);
  const sessionRequest = token
    ? new Request(request.url, {
        headers: {
          Cookie: `${HOST_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
      })
    : request;
  let session = null;
  try {
    session = await readSessionFromRequest(sessionRequest, secret);
  } catch {
    session = null;
  }
  if (!session) return { ok: false, reason: "signin" };
  if (session.did !== operator) return { ok: false, reason: "forbidden" };
  return { ok: true };
}

/** The hub's OTLP exporter on /v1/*: the shared ingest token. */
export function verifyIngest(request: Request, env: TelemetryEnv): boolean {
  if (isDevUnauth(env)) return true;
  const expected = env.TELEMETRY_TOKEN?.trim();
  const provided = bearer(request);
  return Boolean(expected && provided && timingSafeEqual(provided, expected));
}

/** auth.<domain>, where people sign in. */
/** The caller's session token (cookie or bearer), to act as them on the hub. */
export function sessionToken(request: Request): string | null {
  const token = bearer(request);
  if (token) return token;
  return (
    safeReadCookie(request, HOST_COOKIE_NAME) ||
    safeReadCookie(request, LEGACY_COOKIE_NAME) ||
    null
  );
}

/**
 * Picks a valid operator session token to forward to the hub, falling back
 * from a stale `__Host-harrhy_session` cookie to a valid legacy cookie (or
 * `INFRA_DEV_HUB_TOKEN` in non-production).
 */
export async function resolveSessionToken(
  request: Request,
  env: TelemetryEnv,
): Promise<string | null> {
  const headerToken = bearer(request);
  if (headerToken) return headerToken;

  const secret = env.ORBIT_SESSION_SECRET?.trim();
  const candidates = [
    safeReadCookie(request, HOST_COOKIE_NAME),
    safeReadCookie(request, LEGACY_COOKIE_NAME),
  ].filter((c): c is string => Boolean(c));

  if (secret && candidates.length > 0) {
    for (const candidate of candidates) {
      if (await unsealSession(candidate, secret)) return candidate;
    }
  }
  if (candidates[0]) return candidates[0];
  if (env.NODE_ENV?.trim().toLowerCase() !== "production") {
    return env.INFRA_DEV_HUB_TOKEN?.trim() || null;
  }
  return null;
}

export function authOrigin(url: URL, env: TelemetryEnv): string {
  const domain =
    env.ORBIT_HANDLE_DOMAIN?.trim() ||
    url.hostname.split(".").slice(1).join(".");
  const port = url.port ? `:${url.port}` : "";
  return `${url.protocol}//auth.${domain}${port}`;
}
