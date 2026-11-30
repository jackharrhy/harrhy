import type { PdsSession } from "./pds.ts";

const COOKIE_NAME = "orbit_session";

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

export async function sealSession(
  session: PdsSession,
  secret: string,
): Promise<string> {
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify(session)),
  );
  const key = await hmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
  );
  return `${payload}.${toBase64Url(sig)}`;
}

export async function unsealSession(
  token: string,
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
    const json = new TextDecoder().decode(fromBase64Url(payload));
    const parsed = JSON.parse(json) as PdsSession;
    if (!parsed?.did || !parsed?.handle) return null;
    return parsed;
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
  const raw = readCookie(request);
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
      : (options?.maxAgeSeconds ?? 60 * 60 * 24 * 14);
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

export async function sealAuthBounce(
  session: PdsSession,
  targetOrigin: string,
  secret: string,
  ttlMs = 60_000,
): Promise<string> {
  const body = {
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
    ) as { session?: PdsSession; targetOrigin?: string; exp?: number };
    if (!parsed.session?.did || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    if (
      parsed.targetOrigin &&
      parsed.targetOrigin !== expectedOrigin.replace(/\/+$/, "")
    ) {
      return null;
    }
    return parsed.session;
  } catch {
    return null;
  }
}

/**
 * Generates the ATProto OAuth 2.1 Client ID Metadata Document served at
 * `/.well-known/oauth-client-metadata.json` for external Atmosphere sign-in.
 */
export function buildOAuthClientMetadata(origin: string) {
  const base = origin.replace(/\/+$/, "");
  return {
    client_id: `${base}/.well-known/oauth-client-metadata.json`,
    client_name: "Orbit",
    client_uri: base,
    redirect_uris: [`${base}/auth/oauth/callback`],
    scope: "atproto transition:generic",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "web",
    dpop_bound_access_tokens: true,
  };
}
