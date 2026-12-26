import { DurableObject } from "cloudflare:workers";
import * as Y from "yjs";
import type { PdsSession } from "@harrhy/atproto";
import {
  hasRole,
  OrbRuntime,
  runOrbRpcEnvelope,
  type DurableSqlStorage,
  type JsonValue,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbPeer,
  type OrbRole,
} from "@harrhy/orbit";
import {
  SiteOrb,
  type SiteAssetRow,
  type SiteMemberRow,
  type SiteOrbEnv,
  type SiteOrbPrincipal,
  type SitePageRow,
} from "@harrhy/teacms/site-orb";
import { getConfiguredSiteOwner, getOperatorDid, type HubEnv } from "../env.ts";
import { runHubOrbOperationLog, warnCurrentLog } from "../logging.ts";
import {
  createSiteOrbAssetsAdapter,
  createSiteOrbSyncAdapter,
} from "../site-adapter.ts";

interface YjsPageRoom {
  doc: Y.Doc;
  hasState: boolean;
  peers: Set<string>;
  awarenessByPeer: Map<string, Uint8Array>;
}

/**
 * One TeaCMS Site = one SQLite Durable Object running `OrbRuntime(SiteOrb)`.
 * Exposes typed Cloudflare DO RPC methods for views, membership, and RPC mutations,
 * and keeps `fetch()` strictly for Cap'n Web + Yjs WebSocket upgrades (`/ws`).
 */
export class SiteOrbObject extends DurableObject<HubEnv> {
  private readonly runtime: OrbRuntime<
    typeof SiteOrb.schema,
    typeof SiteOrb.views,
    typeof SiteOrb.methods,
    SiteOrbPrincipal,
    JsonValue,
    SiteOrbEnv
  >;
  private readonly yjsRooms = new Map<string, YjsPageRoom>();
  private readonly peerYjsRoute = new Map<string, string>();
  private siteIdHint = "";

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.runtime = new OrbRuntime(
      ctx.storage.sql as unknown as DurableSqlStorage,
      SiteOrb,
      {
        waitUntil: (p) => ctx.waitUntil(p),
        authorize: (principal: SiteOrbPrincipal) =>
          hasRole(principal.role, "viewer"),
        aroundCall: (info, next) =>
          runHubOrbOperationLog(
            this.env,
            (p) => this.ctx.waitUntil(p),
            {
              orb: "do:SiteOrbObject",
              op: info.method,
              "orb.transport": info.via,
              "site.id": this.siteIdHint || undefined,
              "actor.did": info.principal.did,
              "actor.role": info.principal.role,
            },
            next,
          ),
      },
    );
    this.runtime.onBinary((peer, channel, payload) => {
      this.handleYjsBinary(peer, channel, payload);
    });
    this.runtime.onDisconnect((peer) => {
      this.leaveYjsRoom(peer.id);
    });
  }

  private async ensureBootstrapped(siteId: string): Promise<void> {
    this.siteIdHint = siteId;
    await this.runtime.ensureMigrated();
    const members = await this.runtime.readView("members");
    if (members.length > 0) return;
    const configuredOwner = getConfiguredSiteOwner(this.env, siteId);
    if (!configuredOwner) return;
    await this.runtime.callMethod(
      {
        did: configuredOwner.did,
        handle: configuredOwner.handle,
        role: "owner",
        isOperator: configuredOwner.did === getOperatorDid(this.env),
      },
      "upsertMember",
      {
        did: configuredOwner.did,
        handle: configuredOwner.handle,
        role: "owner",
      },
      this.buildSiteEnv(siteId),
    );
  }

  private async resolveMember(did: string): Promise<SiteMemberRow | null> {
    await this.runtime.ensureMigrated();
    const members = await this.runtime.readView("members");
    const found = members.find((m) => m.did === did);
    const operatorDid = getOperatorDid(this.env);
    if (did && operatorDid && did === operatorDid) {
      return found
        ? { ...found, role: "owner" }
        : { did, handle: "operator", role: "owner", joined_at: 0 };
    }
    return found ?? null;
  }

  private buildSiteEnv(
    siteId: string,
    session?: PdsSession,
    authOrigin?: string,
  ): SiteOrbEnv {
    return {
      siteId,
      assets: createSiteOrbAssetsAdapter(this.env, siteId),
      sync:
        session && authOrigin
          ? createSiteOrbSyncAdapter(this.env, session, authOrigin)
          : undefined,
    };
  }

  async getViews(siteId: string): Promise<{
    pages: SitePageRow[];
    assets: SiteAssetRow[];
    settings: Record<string, string>;
    members: SiteMemberRow[];
  }> {
    await this.ensureBootstrapped(siteId);
    const [pages, assets, settings, members] = await Promise.all([
      this.runtime.readView("pages"),
      this.runtime.readView("assets"),
      this.runtime.readView("settings"),
      this.runtime.readView("members"),
    ]);
    return { pages, assets, settings, members };
  }

  async getMember(siteId: string, did: string): Promise<SiteMemberRow | null> {
    await this.ensureBootstrapped(siteId);
    return this.resolveMember(did);
  }

  async checkAccess(
    siteId: string,
    did: string,
  ): Promise<{ read: boolean; write: boolean }> {
    await this.ensureBootstrapped(siteId);
    const member = await this.resolveMember(did);
    if (!member) return { read: false, write: false };
    return {
      read: hasRole(member.role, "viewer"),
      write: hasRole(member.role, "editor"),
    };
  }

  async callRpc(
    siteId: string,
    actor: { did: string; handle: string },
    method: string,
    arg: Record<string, unknown> = {},
    options?: { session?: PdsSession; authOrigin?: string },
  ): Promise<
    | { ok: true; status: number; result: unknown }
    | { ok: false; status: number; error: string }
  > {
    await this.ensureBootstrapped(siteId);
    const member = await this.resolveMember(actor.did);
    if (!member) {
      return { ok: false, status: 403, error: "Forbidden" };
    }
    const operatorDid = getOperatorDid(this.env);
    return runOrbRpcEnvelope(() =>
      this.runtime.callMethod(
        {
          did: actor.did,
          handle: actor.handle,
          role: member.role,
          isOperator: Boolean(operatorDid && actor.did === operatorDid),
        },
        method,
        arg,
        this.buildSiteEnv(siteId, options?.session, options?.authOrigin),
      ),
    );
  }

  async describeOrb(instance?: string): Promise<OrbManifest> {
    if (instance?.startsWith("site:")) {
      const siteId = instance.slice("site:".length).trim();
      if (siteId) this.siteIdHint = siteId;
    }
    return this.runtime.describe();
  }

  async invokeOrb(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
    instance?: string,
  ): Promise<unknown> {
    const resolvedSiteId =
      (instance?.startsWith("site:")
        ? instance.slice("site:".length).trim()
        : "") || this.siteIdHint;
    if (resolvedSiteId) {
      await this.ensureBootstrapped(resolvedSiteId);
    }
    const cleanDid =
      principal && typeof principal.did === "string"
        ? principal.did.trim()
        : "";
    if (!cleanDid) {
      return this.runtime.invoke(op, input, principal);
    }
    const member = await this.resolveMember(cleanDid);
    const operatorDid = getOperatorDid(this.env);
    const sitePrincipal: OrbInvokePrincipal & SiteOrbPrincipal = {
      ...principal!,
      did: cleanDid,
      handle: principal?.handle ?? member?.handle ?? "",
      role: (member?.role ?? ("" as OrbRole)) as OrbRole,
      isOperator: Boolean(operatorDid && cleanDid === operatorDid),
    };
    const env = resolvedSiteId ? this.buildSiteEnv(resolvedSiteId) : undefined;
    return this.runtime.invoke(op, input, sitePrincipal, env);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/ws") {
      return new Response("Not found", { status: 404 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const siteId = url.searchParams.get("siteId") ?? "jack";
    await this.ensureBootstrapped(siteId);

    const sessionHeader = request.headers.get("x-orbit-session");
    if (!sessionHeader) return new Response("Unauthorized", { status: 401 });
    const session = JSON.parse(sessionHeader) as PdsSession;
    const authOrigin = request.headers.get("x-orbit-auth-origin") ?? "";
    const member = await this.resolveMember(session.did);
    if (!member) {
      return new Response("Forbidden", { status: 403 });
    }

    const operatorDid = getOperatorDid(this.env);
    const peerId = url.searchParams.get("peerId") || crypto.randomUUID();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    server.accept();

    const peer: OrbPeer<SiteOrbPrincipal, SiteOrbEnv> = {
      id: peerId,
      label: session.handle,
      principal: {
        did: session.did,
        handle: session.handle,
        role: member.role as OrbRole,
        isOperator: Boolean(operatorDid && session.did === operatorDid),
      },
      env: this.buildSiteEnv(siteId, session, authOrigin),
    };
    await this.runtime.acceptWebSocket(server, peer);
    return new Response(null, { status: 101, webSocket: client });
  }

  private getOrCreateYjsRoom(routeId: string): YjsPageRoom {
    let room = this.yjsRooms.get(routeId);
    if (!room) {
      room = {
        doc: new Y.Doc(),
        hasState: false,
        peers: new Set(),
        awarenessByPeer: new Map(),
      };
      this.yjsRooms.set(routeId, room);
    }
    return room;
  }

  private leaveYjsRoom(peerId: string): void {
    const prevRoute = this.peerYjsRoute.get(peerId);
    if (!prevRoute) return;
    this.peerYjsRoute.delete(peerId);
    const room = this.yjsRooms.get(prevRoute);
    if (!room) return;
    room.peers.delete(peerId);
    room.awarenessByPeer.delete(peerId);
    if (room.peers.size === 0) {
      room.doc.destroy();
      this.yjsRooms.delete(prevRoute);
    }
  }

  private handleYjsBinary(
    peer: OrbPeer<SiteOrbPrincipal, SiteOrbEnv>,
    channel: string,
    payload: Uint8Array,
  ): void {
    if (channel.startsWith("yjs:join:")) {
      const routeId = channel.slice("yjs:join:".length);
      if (!routeId) return;
      this.leaveYjsRoom(peer.id);
      const room = this.getOrCreateYjsRoom(routeId);
      room.peers.add(peer.id);
      this.peerYjsRoute.set(peer.id, routeId);
      const syncPayload = room.hasState
        ? Y.encodeStateAsUpdate(room.doc)
        : new Uint8Array(0);
      this.runtime.sendBinaryToPeer(
        peer.id,
        `yjs:sync:${routeId}`,
        syncPayload,
      );
      for (const [otherPeerId, awPayload] of room.awarenessByPeer) {
        if (otherPeerId === peer.id) continue;
        this.runtime.sendBinaryToPeer(peer.id, `yjs:aw:${routeId}`, awPayload);
      }
      return;
    }

    if (channel.startsWith("yjs:update:")) {
      if (!hasRole(peer.principal.role, "editor")) return;
      const routeId = channel.slice("yjs:update:".length);
      const room = this.yjsRooms.get(routeId);
      if (!room || !room.peers.has(peer.id) || payload.length === 0) return;
      try {
        Y.applyUpdate(room.doc, payload);
        if (room.doc.getXmlFragment("prosemirror").length > 0) {
          room.hasState = true;
        }
      } catch (err) {
        void runHubOrbOperationLog(
          this.env,
          (p) => this.ctx.waitUntil(p),
          {
            orb: "do:SiteOrbObject",
            op: "yjs_apply",
            "site.id": this.siteIdHint || undefined,
            "yjs.route": routeId,
            "actor.did": peer.principal.did,
          },
          async () => {
            warnCurrentLog("yjs.apply_update_failed", err);
          },
        );
        return;
      }
      for (const otherPeerId of room.peers) {
        if (otherPeerId === peer.id) continue;
        this.runtime.sendBinaryToPeer(otherPeerId, channel, payload);
      }
      return;
    }

    if (channel.startsWith("yjs:aw:")) {
      if (payload.byteLength > 16_384) return;
      const routeId = channel.slice("yjs:aw:".length);
      const room = this.yjsRooms.get(routeId);
      if (!room || !room.peers.has(peer.id)) return;
      room.awarenessByPeer.set(peer.id, payload);
      for (const otherPeerId of room.peers) {
        if (otherPeerId === peer.id) continue;
        this.runtime.sendBinaryToPeer(otherPeerId, channel, payload);
      }
    }
  }
}
