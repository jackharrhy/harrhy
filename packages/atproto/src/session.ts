import type { PdsSession } from "./pds.ts";

const COOKIE_NAME = "harrhy_session";
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;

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

export function readCookie(
  request: Request,
  name = COOKIE_NAME,
): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

export async function readSessionFromRequest(
  request: Request,
  secret: string,
): Promise<PdsSession | null> {
  const raw = readCookie(request, COOKIE_NAME);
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
  const domain =
    typeof options === "object" && options?.domain
      ? `; Domain=${options.domain.replace(/^\.+/, "")}`
      : "";
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(sealed)}; Path=/${domain}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function buildClearSessionCookie(
  origin: string,
  domain?: string,
): string {
  const domainAttr = domain ? `; Domain=${domain.replace(/^\.+/, "")}` : "";
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE_NAME}=; Path=/${domainAttr}; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/**
 * Redeems a short-lived cross-origin bounce token on `/_auth/callback` and
 * sets the host-scoped `harrhy_session` cookie before redirecting locally.
 */
export async function handleAuthBounceCallback(
  requestUrl: URL,
  secret: string,
  options?: { maxAgeSeconds?: number; domain?: string },
): Promise<Response> {
  const token = requestUrl.searchParams.get("token") ?? "";
  const next = requestUrl.searchParams.get("next") ?? "/";
  const safeNext = isSafeRelativeRedirectPath(next) ? next : "/";
  const session = await unsealAuthBounce(token, requestUrl.origin, secret);
  if (!session) {
    return new Response("Invalid or expired auth token", { status: 401 });
  }
  const sealed = await sealSession(
    session,
    secret,
    options?.maxAgeSeconds ?? DEFAULT_SESSION_TTL_SECONDS,
  );
  return new Response(null, {
    status: 303,
    headers: {
      Location: safeNext,
      "Set-Cookie": buildSessionCookie(sealed, requestUrl.origin, options),
    },
  });
}

export async function sealAuthBounce(
  session: PdsSession,
  targetOrigin: string,
  secret: string,
  ttlMs = 60_000,
): Promise<string> {
  const body = {
    typ: "bounce" as const,
    session,
    targetOrigin: targetOrigin.replace(/\/+$/, ""),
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
    const parsed = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payload)),
    ) as {
      typ?: unknown;
      session?: PdsSession;
      targetOrigin?: unknown;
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
    return parsed.session;
  } catch {
    return null;
  }
}
