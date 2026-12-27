import { Cookie } from "remix/headers/cookie";
import { SetCookie } from "remix/headers/set-cookie";
import type { PdsSession } from "./pds.ts";

export const HOST_COOKIE_NAME = "__Host-harrhy_session";
export const DEV_COOKIE_NAME = "harrhy_session";
export const SESSION_COOKIE_RE = /(?:^|;\s*)(?:__Host-)?harrhy_session=/;
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;

export const HOST_AUTH_NONCE_COOKIE_NAME = "__Host-harrhy_auth_nonce";
export const DEV_AUTH_NONCE_COOKIE_NAME = "harrhy_auth_nonce";
export const DEFAULT_AUTH_NONCE_TTL_SECONDS = 60 * 15;

export function isHttpsSessionRequest(request: Request): boolean {
  if (request.url.startsWith("https:")) return true;
  const forwardedProto = request.headers
    .get("X-Forwarded-Proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  return forwardedProto === "https";
}

function isHttpsTarget(target: Request | URL | string): boolean {
  if (target instanceof Request) return isHttpsSessionRequest(target);
  const protoOrUrl = target instanceof URL ? target.protocol : target;
  return protoOrUrl.startsWith("https:");
}

export function sessionCookieName(target: Request | URL | string): string {
  return isHttpsTarget(target) ? HOST_COOKIE_NAME : DEV_COOKIE_NAME;
}

export function authNonceCookieName(target: Request | URL | string): string {
  return isHttpsTarget(target)
    ? HOST_AUTH_NONCE_COOKIE_NAME
    : DEV_AUTH_NONCE_COOKIE_NAME;
}

export function hasSessionCookie(request: Request): boolean {
  const cookie = request.headers.get("Cookie") ?? "";
  return SESSION_COOKIE_RE.test(cookie);
}

function hasControlChars(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isSafeRelativeRedirectPath(raw: string): boolean {
  if (
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.startsWith("/\\") ||
    hasControlChars(raw)
  ) {
    return false;
  }
  try {
    return (
      new URL(raw, "https://example.invalid").origin ===
      "https://example.invalid"
    );
  } catch {
    return false;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

interface SealedSessionBody {
  typ?: "session" | "bounce";
  session?: PdsSession;
  exp?: number;
}

export async function sealSession(
  session: PdsSession,
  secret: string,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS,
): Promise<string> {
  const body: SealedSessionBody = {
    typ: "session",
    session,
    exp: Date.now() + ttlSeconds * 1000,
  };
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(body)));
  const key = await hmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
  );
  return `${payload}.${toBase64Url(sig)}`;
}

export async function unsealSession(
  token: string,
  secret: string,
  nowMs = Date.now(),
): Promise<PdsSession | null> {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sigPart = token.slice(dot + 1);
  try {
    const key = await hmacKey(secret);
    const sig = fromBase64Url(sigPart);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sig as BufferSource,
      new TextEncoder().encode(payload),
    );
    if (!valid) return null;
    const json = new TextDecoder().decode(fromBase64Url(payload));
    const parsed = JSON.parse(json) as SealedSessionBody;
    if (
      (parsed?.typ !== undefined && parsed.typ !== "session") ||
      !parsed?.session?.did ||
      !parsed.session.handle ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      nowMs > parsed.exp
    ) {
      return null;
    }
    return parsed.session;
  } catch {
    return null;
  }
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

export function readCookie(
  request: Request,
  name = sessionCookieName(request),
): string | null {
  const raw = Cookie.from(request.headers.get("Cookie")).get(name);
  if (raw === null) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export async function readSessionFromRequest(
  request: Request,
  secret: string,
): Promise<PdsSession | null> {
  const raw = readCookie(request, sessionCookieName(request));
  if (!raw) return null;
  return unsealSession(raw, secret);
}

export function buildSessionCookie(
  sealed: string,
  origin: string,
  options?: number | { maxAgeSeconds?: number; domain?: string },
): string {
  const maxAgeSeconds =
    typeof options === "number"
      ? options
      : (options?.maxAgeSeconds ?? DEFAULT_SESSION_TTL_SECONDS);
  const isHttps = origin.startsWith("https:");
  const domainValue =
    !isHttps && typeof options === "object" && options?.domain
      ? options.domain.replace(/^\.+/, "")
      : undefined;
  const cookieName = isHttps ? HOST_COOKIE_NAME : DEV_COOKIE_NAME;
  return new SetCookie({
    name: cookieName,
    value: encodeURIComponent(sealed),
    path: "/",
    domain: domainValue,
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttps,
    maxAge: maxAgeSeconds,
  }).toString();
}

export function buildClearSessionCookie(
  origin: string,
  domain?: string,
): string {
  const isHttps = origin.startsWith("https:");
  const domainValue =
    !isHttps && domain ? domain.replace(/^\.+/, "") : undefined;
  const cookieName = isHttps ? HOST_COOKIE_NAME : DEV_COOKIE_NAME;
  const domainAttr = domainValue ? `; Domain=${domainValue}` : "";
  const secure = isHttps ? "; Secure" : "";
  return `${cookieName}=; Path=/${domainAttr}; HttpOnly; SameSite=Lax${secure}; Max-Age=0`;
}

/**
 * Returns the `Set-Cookie` header needed to clear the session cookie
 * (`__Host-harrhy_session` on HTTPS, `harrhy_session` on HTTP local dev).
 */
export function buildClearSessionCookies(
  origin: string,
  domain?: string,
): string[] {
  return [buildClearSessionCookie(origin, domain)];
}

export function generateAuthNonce(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
}

export async function hashAuthNonce(nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(nonce),
  );
  return toBase64Url(new Uint8Array(digest));
}

export function readAuthNonceCookie(request: Request): string | null {
  return readCookie(request, authNonceCookieName(request));
}

export function buildAuthNonceCookie(
  nonce: string,
  origin: string,
  maxAgeSeconds = DEFAULT_AUTH_NONCE_TTL_SECONDS,
): string {
  const isHttps = origin.startsWith("https:");
  const cookieName = isHttps
    ? HOST_AUTH_NONCE_COOKIE_NAME
    : DEV_AUTH_NONCE_COOKIE_NAME;
  return new SetCookie({
    name: cookieName,
    value: encodeURIComponent(nonce),
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttps,
    maxAge: maxAgeSeconds,
  }).toString();
}

export function buildClearAuthNonceCookie(origin: string): string {
  const isHttps = origin.startsWith("https:");
  const cookieName = isHttps
    ? HOST_AUTH_NONCE_COOKIE_NAME
    : DEV_AUTH_NONCE_COOKIE_NAME;
  const secure = isHttps ? "; Secure" : "";
  return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`;
}

interface ParsedAuthBounce {
  session: PdsSession;
  nonce?: string;
  authOrigin?: string;
}

async function parseVerifiedAuthBounce(
  token: string,
  expectedOrigin: string,
  secret: string,
): Promise<ParsedAuthBounce | null> {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sigPart = token.slice(dot + 1);
  try {
    const key = await hmacKey(secret);
    const sig = fromBase64Url(sigPart);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sig as BufferSource,
      new TextEncoder().encode(payload),
    );
    if (!valid) return null;
    const parsed = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payload)),
    ) as {
      typ?: unknown;
      session?: PdsSession;
      targetOrigin?: unknown;
      nonce?: unknown;
      authOrigin?: unknown;
      exp?: number;
    };
    if (
      parsed.typ !== "bounce" ||
      !parsed.session?.did ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    if (
      typeof parsed.targetOrigin !== "string" ||
      parsed.targetOrigin !== expectedOrigin.replace(/\/+$/, "")
    ) {
      return null;
    }
    const nonce =
      typeof parsed.nonce === "string" && parsed.nonce.length > 0
        ? parsed.nonce
        : undefined;
    let authOrigin: string | undefined;
    if (typeof parsed.authOrigin === "string" && parsed.authOrigin.length > 0) {
      const parsedAuth = new URL(parsed.authOrigin);
      if (parsedAuth.protocol === "http:" || parsedAuth.protocol === "https:") {
        authOrigin = parsedAuth.origin;
      }
    }
    return { session: parsed.session, nonce, authOrigin };
  } catch {
    return null;
  }
}

/**
 * Redeems a short-lived cross-origin bounce token on `/_auth/callback` and
 * sets the host-scoped session cookie before redirecting locally.
 * When `request` is provided, enforces browser-bound `__Host-harrhy_auth_nonce`
 * (initiating a 1-hop `/bounce` nonce challenge automatically for direct `/bounce`
 * navigations that have not set a host nonce cookie yet).
 */
export async function handleAuthBounceCallback(
  requestOrUrl: Request | URL,
  secret: string,
  options?: {
    maxAgeSeconds?: number;
    domain?: string;
    request?: Request;
    requireNonce?: boolean;
  },
): Promise<Response> {
  const request =
    requestOrUrl instanceof Request ? requestOrUrl : options?.request;
  const requestUrl =
    requestOrUrl instanceof URL ? requestOrUrl : new URL(requestOrUrl.url);
  const token = requestUrl.searchParams.get("token") ?? "";
  const next = requestUrl.searchParams.get("next") ?? "/";
  const safeNext = isSafeRelativeRedirectPath(next) ? next : "/";
  const verified = await parseVerifiedAuthBounce(
    token,
    requestUrl.origin,
    secret,
  );
  if (!verified) {
    return new Response("Invalid or expired auth token", { status: 401 });
  }

  const cookieNonce = request ? readAuthNonceCookie(request) : null;

  if (verified.nonce) {
    if (request || options?.requireNonce) {
      if (!cookieNonce) {
        return new Response("Invalid or expired auth token", { status: 401 });
      }
      const cookieHash = await hashAuthNonce(cookieNonce);
      if (
        !timingSafeEqualStr(cookieHash, verified.nonce) &&
        !timingSafeEqualStr(cookieNonce, verified.nonce)
      ) {
        return new Response("Invalid or expired auth token", {
          status: 401,
          headers: {
            "Set-Cookie": buildClearAuthNonceCookie(requestUrl.origin),
          },
        });
      }
    }
  } else if (options?.requireNonce) {
    return new Response("Invalid or expired auth token", { status: 401 });
  } else if (verified.authOrigin && request) {
    const rawNonce = generateAuthNonce();
    const nonceCommitment = await hashAuthNonce(rawNonce);
    const bounceUrl = new URL("/bounce", verified.authOrigin);
    bounceUrl.searchParams.set(
      "next",
      new URL(safeNext, requestUrl.origin).toString(),
    );
    bounceUrl.searchParams.set("nonce", nonceCommitment);
    return new Response(null, {
      status: 303,
      headers: {
        Location: bounceUrl.toString(),
        "Set-Cookie": buildAuthNonceCookie(rawNonce, requestUrl.origin, 300),
      },
    });
  }

  const sealed = await sealSession(
    verified.session,
    secret,
    options?.maxAgeSeconds ?? DEFAULT_SESSION_TTL_SECONDS,
  );
  const headers = new Headers({
    Location: safeNext,
    "Set-Cookie": buildSessionCookie(sealed, requestUrl.origin, options),
  });
  if (cookieNonce || verified.nonce) {
    headers.append("Set-Cookie", buildClearAuthNonceCookie(requestUrl.origin));
  }
  return new Response(null, {
    status: 303,
    headers,
  });
}

export async function sealAuthBounce(
  session: PdsSession,
  targetOrigin: string,
  secret: string,
  options?: number | { ttlMs?: number; nonce?: string; authOrigin?: string },
): Promise<string> {
  const ttlMs =
    typeof options === "number" ? options : (options?.ttlMs ?? 60_000);
  const nonce =
    typeof options === "object" && options?.nonce ? options.nonce : undefined;
  const authOrigin =
    typeof options === "object" && options?.authOrigin
      ? options.authOrigin.replace(/\/+$/, "")
      : undefined;
  const body = {
    typ: "bounce" as const,
    session,
    targetOrigin: targetOrigin.replace(/\/+$/, ""),
    ...(nonce ? { nonce } : {}),
    ...(authOrigin ? { authOrigin } : {}),
    exp: Date.now() + ttlMs,
  };
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(body)));
  const key = await hmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
  );
  return `${payload}.${toBase64Url(sig)}`;
}

export async function unsealAuthBounce(
  token: string,
  expectedOrigin: string,
  secret: string,
  options?: {
    cookieNonce?: string | null;
    expectedNonce?: string | null;
    requireNonce?: boolean;
  },
): Promise<PdsSession | null> {
  const verified = await parseVerifiedAuthBounce(token, expectedOrigin, secret);
  if (!verified) return null;
  if (options?.requireNonce && !verified.nonce) return null;
  if (verified.nonce) {
    if (options?.cookieNonce !== undefined) {
      if (!options.cookieNonce) return null;
      const hashed = await hashAuthNonce(options.cookieNonce);
      if (
        !timingSafeEqualStr(hashed, verified.nonce) &&
        !timingSafeEqualStr(options.cookieNonce, verified.nonce)
      ) {
        return null;
      }
    }
    if (options?.expectedNonce !== undefined) {
      if (
        !options.expectedNonce ||
        !timingSafeEqualStr(options.expectedNonce, verified.nonce)
      ) {
        return null;
      }
    }
  }
  return verified.session;
}
