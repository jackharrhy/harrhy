import { DurableObject } from "cloudflare:workers";
import type { PdsSession } from "@harrhy/atproto";
import {
  OrbitAuthError,
  SchemaSpaceRuntime,
  type DurableSqlStorage,
  type SchemaSpaceClientMessage,
  type SchemaSpacePeerSink,
  type SchemaSpaceServerMessage,
  type SpaceRole,
} from "@harrhy/orbit";
import {
  SiteSpace,
  type SiteAssetRow,
  type SitePageRow,
} from "@harrhy/teacms/site-space";
import {
  devDidForShortName,
  getLocalDomain,
  getOperatorDid,
  makePdsBridge,
  type HubEnv,
} from "../env.ts";

/**
 * One TeaCMS Site = one SQLite Durable Object running `SchemaSpaceRuntime(SiteSpace)`.
 * Owns `site_pages` (public + private), `site_assets` (R2 metadata), `site_settings`
 * (quota, chrome), and `_orbit_members` / `_orbit_invites` DID ACLs.
 */
export class SiteSpaceCell extends DurableObject<HubEnv> {
  private readonly runtime: SchemaSpaceRuntime<
    typeof SiteSpace.views,
    typeof SiteSpace.methods
  >;
  private readonly socketSinks = new Map<WebSocket, SchemaSpacePeerSink>();
  private readonly socketSessions = new Map<WebSocket, PdsSession>();

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.runtime = new SchemaSpaceRuntime(
      ctx.storage.sql as unknown as DurableSqlStorage,
      SiteSpace,
      { operatorDid: getOperatorDid(env) },
    );
  }

  private async ensureBootstrapped(siteId: string): Promise<void> {
    const existing = await this.runtime.getMeta();
    if (existing) return;
    const ownerDid =
      siteId === "jack"
        ? getOperatorDid(this.env)
        : devDidForShortName(siteId, getLocalDomain(this.env));
    await this.runtime.create({
      id: `site:${siteId}`,
      title: siteId,
      owner: { did: ownerDid, handle: `${siteId}.harrhy.xyz` },
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const siteId = url.searchParams.get("siteId") ?? "jack";
    await this.ensureBootstrapped(siteId);

    if (pathname === "/views" && request.method === "GET") {
      const [pages, assets, settings, members] = await Promise.all([
        this.runtime.readView("pages") as Promise<SitePageRow[]>,
        this.runtime.readView("assets") as Promise<SiteAssetRow[]>,
        this.runtime.readView("settings") as Promise<Record<string, string>>,
        this.runtime.listMembers(),
      ]);
      return Response.json({ pages, assets, settings, members });
    }

    if (pathname === "/member" && request.method === "GET") {
      const did = url.searchParams.get("did") ?? "";
      const member = await this.runtime.getMember(did);
      return Response.json({ member });
    }

    if (pathname === "/rpc" && request.method === "POST") {
      const body = (await request.json()) as {
        actor: { did: string; handle: string };
        session?: PdsSession;
        method: string;
        arg?: unknown;
      };
      try {
        const pds = body.session
          ? makePdsBridge(this.env, body.session)
          : undefined;
        const result = await this.runtime.callMethod(
          body.actor,
          body.method,
          body.arg ?? {},
          pds,
        );
        return Response.json({ ok: true, result });
      } catch (err) {
        if (err instanceof OrbitAuthError) {
          return Response.json({ error: err.message }, { status: 403 });
        }
        return Response.json(
          { error: err instanceof Error ? err.message : "Site RPC failed" },
          { status: 400 },
        );
      }
    }

    if (pathname === "/invites" && request.method === "POST") {
      const body = (await request.json()) as {
        actorDid: string;
        actorHandle?: string;
        role?: SpaceRole;
      };
      try {
        const invite = await this.runtime.createInvite(
          { did: body.actorDid, handle: body.actorHandle ?? body.actorDid },
          body.role ?? "editor",
        );
        return Response.json({ invite });
      } catch (err) {
        if (err instanceof OrbitAuthError) {
          return Response.json({ error: err.message }, { status: 403 });
        }
        throw err;
      }
    }

    if (pathname === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      const sessionHeader = request.headers.get("x-orbit-session");
      if (!sessionHeader) return new Response("Unauthorized", { status: 401 });
      const session = JSON.parse(sessionHeader) as PdsSession;
      if (!(await this.runtime.getMember(session.did))) {
        return new Response("Forbidden", { status: 403 });
      }
      const peerId = url.searchParams.get("peerId") || crypto.randomUUID();
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      server.accept();

      const sink: SchemaSpacePeerSink = {
        did: session.did,
        handle: session.handle,
        peerId,
        send(message: SchemaSpaceServerMessage) {
          if (server.readyState === WebSocket.OPEN) {
            server.send(JSON.stringify(message));
          }
        },
      };
      this.socketSinks.set(server, sink);
      this.socketSessions.set(server, session);
      await this.runtime.attachPeer(sink);

      server.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        void this.handleWsMessage(server, event.data);
      });
      server.addEventListener("close", () => this.cleanupSocket(server));
      server.addEventListener("error", () => this.cleanupSocket(server));

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Not found", { status: 404 });
  }

  private async handleWsMessage(ws: WebSocket, raw: string): Promise<void> {
    const sink = this.socketSinks.get(ws);
    const session = this.socketSessions.get(ws);
    if (!sink || !session) return;
    let msg: SchemaSpaceClientMessage;
    try {
      msg = JSON.parse(raw) as SchemaSpaceClientMessage;
    } catch {
      return;
    }
    const pds = makePdsBridge(this.env, session);
    await this.runtime.handleClientMessage(sink, msg, pds);
  }

  private cleanupSocket(ws: WebSocket): void {
    const sink = this.socketSinks.get(ws);
    if (sink) {
      this.runtime.detachPeer(sink);
      this.socketSinks.delete(ws);
    }
    this.socketSessions.delete(ws);
  }
}
