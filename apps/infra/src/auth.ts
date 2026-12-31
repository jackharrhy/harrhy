import {
  readCookie,
  readSessionFromRequest,
  sessionCookieName,
  unsealSession,
} from "@harrhy/atproto/session";
import { resolvePublicRequestUrl } from "@harrhy/orbit/http";
import { timingSafeEqualString } from "@harrhy/orbit/std";
import type { TelemetryEnv } from "./env.ts";

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower.endsWith(".localhost")
  );
}

/**
 * Two kinds of caller:
 * - People: signed in to harrhy.xyz like every other site (the shared session
 *   cookie, or the CLI's session token as a bearer), and must be the operator.
 * - The hub's event exporter: a shared bearer token on /v1/* ingest only.
 */

function bearer(request: Request): string | null {
  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

export function isDevUnauth(request: Request, env: TelemetryEnv): boolean {
  if (env.INFRA_DEV_ALLOW_UNAUTH !== "1") return false;
  if (env.NODE_ENV?.trim().toLowerCase() === "production") return false;
  const host = resolvePublicRequestUrl(request).hostname;
  return isLocalHostname(host);
}

/**
 * Fail-closed CSRF check for cookie-authenticated unsafe requests (POST/PUT/DELETE/PATCH).
 * Requests with an explicit `Authorization: Bearer` header bypass cookie CSRF.
 * Cookie requests must carry either `Sec-Fetch-Site: same-origin` or an exact
 * matching `Origin` header — requests with both headers absent are rejected.
 */
export function checkCookieCsrf(request: Request): Response | null {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return null;
  }
  if (bearer(request)) return null;
  if (!request.headers.get("Cookie")) return null;

  const publicUrl = resolvePublicRequestUrl(request);
  const fetchSite = request.headers.get("Sec-Fetch-Site")?.trim().toLowerCase();
  const origin = request.headers.get("Origin")?.trim();

  if (fetchSite && fetchSite !== "same-origin") {
    return Response.json(
      { error: "Forbidden: cross-site request blocked" },
      { status: 403 },
    );
  }
  if (origin) {
    if (origin !== publicUrl.origin) {
      return Response.json(
        { error: "Forbidden: cross-origin request blocked" },
        { status: 403 },
      );
    }
    return null;
  }
  if (fetchSite === "same-origin") {
    return null;
  }
  // Both Origin and Sec-Fetch-Site are absent on a cookie-authenticated unsafe request.
  return Response.json(
    { error: "Forbidden: missing Origin or Sec-Fetch-Site header" },
    { status: 403 },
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
  if (isDevUnauth(request, env)) return { ok: true };
  const secret = env.ORBIT_SESSION_SECRET?.trim();
  const operator = env.ORBIT_HUB_OWNER_DID?.trim();
  if (!secret || !operator) return { ok: false, reason: "misconfigured" };

  const token = bearer(request);
  let session = null;
  try {
    session = token
      ? await unsealSession(token, secret)
      : await readSessionFromRequest(request, secret);
  } catch {
    session = null;
  }
  if (!session) return { ok: false, reason: "signin" };
  if (session.did !== operator) return { ok: false, reason: "forbidden" };
  return { ok: true };
}

/** The hub's OTLP exporter on /v1/*: the shared ingest token. */
export function verifyIngest(request: Request, env: TelemetryEnv): boolean {
  if (isDevUnauth(request, env)) return true;
  const expected = env.TELEMETRY_TOKEN?.trim();
  const provided = bearer(request);
  return Boolean(
    expected && provided && timingSafeEqualString(provided, expected),
  );
}

/** The caller's session token (cookie or bearer), to act as them on the hub. */
export function sessionToken(request: Request): string | null {
  const token = bearer(request);
  if (token) return token;
  return safeReadCookie(request, sessionCookieName(request));
}

/**
 * Picks a valid operator session token to forward to the hub (`__Host-harrhy_session`
 * on HTTPS, `harrhy_session` only on plain HTTP local dev, or `INFRA_DEV_HUB_TOKEN`
 * strictly on localhost non-production).
 */
export async function resolveSessionToken(
  request: Request,
  env: TelemetryEnv,
): Promise<string | null> {
  const headerToken = bearer(request);
  if (headerToken) return headerToken;

  const secret = env.ORBIT_SESSION_SECRET?.trim();
  const candidate = safeReadCookie(request, sessionCookieName(request));

  if (candidate) {
    if (!secret || (await unsealSession(candidate, secret))) {
      return candidate;
    }
  }
  if (
    env.NODE_ENV?.trim().toLowerCase() !== "production" &&
    isLocalHostname(resolvePublicRequestUrl(request).hostname)
  ) {
    return env.INFRA_DEV_HUB_TOKEN?.trim() || null;
  }
  return null;
}

export function authOrigin(url: URL, env: TelemetryEnv): string {
  const domain = env.ORBIT_HANDLE_DOMAIN?.trim();
  if (domain) {
    const port = url.port ? `:${url.port}` : "";
    return `${url.protocol}//auth.${domain}${port}`;
  }
  if (isLocalHostname(url.hostname)) {
    const port = url.port ? `:${url.port}` : "";
    return `${url.protocol}//${url.hostname}${port}`;
  }
  throw new Error(
    "ORBIT_HANDLE_DOMAIN must be configured outside localhost to resolve auth origin",
  );
}
