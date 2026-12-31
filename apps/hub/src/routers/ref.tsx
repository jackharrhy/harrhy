import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
} from "@harrhy/atproto";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import { JsonScript } from "@harrhy/orbit/remix";
import type { SitePluginAdminContext } from "@harrhy/teacms/plugins";
import { themeRoot, themeStyles } from "@harrhy/ui/theme";
import { css } from "remix/component";
import { brandOrigin } from "../brand.ts";
import { reveal, type HubContext } from "../context.ts";
import {
  buildRefBoardView,
  handleRefPluginAction,
} from "../plugins/ref/index.tsx";
import { RefBoardApp, type RefInitialState } from "../plugins/ref/view.tsx";
import { KNOWN_SITE_IDS } from "../shared/sites.ts";
import { serveR2SiteAsset } from "../site-adapter.ts";
import { compactGraphiteTheme, renderHtml } from "../views/html.ts";

const REF_SITE_ID = "jack";

const standaloneRefBodyStyles = css({
  margin: 0,
  width: "100vw",
  height: "100dvh",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  background: "var(--hui-bg)",
  color: "var(--hui-ink)",
  fontFamily: "var(--hui-font-sans)",
});

const standaloneRefMountStyles = css({
  display: "flex",
  flexDirection: "column",
  flex: "1 1 auto",
  width: "100%",
  height: "100%",
  minHeight: 0,
  minWidth: 0,
});

function renderStandaloneRefDocument(initialState: RefInitialState) {
  const title = initialState.activeBoard
    ? `${initialState.activeBoard.title} - Ref`
    : "Ref";
  return renderHtml(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
      </head>
      <body
        mix={[
          themeStyles(compactGraphiteTheme),
          themeRoot,
          standaloneRefBodyStyles,
        ]}
      >
        <div id="ref-app-root" mix={standaloneRefMountStyles}>
          <RefBoardApp {...initialState} />
        </div>
        <JsonScript id="ref-state" data={initialState} />
        <script type="module" src="/assets/ref-canvas-client.js" />
      </body>
    </html>,
  );
}

export async function handleRefRequest(
  request: Request,
  url: URL,
  hub: HubContext,
  uploadSiteAsset: SitePluginAdminContext["uploadSiteAsset"],
): Promise<Response> {
  if (url.pathname === "/_auth/callback") {
    return handleAuthBounceCallback(request, reveal(hub.secrets.sessionSecret));
  }

  if (url.pathname === "/logout") {
    const headers = new Headers({ Location: "/" });
    for (const cookie of buildClearSessionCookies(url.origin)) {
      headers.append("Set-Cookie", cookie);
    }
    return new Response(null, { status: 303, headers });
  }

  const boardMatch = /^\/boards?\/([^/]+)\/?$/.exec(url.pathname);
  if (boardMatch && request.method === "GET") {
    const dest = new URL("/", url.origin);
    dest.searchParams.set("board", decodeURIComponent(boardMatch[1]!));
    return Response.redirect(dest.toString(), 302);
  }

  const isLegacyAsset =
    url.pathname.startsWith("/asset/") &&
    !url.pathname.startsWith("/asset/site/");

  if (
    url.pathname !== "/" &&
    url.pathname !== "/boards" &&
    !(isLegacyAsset && (request.method === "GET" || request.method === "HEAD"))
  ) {
    return new Response("Not found", { status: 404 });
  }

  const session = await hub.auth.readSession(request);
  const contentType = request.headers.get("content-type") ?? "";
  const isJsonReq = contentType.includes("application/json");
  if (!session?.did) {
    if (isJsonReq || request.method === "POST") {
      return Response.json(
        { ok: false, error: "Authentication required." },
        { status: 401 },
      );
    }
    return redirectToAuthBounce(
      hub.auth.buildSubdomainOrigin(url, "auth"),
      url.toString(),
    );
  }

  const isOperator = Boolean(
    hub.config.operatorDid && session.did === hub.config.operatorDid,
  );
  if (!isOperator) {
    const allowed = await hub.sites.canAccess(session, REF_SITE_ID);
    if (!allowed) {
      return isJsonReq
        ? Response.json({ ok: false, error: "Forbidden." }, { status: 403 })
        : new Response("Forbidden", { status: 403 });
    }
  }

  if (isLegacyAsset) {
    let name: string;
    try {
      name = url.pathname
        .slice("/asset/".length)
        .split("/")
        .map(decodeURIComponent)
        .join("/");
    } catch {
      return new Response("Bad path", { status: 400 });
    }
    return serveR2SiteAsset(hub.env, REF_SITE_ID, name);
  }

  const ctx: SitePluginAdminContext = {
    request,
    url,
    siteId: REF_SITE_ID,
    siteIds: [...KNOWN_SITE_IDS],
    session,
    localDomain: hub.config.localDomain,
    sitePublicOrigin: brandOrigin("hub:jack", url),
    authOrigin: hub.auth.buildSubdomainOrigin(url, "auth"),
    orb: hub.plugins.getClient(REF_SITE_ID, "ref"),
    uploadSiteAsset,
  };

  if (request.method === "POST") {
    if (!isOperator) {
      const access = await hub.sites.checkManagedSpaceAccess(
        REF_SITE_ID,
        session.did,
      );
      if (!access.write) {
        return isJsonReq
          ? Response.json(
              { ok: false, error: "Editor role required." },
              { status: 403 },
            )
          : new Response("Forbidden: editor role required.", { status: 403 });
      }
    }
    return handleRefPluginAction(ctx, undefined, "/");
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405 });
  }

  const view = await buildRefBoardView(ctx, "/");
  if ("downloadResponse" in view) {
    return view.downloadResponse;
  }
  return renderStandaloneRefDocument(view.initialState);
}
