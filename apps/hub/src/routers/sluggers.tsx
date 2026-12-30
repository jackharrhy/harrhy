import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
} from "@harrhy/atproto";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { renderToStream } from "remix/component/server";
import type { RemixNode } from "remix/component";
import {
  RESERVED_LEAGUE_SLUGS,
  type InvitePreview,
  type LeagueWithRole,
  type SluggersInviteRow,
  type SluggersLeagueRow,
  type SluggersMembershipRow,
  type SluggersRole,
  type SluggersVisibility,
} from "../orbs/sluggers/directory-store.ts";
import type { SluggersLeagueArchive } from "../orbs/sluggers/store.ts";
import {
  SluggersDraftPage,
  SluggersEventsPage,
  SluggersGlobalShell,
  SluggersInvitePage,
  SluggersLandingPage,
  SluggersManagePage,
  SluggersMatchDetailPage,
  SluggersMatchesPage,
  SluggersOperatorManagePage,
  SluggersOverviewPage,
  SluggersPlayerDetailPage,
  SluggersPlayersPage,
  SluggersTeamDetailPage,
  SluggersTeamsPage,
  SluggersTradesPage,
  type SluggersViewerSession,
} from "../views/sluggers/index.tsx";
import { Notice } from "@harrhy/ui/native";

interface SluggersDirectoryClient {
  readonly listPublicLeagues: () => Promise<readonly SluggersLeagueRow[]>;
  readonly listAllLeagues: () => Promise<readonly SluggersLeagueRow[]>;
  readonly listLeaguesForDid: (
    did: string,
  ) => Promise<readonly LeagueWithRole[]>;
  readonly getLeague: (slug: string) => Promise<SluggersLeagueRow | null>;
  readonly canViewLeague: (
    slug: string,
    did: string | null,
  ) => Promise<boolean>;
  readonly getRole: (
    slug: string,
    did: string | null,
  ) => Promise<SluggersRole | null>;
  readonly listLeagueMembers: (
    slug: string,
  ) => Promise<readonly SluggersMembershipRow[]>;
  readonly listLeagueInvites: (
    slug: string,
  ) => Promise<readonly SluggersInviteRow[]>;
  readonly createLeague: (
    input: {
      slug: string;
      name: string;
      description?: string;
      visibility?: SluggersVisibility;
      emoji?: string | null;
      theme?: string | null;
    },
    actorDid: string | null,
  ) => Promise<SluggersLeagueRow>;
  readonly updateLeagueSettings?: (
    slug: string,
    input: {
      name: string;
      description?: string;
      visibility?: SluggersVisibility;
      emoji?: string | null;
      theme?: string | null;
    },
    actorDid: string | null,
  ) => Promise<SluggersLeagueRow>;
  readonly createInvite: (
    input: {
      leagueSlug: string;
      role?: SluggersRole;
    },
    actorDid: string | null,
  ) => Promise<SluggersInviteRow>;
  readonly inspectInvite: (code: string) => Promise<InvitePreview | null>;
  readonly claimInvite: (
    code: string,
    actorDid: string | null,
    actorHandle?: string | null,
  ) => Promise<{
    membership: SluggersMembershipRow;
    league: SluggersLeagueRow;
  }>;
}

export interface SluggersRouterDeps {
  readonly directory: SluggersDirectoryClient;
  readonly getViewer: (
    request: Request,
  ) => Promise<SluggersViewerSession | null>;
  readonly buildLoginHref?: (request: Request, nextPath: string) => string;
  readonly getSessionSecret?: () => string;
  readonly readArchive: (leagueSlug: string) => Promise<SluggersLeagueArchive>;
  readonly updateLeagueMeta?: (
    leagueSlug: string,
    input: {
      slug: string;
      name: string;
      visibility: string;
      emoji?: string | null;
      theme?: string | null;
    },
  ) => Promise<void>;
  readonly readAsset?: (key: string) => Promise<{
    body: ReadableStream | ArrayBuffer | Uint8Array;
    contentType: string;
  } | null>;
}

const SLUGGERS_FONTS_CSS = `@font-face { font-family: SluggersCezanne; src: url('/fonts/cezanne.otf') format('opentype'); font-display: swap; }
@font-face { font-family: SluggersRodin; src: url('/fonts/rodin.otf') format('opentype'); font-display: swap; }
@font-face { font-family: SluggersHappiness; src: url('/fonts/happiness.otf') format('opentype'); font-display: swap; }
@font-face { font-family: SluggersBolt; src: url('/fonts/bolt.otf') format('opentype'); font-display: swap; }
`;

const ALLOWED_FONT_FILES = new Set([
  "cezanne.otf",
  "rodin.otf",
  "happiness.otf",
  "bolt.otf",
]);

const routes = route({
  root: get("/"),
  authCallback: get("/_auth/callback"),
  logout: post("/logout"),
  fontsCss: get("/fonts.css"),
  fontFile: get("/fonts/*file"),
  imageFile: get("/images/*path"),
  operatorManage: get("/manage"),
  operatorCreateLeague: post("/manage/leagues"),
  inviteView: get("/invite/:code"),
  inviteClaim: post("/invite/:code"),
  leagueRoot: get("/:league"),
  leagueRootSlash: get("/:league/"),
  leagueTeams: get("/:league/teams"),
  leagueTeam: get("/:league/teams/:id"),
  leaguePlayers: get("/:league/players"),
  leaguePlayer: get("/:league/players/:id"),
  leagueMatches: get("/:league/matches"),
  leagueMatch: get("/:league/matches/:id"),
  leagueDraft: get("/:league/draft"),
  leagueTrades: get("/:league/trades"),
  leagueEvents: get("/:league/events"),
  leagueManage: get("/:league/manage"),
  leagueUpdateSettings: post("/:league/manage/settings"),
  leagueCreateInvite: post("/:league/manage/invites"),
});

function renderPage(node: RemixNode, status = 200): Response {
  const stream = renderToStream(node);
  return new Response(stream, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location },
  });
}

export function createSluggersRouter(deps: SluggersRouterDeps) {
  const router = createRouter();
  const loginHrefFor = (request: Request, nextPath: string) =>
    deps.buildLoginHref
      ? deps.buildLoginHref(request, nextPath)
      : `/login?next=${encodeURIComponent(nextPath)}`;

  router.map(routes.root, async ({ request }) => {
    const viewer = await deps.getViewer(request);
    const [publicLeagues, myLeagues] = await Promise.all([
      deps.directory.listPublicLeagues(),
      viewer
        ? deps.directory.listLeaguesForDid(viewer.did)
        : Promise.resolve([]),
    ]);
    return renderPage(
      <SluggersLandingPage
        publicLeagues={publicLeagues}
        myLeagues={myLeagues}
        viewer={viewer}
        loginHref={loginHrefFor(request, "/")}
      />,
    );
  });

  router.map(routes.authCallback, ({ request }) => {
    const secret = deps.getSessionSecret?.();
    if (!secret) return new Response("Auth not configured", { status: 404 });
    return handleAuthBounceCallback(request, secret);
  });

  router.map(routes.logout, ({ url }) => {
    const headers = new Headers({ Location: "/" });
    for (const cookie of buildClearSessionCookies(url.origin)) {
      headers.append("Set-Cookie", cookie);
    }
    return new Response(null, { status: 303, headers });
  });

  router.map(routes.fontsCss, () => {
    return new Response(SLUGGERS_FONTS_CSS, {
      status: 200,
      headers: {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
      },
    });
  });

  router.map(routes.fontFile, async ({ params }) => {
    const file = params.file;
    if (!ALLOWED_FONT_FILES.has(file) || !deps.readAsset) {
      return new Response("Not found", { status: 404 });
    }
    const asset = await deps.readAsset(`fonts/${file}`);
    if (!asset) return new Response("Not found", { status: 404 });
    return new Response(asset.body as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": asset.contentType || "font/otf",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  });

  router.map(routes.imageFile, async ({ params }) => {
    if (!deps.readAsset) return new Response("Not found", { status: 404 });
    let rel: string;
    try {
      rel = decodeURIComponent(params.path).replace(/^\/+/, "");
    } catch {
      return new Response("Bad path", { status: 400 });
    }
    if (!rel || rel.includes("..") || rel.includes("\\")) {
      return new Response("Bad path", { status: 400 });
    }
    let asset = await deps.readAsset(`images/${rel}`);
    if (!asset && rel.startsWith("players/headshots/")) {
      const fallback = rel.replace(
        "players/headshots/",
        "players/sideview/right/",
      );
      asset = await deps.readAsset(`images/${fallback}`);
    }
    if (!asset) return new Response("Not found", { status: 404 });
    return new Response(asset.body as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": asset.contentType || "image/png",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  });

  router.map(routes.operatorManage, async ({ request }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer?.isOperator) {
      return new Response("Operator access required", { status: 403 });
    }
    const url = new URL(request.url);
    const leagues = await deps.directory.listAllLeagues();
    return renderPage(
      <SluggersOperatorManagePage
        leagues={leagues}
        viewer={viewer}
        createdSlug={url.searchParams.get("created")}
      />,
    );
  });

  router.map(routes.operatorCreateLeague, async ({ request }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer?.isOperator) {
      return new Response("Operator access required", { status: 403 });
    }
    const fd = await request.formData();
    const slug = String(fd.get("slug") ?? "").trim();
    const name = String(fd.get("name") ?? "").trim();
    const description = String(fd.get("description") ?? "").trim();
    const visibility = String(
      fd.get("visibility") ?? "private",
    ) as SluggersVisibility;
    const created = await deps.directory.createLeague(
      { slug, name, description, visibility },
      viewer.did,
    );
    return redirect(`/manage?created=${encodeURIComponent(created.slug)}`);
  });

  router.map(routes.inviteView, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    const invite = await deps.directory.inspectInvite(params.code);
    return renderPage(
      <SluggersInvitePage
        invite={invite}
        viewer={viewer}
        loginHref={loginHrefFor(request, `/invite/${params.code}`)}
      />,
      invite ? 200 : 404,
    );
  });

  router.map(routes.inviteClaim, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer) {
      return redirect(loginHrefFor(request, `/invite/${params.code}`));
    }
    try {
      const { league } = await deps.directory.claimInvite(
        params.code,
        viewer.did,
        viewer.handle,
      );
      return redirect(`/${league.slug}`);
    } catch (err) {
      const invite = await deps.directory.inspectInvite(params.code);
      return renderPage(
        <SluggersInvitePage
          invite={invite}
          viewer={viewer}
          loginHref={loginHrefFor(request, `/invite/${params.code}`)}
          error={err instanceof Error ? err.message : "Could not claim invite."}
        />,
        400,
      );
    }
  });

  async function resolveLeagueAccess(
    request: Request,
    rawSlug: string,
  ): Promise<
    | {
        ok: true;
        slug: string;
        basePath: string;
        archive: SluggersLeagueArchive;
        role: SluggersRole | null;
      }
    | { ok: false; response: Response }
  > {
    const slug = rawSlug.toLowerCase();
    if (RESERVED_LEAGUE_SLUGS.has(slug)) {
      return {
        ok: false,
        response: new Response("Not found", { status: 404 }),
      };
    }
    const viewer = await deps.getViewer(request);
    const league = await deps.directory.getLeague(slug);
    if (!league) {
      return {
        ok: false,
        response: renderPage(
          <SluggersGlobalShell title="League Not Found" viewer={viewer}>
            <Notice tone="danger">
              League &ldquo;{slug}&rdquo; was not found.
            </Notice>
          </SluggersGlobalShell>,
          404,
        ),
      };
    }
    const allowed = await deps.directory.canViewLeague(
      slug,
      viewer?.did ?? null,
    );
    if (!allowed) {
      return {
        ok: false,
        response: renderPage(
          <SluggersGlobalShell
            title="Private League"
            viewer={viewer}
            loginHref={loginHrefFor(request, `/${slug}`)}
          >
            <Notice tone="danger">
              This league is invite-only. Sign in with an invited account or
              redeem a league invite link to view it.
            </Notice>
          </SluggersGlobalShell>,
          viewer ? 403 : 401,
        ),
      };
    }
    const [archive, role] = await Promise.all([
      deps.readArchive(slug),
      deps.directory.getRole(slug, viewer?.did ?? null),
    ]);
    return { ok: true, slug, basePath: `/${slug}`, archive, role };
  }

  const handleLeagueRoot = async ({
    request,
    params,
  }: {
    request: Request;
    params: { league: string };
  }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersOverviewPage
        archive={res.archive}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  };

  router.map(routes.leagueRoot, handleLeagueRoot);
  router.map(routes.leagueRootSlash, handleLeagueRoot);

  router.map(routes.leagueTeams, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersTeamsPage
        archive={res.archive}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leagueTeam, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersTeamDetailPage
        archive={res.archive}
        teamId={Number(params.id)}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leaguePlayers, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersPlayersPage
        archive={res.archive}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leaguePlayer, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersPlayerDetailPage
        archive={res.archive}
        playerId={Number(params.id)}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leagueMatches, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersMatchesPage
        archive={res.archive}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leagueMatch, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersMatchDetailPage
        archive={res.archive}
        matchId={Number(params.id)}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leagueDraft, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersDraftPage
        archive={res.archive}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leagueTrades, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersTradesPage
        archive={res.archive}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leagueEvents, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersEventsPage
        archive={res.archive}
        basePath={res.basePath}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.leagueManage, async ({ request, params }) => {
    const res = await resolveLeagueAccess(request, params.league);
    if (!res.ok) return res.response;
    if (res.role !== "commissioner") {
      return new Response("Commissioner access required", { status: 403 });
    }
    const url = new URL(request.url);
    const [league, members, invites] = await Promise.all([
      deps.directory.getLeague(res.slug),
      deps.directory.listLeagueMembers(res.slug),
      deps.directory.listLeagueInvites(res.slug),
    ]);
    if (!league) return new Response("Not found", { status: 404 });
    return renderPage(
      <SluggersManagePage
        league={league}
        archive={res.archive}
        basePath={res.basePath}
        origin={url.origin}
        members={members}
        invites={invites}
        viewerRole={res.role}
        createdInviteCode={url.searchParams.get("created")}
        savedNotice={url.searchParams.get("saved") === "1"}
      />,
    );
  });

  router.map(routes.leagueUpdateSettings, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    const slug = params.league.toLowerCase();
    const role = await deps.directory.getRole(slug, viewer?.did ?? null);
    if (
      !viewer ||
      role !== "commissioner" ||
      !deps.directory.updateLeagueSettings
    ) {
      return new Response("Commissioner access required", { status: 403 });
    }
    const fd = await request.formData();
    const name = String(fd.get("name") ?? "").trim();
    const description = String(fd.get("description") ?? "").trim();
    const emoji = String(fd.get("emoji") ?? "").trim();
    const theme = String(fd.get("theme") ?? "").trim();
    const visibility = String(
      fd.get("visibility") ?? "private",
    ) as SluggersVisibility;
    const updated = await deps.directory.updateLeagueSettings(
      slug,
      {
        name,
        description,
        visibility,
        emoji: emoji || undefined,
        theme: theme || undefined,
      },
      viewer.did,
    );
    await deps.updateLeagueMeta?.(slug, {
      slug: updated.slug,
      name: updated.name,
      visibility: updated.visibility,
      emoji: updated.emoji,
      theme: updated.theme,
    });
    return redirect(`/${slug}/manage?saved=1`);
  });

  router.map(routes.leagueCreateInvite, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    const slug = params.league.toLowerCase();
    const role = await deps.directory.getRole(slug, viewer?.did ?? null);
    if (!viewer || role !== "commissioner") {
      return new Response("Commissioner access required", { status: 403 });
    }
    const fd = await request.formData();
    const inviteRole = String(fd.get("role") ?? "manager") as SluggersRole;
    const created = await deps.directory.createInvite(
      {
        leagueSlug: slug,
        role: inviteRole,
      },
      viewer.did,
    );
    return redirect(
      `/${slug}/manage?created=${encodeURIComponent(created.code)}`,
    );
  });

  return router;
}
