import { DurableObject } from "cloudflare:workers";
import type { AtprotoJsonObject, PdsSession } from "@harrhy/atproto";
import { DurableObjectKVStore, type DurableSqlStorage } from "@harrhy/orbit";
import type { HubEnv } from "../env.ts";

/**
 * Durable SQLite KV store exposed via native Cloudflare DO RPC, backing:
 * 1. ATProto OAuth state & DPoP session persistence (`@atproto/oauth-client`),
 * 2. ATProto Space webhook registration tokens, and
 * 3. Local dev-mode PDS accounts, public records, and ATProto Space records.
 */
export class AuthStoreOrbObject extends DurableObject<HubEnv> {
  private readonly kv: DurableObjectKVStore;

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.kv = new DurableObjectKVStore(
      ctx.storage.sql as unknown as DurableSqlStorage,
    );
  }

  private pruneExpiredByPrefix(prefix: string): void {
    const now = Date.now();
    for (const row of this.kv.list(prefix)) {
      try {
        const parsed = JSON.parse(row.value) as { exp?: number };
        if (typeof parsed.exp === "number" && now > parsed.exp) {
          this.kv.del(row.key);
        }
      } catch {
        this.kv.del(row.key);
      }
    }
  }

  private pruneExcessOAuthClients(maxClients = 500): void {
    const rows = this.kv.list("mcp-oauth-client:");
    if (rows.length <= maxClients) return;
    const ranked = rows.map((row) => {
      let issuedAt = 0;
      try {
        const parsed = JSON.parse(row.value) as {
          client_id_issued_at?: unknown;
        };
        if (
          typeof parsed.client_id_issued_at === "number" &&
          Number.isFinite(parsed.client_id_issued_at)
        ) {
          issuedAt = parsed.client_id_issued_at;
        }
      } catch {
        issuedAt = -1;
      }
      return { key: row.key, issuedAt };
    });
    ranked.sort((a, b) => a.issuedAt - b.issuedAt);
    const toRemove = ranked.length - maxClients;
    for (let i = 0; i < toRemove; i++) {
      this.kv.del(ranked[i]!.key);
    }
  }

  async kvGet(key: string): Promise<string | null> {
    if (!key) return null;
    return this.kv.get(key);
  }

  async kvPut(key: string, value: string): Promise<void> {
    if (!key) throw new Error("Missing key");
    if (key.startsWith("atproto-oauth-state:")) {
      this.pruneExpiredByPrefix("atproto-oauth-state:");
    } else if (key.startsWith("mcp-oauth-code:")) {
      this.pruneExpiredByPrefix("mcp-oauth-code:");
    } else if (key.startsWith("mcp-oauth-refresh:")) {
      this.pruneExpiredByPrefix("mcp-oauth-refresh:");
    }
    this.kv.put(key, value);
    if (key.startsWith("mcp-oauth-client:")) {
      this.pruneExcessOAuthClients(500);
    }
  }

  async kvDel(key: string): Promise<void> {
    if (key) this.kv.del(key);
  }

  async kvTake(key: string): Promise<string | null> {
    if (!key) return null;
    const value = this.kv.get(key);
    if (value !== null) {
      this.kv.del(key);
    }
    return value;
  }

  async devPdsSession(
    handle: string,
    password: string,
  ): Promise<{ ok: true; session: PdsSession } | { ok: false; error: string }> {
    if (!handle || !password) {
      return { ok: false, error: "Username and password are required" };
    }
    const key = `dev-account:${handle.toLowerCase()}`;
    const existingRaw = this.kv.get(key);
    let account: { did: string; handle: string; password: string };
    if (existingRaw) {
      account = JSON.parse(existingRaw) as {
        did: string;
        handle: string;
        password: string;
      };
      if (account.password !== password) {
        return { ok: false, error: "Invalid password" };
      }
    } else {
      const slug = handle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "")
        .slice(0, 20);
      account = {
        did: `did:plc:orbitdev${slug}`,
        handle: handle.toLowerCase(),
        password,
      };
      this.kv.put(key, JSON.stringify(account));
    }
    return {
      ok: true,
      session: {
        did: account.did,
        handle: account.handle,
        accessJwt: `dev-jwt-${account.did}`,
        refreshJwt: `dev-refresh-${account.did}`,
        pdsUrl: "local-dev-pds",
        isLocal: true,
        authMode: "dev",
      },
    };
  }

  async devPdsPutRecord(input: {
    did: string;
    handle?: string;
    collection: string;
    record: AtprotoJsonObject;
    rkey?: string;
  }): Promise<{ uri: string; cid: string; rkey: string }> {
    const rkey =
      input.rkey ??
      `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
    const uri = `at://${input.did}/${input.collection}/${rkey}`;
    const cid = `bafydev${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    this.kv.put(
      `dev-record:${input.collection}:${rkey}`,
      JSON.stringify({
        uri,
        cid,
        rkey,
        did: input.did,
        authorHandle: input.handle,
        value: input.record,
      }),
    );
    return { uri, cid, rkey };
  }

  async devPdsListRecords(collection: string): Promise<
    Array<{
      uri: string;
      cid: string;
      rkey: string;
      did: string;
      authorHandle?: string;
      value: AtprotoJsonObject;
    }>
  > {
    return this.kv
      .list(`dev-record:${collection}:`)
      .map(
        (row) =>
          JSON.parse(row.value) as {
            uri: string;
            cid: string;
            rkey: string;
            did: string;
            authorHandle?: string;
            value: AtprotoJsonObject;
          },
      )
      .toReversed();
  }

  async devPdsSpacePutRecord(input: {
    authority: string;
    spaceType: string;
    skey: string;
    author: string;
    collection: string;
    rkey: string;
    record: AtprotoJsonObject;
  }): Promise<{ uri: string; cid: string; rkey: string }> {
    const uri = `at:space/${input.authority}/${input.spaceType}/${input.skey}/${input.author}/${input.collection}/${input.rkey}`;
    const cid = `bafyspacedev${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    this.kv.put(
      `dev-space:${input.authority}:${input.spaceType}:${input.skey}:${input.collection}:${input.rkey}`,
      JSON.stringify({
        uri,
        cid,
        rkey: input.rkey,
        author: input.author,
        value: input.record,
      }),
    );
    return { uri, cid, rkey: input.rkey };
  }

  async devPdsSpaceDeleteRecord(input: {
    authority: string;
    spaceType: string;
    skey: string;
    collection: string;
    rkey: string;
  }): Promise<void> {
    this.kv.del(
      `dev-space:${input.authority}:${input.spaceType}:${input.skey}:${input.collection}:${input.rkey}`,
    );
  }

  async devPdsSpaceListRecords(input: {
    authority: string;
    spaceType: string;
    skey: string;
    collection: string;
  }): Promise<
    Array<{
      uri: string;
      cid: string;
      rkey: string;
      author: string;
      value: AtprotoJsonObject;
    }>
  > {
    const prefix = `dev-space:${input.authority}:${input.spaceType}:${input.skey}:${input.collection}:`;
    return this.kv.list(prefix).map((row) => JSON.parse(row.value));
  }
}
