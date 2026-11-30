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
import { WorkspaceSpace } from "../routers/workspace-space.ts";
import { getOperatorDid, makePdsBridge, type HubEnv } from "../env.ts";

/**
 * One Clank Workspace = one SQLite Durable Object running `SchemaSpaceRuntime(WorkspaceSpace)`.
 */
export class SpaceCell extends DurableObject<HubEnv> {
  private readonly runtime: SchemaSpaceRuntime<
    typeof WorkspaceSpace.views,
    typeof WorkspaceSpace.methods
  >;
  private readonly socketSinks = new Map<WebSocket, SchemaSpacePeerSink>();
  private readonly socketSessions = new Map<WebSocket, PdsSession>();

  constructor(ctx: DurableObjectState, env: HubEnv) {
    super(ctx, env);
    this.runtime = new SchemaSpaceRuntime(
      ctx.storage.sql as unknown as DurableSqlStorage,
      WorkspaceSpace,
      { operatorDid: getOperatorDid(env) },
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/init" && request.method === "POST") {
      const body = (await request.json()) as {
        id: string;
        title: string;
        ownerDid: string;
        ownerHandle: string;
      };
      const meta = await this.runtime.create({
        id: body.id,
        title: body.title,
        owner: { did: body.ownerDid, handle: body.ownerHandle },
      });
      const docs = (await this.runtime.readView("docs")) as Array<{
        id: string;
      }>;
      if (docs.length === 0) {
        await this.runtime.callMethod(
          { did: body.ownerDid, handle: body.ownerHandle },
          "saveDoc",
          {
            id: "main",
            title: body.title,
            markdown: `## ${body.title}\n\nShared workspace notes — edits sync live across peers.`,
          },
        );
      }
      return Response.json({ meta });
    }

    if (pathname === "/snapshot" && request.method === "GET") {
      const did = url.searchParams.get("did") ?? "";
      const meta = await this.runtime.getMeta();
      if (!meta) return new Response("Space not found", { status: 404 });
      const member = await this.runtime.getMember(did);
      if (!member) return new Response("Forbidden", { status: 403 });
      const [members, views] = await Promise.all([
        this.runtime.listMembers(),
        this.runtime.readAllViews(),
      ]);
      return Response.json({ meta, members, role: member.role, views });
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

    if (pathname === "/invites/claim" && request.method === "POST") {
      const body = (await request.json()) as {
        code: string;
        did: string;
        handle: string;
      };
      try {
        const meta = await this.runtime.getMeta();
        if (!meta)
          return Response.json({ error: "Not found" }, { status: 404 });
        const member = await this.runtime.redeemInvite(body.code, {
          did: body.did,
          handle: body.handle,
        });
        return Response.json({ meta, member });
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

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      server.accept();

      const sink: SchemaSpacePeerSink = {
        did: session.did,
        handle: session.handle,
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
