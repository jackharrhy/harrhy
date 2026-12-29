import { type AsyncKvAdapter, type PdsSession } from "@harrhy/atproto";
import { CORS_HEADERS, createCorsMiddleware } from "@harrhy/orbit/http";
import { timingSafeEqualString } from "@harrhy/orbit/std";
import { checkRateLimit, clientRateLimitKey } from "./rate-limit.ts";

export const oauthCorsMiddleware = createCorsMiddleware();

const CLIENT_KEY_PREFIX = "mcp-oauth-client:";
const CODE_KEY_PREFIX = "mcp-oauth-code:";
const REFRESH_KEY_PREFIX = "mcp-oauth-refresh:";

const ACCESS_TOKEN_TTL_SEC = 3600;
const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const AUTHORIZE_CSRF_TTL_MS = 15 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_REGISTER_BODY_BYTES = 16 * 1024;
const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

const ALLOWED_MCP_RESOURCES = new Set([
  "https://siliconharbour.dev/mcp",
  "https://api.harrhy.xyz/mcp",
]);

export interface McpAccessTokenPayload {
  readonly typ: "mcp_access";
  readonly sub: string;
  readonly handle: string;
  readonly client_id: string;
  readonly scope: string;
  readonly resource: string;
  readonly exp: number;
}

export interface OAuthAuthorizePageProps {
  readonly handle: string;
  readonly did: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly redirectHost: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly scope: string;
  readonly resource: string;
  readonly csrfToken: string;
}

interface RegisteredOAuthClient {
  readonly client_id: string;
  readonly client_name: string;
  readonly redirect_uris: readonly string[];
  readonly grant_types: readonly string[];
  readonly response_types: readonly string[];
  readonly token_endpoint_auth_method: "none";
  readonly client_id_issued_at: number;
}

interface StoredAuthCode {
  readonly did: string;
  readonly handle: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scope: string;
  readonly resource: string;
  readonly exp: number;
}

interface StoredRefreshToken {
  readonly did: string;
  readonly handle: string;
  readonly clientId: string;
  readonly scope: string;
  readonly resource: string;
  readonly exp: number;
}

interface AuthorizeCsrfBinding {
  readonly did: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly state: string;
  readonly scope: string;
  readonly resource: string;
}

export interface CliLoginCsrfBinding {
  readonly did: string;
  readonly port: number;
  readonly state: string;
}

export interface OAuthAsDeps {
  readonly getSession: (request: Request) => Promise<PdsSession | null>;
  readonly getSessionSecret: () => string;
  readonly getAuthKv?: () => AsyncKvAdapter;
  readonly renderOAuthAuthorizeHtml?: (
    props: OAuthAuthorizePageProps,
  ) => Promise<Response>;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array {
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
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

async function sealHmacJson(body: unknown, secret: string): Promise<string> {
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(body)));
  const key = await hmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
  );
  return `${payload}.${toBase64Url(sig)}`;
}

async function unsealHmacJson<T>(
  token: string,
  secret: string,
): Promise<T | null> {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sigPart = token.slice(dot + 1);
  if (!sigPart) return null;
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
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function normalizeResourceUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

export async function sealMcpAccessToken(
  input: {
    readonly sub: string;
    readonly handle: string;
    readonly client_id: string;
    readonly scope: string;
    readonly resource: string;
  },
  secret: string,
  ttlSeconds = ACCESS_TOKEN_TTL_SEC,
): Promise<string> {
  const payload: McpAccessTokenPayload = {
    typ: "mcp_access",
    sub: input.sub,
    handle: input.handle,
    client_id: input.client_id,
    scope: input.scope,
    resource: normalizeResourceUrl(input.resource),
    exp: Date.now() + ttlSeconds * 1000,
  };
  return sealHmacJson(payload, secret);
}

export async function unsealMcpAccessToken(
  token: string,
  secret: string,
  expectedResource?: string,
  nowMs = Date.now(),
): Promise<McpAccessTokenPayload | null> {
  const parsed = await unsealHmacJson<Partial<McpAccessTokenPayload>>(
    token,
    secret,
  );
  if (
    !parsed ||
    parsed.typ !== "mcp_access" ||
    typeof parsed.sub !== "string" ||
    !parsed.sub ||
    typeof parsed.handle !== "string" ||
    !parsed.handle ||
    typeof parsed.client_id !== "string" ||
    !parsed.client_id ||
    typeof parsed.scope !== "string" ||
    typeof parsed.resource !== "string" ||
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp) ||
    nowMs > parsed.exp
  ) {
    return null;
  }
  const boundResource = normalizeResourceUrl(parsed.resource);
  if (expectedResource) {
    if (
      !boundResource ||
      boundResource !== normalizeResourceUrl(expectedResource)
    ) {
      return null;
    }
  }
  return {
    typ: "mcp_access",
    sub: parsed.sub,
    handle: parsed.handle,
    client_id: parsed.client_id,
    scope: parsed.scope,
    resource: boundResource,
    exp: parsed.exp,
  };
}

async function sealAuthorizeCsrfToken(
  binding: AuthorizeCsrfBinding,
  secret: string,
): Promise<string> {
  return sealHmacJson(
    {
      typ: "oauth_authorize_csrf",
      ...binding,
      exp: Date.now() + AUTHORIZE_CSRF_TTL_MS,
    },
    secret,
  );
}

async function verifyAuthorizeCsrfToken(
  token: string,
  expected: AuthorizeCsrfBinding,
  secret: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!token) return false;
  const parsed = await unsealHmacJson<
    Partial<AuthorizeCsrfBinding> & { typ?: unknown; exp?: unknown }
  >(token, secret);
  if (
    !parsed ||
    parsed.typ !== "oauth_authorize_csrf" ||
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp) ||
    nowMs > parsed.exp
  ) {
    return false;
  }
  return (
    parsed.did === expected.did &&
    parsed.clientId === expected.clientId &&
    parsed.redirectUri === expected.redirectUri &&
    parsed.codeChallenge === expected.codeChallenge &&
    parsed.state === expected.state &&
    parsed.scope === expected.scope &&
    parsed.resource === expected.resource
  );
}

export async function sealCliLoginCsrfToken(
  binding: CliLoginCsrfBinding,
  secret: string,
): Promise<string> {
  return sealHmacJson(
    {
      typ: "cli_login_csrf",
      ...binding,
      exp: Date.now() + AUTHORIZE_CSRF_TTL_MS,
    },
    secret,
  );
}

export async function verifyCliLoginCsrfToken(
  token: string,
  expected: CliLoginCsrfBinding,
  secret: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!token) return false;
  const parsed = await unsealHmacJson<
    Partial<CliLoginCsrfBinding> & { typ?: unknown; exp?: unknown }
  >(token, secret);
  if (
    !parsed ||
    parsed.typ !== "cli_login_csrf" ||
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp) ||
    nowMs > parsed.exp
  ) {
    return false;
  }
  return (
    parsed.did === expected.did &&
    parsed.port === expected.port &&
    parsed.state === expected.state
  );
}

function randomToken(prefix: string, byteLen = 32): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return `${prefix}${toBase64Url(bytes)}`;
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return toBase64Url(new Uint8Array(digest));
}

async function takeKv(kv: AsyncKvAdapter, key: string): Promise<string | null> {
  if (kv.take) {
    return await Promise.resolve(kv.take(key));
  }
  const raw = await Promise.resolve(kv.get(key));
  if (raw !== null) {
    await Promise.resolve(kv.del(key));
  }
  return raw;
}

async function readBoundedText(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; tooLarge: boolean }> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await request.body?.cancel().catch(() => {});
      return { ok: false, tooLarge: true };
    }
  }
  if (!request.body) {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      return { ok: false, tooLarge: true };
    }
    return { ok: true, text };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

function oauthJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

function oauthError(
  error: string,
  description: string,
  status = 400,
): Response {
  return oauthJson({ error, error_description: description }, status);
}

export function oauthCorsPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function isValidRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.hash) return false;
  if (parsed.protocol === "https:") return true;
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]")
  ) {
    return true;
  }
  return false;
}

async function loadClient(
  kv: AsyncKvAdapter,
  clientId: string,
): Promise<RegisteredOAuthClient | null> {
  if (!clientId || clientId.length > 160) return null;
  const raw = await Promise.resolve(kv.get(`${CLIENT_KEY_PREFIX}${clientId}`));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RegisteredOAuthClient;
  } catch {
    return null;
  }
}

export function handleOAuthServerMetadata(url: URL): Response {
  const issuer = url.origin;
  return new Response(
    JSON.stringify(
      {
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        registration_endpoint: `${issuer}/oauth/register`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        scopes_supported: ["mcp"],
      },
      null,
      2,
    ),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}

export async function handleOAuthRegister(
  request: Request,
  kv?: AsyncKvAdapter,
): Promise<Response> {
  if (!kv) {
    return oauthError("server_error", "OAuth storage is not configured.", 503);
  }
  const limit = checkRateLimit(
    clientRateLimitKey(request, "oauth-register"),
    20,
    60_000,
  );
  if (!limit.allowed) {
    return oauthError(
      "temporarily_unavailable",
      "Too many client registration requests. Try again shortly.",
      429,
    );
  }

  const bounded = await readBoundedText(request, MAX_REGISTER_BODY_BYTES);
  if (!bounded.ok) {
    return oauthError(
      "invalid_client_metadata",
      "Registration payload exceeds 16 KB limit.",
      413,
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(bounded.text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return oauthError("invalid_client_metadata", "JSON object required.");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return oauthError("invalid_client_metadata", "Malformed JSON body.");
  }

  const rawUris = body.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0 || rawUris.length > 10) {
    return oauthError(
      "invalid_redirect_uri",
      "redirect_uris must be a non-empty array of 1-10 valid HTTPS or localhost URLs.",
    );
  }
  const redirectUris: string[] = [];
  for (const uri of rawUris) {
    if (!isValidRedirectUri(uri)) {
      return oauthError(
        "invalid_redirect_uri",
        "Each redirect_uri must be a valid HTTPS or localhost URL without a fragment.",
      );
    }
    if (!redirectUris.includes(uri)) redirectUris.push(uri);
  }

  const clientName =
    typeof body.client_name === "string" && body.client_name.trim()
      ? body.client_name.trim().slice(0, 120)
      : "MCP Client";
  const clientId = randomToken("mcp_", 18);
  const record: RegisteredOAuthClient = {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
  await Promise.resolve(
    kv.put(`${CLIENT_KEY_PREFIX}${clientId}`, JSON.stringify(record)),
  );
  return oauthJson(record, 201);
}

interface ValidatedAuthorizeParams {
  readonly client: RegisteredOAuthClient;
  readonly redirectUri: string;
  readonly redirectHost: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
  readonly scope: string;
  readonly resource: string;
}

async function validateAuthorizeParams(
  params: URLSearchParams | FormData,
  kv: AsyncKvAdapter,
): Promise<
  | { readonly ok: true; readonly data: ValidatedAuthorizeParams }
  | { readonly ok: false; readonly response: Response }
> {
  const get = (k: string) => {
    const v = params.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const responseType = get("response_type") || "code";
  if (responseType !== "code") {
    return {
      ok: false,
      response: new Response("Unsupported response_type (expected code).", {
        status: 400,
      }),
    };
  }
  const clientId = get("client_id");
  const client = await loadClient(kv, clientId);
  if (!client) {
    return {
      ok: false,
      response: new Response("Unknown or unregistered client_id.", {
        status: 400,
      }),
    };
  }
  const redirectUri = get("redirect_uri");
  if (!redirectUri || !client.redirect_uris.includes(redirectUri)) {
    return {
      ok: false,
      response: new Response("Invalid or unregistered redirect_uri.", {
        status: 400,
      }),
    };
  }
  const codeChallenge = get("code_challenge");
  const codeChallengeMethod = get("code_challenge_method") || "S256";
  if (
    codeChallengeMethod !== "S256" ||
    codeChallenge.length < 43 ||
    codeChallenge.length > 128 ||
    !/^[A-Za-z0-9_-]+$/.test(codeChallenge)
  ) {
    return {
      ok: false,
      response: new Response(
        "PKCE S256 code_challenge is required (43-128 base64url chars).",
        { status: 400 },
      ),
    };
  }
  const rawResource = get("resource").slice(0, 256);
  const resource = rawResource ? normalizeResourceUrl(rawResource) : "";
  if (!resource || !ALLOWED_MCP_RESOURCES.has(resource)) {
    return {
      ok: false,
      response: new Response("Invalid or unsupported resource.", {
        status: 400,
      }),
    };
  }
  return {
    ok: true,
    data: {
      client,
      redirectUri,
      redirectHost: new URL(redirectUri).host,
      state: get("state").slice(0, 512),
      codeChallenge,
      codeChallengeMethod: "S256",
      scope: get("scope").slice(0, 200) || "mcp",
      resource,
    },
  };
}

export async function handleOAuthAuthorizeGet(
  request: Request,
  url: URL,
  deps: OAuthAsDeps,
): Promise<Response> {
  const kv = deps.getAuthKv?.();
  if (!kv || !deps.renderOAuthAuthorizeHtml) {
    return new Response("OAuth authorization server is not enabled.", {
      status: 503,
    });
  }
  const validated = await validateAuthorizeParams(url.searchParams, kv);
  if (!validated.ok) return validated.response;

  const session = await deps.getSession(request);
  if (!session) {
    const returnHere = `${url.pathname}${url.search}`;
    return Response.redirect(
      `${url.origin}/login?next=${encodeURIComponent(returnHere)}`,
      303,
    );
  }

  const d = validated.data;
  const csrfToken = await sealAuthorizeCsrfToken(
    {
      did: session.did,
      clientId: d.client.client_id,
      redirectUri: d.redirectUri,
      codeChallenge: d.codeChallenge,
      state: d.state,
      scope: d.scope,
      resource: d.resource,
    },
    deps.getSessionSecret(),
  );
  return deps.renderOAuthAuthorizeHtml({
    handle: session.handle,
    did: session.did,
    clientId: d.client.client_id,
    clientName: d.client.client_name,
    redirectUri: d.redirectUri,
    redirectHost: d.redirectHost,
    state: d.state,
    codeChallenge: d.codeChallenge,
    codeChallengeMethod: d.codeChallengeMethod,
    scope: d.scope,
    resource: d.resource,
    csrfToken,
  });
}

export async function handleOAuthAuthorizePost(
  request: Request,
  url: URL,
  deps: OAuthAsDeps,
): Promise<Response> {
  const kv = deps.getAuthKv?.();
  if (!kv) {
    return new Response("OAuth authorization server is not enabled.", {
      status: 503,
    });
  }
  const bounded = await readBoundedText(request, MAX_REGISTER_BODY_BYTES);
  if (!bounded.ok) {
    return new Response("Authorization payload exceeds 16 KB limit.", {
      status: 413,
    });
  }
  const ct = (request.headers.get("Content-Type") ?? "").toLowerCase();
  const form: URLSearchParams | FormData = ct.includes("multipart/form-data")
    ? await new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: bounded.text,
      }).formData()
    : new URLSearchParams(bounded.text);
  const validated = await validateAuthorizeParams(form, kv);
  if (!validated.ok) return validated.response;

  const session = await deps.getSession(request);
  if (!session) {
    const retry = new URL("/oauth/authorize", url.origin);
    retry.searchParams.set("response_type", "code");
    retry.searchParams.set("client_id", validated.data.client.client_id);
    retry.searchParams.set("redirect_uri", validated.data.redirectUri);
    retry.searchParams.set("code_challenge", validated.data.codeChallenge);
    retry.searchParams.set("code_challenge_method", "S256");
    if (validated.data.state)
      retry.searchParams.set("state", validated.data.state);
    if (validated.data.scope)
      retry.searchParams.set("scope", validated.data.scope);
    if (validated.data.resource) {
      retry.searchParams.set("resource", validated.data.resource);
    }
    return Response.redirect(
      `${url.origin}/login?next=${encodeURIComponent(`${retry.pathname}${retry.search}`)}`,
      303,
    );
  }

  const d = validated.data;
  const csrfToken = String(form.get("csrf_token") ?? "").trim();
  const csrfOk = await verifyAuthorizeCsrfToken(
    csrfToken,
    {
      did: session.did,
      clientId: d.client.client_id,
      redirectUri: d.redirectUri,
      codeChallenge: d.codeChallenge,
      state: d.state,
      scope: d.scope,
      resource: d.resource,
    },
    deps.getSessionSecret(),
  );
  if (!csrfOk) {
    return new Response("Invalid or expired authorization form token.", {
      status: 403,
    });
  }

  const cb = new URL(d.redirectUri);
  const decision = String(form.get("decision") ?? "approve").trim();
  if (decision !== "approve") {
    cb.searchParams.set("error", "access_denied");
    if (d.state) cb.searchParams.set("state", d.state);
    return Response.redirect(cb.toString(), 303);
  }

  const code = randomToken("mcpc_", 32);
  const stored: StoredAuthCode = {
    did: session.did,
    handle: session.handle,
    clientId: d.client.client_id,
    redirectUri: d.redirectUri,
    codeChallenge: d.codeChallenge,
    scope: d.scope,
    resource: d.resource,
    exp: Date.now() + AUTH_CODE_TTL_MS,
  };
  await Promise.resolve(
    kv.put(`${CODE_KEY_PREFIX}${code}`, JSON.stringify(stored)),
  );
  cb.searchParams.set("code", code);
  if (d.state) cb.searchParams.set("state", d.state);
  return Response.redirect(cb.toString(), 303);
}

async function parseTokenParams(
  request: Request,
): Promise<
  | { readonly ok: true; readonly params: Map<string, string> }
  | { readonly ok: false; readonly response: Response }
> {
  const out = new Map<string, string>();
  let basicClientId: string | null = null;
  const authHeader = request.headers.get("Authorization");
  if (authHeader !== null && /^\s*Basic(?:\s|$)/i.test(authHeader)) {
    const match = /^\s*Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(authHeader);
    if (!match) {
      return {
        ok: false,
        response: oauthError(
          "invalid_client",
          "Malformed Authorization Basic header.",
          401,
        ),
      };
    }
    try {
      const decoded = atob(match[1]!);
      const colon = decoded.indexOf(":");
      if (colon < 0) {
        return {
          ok: false,
          response: oauthError(
            "invalid_client",
            "Malformed Authorization Basic credentials.",
            401,
          ),
        };
      }
      const rawClientId = decoded.slice(0, colon);
      const decodedClientId = decodeURIComponent(rawClientId);
      if (!decodedClientId) {
        return {
          ok: false,
          response: oauthError(
            "invalid_client",
            "Empty client_id in Authorization Basic header.",
            401,
          ),
        };
      }
      basicClientId = decodedClientId;
      out.set("client_id", decodedClientId);
    } catch {
      return {
        ok: false,
        response: oauthError(
          "invalid_client",
          "Malformed Authorization Basic header.",
          401,
        ),
      };
    }
  }
  const bounded = await readBoundedText(request, MAX_REGISTER_BODY_BYTES);
  if (!bounded.ok) {
    return {
      ok: false,
      response: oauthError(
        "invalid_request",
        "Request body exceeds 16 KB limit.",
        413,
      ),
    };
  }
  const ct = (request.headers.get("Content-Type") ?? "").toLowerCase();
  if (ct.includes("application/json")) {
    try {
      const parsed = JSON.parse(bounded.text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {
          ok: false,
          response: oauthError(
            "invalid_request",
            "Could not parse token request body.",
          ),
        };
      }
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string") {
          if (
            k === "client_id" &&
            basicClientId !== null &&
            v !== basicClientId
          ) {
            return {
              ok: false,
              response: oauthError(
                "invalid_request",
                "client_id in Authorization header does not match body client_id.",
                400,
              ),
            };
          }
          out.set(k, v);
        }
      }
      return { ok: true, params: out };
    } catch {
      return {
        ok: false,
        response: oauthError(
          "invalid_request",
          "Could not parse token request body.",
        ),
      };
    }
  }
  try {
    const sp = new URLSearchParams(bounded.text);
    for (const [k, v] of sp.entries()) {
      if (k === "client_id" && basicClientId !== null && v !== basicClientId) {
        return {
          ok: false,
          response: oauthError(
            "invalid_request",
            "client_id in Authorization header does not match body client_id.",
            400,
          ),
        };
      }
      out.set(k, v);
    }
    return { ok: true, params: out };
  } catch {
    return {
      ok: false,
      response: oauthError(
        "invalid_request",
        "Could not parse token request body.",
      ),
    };
  }
}

async function issueTokenPair(
  kv: AsyncKvAdapter,
  sessionSecret: string,
  grant: {
    readonly did: string;
    readonly handle: string;
    readonly clientId: string;
    readonly scope: string;
    readonly resource: string;
  },
): Promise<Response> {
  const accessToken = await sealMcpAccessToken(
    {
      sub: grant.did,
      handle: grant.handle,
      client_id: grant.clientId,
      scope: grant.scope || "mcp",
      resource: grant.resource,
    },
    sessionSecret,
    ACCESS_TOKEN_TTL_SEC,
  );
  const refreshToken = randomToken("mcpr_", 32);
  const refreshHash = await sha256Base64Url(refreshToken);
  const storedRefresh: StoredRefreshToken = {
    did: grant.did,
    handle: grant.handle,
    clientId: grant.clientId,
    scope: grant.scope,
    resource: grant.resource,
    exp: Date.now() + REFRESH_TOKEN_TTL_MS,
  };
  await Promise.resolve(
    kv.put(
      `${REFRESH_KEY_PREFIX}${refreshHash}`,
      JSON.stringify(storedRefresh),
    ),
  );
  return oauthJson({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SEC,
    refresh_token: refreshToken,
    scope: grant.scope || "mcp",
  });
}

export async function handleOAuthToken(
  request: Request,
  kv: AsyncKvAdapter | undefined,
  sessionSecret: string,
): Promise<Response> {
  if (!kv) {
    return oauthError("server_error", "OAuth storage is not configured.", 503);
  }
  const limit = checkRateLimit(
    clientRateLimitKey(request, "oauth-token"),
    60,
    60_000,
  );
  if (!limit.allowed) {
    return oauthError(
      "temporarily_unavailable",
      "Too many token requests. Try again shortly.",
      429,
    );
  }

  const parsed = await parseTokenParams(request);
  if (!parsed.ok) return parsed.response;
  const params = parsed.params;

  const grantType = params.get("grant_type") ?? "";
  if (grantType === "authorization_code") {
    const code = params.get("code") ?? "";
    const redirectUri = params.get("redirect_uri") ?? "";
    const codeVerifier = params.get("code_verifier") ?? "";
    const clientId = params.get("client_id") ?? "";
    if (!code || !redirectUri || !codeVerifier || !clientId) {
      return oauthError(
        "invalid_request",
        "code, redirect_uri, code_verifier, and client_id are required.",
      );
    }
    if (!PKCE_VERIFIER_RE.test(codeVerifier)) {
      return oauthError(
        "invalid_request",
        "code_verifier must be 43-128 unreserved characters (RFC 7636 §4.1).",
      );
    }

    const codeKey = `${CODE_KEY_PREFIX}${code}`;
    // Single-use: atomically read and burn before validating PKCE.
    const raw = await takeKv(kv, codeKey);
    if (!raw) {
      return oauthError(
        "invalid_grant",
        "Authorization code is invalid or expired.",
      );
    }

    let stored: StoredAuthCode;
    try {
      stored = JSON.parse(raw) as StoredAuthCode;
    } catch {
      return oauthError("invalid_grant", "Malformed authorization code.");
    }
    if (Date.now() > stored.exp) {
      return oauthError("invalid_grant", "Authorization code has expired.");
    }
    if (clientId !== stored.clientId) {
      return oauthError("invalid_client", "client_id does not match.", 401);
    }
    const client = await loadClient(kv, stored.clientId);
    if (!client) {
      return oauthError(
        "invalid_client",
        "Client is no longer registered.",
        401,
      );
    }
    if (redirectUri !== stored.redirectUri) {
      return oauthError("invalid_grant", "redirect_uri does not match.");
    }
    const computedChallenge = await sha256Base64Url(codeVerifier);
    if (!timingSafeEqualString(computedChallenge, stored.codeChallenge)) {
      return oauthError("invalid_grant", "PKCE code_verifier mismatch.");
    }
    return issueTokenPair(kv, sessionSecret, stored);
  }

  if (grantType === "refresh_token") {
    const refreshToken = params.get("refresh_token") ?? "";
    const clientId = params.get("client_id") ?? "";
    if (!refreshToken || !clientId) {
      return oauthError(
        "invalid_request",
        "refresh_token and client_id are required.",
      );
    }
    const refreshHash = await sha256Base64Url(refreshToken);
    const refreshKey = `${REFRESH_KEY_PREFIX}${refreshHash}`;
    // Rotate refresh token atomically on every use.
    const raw = await takeKv(kv, refreshKey);
    if (!raw) {
      return oauthError(
        "invalid_grant",
        "Refresh token is invalid or revoked.",
      );
    }
    let stored: StoredRefreshToken;
    try {
      stored = JSON.parse(raw) as StoredRefreshToken;
    } catch {
      return oauthError("invalid_grant", "Malformed refresh token.");
    }
    if (Date.now() > stored.exp) {
      return oauthError("invalid_grant", "Refresh token has expired.");
    }
    if (clientId !== stored.clientId) {
      return oauthError("invalid_client", "client_id does not match.", 401);
    }
    const client = await loadClient(kv, stored.clientId);
    if (!client) {
      return oauthError(
        "invalid_client",
        "Client is no longer registered.",
        401,
      );
    }
    return issueTokenPair(kv, sessionSecret, stored);
  }

  return oauthError(
    "unsupported_grant_type",
    "Supported grant_type values: authorization_code, refresh_token.",
  );
}

export async function handleOAuthRevoke(
  request: Request,
  kv?: AsyncKvAdapter,
): Promise<Response> {
  if (!kv) {
    return oauthError("server_error", "OAuth storage is not configured.", 503);
  }
  const limit = checkRateLimit(
    clientRateLimitKey(request, "oauth-revoke"),
    60,
    60_000,
  );
  if (!limit.allowed) {
    return oauthError(
      "temporarily_unavailable",
      "Too many revocation requests. Try again shortly.",
      429,
    );
  }

  const parsed = await parseTokenParams(request);
  if (!parsed.ok) return parsed.response;
  const token = parsed.params.get("token")?.trim() ?? "";
  if (!token) {
    return oauthError("invalid_request", "token is required.");
  }

  const refreshHash = await sha256Base64Url(token);
  await Promise.resolve(kv.del(`${REFRESH_KEY_PREFIX}${refreshHash}`));
  return oauthJson({ ok: true }, 200);
}
