import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  buildSessionCookie,
  sealSession,
  unsealAuthBounce,
  type PdsSession,
} from "@harrhy/atproto";
import type { SpaceMember, SpaceMeta, SpaceRole } from "@harrhy/orbit";
import type { WorkspaceViews } from "./workspace-space.ts";

export interface ClankRouterDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getAuthOrigin(url: URL): string;
  getCmsOrigin(url: URL): string;
  getLocalDomain(): string;
  getSessionSecret(): string;
  listUserSpaces(
    did: string,
  ): Promise<
    Array<{ id: string; title: string; role: string; ownerHandle: string }>
  >;
  registerUserSpace(input: {
    spaceId: string;
    title: string;
    did: string;
    role: SpaceRole;
    ownerHandle: string;
  }): Promise<void>;
  initSpace(input: {
    id: string;
    title: string;
    ownerDid: string;
    ownerHandle: string;
  }): Promise<void>;
  getSpaceSnapshot(
    spaceId: string,
    did: string,
  ): Promise<
    | {
        ok: true;
        meta: SpaceMeta;
        members: SpaceMember[];
        role: string;
        views: WorkspaceViews;
      }
    | { ok: false; status: number }
  >;
  createSpaceInvite(input: {
    spaceId: string;
    actorDid: string;
    actorHandle: string;
    role: SpaceRole;
  }): Promise<
    { ok: true; code: string } | { ok: false; status: number; error: string }
  >;
  claimSpaceInvite(input: {
    spaceId: string;
    code: string;
    did: string;
    handle: string;
  }): Promise<
    { ok: true; meta: SpaceMeta; member: SpaceMember } | { ok: false }
  >;
  proxySpaceWs(
    spaceId: string,
    request: Request,
    session: PdsSession,
  ): Promise<Response>;
  renderClankHomeHtml(props: {
    user: { did: string; handle: string };
    localDomain: string;
    cmsUrl: string;
    authOrigin: string;
    spaces: Array<{
      id: string;
      title: string;
      role: string;
      ownerHandle: string;
    }>;
  }): Promise<Response>;
  renderSpacePageHtml(props: {
    user: { did: string; handle: string };
    localDomain: string;
    cmsUrl: string;
    authOrigin: string;
    meta: SpaceMeta;
    members: SpaceMember[];
    role: string;
    views: WorkspaceViews;
  }): Promise<Response>;
}

const clankRoutes = route({
  authCallback: get("/_auth/callback"),
  home: get("/"),
  createSpace: post("/api/spaces"),
  spacePage: get("/spaces/:id"),
  spaceJoin: get("/spaces/:id/join"),
  createInvite: post("/api/spaces/:id/invites"),
  spaceWs: get("/api/spaces/:id/ws"),
});

export function createClankRouter(deps: ClankRouterDeps) {
  const router = createRouter();

  function redirectToLogin(url: URL): Response {
    const bounce = new URL("/bounce", deps.getAuthOrigin(url));
    bounce.searchParams.set("next", url.toString());
    return Response.redirect(bounce.toString(), 303);
  }

  router.map(clankRoutes, {
    actions: {
      async authCallback({ url }) {
        const token = url.searchParams.get("token") ?? "";
        const next = url.searchParams.get("next") ?? "/";
        const safeNext = next.startsWith("/") ? next : "/";
        const session = await unsealAuthBounce(
          token,
          url.origin,
          deps.getSessionSecret(),
        );
        if (!session) {
          return new Response("Invalid or expired auth token", { status: 401 });
        }
        const sealed = await sealSession(session, deps.getSessionSecret());
        return new Response(null, {
          status: 303,
          headers: {
            Location: safeNext,
            "Set-Cookie": buildSessionCookie(sealed, url.origin),
          },
        });
      },

      async home({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const spaces = await deps.listUserSpaces(session.did);
        return deps.renderClankHomeHtml({
          user: { did: session.did, handle: session.handle },
          localDomain: deps.getLocalDomain(),
          cmsUrl: deps.getCmsOrigin(url),
          authOrigin: deps.getAuthOrigin(url),
          spaces,
        });
      },

      async createSpace({ request, url }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        let title = "Untitled Space";
        const ct = request.headers.get("Content-Type") ?? "";
        if (ct.includes("application/json")) {
          const body = (await request.json()) as { title?: string };
          if (body.title?.trim()) title = body.title.trim();
        } else {
          const form = await request.formData();
          const raw = String(form.get("title") ?? "").trim();
          if (raw) title = raw;
        }
        const spaceId = `sp-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
        await deps.initSpace({
          id: spaceId,
          title,
          ownerDid: session.did,
          ownerHandle: session.handle,
        });
        await deps.registerUserSpace({
          spaceId,
          title,
          did: session.did,
          role: "owner",
          ownerHandle: session.handle,
        });
        if (ct.includes("application/json")) {
          return Response.json({ id: spaceId, title });
        }
        return Response.redirect(
          `${url.origin}/spaces/${encodeURIComponent(spaceId)}`,
          303,
        );
      },

      async spaceJoin({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const spaceId = decodeURIComponent(params.id);
        const code = url.searchParams.get("code") ?? "";
        const res = await deps.claimSpaceInvite({
          spaceId,
          code,
          did: session.did,
          handle: session.handle,
        });
        if (!res.ok) {
          return new Response("Invalid or expired invite link", {
            status: 403,
          });
        }
        await deps.registerUserSpace({
          spaceId,
          title: res.meta.title,
          did: session.did,
          role: res.member.role,
          ownerHandle: res.meta.ownerDid,
        });
        return Response.redirect(
          `${url.origin}/spaces/${encodeURIComponent(spaceId)}`,
          303,
        );
      },

      async spacePage({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return redirectToLogin(url);
        const spaceId = decodeURIComponent(params.id);
        const snap = await deps.getSpaceSnapshot(spaceId, session.did);
        if (!snap.ok) {
          return new Response(
            snap.status === 404
              ? "Space not found"
              : "You do not have access to this Space",
            { status: snap.status },
          );
        }
        return deps.renderSpacePageHtml({
          user: { did: session.did, handle: session.handle },
          localDomain: deps.getLocalDomain(),
          cmsUrl: deps.getCmsOrigin(url),
          authOrigin: deps.getAuthOrigin(url),
          meta: snap.meta,
          members: snap.members,
          role: snap.role,
          views: snap.views,
        });
      },

      async createInvite({ request, url, params }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const spaceId = decodeURIComponent(params.id);
        const body = (await request.json().catch(() => ({}))) as {
          role?: SpaceRole;
        };
        const res = await deps.createSpaceInvite({
          spaceId,
          actorDid: session.did,
          actorHandle: session.handle,
          role: body.role ?? "editor",
        });
        if (!res.ok) {
          return Response.json({ error: res.error }, { status: res.status });
        }
        return Response.json({
          code: res.code,
          url: `${url.origin}/spaces/${encodeURIComponent(spaceId)}/join?code=${encodeURIComponent(res.code)}`,
        });
      },

      async spaceWs({ request, params }) {
        const session = await deps.getSession(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const spaceId = decodeURIComponent(params.id);
        return deps.proxySpaceWs(spaceId, request, session);
      },
    },
  });

  return router;
}
