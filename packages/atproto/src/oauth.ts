import { WebcryptoKey } from "@atproto/jwk-webcrypto";
import {
  OAuthClient,
  type InternalStateData,
  type Key,
  type OAuthClientMetadataInput,
  type OAuthSession,
  type RuntimeImplementation,
  type Session as StoredOAuthSession,
  type SessionStore,
  type StateStore,
} from "@atproto/oauth-client";
import { BLOG_ENTRY_COLLECTION, SITE_SPACE_TYPE } from "./lexicons.ts";
import { createSsrfSafeFetch } from "./ssrf.ts";

export { OAuthClient, type OAuthSession, type SessionStore, type StateStore };

export interface AsyncKvAdapter {
  get(key: string): Promise<string | null> | string | null;
  put(key: string, value: string): Promise<void> | void;
  del(key: string): Promise<void> | void;
}

export const DEFAULT_OAUTH_SCOPES = [
  "atproto",
  `repo:${BLOG_ENTRY_COLLECTION}`,
  `space:${SITE_SPACE_TYPE}?manage=create`,
  `space:${SITE_SPACE_TYPE}?authority=*`,
].join(" ");

export interface OAuthMetadataOptions {
  clientName?: string;
  redirectPath?: string;
  scope?: string;
}

/**
 * Generates an ATProto OAuth 2.1 Client ID Metadata Document served at
 * `/.well-known/oauth-client-metadata.json`, requesting granular public repo
 * and ATProto Space scopes by default.
 */
export function buildOAuthClientMetadata(
  origin: string,
  options?: OAuthMetadataOptions,
): OAuthClientMetadataInput {
  const base = origin.replace(/\/+$/, "");
  const redirectPath = options?.redirectPath ?? "/oauth/callback";
  const redirectUri = `${base}${redirectPath.startsWith("/") ? redirectPath : `/${redirectPath}`}`;
  const parsedOrigin = new URL(base);
  const isLoopback =
    parsedOrigin.protocol === "http:" &&
    (parsedOrigin.hostname === "127.0.0.1" ||
      parsedOrigin.hostname === "[::1]" ||
      parsedOrigin.hostname === "localhost" ||
      parsedOrigin.hostname.endsWith(".localhost"));
  const clientId = isLoopback
    ? `http://localhost?redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(options?.scope ?? DEFAULT_OAUTH_SCOPES)}`
    : `${base}/.well-known/oauth-client-metadata.json`;

  return {
    client_id: clientId as OAuthClientMetadataInput["client_id"],
    client_name: options?.clientName ?? "Harrhy Hub",
    client_uri: base as OAuthClientMetadataInput["client_uri"],
    redirect_uris: [
      redirectUri as OAuthClientMetadataInput["redirect_uris"][number],
    ],
    scope: options?.scope ?? DEFAULT_OAUTH_SCOPES,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "web",
    dpop_bound_access_tokens: true,
  };
}

/**
 * Generates an extractable ES256 P-256 `WebcryptoKey` using pure Web Crypto,
 * working identically on Cloudflare Workers (`workerd`) and Node 26.
 */
export async function generateWebCryptoEs256Key(
  kid: string = crypto.randomUUID(),
): Promise<WebcryptoKey> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  return WebcryptoKey.fromKeypair(pair, kid);
}

/**
 * Serializes a `Key` (typically `WebcryptoKey`) to a JSON-safe private JWK.
 */
export function serializeOAuthKey(key: Key): {
  kid?: string;
  jwk: JsonWebKey;
} {
  const priv = key.privateJwk;
  if (!priv) {
    throw new Error("Cannot serialize non-private OAuth DPoP key");
  }
  return {
    kid: key.kid,
    jwk: priv as unknown as JsonWebKey,
  };
}

/**
 * Rehydrates a serialized ES256 JWK back into a `WebcryptoKey` via `crypto.subtle`.
 */
export async function deserializeOAuthKey(stored: {
  kid?: string;
  jwk: JsonWebKey;
}): Promise<WebcryptoKey> {
  const { key_ops: _pOps, ...privJwk } = stored.jwk;
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    privJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign"],
  );
  const { d: _d, ...pubJwk } = privJwk;
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    pubJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
  return WebcryptoKey.fromKeypair({ privateKey, publicKey }, stored.kid);
}

/**
 * RuntimeImplementation for `@atproto/oauth-client` built strictly on Web Crypto
 * APIs so it runs identically in Cloudflare Workers (`workerd`) and Node 26.
 */
export function createWebCryptoRuntimeImplementation(): RuntimeImplementation {
  return {
    async createKey(_algs: string[]): Promise<Key> {
      return generateWebCryptoEs256Key();
    },
    getRandomValues(length: number): Uint8Array {
      return crypto.getRandomValues(new Uint8Array(length));
    },
    async digest(
      data: Uint8Array<ArrayBuffer>,
      alg: { name: "sha256" | "sha384" | "sha512" },
    ): Promise<Uint8Array> {
      const subtleName =
        alg.name === "sha256"
          ? "SHA-256"
          : alg.name === "sha384"
            ? "SHA-384"
            : "SHA-512";
      const buf = await crypto.subtle.digest(subtleName, data);
      return new Uint8Array(buf);
    },
  };
}

const DEFAULT_OAUTH_STATE_TTL_MS = 15 * 60_000;

export function createJsonKvStateStore(
  kv: AsyncKvAdapter,
  prefix = "atproto-oauth-state:",
  ttlMs = DEFAULT_OAUTH_STATE_TTL_MS,
): StateStore {
  return {
    async get(key: string): Promise<InternalStateData | undefined> {
      const raw = await kv.get(`${prefix}${key}`);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as Omit<InternalStateData, "dpopKey"> & {
        dpopKey: { kid?: string; jwk: JsonWebKey };
        exp?: number;
      };
      if (typeof parsed.exp === "number" && Date.now() > parsed.exp) {
        await kv.del(`${prefix}${key}`);
        return undefined;
      }
      const dpopKey = await deserializeOAuthKey(parsed.dpopKey);
      const { exp: _exp, ...rest } = parsed;
      return {
        ...rest,
        dpopKey,
      };
    },
    async set(key: string, value: InternalStateData): Promise<void> {
      const payload = {
        ...value,
        dpopKey: serializeOAuthKey(value.dpopKey),
        exp: Date.now() + ttlMs,
      };
      await kv.put(`${prefix}${key}`, JSON.stringify(payload));
    },
    async del(key: string): Promise<void> {
      await kv.del(`${prefix}${key}`);
    },
  };
}

export function createJsonKvSessionStore(
  kv: AsyncKvAdapter,
  prefix = "atproto-oauth-session:",
): SessionStore {
  return {
    async get(key: string): Promise<StoredOAuthSession | undefined> {
      const raw = await kv.get(`${prefix}${key}`);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as Omit<StoredOAuthSession, "dpopKey"> & {
        dpopKey: { kid?: string; jwk: JsonWebKey };
      };
      const dpopKey = await deserializeOAuthKey(parsed.dpopKey);
      return {
        ...parsed,
        dpopKey,
      };
    },
    async set(key: string, value: StoredOAuthSession): Promise<void> {
      const payload = {
        ...value,
        dpopKey: serializeOAuthKey(value.dpopKey),
      };
      await kv.put(`${prefix}${key}`, JSON.stringify(payload));
    },
    async del(key: string): Promise<void> {
      await kv.del(`${prefix}${key}`);
    },
  };
}

function timingSafeEqualOAuthNonce(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

/**
 * Encodes post-login redirect `next` alongside a browser-bound `nonce` cookie
 * inside the OAuth `appState` persisted by `StateStore`.
 */
export function encodeBoundOAuthState(next: string, nonce: string): string {
  return JSON.stringify({ v: 1, nonce, next });
}

/**
 * Verifies that the OAuth `appState` recovered on `/oauth/callback` matches
 * the browser's `__Host-harrhy_auth_nonce` (or `harrhy_auth_nonce`) cookie.
 */
export function verifyBoundOAuthState(
  rawState: string | null | undefined,
  cookieNonce: string | null | undefined,
): { ok: true; next: string } | { ok: false } {
  if (!rawState || !cookieNonce) return { ok: false };
  try {
    const parsed = JSON.parse(rawState) as {
      v?: unknown;
      nonce?: unknown;
      next?: unknown;
    };
    if (
      parsed?.v !== 1 ||
      typeof parsed.nonce !== "string" ||
      !parsed.nonce ||
      typeof parsed.next !== "string"
    ) {
      return { ok: false };
    }
    if (!timingSafeEqualOAuthNonce(parsed.nonce, cookieNonce)) {
      return { ok: false };
    }
    return { ok: true, next: parsed.next };
  } catch {
    return { ok: false };
  }
}

export interface CreateAtprotoOAuthClientOptions {
  origin: string;
  handleResolver: string;
  stateStore: StateStore;
  sessionStore: SessionStore;
  clientName?: string;
  redirectPath?: string;
  scope?: string;
  allowHttp?: boolean;
  plcDirectoryUrl?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Creates a Worker- and Node-compatible ATProto OAuth 2.1 client using
 * `@atproto/oauth-client` and pure Web Crypto.
 */
export function createAtprotoOAuthClient(
  options: CreateAtprotoOAuthClientOptions,
): OAuthClient {
  const clientMetadata = buildOAuthClientMetadata(options.origin, {
    clientName: options.clientName,
    redirectPath: options.redirectPath,
    scope: options.scope,
  });
  const safeFetch = createSsrfSafeFetch(options.fetchImpl, {
    allowHttpLocalhost: Boolean(options.allowHttp),
  });
  return new OAuthClient({
    responseMode: "query",
    clientMetadata,
    handleResolver: options.handleResolver,
    stateStore: options.stateStore,
    sessionStore: options.sessionStore,
    runtimeImplementation: createWebCryptoRuntimeImplementation(),
    allowHttp: options.allowHttp,
    plcDirectoryUrl: options.plcDirectoryUrl,
    fetch: safeFetch,
  });
}
