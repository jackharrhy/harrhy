import type { PdsSession } from "@harrhy/atproto";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import type { RemixNode } from "remix/component";
import { renderToString } from "remix/component/server";
import type { Action, RequestContext } from "remix/router";
import { get, post, put, route } from "remix/routes";
import type { HubEnv } from "../../env.ts";
import type { Row } from "../../fourm/types.ts";
import type { FourmOrbObject, FourmRpcResult } from "../../orbs/fourm/orb.ts";
import {
  FourmError,
  type FourmStore,
  type FourmUserRow,
} from "../../orbs/fourm/store/index.ts";
import { FourmDocument, FourmErrorBody } from "../../views/fourm.tsx";

export const fourmRoutes = route({
  home: get("/"),
  howTo: get("/how-to"),
  cli: get("/cli"),
  design: get("/design"),
  login: get("/login"),
  authStart: get("/auth/start"),
  authCallback: get("/_auth/callback"),
  register: get("/register"),
  logout: post("/logout"),
  profile: get("/u/:username"),
  page: get("/u/:username/page/*slug"),
  shortPage: get("/u/:username/p/*slug"),
  guestbook: get("/u/:username/guestbook"),
  signGuestbook: post("/u/:username/guestbook"),
  deleteGuestbook: post("/u/:username/guestbook/:id/delete"),
  universe: get("/guestbook-universe"),
  counter: get("/u/:username/counter"),
  status: get("/u/:username/status"),
  player: get("/u/:username/player"),
  webring: get("/u/:username/webring"),
  webringRandom: get("/webring/random"),
  lineage: get("/lineage"),
  feed: get("/feed.xml"),
  userFeed: get("/u/:username/feed.xml"),
  forumFeed: get("/forum/feed.xml"),
  forum: get("/forum"),
  newThread: get("/forum/new"),
  createThread: post("/forum/new"),
  previewPost: post("/forum/preview"),
  thread: get("/forum/:id"),
  replyThread: post("/forum/:id/reply"),
  watchThread: post("/forum/:id/watch"),
  pinThread: post("/forum/:id/pin"),
  lockThread: post("/forum/:id/lock"),
  deleteThread: post("/forum/:id/delete"),
  editPostSave: post("/forum/posts/:id/edit"),
  deletePost: post("/forum/posts/:id/delete"),
  chat: get("/chat"),
  postChat: post("/chat"),
  chatMessages: get("/chat/messages"),
  settings: get("/settings"),
  saveSettings: post("/settings"),
  saveCard: post("/settings/card"),
  saveStatus: post("/settings/status"),
  saveWebring: post("/settings/webring"),
  createPage: post("/settings/pages/new"),
  deletePage: post("/settings/pages/*slug/delete"),
  admin: get("/admin"),
  adminBanner: post("/admin/banner"),
  uploads: get("/uploads/*path"),
  adminImport: post("/api/admin/import"),
  adminMedia: put("/api/admin/media/*path"),
});

export type FourmActions = {
  [K in keyof typeof fourmRoutes]: Action<
    (typeof fourmRoutes)[K],
    RequestContext<any, any>
  >;
};

interface FourmOrbInvoker {
  invoke<K extends keyof FourmStore>(
    method: K,
    args: Parameters<FourmStore[K]>,
    actorDid?: string | null,
  ): Promise<FourmRpcResult<Awaited<ReturnType<FourmStore[K]>>>>;
}

export type FourmClient =
  | DurableObjectStub<FourmOrbObject>
  | FourmOrbInvoker
  | FourmStore;

export interface FourmRouterDeps {
  readSession?: (req: Request) => Promise<PdsSession | null>;
  getSessionSecret?: () => string;
  getCookieDomain?: (url: URL) => string | undefined;
  getAuthOrigin?: (url: URL) => string;
  adminPassword?: string;
  bucket?: HubEnv["FOURM_BUCKET"];
}

export interface FourmRouterContext {
  callOrb<K extends keyof FourmStore>(
    method: K,
    args: Parameters<FourmStore[K]>,
    actorDid?: string | null,
  ): Promise<Awaited<ReturnType<FourmStore[K]>>>;
  readSession(req: Request): Promise<PdsSession | null>;
  resolveViewer(req: Request): Promise<FourmUserRow | null>;
  redirectToLogin(url: URL, next?: string): Response;
  renderDoc(
    title: string,
    viewer: FourmUserRow | null,
    body?: RemixNode,
    rawHtml?: string,
    banner?: Row | null,
    options?: { mainOrigin?: string },
  ): Promise<Response>;
  verifyAdminBearer(request: Request): boolean;
  getSessionSecret(): string;
  getCookieDomain(url: URL): string | undefined;
  bucket: HubEnv["FOURM_BUCKET"];
}

export function timingSafeEqualString(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function verifyAdminBearer(
  request: Request,
  expectedPassword?: string,
): boolean {
  const expected = expectedPassword?.trim();
  if (!expected) return false;
  const auth = request.headers.get("Authorization") ?? "";
  const provided = auth.startsWith("Bearer ")
    ? auth.slice("Bearer ".length).trim()
    : "";
  return Boolean(provided && timingSafeEqualString(provided, expected));
}

export function htmlResponse(body: string, status = 200): Response {
  const content = body.trimStart().toLowerCase().startsWith("<!doctype")
    ? body
    : `<!doctype html>\n${body}`;
  return new Response(content, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function isOrbInvoker(
  client: FourmClient,
): client is DurableObjectStub<FourmOrbObject> | FourmOrbInvoker {
  return typeof (client as FourmOrbInvoker).invoke === "function";
}

export function createFourmRouterContext(
  client: FourmClient,
  deps: FourmRouterDeps = {},
): FourmRouterContext {
  const readSession = deps.readSession ?? (async () => null);
  const getSessionSecret = deps.getSessionSecret ?? (() => "");
  const getCookieDomain = deps.getCookieDomain ?? (() => undefined);
  const getAuthOrigin =
    deps.getAuthOrigin ?? ((url: URL) => `${url.protocol}//auth.${url.host}`);

  async function callOrb<K extends keyof FourmStore>(
    method: K,
    args: Parameters<FourmStore[K]>,
    actorDid: string | null = null,
  ): Promise<Awaited<ReturnType<FourmStore[K]>>> {
    if (isOrbInvoker(client)) {
      // Call through the stub: RPC methods on a Durable Object stub can't be
      // detached with bind().
      const res = await (client as FourmOrbInvoker).invoke(
        method,
        args,
        actorDid,
      );
      if (!res.ok) {
        throw new FourmError(res.status, res.error);
      }
      return res.value;
    }
    const fn = client[method] as (...a: unknown[]) => unknown;
    return (await fn(...args)) as Awaited<ReturnType<FourmStore[K]>>;
  }

  async function resolveViewer(req: Request): Promise<FourmUserRow | null> {
    const session = await readSession(req);
    if (!session?.did) return null;
    return callOrb("resolveMemberByDid", [session.did], session.did);
  }

  function redirectToLogin(url: URL, next?: string): Response {
    return redirectToAuthBounce(getAuthOrigin(url), next ?? url.toString());
  }

  async function renderDoc(
    title: string,
    viewer: FourmUserRow | null,
    body?: RemixNode,
    rawHtml?: string,
    banner?: Row | null,
    options?: { mainOrigin?: string },
  ): Promise<Response> {
    const resolvedBanner =
      banner !== undefined ? banner : await callOrb("getBanner", []);
    let rendered = await renderToString(
      <FourmDocument
        title={title}
        member={viewer}
        banner={resolvedBanner}
        html={rawHtml}
      >
        {body}
      </FourmDocument>,
    );
    if (options?.mainOrigin) {
      const origin = options.mainOrigin;
      rendered = rendered
        .replace(
          '<a href="/" class="logo">',
          `<a href="${origin}/" class="logo">`,
        )
        .replace('<a href="/forum">', `<a href="${origin}/forum">`)
        .replace('<a href="/chat">', `<a href="${origin}/chat">`)
        .replace('<a href="/login">', `<a href="${origin}/login">`)
        .replace('<a href="/register">', `<a href="${origin}/register">`);
    }
    return htmlResponse(rendered);
  }

  return {
    callOrb,
    readSession,
    resolveViewer,
    redirectToLogin,
    renderDoc,
    verifyAdminBearer: (request: Request) =>
      verifyAdminBearer(request, deps.adminPassword),
    getSessionSecret,
    getCookieDomain,
    bucket: deps.bucket,
  };
}

/** 4orm's own 404/500 page, in the 4orm shell with the viewer's nav. */
export async function renderFourmError(
  ctx: FourmRouterContext,
  request: Request,
  status: 404 | 500,
): Promise<Response> {
  const viewer =
    status === 404 ? await ctx.resolveViewer(request).catch(() => null) : null;
  const page = await ctx.renderDoc(
    status === 404 ? "not found - 4orm" : "error - 4orm",
    viewer,
    <FourmErrorBody status={status} />,
    undefined,
    status === 404 ? undefined : null,
  );
  return new Response(page.body, { status, headers: page.headers });
}
