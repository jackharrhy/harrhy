import type { AtprotoJsonObject } from "./lexicons.ts";
import { assertSafePublicUrl, createSsrfSafeFetch } from "./ssrf.ts";

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export interface PdsSession {
  did: string;
  handle: string;
  accessJwt: string;
  refreshJwt: string;
  pdsUrl: string;
  isLocal: boolean;
  authMode?: "dev" | "password" | "oauth";
}

export interface PdsRecordResult {
  uri: string;
  cid: string;
  rkey: string;
}

export class AtprotoAuthExpiredError extends Error {
  constructor(message = "ATProto session token has expired") {
    super(message);
    this.name = "AtprotoAuthExpiredError";
  }
}

export interface PdsSessionTokens {
  accessJwt: string;
  refreshJwt: string;
}

export interface PdsClientOptions {
  pdsUrl: string;
  accessJwt?: string;
  refreshJwt?: string;
  onSessionRefresh?: (tokens: PdsSessionTokens) => Promise<void> | void;
  fetchImpl?: typeof fetch;
  allowHttpLocalhost?: boolean;
  timeoutMs?: number;
}

export interface DidDocument {
  id: string;
  alsoKnownAs?: string[];
  verificationMethod?: Array<{
    id: string;
    type: string;
    controller?: string;
    publicKeyMultibase?: string;
  }>;
  service?: Array<{
    id: string;
    type: string;
    serviceEndpoint: string;
  }>;
}

function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Normalizes a friendly local username like `alice` or `@alice` into
 * `alice.harrhy.xyz`, while preserving full external handles like
 * `bob.bsky.social` or `bob.dev`.
 */
export function normalizeHandleInput(
  raw: string,
  localDomain: string,
): { handle: string; isLocal: boolean } {
  const cleaned = raw.trim().replace(/^@+/, "").toLowerCase();
  if (!cleaned) throw new Error("Handle is required");
  if (!cleaned.includes(".")) {
    return { handle: `${cleaned}.${localDomain}`, isLocal: true };
  }
  const suffix = `.${localDomain.toLowerCase()}`;
  return {
    handle: cleaned,
    isLocal: cleaned === localDomain.toLowerCase() || cleaned.endsWith(suffix),
  };
}

/** Formats a handle cleanly for UI: hides `.harrhy.xyz` on local accounts so ATProto stays invisible. */
export function displayHandle(handle: string, localDomain: string): string {
  const lower = handle.toLowerCase();
  const suffix = `.${localDomain.toLowerCase()}`;
  if (lower.endsWith(suffix)) {
    return `@${handle.slice(0, -suffix.length)}`;
  }
  return `@${handle}`;
}

/**
 * Resolves a `did:plc:*` or `did:web:*` DID Document over HTTPS.
 */
export async function resolveDidDocument(
  did: string,
  options?: {
    plcDirectoryUrl?: string;
    fetchImpl?: typeof fetch;
    allowHttpLocalhost?: boolean;
  },
): Promise<DidDocument | null> {
  const safeFetch = createSsrfSafeFetch(options?.fetchImpl, {
    allowHttpLocalhost: options?.allowHttpLocalhost,
  });
  let docUrl: string;
  if (did.startsWith("did:plc:")) {
    const base = normalizeUrl(
      options?.plcDirectoryUrl ?? "https://plc.directory",
    );
    docUrl = `${base}/${encodeURIComponent(did)}`;
  } else if (did.startsWith("did:web:")) {
    const rest = did.slice("did:web:".length);
    if (!rest) return null;
    let parts: string[];
    try {
      parts = rest.split(":").map(decodeURIComponent);
    } catch {
      return null;
    }
    const host = parts[0];
    if (!host || /[/?#@\\\s]/.test(host) || hasControlChars(host)) return null;
    const pathSegments = parts.slice(1);
    for (const seg of pathSegments) {
      if (
        !seg ||
        seg === "." ||
        seg === ".." ||
        /[/?#@\\\s]/.test(seg) ||
        hasControlChars(seg)
      ) {
        return null;
      }
    }
    const path =
      pathSegments.length > 0
        ? `/${pathSegments.map(encodeURIComponent).join("/")}/did.json`
        : "/.well-known/did.json";
    docUrl = `https://${host}${path}`;
  } else {
    return null;
  }

  try {
    assertSafePublicUrl(docUrl, {
      allowHttpLocalhost: options?.allowHttpLocalhost,
    });
    const res = await safeFetch(docUrl, {
      headers: { Accept: "application/did+ld+json, application/json" },
    });
    if (!res.ok) return null;
    const doc = (await res.json()) as DidDocument;
    return doc && doc.id === did ? doc : null;
  } catch {
    return null;
  }
}

export function extractPdsEndpoint(
  doc: DidDocument,
  options?: { allowHttpLocalhost?: boolean },
): string | null {
  const svc = doc.service?.find(
    (s) =>
      s.id === "#atproto_pds" ||
      s.id.endsWith("#atproto_pds") ||
      s.type === "AtprotoPersonalDataServer",
  );
  if (typeof svc?.serviceEndpoint !== "string") return null;
  try {
    assertSafePublicUrl(svc.serviceEndpoint, {
      allowHttpLocalhost: options?.allowHttpLocalhost,
    });
    return normalizeUrl(svc.serviceEndpoint);
  } catch {
    return null;
  }
}

export function extractHandleFromDidDoc(doc: DidDocument): string | null {
  const aka = doc.alsoKnownAs?.find((entry) => entry.startsWith("at://"));
  return aka ? aka.slice("at://".length) : null;
}

export function extractAtprotoSigningDidKey(doc: DidDocument): string | null {
  const vm = doc.verificationMethod?.find(
    (m) => m.id === "#atproto" || m.id.endsWith("#atproto"),
  );
  if (!vm?.publicKeyMultibase) return null;
  return `did:key:${vm.publicKeyMultibase}`;
}

export async function resolvePdsEndpoint(
  did: string,
  options?: {
    plcDirectoryUrl?: string;
    fetchImpl?: typeof fetch;
    allowHttpLocalhost?: boolean;
  },
): Promise<{ pdsUrl: string; handle: string | null } | null> {
  const doc = await resolveDidDocument(did, options);
  if (!doc) return null;
  const pdsUrl = extractPdsEndpoint(doc, {
    allowHttpLocalhost: options?.allowHttpLocalhost,
  });
  if (!pdsUrl) return null;
  return { pdsUrl, handle: extractHandleFromDidDoc(doc) };
}

function isExpiredTokenResponse(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 401) return false;
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    if (parsed.error === "ExpiredToken" || parsed.error === "InvalidToken") {
      return true;
    }
  } catch {
    // Fall back to substring check for non-JSON error payloads.
  }
  return bodyText.includes("ExpiredToken");
}

const DEFAULT_PDS_TIMEOUT_MS = 15_000;

function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "");
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "127.0.0.1" ||
      host === "::1"
    );
  } catch {
    return false;
  }
}

function withFetchTimeout(
  baseFetch: typeof fetch,
  timeoutMs: number,
): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const existingSignal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = existingSignal
      ? AbortSignal.any([existingSignal, timeoutSignal])
      : timeoutSignal;
    return baseFetch(input, { ...init, signal });
  }) as typeof fetch;
}

export class AtprotoPdsClient {
  private readonly baseUrl: string;
  private accessJwt?: string;
  private refreshJwt?: string;
  private readonly onSessionRefresh?: (
    tokens: PdsSessionTokens,
  ) => Promise<void> | void;
  private readonly fetchImpl: typeof fetch;

  constructor(options: PdsClientOptions) {
    this.baseUrl = normalizeUrl(options.pdsUrl);
    this.accessJwt = options.accessJwt;
    this.refreshJwt = options.refreshJwt;
    this.onSessionRefresh = options.onSessionRefresh;
    if (options.fetchImpl) {
      this.fetchImpl = options.fetchImpl;
    } else {
      const allowHttpLocalhost =
        options.allowHttpLocalhost ?? isLocalhostUrl(this.baseUrl);
      const timeoutMs = options.timeoutMs ?? DEFAULT_PDS_TIMEOUT_MS;
      this.fetchImpl = withFetchTimeout(
        createSsrfSafeFetch(undefined, { allowHttpLocalhost }),
        timeoutMs,
      );
    }
  }

  async refreshSession(
    refreshJwt = this.refreshJwt,
  ): Promise<PdsSessionTokens> {
    if (!refreshJwt) {
      throw new AtprotoAuthExpiredError("Missing refresh token");
    }
    const res = await this.fetchImpl(
      `${this.baseUrl}/xrpc/com.atproto.server.refreshSession`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${refreshJwt}` },
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (isExpiredTokenResponse(res.status, text)) {
        throw new AtprotoAuthExpiredError(
          `refreshSession failed (${res.status}): ${text || res.statusText}`,
        );
      }
      throw new Error(
        `refreshSession failed (${res.status}): ${text || res.statusText}`,
      );
    }
    const body = (await res.json()) as {
      accessJwt: string;
      refreshJwt: string;
    };
    const tokens: PdsSessionTokens = {
      accessJwt: body.accessJwt,
      refreshJwt: body.refreshJwt,
    };
    this.accessJwt = tokens.accessJwt;
    this.refreshJwt = tokens.refreshJwt;
    await this.onSessionRefresh?.(tokens);
    return tokens;
  }

  private async fetchWithAutoRefresh(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    const first = await this.fetchImpl(url, {
      ...init,
      headers: this.headers(init.headers as Record<string, string> | undefined),
    });
    if (first.ok) return first;

    const clonedText = await first
      .clone()
      .text()
      .catch(() => "");
    if (!isExpiredTokenResponse(first.status, clonedText)) {
      return first;
    }
    if (!this.refreshJwt) {
      throw new AtprotoAuthExpiredError(
        `ATProto token expired (${first.status}): ${clonedText}`,
      );
    }
    await this.refreshSession();
    return this.fetchImpl(url, {
      ...init,
      headers: this.headers(init.headers as Record<string, string> | undefined),
    });
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = { ...extra };
    if (this.accessJwt) {
      out.Authorization = `Bearer ${this.accessJwt}`;
    }
    return out;
  }

  async createSession(
    identifier: string,
    password: string,
    isLocal = true,
  ): Promise<PdsSession> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/xrpc/com.atproto.server.createSession`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Sign-in failed (${res.status}): ${text || res.statusText}`,
      );
    }
    const body = (await res.json()) as {
      did: string;
      handle: string;
      accessJwt: string;
      refreshJwt: string;
    };
    return {
      did: body.did,
      handle: body.handle,
      accessJwt: body.accessJwt,
      refreshJwt: body.refreshJwt,
      pdsUrl: this.baseUrl,
      isLocal,
      authMode: "password",
    };
  }

  async createInviteCode(adminPassword: string, useCount = 1): Promise<string> {
    const auth = `Basic ${btoa(`admin:${adminPassword}`)}`;
    const res = await this.fetchImpl(
      `${this.baseUrl}/xrpc/com.atproto.server.createInviteCode`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: auth,
        },
        body: JSON.stringify({ useCount }),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `PDS invite code creation failed (${res.status}): ${text || res.statusText}`,
      );
    }
    const body = (await res.json()) as { code?: string };
    if (!body.code) {
      throw new Error("PDS did not return an invite code");
    }
    return body.code;
  }

  async createAccount(params: {
    handle: string;
    email: string;
    password: string;
    inviteCode?: string;
  }): Promise<PdsSession> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/xrpc/com.atproto.server.createAccount`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Account creation failed (${res.status}): ${text || res.statusText}`,
      );
    }
    const body = (await res.json()) as {
      did: string;
      handle: string;
      accessJwt: string;
      refreshJwt: string;
    };
    return {
      did: body.did,
      handle: body.handle,
      accessJwt: body.accessJwt,
      refreshJwt: body.refreshJwt,
      pdsUrl: this.baseUrl,
      isLocal: true,
      authMode: "password",
    };
  }

  async resolveHandle(handle: string): Promise<string | null> {
    const url = new URL(
      `${this.baseUrl}/xrpc/com.atproto.identity.resolveHandle`,
    );
    url.searchParams.set("handle", handle);
    const res = await this.fetchImpl(url);
    if (!res.ok) return null;
    const body = (await res.json()) as { did?: string };
    return typeof body.did === "string" ? body.did : null;
  }

  async putRecord(
    repo: string,
    collection: string,
    record: AtprotoJsonObject,
    rkey?: string,
  ): Promise<PdsRecordResult> {
    const chosenRkey =
      rkey ?? `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
    const res = await this.fetchWithAutoRefresh(
      `${this.baseUrl}/xrpc/com.atproto.repo.putRecord`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo,
          collection,
          rkey: chosenRkey,
          record: { $type: collection, ...record },
        }),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (isExpiredTokenResponse(res.status, text)) {
        throw new AtprotoAuthExpiredError(
          `putRecord failed (${res.status}): ${text}`,
        );
      }
      throw new Error(`putRecord failed (${res.status}): ${text}`);
    }
    const body = (await res.json()) as { uri: string; cid: string };
    return { uri: body.uri, cid: body.cid, rkey: chosenRkey };
  }

  async deleteRecord(
    repo: string,
    collection: string,
    rkey: string,
  ): Promise<void> {
    const res = await this.fetchWithAutoRefresh(
      `${this.baseUrl}/xrpc/com.atproto.repo.deleteRecord`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo, collection, rkey }),
      },
    );
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => "");
      if (isExpiredTokenResponse(res.status, text)) {
        throw new AtprotoAuthExpiredError(
          `deleteRecord failed (${res.status}): ${text}`,
        );
      }
      throw new Error(`deleteRecord failed (${res.status}): ${text}`);
    }
  }

  async listRecords(
    repo: string,
    collection: string,
    limit = 50,
  ): Promise<Array<{ uri: string; cid: string; value: AtprotoJsonObject }>> {
    const url = new URL(`${this.baseUrl}/xrpc/com.atproto.repo.listRecords`);
    url.searchParams.set("repo", repo);
    url.searchParams.set("collection", collection);
    url.searchParams.set("limit", String(limit));
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      records?: Array<{ uri: string; cid: string; value: AtprotoJsonObject }>;
    };
    return Array.isArray(body.records) ? body.records : [];
  }

  async uploadBlob(
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<{ cid: string; mimeType: string; size: number }> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/xrpc/com.atproto.repo.uploadBlob`,
      {
        method: "POST",
        headers: this.headers({ "Content-Type": mimeType }),
        body: bytes as unknown as BodyInit,
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`uploadBlob failed (${res.status}): ${text}`);
    }
    const body = (await res.json()) as {
      blob: { ref: { $link: string }; mimeType: string; size: number };
    };
    return {
      cid: body.blob.ref.$link,
      mimeType: body.blob.mimeType,
      size: body.blob.size,
    };
  }
}
