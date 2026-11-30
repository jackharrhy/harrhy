import type { JsonObject, PdsBridge, PdsRecordResult } from "@harrhy/orbit";

export interface PdsSession {
  did: string;
  handle: string;
  accessJwt: string;
  refreshJwt: string;
  pdsUrl: string;
  isLocal: boolean;
}

export interface PdsClientOptions {
  pdsUrl: string;
  accessJwt?: string;
  fetchImpl?: typeof fetch;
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

export class AtprotoPdsClient {
  private readonly baseUrl: string;
  private readonly accessJwt?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: PdsClientOptions) {
    this.baseUrl = normalizeUrl(options.pdsUrl);
    this.accessJwt = options.accessJwt;
    this.fetchImpl = options.fetchImpl ?? fetch;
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
    };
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
    record: JsonObject,
    rkey?: string,
  ): Promise<PdsRecordResult> {
    const chosenRkey =
      rkey ?? `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
    const res = await this.fetchImpl(
      `${this.baseUrl}/xrpc/com.atproto.repo.putRecord`,
      {
        method: "POST",
        headers: this.headers({ "Content-Type": "application/json" }),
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
      throw new Error(`putRecord failed (${res.status}): ${text}`);
    }
    const body = (await res.json()) as { uri: string; cid: string };
    return { uri: body.uri, cid: body.cid, rkey: chosenRkey };
  }

  async listRecords(
    repo: string,
    collection: string,
    limit = 50,
  ): Promise<Array<{ uri: string; cid: string; value: JsonObject }>> {
    const url = new URL(`${this.baseUrl}/xrpc/com.atproto.repo.listRecords`);
    url.searchParams.set("repo", repo);
    url.searchParams.set("collection", collection);
    url.searchParams.set("limit", String(limit));
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      records?: Array<{ uri: string; cid: string; value: JsonObject }>;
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

  /** Creates a scoped `PdsBridge` bound to one caller DID for Orbit Units. */
  asBridge(did: string): PdsBridge {
    return {
      putRecord: (collection, record, rkey) =>
        this.putRecord(did, collection, record, rkey),
      listRecords: (collection, repoDid) =>
        this.listRecords(repoDid ?? did, collection),
      uploadBlob: (bytes, mimeType) => this.uploadBlob(bytes, mimeType),
    };
  }
}
