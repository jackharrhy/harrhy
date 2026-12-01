import type { Database, MigrationDescriptor } from "remix/data-table";
import {
  createMigrationRegistry,
  type MigrationRegistry,
} from "remix/data-table/migrations";
import { parse, type InferOutput, type Schema } from "remix/data-schema";
import {
  createSqliteDatabase,
  type SqliteDatabaseClient,
} from "remix/data-table/sqlite";
import { createDurableObjectSqliteClient } from "./do-sqlite.ts";
import type { JsonValue } from "./delta.ts";
import type { DurableSqlStorage } from "./store.ts";
import {
  hasRole,
  type PdsBridge,
  type Principal,
  type SpaceRole,
} from "./unit.ts";
import {
  OrbitAuthError,
  type SpaceInvite,
  type SpaceMember,
  type SpaceMeta,
} from "./space.ts";

export interface SpaceActor {
  readonly did: string;
  readonly handle: string;
}

export type SpaceViewsMap = Record<string, (db: Database) => unknown>;

export interface SpaceMethodDef<
  TInputSchema extends Schema<unknown, unknown> = Schema<unknown, unknown>,
  TResult = unknown,
  TViewName extends string = string,
> {
  /** Allow unauthenticated / non-member callers (e.g. public form submissions). */
  public?: boolean;
  input?: TInputSchema;
  run(
    ctx: SchemaSpaceContext<TViewName>,
    input: InferOutput<TInputSchema>,
  ): Promise<TResult> | TResult;
}

export function spaceMethod<
  TInputSchema extends Schema<unknown, unknown>,
  TResult = unknown,
  TViewName extends string = string,
>(
  input: TInputSchema,
  run: (
    ctx: SchemaSpaceContext<TViewName>,
    input: InferOutput<TInputSchema>,
  ) => Promise<TResult> | TResult,
  options?: { public?: boolean },
): SpaceMethodDef<TInputSchema, TResult, TViewName> {
  return { input, run, public: options?.public };
}

export interface SchemaSpaceContext<TViewName extends string = string> {
  readonly db: Database;
  readonly principal: Principal;
  readonly role: SpaceRole;
  readonly pds?: PdsBridge;
  require(minRole: SpaceRole): void;
  invalidate(...viewNames: TViewName[]): void;
}

export interface SpaceDefinition<
  TViews extends SpaceViewsMap = SpaceViewsMap,
  TMethods extends Record<
    string,
    SpaceMethodDef<any, any, Extract<keyof TViews, string>>
  > = Record<string, SpaceMethodDef<any, any, Extract<keyof TViews, string>>>,
  TEphemeral extends JsonValue = JsonValue,
> {
  readonly id: string;
  readonly migrations: MigrationDescriptor[];
  readonly views: TViews;
  readonly methods: TMethods;
  readonly _ephemeralBrand?: TEphemeral;
}

/**
 * Defines a schema-first `@harrhy/orbit` Space backed by `remix/data-table`
 * SQLite tables, versioned migrations, `remix/data-schema` validated RPC,
 * and reactive `views` broadcast to subscribed peers.
 */
export function defineSpace<
  TViews extends SpaceViewsMap,
  TMethods extends Record<
    string,
    SpaceMethodDef<any, any, Extract<keyof TViews, string>>
  >,
  TEphemeral extends JsonValue = JsonValue,
>(
  def: Omit<SpaceDefinition<TViews, TMethods, TEphemeral>, "_ephemeralBrand">,
): SpaceDefinition<TViews, TMethods, TEphemeral> {
  return def;
}

export type SchemaSpaceServerMessage =
  | {
      type: "snapshot";
      meta: SpaceMeta;
      members: SpaceMember[];
      views: Record<string, unknown>;
      ephemeral: Record<
        string,
        { handle: string; payload: JsonValue; at: number }
      >;
    }
  | { type: "view"; name: string; data: unknown }
  | { type: "members"; members: SpaceMember[] }
  | {
      type: "ephemeral";
      did: string;
      handle: string;
      payload: JsonValue;
      at: number;
    }
  | { type: "ephemeral-leave"; did: string }
  | { type: "rpc-result"; id: string; ok: true; result: unknown }
  | { type: "rpc-result"; id: string; ok: false; error: string };

export type SchemaSpaceClientMessage =
  | { type: "rpc"; id: string; method: string; arg?: unknown }
  | { type: "ephemeral"; payload: JsonValue };

export interface SchemaSpacePeerSink {
  readonly did: string;
  readonly handle: string;
  /** Optional per-connection identifier so multiple tabs for the same user stay distinct in ephemeral presence. */
  readonly peerId?: string;
  send(message: SchemaSpaceServerMessage): void;
}

const CORE_MIGRATION: MigrationDescriptor = {
  id: "0000",
  name: "orbit_core_tables",
  up: `
    CREATE TABLE IF NOT EXISTS _orbit_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS _orbit_members (
      did TEXT PRIMARY KEY,
      handle TEXT NOT NULL,
      role TEXT NOT NULL,
      joined_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS _orbit_invites (
      code TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      max_uses INTEGER NOT NULL,
      uses INTEGER NOT NULL DEFAULT 0
    );
  `,
};

/**
 * Runtime for a schema-first `@harrhy/orbit` Space backed by `remix/data-table-sqlite`.
 */
export class SchemaSpaceRuntime<
  TViews extends SpaceViewsMap = SpaceViewsMap,
  TMethods extends Record<
    string,
    SpaceMethodDef<any, any, Extract<keyof TViews, string>>
  > = Record<string, SpaceMethodDef<any, any, Extract<keyof TViews, string>>>,
  TEphemeral extends JsonValue = JsonValue,
> {
  readonly db: Database;
  private readonly client: SqliteDatabaseClient;
  private readonly registry: MigrationRegistry;
  private readonly space: SpaceDefinition<TViews, TMethods, TEphemeral>;
  private readonly operatorDid?: string;
  private readonly peers = new Set<SchemaSpacePeerSink>();
  private readonly ephemeralState = new Map<
    string,
    { handle: string; payload: JsonValue; at: number }
  >();
  private migrated = false;

  constructor(
    sqlite: SqliteDatabaseClient | DurableSqlStorage,
    space: SpaceDefinition<TViews, TMethods, TEphemeral>,
    options?: { operatorDid?: string },
  ) {
    this.client =
      "prepare" in sqlite ? sqlite : createDurableObjectSqliteClient(sqlite);
    this.space = space;
    this.operatorDid = options?.operatorDid;
    this.registry = createMigrationRegistry([
      CORE_MIGRATION,
      ...space.migrations,
    ]);
    this.db = createSqliteDatabase(this.client);
  }

  async ensureMigrated(): Promise<void> {
    if (this.migrated) return;
    await this.db.migrate(this.registry);
    this.migrated = true;
  }

  private getMetaRaw(key: string): string | null {
    const row = this.client
      .prepare("SELECT value FROM _orbit_meta WHERE key = ?")
      .get(key) as { value?: string } | undefined;
    return typeof row?.value === "string" ? row.value : null;
  }

  private setMetaRaw(key: string, value: string): void {
    this.client
      .prepare(
        "INSERT INTO _orbit_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  async getMeta(): Promise<SpaceMeta | null> {
    await this.ensureMigrated();
    const raw = this.getMetaRaw("meta");
    return raw ? (JSON.parse(raw) as SpaceMeta) : null;
  }

  async create(options: {
    id: string;
    title: string;
    owner: SpaceActor;
  }): Promise<SpaceMeta> {
    await this.ensureMigrated();
    const existing = await this.getMeta();
    if (existing) return existing;
    const now = Date.now();
    const meta: SpaceMeta = {
      id: options.id,
      title: options.title,
      unitNsid: this.space.id,
      createdAt: now,
      ownerDid: options.owner.did,
    };
    this.setMetaRaw("meta", JSON.stringify(meta));
    this.client
      .prepare(
        "INSERT OR REPLACE INTO _orbit_members (did, handle, role, joined_at) VALUES (?, ?, ?, ?)",
      )
      .run(options.owner.did, options.owner.handle, "owner", now);
    return meta;
  }

  async listMembers(): Promise<SpaceMember[]> {
    await this.ensureMigrated();
    const rows = this.client
      .prepare(
        "SELECT did, handle, role, joined_at FROM _orbit_members ORDER BY joined_at ASC",
      )
      .all() as Array<{
      did: string;
      handle: string;
      role: SpaceRole;
      joined_at: number;
    }>;
    return rows.map((r) => ({
      did: r.did,
      handle: r.handle,
      role: r.role,
      joinedAt: r.joined_at,
    }));
  }

  async getMember(did: string): Promise<SpaceMember | null> {
    await this.ensureMigrated();
    const row = this.client
      .prepare(
        "SELECT did, handle, role, joined_at FROM _orbit_members WHERE did = ?",
      )
      .get(did) as
      | { did: string; handle: string; role: SpaceRole; joined_at: number }
      | undefined;
    if (row) {
      return {
        did: row.did,
        handle: row.handle,
        role: row.role,
        joinedAt: row.joined_at,
      };
    }
    if (this.operatorDid && did === this.operatorDid) {
      return { did, handle: "operator", role: "owner", joinedAt: 0 };
    }
    return null;
  }

  async requireRole(did: string, minRole: SpaceRole): Promise<SpaceMember> {
    const member = await this.getMember(did);
    if (!member || !hasRole(member.role, minRole)) {
      throw new OrbitAuthError(`Requires ${minRole} role in this space`);
    }
    return member;
  }

  async createInvite(
    actor: SpaceActor,
    role: SpaceRole = "editor",
    maxUses = 5,
  ): Promise<SpaceInvite> {
    await this.requireRole(actor.did, "owner");
    const code = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const invite: SpaceInvite = {
      code,
      role,
      createdBy: actor.did,
      createdAt: Date.now(),
      maxUses,
      uses: 0,
    };
    this.client
      .prepare(
        "INSERT INTO _orbit_invites (code, role, created_by, created_at, max_uses, uses) VALUES (?, ?, ?, ?, ?, 0)",
      )
      .run(
        invite.code,
        invite.role,
        invite.createdBy,
        invite.createdAt,
        invite.maxUses,
      );
    return invite;
  }

  async redeemInvite(code: string, joiner: SpaceActor): Promise<SpaceMember> {
    await this.ensureMigrated();
    const row = this.client
      .prepare(
        "SELECT code, role, max_uses, uses FROM _orbit_invites WHERE code = ?",
      )
      .get(code) as
      | { code: string; role: SpaceRole; max_uses: number; uses: number }
      | undefined;
    if (!row || row.uses >= row.max_uses) {
      throw new OrbitAuthError("Invite code is invalid or exhausted");
    }
    this.client
      .prepare("UPDATE _orbit_invites SET uses = uses + 1 WHERE code = ?")
      .run(code);
    const existing = await this.getMember(joiner.did);
    const member: SpaceMember = existing ?? {
      did: joiner.did,
      handle: joiner.handle,
      role: row.role,
      joinedAt: Date.now(),
    };
    if (!existing) {
      this.client
        .prepare(
          "INSERT INTO _orbit_members (did, handle, role, joined_at) VALUES (?, ?, ?, ?)",
        )
        .run(member.did, member.handle, member.role, member.joinedAt);
      const members = await this.listMembers();
      this.broadcast({ type: "members", members });
    }
    return member;
  }

  async readView<K extends Extract<keyof TViews, string>>(
    name: K,
  ): Promise<unknown> {
    await this.ensureMigrated();
    const fn = this.space.views[name];
    if (!fn) throw new Error(`Unknown view: ${name}`);
    return await fn(this.db);
  }

  async readAllViews(): Promise<Record<string, unknown>> {
    await this.ensureMigrated();
    const out: Record<string, unknown> = {};
    for (const [name, fn] of Object.entries(this.space.views)) {
      out[name] = await fn(this.db);
    }
    return out;
  }

  async callMethod(
    actor: SpaceActor,
    methodName: string,
    rawArg: unknown,
    pds?: PdsBridge,
  ): Promise<unknown> {
    await this.ensureMigrated();
    const def = this.space.methods[methodName];
    if (!def) throw new Error(`Unknown method: ${methodName}`);
    const member = def.public
      ? ((await this.getMember(actor.did)) ?? {
          did: actor.did,
          handle: actor.handle,
          role: "viewer" as SpaceRole,
          addedAt: "",
        })
      : await this.requireRole(actor.did, "viewer");

    const parsedArg = def.input ? parse(def.input, rawArg) : rawArg;
    const invalidated = new Set<Extract<keyof TViews, string>>();
    const principal: Principal = {
      did: actor.did,
      handle: actor.handle,
      role: member.role,
    };

    const ctx: SchemaSpaceContext<Extract<keyof TViews, string>> = {
      db: this.db,
      principal,
      role: member.role,
      pds,
      require: (minRole) => {
        if (!hasRole(member.role, minRole)) {
          throw new OrbitAuthError(
            `Method '${methodName}' requires ${minRole} role`,
          );
        }
      },
      invalidate: (...names) => {
        for (const n of names) invalidated.add(n);
      },
    };

    const result = await def.run(ctx, parsedArg);

    for (const viewName of invalidated) {
      const data = await this.readView(viewName);
      this.broadcast({ type: "view", name: viewName, data });
    }
    return result;
  }

  async attachPeer(peer: SchemaSpacePeerSink): Promise<void> {
    await this.requireRole(peer.did, "viewer");
    this.peers.add(peer);
    const meta = await this.getMeta();
    if (!meta) return;
    const [members, views] = await Promise.all([
      this.listMembers(),
      this.readAllViews(),
    ]);
    peer.send({
      type: "snapshot",
      meta,
      members,
      views,
      ephemeral: Object.fromEntries(this.ephemeralState),
    });
  }

  detachPeer(peer: SchemaSpacePeerSink): void {
    this.peers.delete(peer);
    const peerKey = peer.peerId ?? peer.did;
    if (this.ephemeralState.delete(peerKey)) {
      this.broadcast({ type: "ephemeral-leave", did: peerKey });
    }
  }

  async handleClientMessage(
    peer: SchemaSpacePeerSink,
    msg: SchemaSpaceClientMessage,
    pds?: PdsBridge,
  ): Promise<void> {
    if (msg.type === "ephemeral") {
      const at = Date.now();
      const peerKey = peer.peerId ?? peer.did;
      this.ephemeralState.set(peerKey, {
        handle: peer.handle,
        payload: msg.payload,
        at,
      });
      this.broadcast(
        {
          type: "ephemeral",
          did: peerKey,
          handle: peer.handle,
          payload: msg.payload,
          at,
        },
        peer,
      );
      return;
    }

    if (msg.type === "rpc") {
      try {
        const result = await this.callMethod(
          { did: peer.did, handle: peer.handle },
          msg.method,
          msg.arg,
          pds,
        );
        peer.send({ type: "rpc-result", id: msg.id, ok: true, result });
      } catch (err) {
        peer.send({
          type: "rpc-result",
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : "RPC failed",
        });
      }
    }
  }

  private broadcast(
    msg: SchemaSpaceServerMessage,
    exclude?: SchemaSpacePeerSink,
  ): void {
    for (const peer of this.peers) {
      if (peer === exclude) continue;
      try {
        peer.send(msg);
      } catch {
        this.peers.delete(peer);
      }
    }
  }
}
