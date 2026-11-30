import {
  cloneJson,
  diffJson,
  type JsonObject,
  type JsonValue,
  type StateDelta,
} from "./delta.ts";
import type { OrbitKVStore } from "./store.ts";
import {
  hasRole,
  type PdsBridge,
  type Principal,
  type SpaceRole,
  type UnitDefinition,
} from "./unit.ts";

export interface SpaceMember {
  did: string;
  handle: string;
  role: SpaceRole;
  joinedAt: number;
}

export interface SpaceInvite {
  code: string;
  role: SpaceRole;
  createdBy: string;
  createdAt: number;
  maxUses: number;
  uses: number;
}

export interface SpaceMeta {
  id: string;
  title: string;
  unitNsid: string;
  createdAt: number;
  ownerDid: string;
}

export type SpaceServerMessage =
  | {
      type: "snapshot";
      meta: SpaceMeta;
      members: SpaceMember[];
      rev: number;
      state: JsonObject;
      ephemeral: Record<
        string,
        { handle: string; payload: JsonValue; at: number }
      >;
    }
  | { type: "delta"; delta: StateDelta }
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

export type SpaceClientMessage =
  | { type: "rpc"; id: string; method: string; arg?: unknown }
  | { type: "ephemeral"; payload: JsonValue };

export interface SpacePeerSink {
  readonly did: string;
  readonly handle: string;
  send(message: SpaceServerMessage): void;
}

const META_KEY = "space:meta";
const STATE_KEY = "space:state";
const REV_KEY = "space:rev";
const MEMBER_PREFIX = "member:";
const INVITE_PREFIX = "invite:";

export class OrbitAuthError extends Error {
  readonly status = 403;
  constructor(message: string) {
    super(message);
    this.name = "OrbitAuthError";
  }
}

/**
 * Core Space runtime backed by `OrbitKVStore` (DO SQLite in production,
 * `MemoryKVStore` in tests). Owns DID-keyed ACLs, invite codes, durable unit
 * state + structural deltas, and coalesced low-orbit ephemeral presence.
 */
export class SpaceRuntime<
  TState extends JsonObject = JsonObject,
  TEphemeral extends JsonValue = JsonValue,
> {
  private readonly store: OrbitKVStore;
  private readonly unit:
    | UnitDefinition<TState, TEphemeral, "private">
    | UnitDefinition<TState, TEphemeral, "publishable">;
  private readonly peers = new Set<SpacePeerSink>();
  private readonly ephemeralState = new Map<
    string,
    { handle: string; payload: JsonValue; at: number }
  >();
  private stateCache?: TState;
  private revCache?: number;

  constructor(
    store: OrbitKVStore,
    unit:
      | UnitDefinition<TState, TEphemeral, "private">
      | UnitDefinition<TState, TEphemeral, "publishable">,
  ) {
    this.store = store;
    this.unit = unit;
  }

  getMeta(): SpaceMeta | null {
    const raw = this.store.get(META_KEY);
    return raw ? (JSON.parse(raw) as SpaceMeta) : null;
  }

  init(params: {
    id: string;
    title: string;
    ownerDid: string;
    ownerHandle: string;
  }): SpaceMeta {
    const existing = this.getMeta();
    if (existing) return existing;
    const now = Date.now();
    const meta: SpaceMeta = {
      id: params.id,
      title: params.title,
      unitNsid: this.unit.nsid,
      createdAt: now,
      ownerDid: params.ownerDid,
    };
    this.store.put(META_KEY, JSON.stringify(meta));
    this.store.put(
      `${MEMBER_PREFIX}${params.ownerDid}`,
      JSON.stringify({
        did: params.ownerDid,
        handle: params.ownerHandle,
        role: "owner",
        joinedAt: now,
      } satisfies SpaceMember),
    );
    const initial = this.unit.initialState();
    this.stateCache = cloneJson(initial);
    this.revCache = 0;
    this.store.put(STATE_KEY, JSON.stringify(initial));
    this.store.put(REV_KEY, "0");
    return meta;
  }

  getRev(): number {
    if (this.revCache !== undefined) return this.revCache;
    const raw = this.store.get(REV_KEY);
    this.revCache = raw ? Number(raw) : 0;
    return this.revCache;
  }

  getState(): TState {
    if (this.stateCache !== undefined) return this.stateCache;
    const raw = this.store.get(STATE_KEY);
    this.stateCache = raw
      ? (JSON.parse(raw) as TState)
      : cloneJson(this.unit.initialState());
    return this.stateCache;
  }

  getMember(did: string): SpaceMember | null {
    const raw = this.store.get(`${MEMBER_PREFIX}${did}`);
    return raw ? (JSON.parse(raw) as SpaceMember) : null;
  }

  listMembers(): SpaceMember[] {
    return this.store
      .list(MEMBER_PREFIX)
      .map((row) => JSON.parse(row.value) as SpaceMember);
  }

  setMemberRole(
    actorDid: string,
    targetDid: string,
    targetHandle: string,
    role: SpaceRole,
  ): SpaceMember {
    const actor = this.getMember(actorDid);
    if (!actor || !hasRole(actor.role, "owner")) {
      throw new OrbitAuthError("Only Space owners can manage members");
    }
    const existing = this.getMember(targetDid);
    const member: SpaceMember = {
      did: targetDid,
      handle: targetHandle,
      role,
      joinedAt: existing?.joinedAt ?? Date.now(),
    };
    this.store.put(`${MEMBER_PREFIX}${targetDid}`, JSON.stringify(member));
    this.broadcast({ type: "members", members: this.listMembers() });
    return member;
  }

  createInvite(
    actorDid: string,
    role: SpaceRole = "editor",
    maxUses = 10,
  ): SpaceInvite {
    const actor = this.getMember(actorDid);
    if (!actor || !hasRole(actor.role, "owner")) {
      throw new OrbitAuthError("Only Space owners can create invites");
    }
    const code = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const invite: SpaceInvite = {
      code,
      role,
      createdBy: actorDid,
      createdAt: Date.now(),
      maxUses,
      uses: 0,
    };
    this.store.put(`${INVITE_PREFIX}${code}`, JSON.stringify(invite));
    return invite;
  }

  claimInvite(code: string, did: string, handle: string): SpaceMember {
    const raw = this.store.get(`${INVITE_PREFIX}${code}`);
    if (!raw) throw new OrbitAuthError("Invalid or expired invite code");
    const invite = JSON.parse(raw) as SpaceInvite;
    if (invite.uses >= invite.maxUses) {
      throw new OrbitAuthError("Invite code has reached its usage limit");
    }
    const existing = this.getMember(did);
    if (existing && hasRole(existing.role, invite.role)) {
      return existing;
    }
    invite.uses += 1;
    this.store.put(`${INVITE_PREFIX}${code}`, JSON.stringify(invite));
    const member: SpaceMember = {
      did,
      handle,
      role: invite.role,
      joinedAt: existing?.joinedAt ?? Date.now(),
    };
    this.store.put(`${MEMBER_PREFIX}${did}`, JSON.stringify(member));
    this.broadcast({ type: "members", members: this.listMembers() });
    return member;
  }

  attachPeer(peer: SpacePeerSink): void {
    const member = this.getMember(peer.did);
    if (!member) {
      throw new OrbitAuthError("Not a member of this Space");
    }
    const meta = this.getMeta();
    if (!meta) throw new Error("Space is not initialized");
    this.peers.add(peer);
    peer.send({
      type: "snapshot",
      meta,
      members: this.listMembers(),
      rev: this.getRev(),
      state: this.getState(),
      ephemeral: Object.fromEntries(this.ephemeralState),
    });
  }

  detachPeer(peer: SpacePeerSink): void {
    this.peers.delete(peer);
    const stillConnected = Array.from(this.peers).some(
      (p) => p.did === peer.did,
    );
    if (!stillConnected && this.ephemeralState.delete(peer.did)) {
      this.broadcast({ type: "ephemeral-leave", did: peer.did });
    }
  }

  publishEphemeral(did: string, handle: string, payload: JsonValue): void {
    const member = this.getMember(did);
    if (!member) throw new OrbitAuthError("Not a member of this Space");
    const at = Date.now();
    this.ephemeralState.set(did, { handle, payload, at });
    this.broadcast({ type: "ephemeral", did, handle, payload, at });
  }

  async invoke(
    principalInput: { did: string; handle: string },
    methodName: string,
    arg: unknown,
    pds: PdsBridge,
  ): Promise<unknown> {
    const member = this.getMember(principalInput.did);
    if (!member) {
      throw new OrbitAuthError("Not a member of this Space");
    }
    const meta = this.getMeta();
    if (!meta) throw new Error("Space is not initialized");
    const method = this.unit.methods[methodName];
    if (typeof method !== "function") {
      throw new Error(`Unknown unit method: ${methodName}`);
    }

    const principal: Principal = {
      did: member.did,
      handle: principalInput.handle || member.handle,
      role: member.role,
    };

    const getState = () => this.getState();
    const getRev = () => this.getRev();
    const commitDraft = (draft: TState, prev: TState): number => {
      const ops = diffJson(prev, draft);
      if (ops.length === 0) return this.getRev();
      const fromRev = this.getRev();
      const toRev = fromRev + 1;
      this.stateCache = draft;
      this.revCache = toRev;
      this.store.put(STATE_KEY, JSON.stringify(draft));
      this.store.put(REV_KEY, String(toRev));
      this.broadcast({
        type: "delta",
        delta: { fromRev, toRev, ops },
      });
      return toRev;
    };
    const emitEphemeral = (payload: TEphemeral) => {
      this.publishEphemeral(principal.did, principal.handle, payload);
    };

    const baseCtx = {
      spaceId: meta.id,
      principal,
      get state() {
        return getState();
      },
      get rev() {
        return getRev();
      },
      require(required: SpaceRole) {
        if (!hasRole(principal.role, required)) {
          throw new OrbitAuthError(
            `Requires ${required} role (caller has ${principal.role})`,
          );
        }
      },
      tx(mutate: (draft: TState) => void): number {
        const prev = getState();
        const draft = cloneJson(prev);
        mutate(draft);
        return commitDraft(draft, prev);
      },
      emitEphemeral,
    };
    if (this.unit.visibility === "publishable") {
      const fn = this.unit.methods[methodName];
      if (!fn) throw new Error(`Unknown unit method: ${methodName}`);
      return await fn({ ...baseCtx, pds }, arg);
    }
    const fn = this.unit.methods[methodName];
    if (!fn) throw new Error(`Unknown unit method: ${methodName}`);
    return await fn({ ...baseCtx, pds: undefined }, arg);
  }

  private broadcast(message: SpaceServerMessage): void {
    for (const peer of this.peers) {
      try {
        peer.send(message);
      } catch {
        this.peers.delete(peer);
      }
    }
  }
}
