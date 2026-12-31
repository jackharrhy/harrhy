import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
} from "@harrhy/atproto";
import type { OrbInvokePrincipal } from "@harrhy/orbit";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { renderToStream } from "remix/component/server";
import type { RemixNode } from "remix/component";
import type { SluggersManageTab } from "../views/sluggers/manage-panels.tsx";
import { buildDraftBootPayload } from "../views/sluggers/draft-boot.ts";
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
import {
  sliceArchiveForSeason,
  type SluggersLeagueArchive,
} from "../orbs/sluggers/store.ts";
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
  readonly isAppAdmin?: (did: string | null) => Promise<boolean>;
  readonly listSluggersAppAdmins?: () => Promise<readonly string[]>;
  readonly grantSluggersAppAdmin?: (
    targetDid: string,
    actorDid: string | null,
  ) => Promise<{ granted: true; did: string }>;
  readonly revokeSluggersAppAdmin?: (
    targetDid: string,
    actorDid: string | null,
  ) => Promise<{ revoked: true; did: string }>;
  readonly syncLeagueSeasonSummary?: (
    slug: string,
    summary: {
      latestSeasonNumber?: number | null;
      latestSeasonState?: string | null;
      latestSeasonStartedAt?: string | null;
      latestSeasonEndedAt?: string | null;
      teamsCount?: number;
      matchesCount?: number;
    },
  ) => Promise<void>;
}

export interface SluggersRouterDeps {
  readonly directory: SluggersDirectoryClient;
  readonly getViewer: (
    request: Request,
  ) => Promise<SluggersViewerSession | null>;
  readonly buildLoginHref?: (request: Request, nextPath: string) => string;
  readonly getSessionSecret?: () => string;
  readonly readArchive: (leagueSlug: string) => Promise<SluggersLeagueArchive>;
  readonly invokeLeagueOp?: (
    leagueSlug: string,
    op: string,
    params: unknown,
    principal: OrbInvokePrincipal | null,
  ) => Promise<unknown>;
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
  operatorAppAdmins: post("/manage/app-admins"),
  inviteView: get("/invite/:code"),
  inviteClaim: post("/invite/:code"),
  leagueManage: get("/:league/manage"),
  leagueUpdateSettings: post("/:league/manage/settings"),
  leagueCreateInvite: post("/:league/manage/invites"),
  leagueManageAction: post("/:league/manage/action"),
  seasonManage: get("/:league/:season/manage"),
  seasonManageAction: post("/:league/:season/manage/action"),
  seasonTeamProfilePost: post("/:league/:season/teams/:id/profile"),
  seasonTeamLineupPost: post("/:league/:season/teams/:id/lineup"),
  seasonDraftPickPost: post("/:league/:season/draft/pick"),
  seasonDraftUndoPost: post("/:league/:season/draft/undo"),
  seasonDraftState: get("/:league/:season/draft/state"),
  seasonDraftStream: get("/:league/:season/draft/stream"),
  seasonDraftPresencePost: post("/:league/:season/draft/presence"),
  seasonDraftTimerPost: post("/:league/:season/draft/timer"),
  seasonDraftStarPost: post("/:league/:season/draft/star"),
  seasonDraftPreMovesPost: post("/:league/:season/draft/pre-moves"),
  seasonTradeProposePost: post("/:league/:season/trades/propose"),
  seasonTradeRespondPost: post("/:league/:season/trades/:id/respond"),
  leagueTeamsRedirect: get("/:league/teams"),
  leaguePlayersRedirect: get("/:league/players"),
  leagueMatchesRedirect: get("/:league/matches"),
  leagueDraftRedirect: get("/:league/draft"),
  leagueTradesRedirect: get("/:league/trades"),
  leagueEventsRedirect: get("/:league/events"),
  leagueRoot: get("/:league"),
  leagueRootSlash: get("/:league/"),
  seasonRoot: get("/:league/:season"),
  seasonRootSlash: get("/:league/:season/"),
  seasonTeams: get("/:league/:season/teams"),
  seasonTeam: get("/:league/:season/teams/:id"),
  seasonPlayers: get("/:league/:season/players"),
  seasonPlayer: get("/:league/:season/players/:id"),
  seasonMatches: get("/:league/:season/matches"),
  seasonMatch: get("/:league/:season/matches/:id"),
  seasonDraft: get("/:league/:season/draft"),
  seasonTrades: get("/:league/:season/trades"),
  seasonEvents: get("/:league/:season/events"),
});

function parseSeasonSegment(raw: string): number | null {
  const m = raw.trim().match(/^s(\d+)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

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
    const canAdmin =
      Boolean(viewer?.isOperator) ||
      Boolean(viewer && (await deps.directory.isAppAdmin?.(viewer.did)));
    if (!viewer || !canAdmin) {
      return new Response("Operator or app-admin access required", {
        status: 403,
      });
    }
    const url = new URL(request.url);
    const [leagues, appAdmins] = await Promise.all([
      deps.directory.listAllLeagues(),
      deps.directory.listSluggersAppAdmins?.() ?? Promise.resolve([]),
    ]);
    return renderPage(
      <SluggersOperatorManagePage
        leagues={leagues}
        viewer={viewer}
        createdSlug={url.searchParams.get("created")}
        appAdmins={appAdmins}
      />,
    );
  });

  router.map(routes.operatorCreateLeague, async ({ request }) => {
    const viewer = await deps.getViewer(request);
    const canAdmin =
      Boolean(viewer?.isOperator) ||
      Boolean(viewer && (await deps.directory.isAppAdmin?.(viewer.did)));
    if (!viewer || !canAdmin) {
      return new Response("Operator or app-admin access required", {
        status: 403,
      });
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
    await deps.updateLeagueMeta?.(created.slug, {
      slug: created.slug,
      name: created.name,
      visibility: created.visibility,
      emoji: created.emoji,
      theme: created.theme,
    });
    return redirect(`/manage?created=${encodeURIComponent(created.slug)}`);
  });

  router.map(routes.operatorAppAdmins, async ({ request }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer?.isOperator) {
      return new Response("Operator access required", { status: 403 });
    }
    const fd = await request.formData();
    const action = String(fd.get("action") ?? "");
    const targetDid = String(fd.get("did") ?? "").trim();
    if (action === "grant" && targetDid) {
      await deps.directory.grantSluggersAppAdmin?.(targetDid, viewer.did);
    } else if (action === "revoke" && targetDid) {
      await deps.directory.revokeSluggersAppAdmin?.(targetDid, viewer.did);
    }
    const admins = (await deps.directory.listSluggersAppAdmins?.()) ?? [];
    const leagues = await deps.directory.listAllLeagues();
    for (const lg of leagues) {
      await deps.invokeLeagueOp?.(
        lg.slug,
        "syncAppAdmins",
        { dids: [...admins] },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
    }
    return redirect("/manage");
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
    requestedSeasonId: number | null = null,
  ): Promise<
    | {
        ok: true;
        slug: string;
        leagueBasePath: string;
        basePath: string;
        fullArchive: SluggersLeagueArchive;
        archive: SluggersLeagueArchive;
        allSeasons: readonly number[];
        activeSeasonId: number | null;
        role: SluggersRole | null;
        viewer: SluggersViewerSession | null;
        actorUserId: number | null;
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
    const [fullArchive, role] = await Promise.all([
      deps.readArchive(slug),
      deps.directory.getRole(slug, viewer?.did ?? null),
    ]);
    const sliced = sliceArchiveForSeason(fullArchive, requestedSeasonId);
    const leagueBasePath = `/${slug}`;
    const basePath =
      sliced.activeSeasonId !== null
        ? `${leagueBasePath}/s${sliced.activeSeasonId}`
        : leagueBasePath;
    const actorUserId = viewer
      ? (fullArchive.users.find((u) => u.did === viewer.did)?.id ?? null)
      : null;
    return {
      ok: true,
      slug,
      leagueBasePath,
      basePath,
      fullArchive,
      archive: sliced.view,
      allSeasons: sliced.allSeasons,
      activeSeasonId: sliced.activeSeasonId,
      role,
      viewer,
      actorUserId,
    };
  }

  async function resolveSeasonAccess(
    request: Request,
    rawSlug: string,
    rawSeason: string,
  ) {
    const seasonId = parseSeasonSegment(rawSeason);
    if (seasonId === null) {
      return {
        ok: false as const,
        response: new Response("Not found", { status: 404 }),
      };
    }
    const res = await resolveLeagueAccess(request, rawSlug, seasonId);
    if (!res.ok) return res;
    if (res.allSeasons.length > 0 && !res.allSeasons.includes(seasonId)) {
      return {
        ok: false as const,
        response: new Response("Season not found", { status: 404 }),
      };
    }
    return res;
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
    if (res.activeSeasonId !== null) {
      return redirect(`${res.leagueBasePath}/s${res.activeSeasonId}`);
    }
    return renderPage(
      <SluggersOverviewPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  };

  router.map(routes.leagueRoot, handleLeagueRoot);
  router.map(routes.leagueRootSlash, handleLeagueRoot);

  function redirectToLatestSeasonTab(tab: string) {
    return async ({
      request,
      params,
    }: {
      request: Request;
      params: { league: string };
    }) => {
      const res = await resolveLeagueAccess(request, params.league);
      if (!res.ok) return res.response;
      if (res.activeSeasonId !== null) {
        return redirect(`${res.leagueBasePath}/s${res.activeSeasonId}/${tab}`);
      }
      return redirect(res.leagueBasePath);
    };
  }

  router.map(routes.leagueTeamsRedirect, redirectToLatestSeasonTab("teams"));
  router.map(
    routes.leaguePlayersRedirect,
    redirectToLatestSeasonTab("players"),
  );
  router.map(
    routes.leagueMatchesRedirect,
    redirectToLatestSeasonTab("matches"),
  );
  router.map(routes.leagueDraftRedirect, redirectToLatestSeasonTab("draft"));
  router.map(routes.leagueTradesRedirect, redirectToLatestSeasonTab("trades"));
  router.map(routes.leagueEventsRedirect, redirectToLatestSeasonTab("events"));

  const handleSeasonRoot = async ({
    request,
    params,
  }: {
    request: Request;
    params: { league: string; season: string };
  }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersOverviewPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  };

  router.map(routes.seasonRoot, handleSeasonRoot);
  router.map(routes.seasonRootSlash, handleSeasonRoot);

  router.map(routes.seasonTeams, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersTeamsPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.seasonTeam, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    const url = new URL(request.url);
    const teamId = Number(params.id);
    const team = res.archive.teams.find((t) => t.id === teamId);
    const canEdit =
      Boolean(res.viewer) &&
      (res.role === "commissioner" ||
        (res.actorUserId !== null && team?.user_id === res.actorUserId));
    return renderPage(
      <SluggersTeamDetailPage
        archive={res.archive}
        teamId={teamId}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
        canEdit={canEdit}
        notice={url.searchParams.get("notice")}
        error={url.searchParams.get("error")}
      />,
    );
  });

  router.map(routes.seasonPlayers, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersPlayersPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.seasonPlayer, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersPlayerDetailPage
        archive={res.archive}
        playerId={Number(params.id)}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.seasonMatches, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersMatchesPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.seasonMatch, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersMatchDetailPage
        archive={res.archive}
        matchId={Number(params.id)}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  router.map(routes.seasonDraft, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    const season = res.archive.seasons[0];
    if (!season || season.state !== "drafting") {
      const seasonLabel =
        res.activeSeasonId !== null
          ? `Season ${res.activeSeasonId}`
          : "this season";
      const notice =
        season?.state === "pre-season"
          ? `Draft hasn't started yet for ${seasonLabel}.`
          : `Draft is complete for ${seasonLabel}.`;
      return Response.redirect(
        new URL(
          `${res.basePath}/players?notice=${encodeURIComponent(notice)}`,
          request.url,
        ).toString(),
        302,
      );
    }
    const url = new URL(request.url);
    const activeSeasonId = res.activeSeasonId;
    let myPreMoves: readonly number[] = [];
    if (res.viewer && activeSeasonId !== null && deps.invokeLeagueOp) {
      try {
        myPreMoves = (await deps.invokeLeagueOp(
          res.slug,
          "getMyPreMoves",
          { season_id: activeSeasonId },
          { did: res.viewer.did, handle: res.viewer.handle ?? undefined },
        )) as readonly number[];
      } catch {
        myPreMoves = [];
      }
    }
    return renderPage(
      <SluggersDraftPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
        actorUserId={res.actorUserId}
        isCommissioner={res.role === "commissioner"}
        myPreMoves={myPreMoves}
        notice={url.searchParams.get("notice")}
        error={url.searchParams.get("error")}
      />,
    );
  });

  router.map(routes.seasonTrades, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    const url = new URL(request.url);
    return renderPage(
      <SluggersTradesPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
        actorUserId={res.actorUserId}
        isCommissioner={res.role === "commissioner"}
        notice={url.searchParams.get("notice")}
        error={url.searchParams.get("error")}
      />,
    );
  });

  router.map(routes.seasonEvents, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    return renderPage(
      <SluggersEventsPage
        archive={res.archive}
        basePath={res.basePath}
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        showManage={res.role === "commissioner"}
      />,
    );
  });

  async function syncDirectoryAfterMutation(slug: string) {
    if (!deps.directory.syncLeagueSeasonSummary) return;
    const full = await deps.readArchive(slug);
    const latest = full.seasons.toSorted((a, b) => b.id - a.id)[0] ?? null;
    await deps.directory.syncLeagueSeasonSummary(slug, {
      latestSeasonNumber: latest?.id ?? null,
      latestSeasonState: latest?.state ?? null,
      latestSeasonStartedAt: latest?.started_at ?? null,
      latestSeasonEndedAt: latest?.ended_at ?? null,
      teamsCount: full.teams.length,
      matchesCount: full.matches.length,
    });
  }

  function parseManageTab(raw: string | null): SluggersManageTab {
    switch (raw) {
      case "season":
      case "teams":
      case "matches":
      case "characters":
      case "league":
        return raw;
      default:
        return "season";
    }
  }

  async function renderManageView(
    request: Request,
    leagueSlug: string,
    requestedSeasonId: number | null,
  ) {
    const res = await resolveLeagueAccess(
      request,
      leagueSlug,
      requestedSeasonId,
    );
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
        leagueBasePath={res.leagueBasePath}
        allSeasons={res.allSeasons}
        activeSeasonId={res.activeSeasonId}
        origin={url.origin}
        members={members}
        invites={invites}
        viewerRole={res.role}
        createdInviteCode={url.searchParams.get("created")}
        savedNotice={url.searchParams.get("saved") === "1"}
        activeTab={parseManageTab(url.searchParams.get("tab"))}
        notice={url.searchParams.get("notice")}
        error={url.searchParams.get("error")}
      />,
    );
  }

  router.map(routes.leagueManage, ({ request, params }) =>
    renderManageView(request, params.league, null),
  );

  router.map(routes.seasonManage, ({ request, params }) =>
    renderManageView(request, params.league, parseSeasonSegment(params.season)),
  );

  const handleManageAction = async ({
    request,
    params,
  }: {
    request: Request;
    params: { league: string; season?: string };
  }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const fd = await request.formData();
    const op = String(fd.get("op") ?? "");
    const num = (k: string) => {
      const v = String(fd.get(k) ?? "").trim();
      return v ? Number(v) : undefined;
    };
    const str = (k: string) => {
      const v = String(fd.get(k) ?? "").trim();
      return v || undefined;
    };
    const principal: OrbInvokePrincipal = {
      did: viewer.did,
      handle: viewer.handle ?? undefined,
    };
    let tab: SluggersManageTab = "season";
    let payload: Record<string, unknown> = {};
    switch (op) {
      case "createSeason":
        tab = "season";
        payload = {
          draft_timer_duration: num("draft_timer_duration") ?? 120,
          clone_from_season_id: num("clone_from_season_id"),
        };
        break;
      case "transitionSeasonState":
        tab = "season";
        payload = {
          season_id: num("season_id"),
          event: str("event"),
          confirm_reset_draft: fd.get("confirm_reset_draft") === "1",
        };
        break;
      case "setDraftOrder": {
        tab = "season";
        const uids = fd.getAll("draft_user_id").map((v) => Number(v));
        const order = uids
          .map((uid) => ({
            user_id: uid,
            drafting_turn: num(`draft_turn_${uid}`),
          }))
          .filter(
            (x): x is { user_id: number; drafting_turn: number } =>
              x.drafting_turn !== undefined && x.drafting_turn > 0,
          );
        payload = { season_id: num("season_id"), order };
        break;
      }
      case "upsertConference":
        tab = "season";
        payload = {
          id: num("id"),
          season_id: num("season_id"),
          name: str("name"),
          color: str("color") ?? null,
        };
        break;
      case "deleteConference":
        tab = "season";
        payload = { id: num("id") };
        break;
      case "upsertLeagueUser":
        tab = "teams";
        payload = {
          id: num("id"),
          name: str("name"),
          role: str("role") ?? "manager",
          did: str("did") ?? null,
        };
        break;
      case "upsertTeam":
        tab = "teams";
        payload = {
          id: num("id"),
          season_id: num("season_id"),
          name: str("name"),
          abbreviation: str("abbreviation"),
          user_id: num("user_id"),
          conference_id: num("conference_id") ?? null,
          color: str("color") ?? null,
        };
        break;
      case "deleteTeam":
        tab = "teams";
        payload = { id: num("id") };
        break;
      case "upsertPlayer":
        tab = "teams";
        payload = {
          id: num("id"),
          season_id: num("season_id"),
          name: str("name"),
          team_id: num("team_id") ?? null,
          stats_character: str("stats_character") ?? null,
        };
        break;
      case "upsertMatchDay":
        tab = "matches";
        payload = {
          id: num("id"),
          season_id: num("season_id"),
          name: str("name") ?? null,
          date: str("date") ?? null,
          order_in_season: num("order_in_season") ?? null,
        };
        break;
      case "upsertLocation":
        tab = "matches";
        payload = {
          id: num("id"),
          name: str("name"),
        };
        break;
      case "upsertMatch":
        tab = "matches";
        payload = {
          id: num("id"),
          season_id: num("season_id"),
          match_day_id: num("match_day_id") ?? null,
          location_id: num("location_id") ?? null,
          team_a_id: num("team_a_id"),
          team_b_id: num("team_b_id"),
          video_url: str("video_url") ?? null,
        };
        break;
      case "transitionMatchState":
        tab = "matches";
        payload = {
          match_id: num("match_id"),
          event: str("event"),
          team_a_score: num("team_a_score"),
          team_b_score: num("team_b_score"),
          confirm_discard_stats: fd.get("confirm_discard_stats") === "1",
        };
        break;
      case "recordMatchBoxScore": {
        tab = "matches";
        const matchId = num("match_id")!;
        const playerId = num("player_id")!;
        const full = await deps.readArchive(slug);
        const player = full.players.find((p) => p.id === playerId);
        const match = full.matches.find((m) => m.id === matchId);
        const teamId = player?.team_id ?? match?.team_a_id ?? 0;
        payload = {
          match_id: matchId,
          stats: [
            {
              player_id: playerId,
              team_id: teamId,
              plate_appearances: num("plate_appearances") ?? null,
              hits: num("hits") ?? null,
              home_runs: num("home_runs") ?? null,
              rbi: num("rbi") ?? null,
              innings_pitched_whole: num("innings_pitched_whole") ?? null,
              strikeouts: num("strikeouts") ?? null,
              earned_runs: num("earned_runs") ?? null,
              errors: num("errors") ?? null,
            },
          ],
        };
        break;
      }
      case "deleteMatch":
        tab = "matches";
        payload = { match_id: num("match_id") };
        break;
      case "setCharacterChemistry":
        tab = "characters";
        payload = {
          character1: str("character1"),
          character2: str("character2"),
          relationship: str("relationship"),
        };
        break;
      case "upsertCharacterStats":
        tab = "characters";
        payload = {
          character: str("character"),
          character_class: str("character_class"),
          captain: num("captain") ?? 0,
          throwing_arm: str("throwing_arm"),
          batting_stance: str("batting_stance"),
          ability: str("ability") ?? "",
          weight: num("weight") ?? 3,
          hitting_trajectory: str("hitting_trajectory"),
          slap_hit_contact_size: num("slap_hit_contact_size") ?? 50,
          charge_hit_contact_size: num("charge_hit_contact_size") ?? 50,
          slap_hit_power: num("slap_hit_power") ?? 50,
          charge_hit_power: num("charge_hit_power") ?? 50,
          bunting: num("bunting") ?? 50,
          speed: num("speed") ?? 50,
          throwing_speed: num("throwing_speed") ?? 50,
          fielding: num("fielding") ?? 50,
          curveball_speed: num("curveball_speed") ?? 80,
          fastball_speed: num("fastball_speed") ?? 100,
          curve: num("curve") ?? 50,
          stamina: num("stamina") ?? 50,
          pitching_css: num("pitching_css") ?? 5,
          batting_css: num("batting_css") ?? 5,
          fielding_css: num("fielding_css") ?? 5,
          speed_css: num("speed_css") ?? 5,
        };
        break;
      default:
        return redirect(
          `/${slug}/manage?tab=${tab}&error=${encodeURIComponent(`Unknown action: ${op}`)}`,
        );
    }
    try {
      await deps.invokeLeagueOp?.(slug, op, payload, principal);
      await syncDirectoryAfterMutation(slug);
      return redirect(
        `/${slug}/manage?tab=${tab}&notice=${encodeURIComponent(`Saved (${op}).`)}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Operation failed";
      return redirect(
        `/${slug}/manage?tab=${tab}&error=${encodeURIComponent(msg)}`,
      );
    }
  };

  router.map(routes.leagueManageAction, handleManageAction);
  router.map(routes.seasonManageAction, handleManageAction);

  router.map(routes.seasonTeamProfilePost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const teamId = Number(params.id);
    const fd = await request.formData();
    const back = `/${slug}/${params.season}/teams/${teamId}`;
    try {
      const capRaw = String(fd.get("captain_id") ?? "").trim();
      await deps.invokeLeagueOp?.(
        slug,
        "updateTeamProfile",
        {
          team_id: teamId,
          name: String(fd.get("name") ?? "").trim(),
          abbreviation: String(fd.get("abbreviation") ?? "").trim(),
          color: String(fd.get("color") ?? "").trim() || null,
          captain_id: capRaw ? Number(capRaw) : null,
          looking_for: String(fd.get("looking_for") ?? "").trim() || null,
          willing_to_trade:
            String(fd.get("willing_to_trade") ?? "").trim() || null,
        },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      return redirect(
        `${back}?notice=${encodeURIComponent("Team profile saved.")}`,
      );
    } catch (err) {
      return redirect(
        `${back}?error=${encodeURIComponent(err instanceof Error ? err.message : "Save failed")}`,
      );
    }
  });

  router.map(routes.seasonTeamLineupPost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const teamId = Number(params.id);
    const fd = await request.formData();
    const back = `/${slug}/${params.season}/teams/${teamId}`;
    const playerIds = fd.getAll("player_id").map((v) => Number(v));
    const entries = playerIds.map((pid) => {
      const bo = String(fd.get(`batting_order_${pid}`) ?? "").trim();
      const fp = String(fd.get(`fielding_position_${pid}`) ?? "").trim();
      return {
        player_id: pid,
        batting_order: bo ? Number(bo) : null,
        fielding_position: fp || null,
        is_starred: fd.get(`is_starred_${pid}`) === "1",
      };
    });
    try {
      await deps.invokeLeagueOp?.(
        slug,
        "setTeamLineup",
        { team_id: teamId, entries },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      return redirect(`${back}?notice=${encodeURIComponent("Lineup saved.")}`);
    } catch (err) {
      return redirect(
        `${back}?error=${encodeURIComponent(err instanceof Error ? err.message : "Lineup save failed")}`,
      );
    }
  });

  // In-process real-time SSE hub & multi-user live presence per league:season
  type UserDraftPresence = {
    userId: number;
    userName: string;
    color: string | null;
    hoverPlayerId: number | null;
    selectPlayerId: number | null;
    updatedAt: number;
  };
  const PRESENCE_TTL_MS = 20_000;
  const draftStreams = new Map<
    string,
    Set<(event: string, data: unknown) => void>
  >();
  const draftPresenceByRoom = new Map<string, Map<number, UserDraftPresence>>();

  function getActiveRoomPresence(roomKey: string): UserDraftPresence[] {
    const room = draftPresenceByRoom.get(roomKey);
    if (!room) return [];
    const cutoff = Date.now() - PRESENCE_TTL_MS;
    const active: UserDraftPresence[] = [];
    for (const [uid, entry] of room) {
      if (entry.updatedAt < cutoff) {
        room.delete(uid);
      } else if (
        entry.hoverPlayerId !== null ||
        entry.selectPlayerId !== null
      ) {
        active.push(entry);
      }
    }
    return active;
  }

  function broadcastDraftEvent(
    roomKey: string,
    event: string,
    data: unknown,
  ): void {
    const subs = draftStreams.get(roomKey);
    if (!subs) return;
    for (const send of subs) {
      try {
        send(event, data);
      } catch {
        subs.delete(send);
      }
    }
  }

  function wantsJson(request: Request): boolean {
    const accept = request.headers.get("accept") ?? "";
    const ct = request.headers.get("content-type") ?? "";
    return (
      accept.includes("application/json") || ct.includes("application/json")
    );
  }

  router.map(routes.seasonDraftState, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    const roomKey = `${res.slug}:${params.season}`;
    let myPreMoves: readonly number[] = [];
    if (res.viewer && res.activeSeasonId !== null && deps.invokeLeagueOp) {
      try {
        myPreMoves = (await deps.invokeLeagueOp(
          res.slug,
          "getMyPreMoves",
          { season_id: res.activeSeasonId },
          { did: res.viewer.did, handle: res.viewer.handle ?? undefined },
        )) as readonly number[];
      } catch {
        myPreMoves = [];
      }
    }
    const payload = buildDraftBootPayload({
      archive: res.archive,
      basePath: res.basePath,
      actorUserId: res.actorUserId,
      isCommissioner: res.role === "commissioner",
      presence: getActiveRoomPresence(roomKey),
      myPreMoves,
    });
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  });

  router.map(routes.seasonDraftStream, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    const roomKey = `${res.slug}:${params.season}`;
    const enc = new TextEncoder();
    let cleanup: (() => void) | null = null;
    const stream = new ReadableStream({
      start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(
            enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        };
        let set = draftStreams.get(roomKey);
        if (!set) {
          set = new Set();
          draftStreams.set(roomKey, set);
        }
        set.add(send);
        send("connected", { ok: true });
        const keepalive = setInterval(() => {
          try {
            controller.enqueue(enc.encode(": keepalive\n\n"));
          } catch {
            clearInterval(keepalive);
          }
        }, 20_000);
        cleanup = () => {
          clearInterval(keepalive);
          set?.delete(send);
        };
        request.signal?.addEventListener("abort", () => {
          cleanup?.();
          try {
            controller.close();
          } catch {}
        });
      },
      cancel() {
        cleanup?.();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  });

  router.map(routes.seasonDraftPresencePost, async ({ request, params }) => {
    const res = await resolveSeasonAccess(
      request,
      params.league,
      params.season,
    );
    if (!res.ok) return res.response;
    if (!res.viewer) return new Response("Auth required", { status: 401 });
    const roomKey = `${res.slug}:${params.season}`;
    const body = (await request.json().catch(() => ({}))) as {
      kind?: string;
      player_id?: number | null;
    };
    const season = res.archive.seasons[0];
    if (!season || season.state !== "drafting" || res.actorUserId === null) {
      return new Response(JSON.stringify({ ok: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    let room = draftPresenceByRoom.get(roomKey);
    if (!room) {
      room = new Map();
      draftPresenceByRoom.set(roomKey, room);
    }
    const prev = room.get(res.actorUserId);
    const userName =
      res.archive.users.find((u) => u.id === res.actorUserId)?.name ??
      res.viewer.handle ??
      "Manager";
    const userTeam = res.archive.teams.find(
      (t) => t.user_id === res.actorUserId,
    );
    const next: UserDraftPresence = {
      userId: res.actorUserId,
      userName,
      color: userTeam?.color ?? null,
      hoverPlayerId:
        body.kind === "hover"
          ? (body.player_id ?? null)
          : (prev?.hoverPlayerId ?? null),
      selectPlayerId:
        body.kind === "select"
          ? (body.player_id ?? null)
          : (prev?.selectPlayerId ?? null),
      updatedAt: Date.now(),
    };
    if (next.hoverPlayerId === null && next.selectPlayerId === null) {
      room.delete(res.actorUserId);
    } else {
      room.set(res.actorUserId, next);
    }
    const active = getActiveRoomPresence(roomKey);
    broadcastDraftEvent(roomKey, "presence", active);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  router.map(routes.seasonDraftTimerPost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const roomKey = `${slug}:${params.season}`;
    const body = (await request.json().catch(() => ({}))) as {
      season_id?: number;
      action?: string;
    };
    try {
      const updated = await deps.invokeLeagueOp?.(
        slug,
        "controlDraftTimer",
        { season_id: Number(body.season_id), action: body.action },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      broadcastDraftEvent(roomKey, "timer-update", { ok: true });
      return new Response(JSON.stringify(updated), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({
          error: err instanceof Error ? err.message : "Timer action failed",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
  });

  router.map(routes.seasonDraftStarPost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const roomKey = `${slug}:${params.season}`;
    const body = (await request.json().catch(() => ({}))) as {
      player_id?: number;
    };
    try {
      const updated = await deps.invokeLeagueOp?.(
        slug,
        "toggleDraftStar",
        { player_id: Number(body.player_id) },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      broadcastDraftEvent(roomKey, "draft-update", { ok: true });
      return new Response(JSON.stringify(updated), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({
          error: err instanceof Error ? err.message : "Star toggle failed",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
  });

  router.map(routes.seasonDraftPreMovesPost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const body = (await request.json().catch(() => ({}))) as {
      season_id?: number;
      player_ids?: number[];
    };
    try {
      const updated = await deps.invokeLeagueOp?.(
        slug,
        "setDraftPreMoves",
        {
          season_id: Number(body.season_id),
          player_ids: Array.isArray(body.player_ids)
            ? body.player_ids.map(Number)
            : [],
        },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      // Intentionally NO SSE broadcast — pre-moves are strictly private!
      return new Response(JSON.stringify(updated), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({
          error: err instanceof Error ? err.message : "Pre-move update failed",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
  });

  router.map(routes.seasonDraftPickPost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const roomKey = `${slug}:${params.season}`;
    const back = `/${slug}/${params.season}/draft`;
    const isJson = wantsJson(request);
    let seasonId: number;
    let playerId: number;
    if (isJson) {
      const body = (await request.json().catch(() => ({}))) as {
        season_id?: number;
        player_id?: number;
      };
      seasonId = Number(body.season_id);
      playerId = Number(body.player_id);
    } else {
      const fd = await request.formData();
      seasonId = Number(fd.get("season_id"));
      playerId = Number(fd.get("player_id"));
    }
    try {
      const result = await deps.invokeLeagueOp?.(
        slug,
        "makeDraftPick",
        { season_id: seasonId, player_id: playerId },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      draftPresenceByRoom.delete(roomKey);
      broadcastDraftEvent(roomKey, "draft-update", result);
      if (isJson) {
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return redirect(
        `${back}?notice=${encodeURIComponent("Draft pick recorded.")}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Draft pick failed";
      if (isJson) {
        return new Response(JSON.stringify({ error: msg }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return redirect(`${back}?error=${encodeURIComponent(msg)}`);
    }
  });

  router.map(routes.seasonDraftUndoPost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const roomKey = `${slug}:${params.season}`;
    const back = `/${slug}/${params.season}/draft`;
    const isJson = wantsJson(request);
    let seasonId: number;
    if (isJson) {
      const body = (await request.json().catch(() => ({}))) as {
        season_id?: number;
      };
      seasonId = Number(body.season_id);
    } else {
      const fd = await request.formData();
      seasonId = Number(fd.get("season_id"));
    }
    try {
      const result = await deps.invokeLeagueOp?.(
        slug,
        "undoLastDraftPick",
        { season_id: seasonId },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      draftPresenceByRoom.delete(roomKey);
      broadcastDraftEvent(roomKey, "draft-update", result);
      if (isJson) {
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return redirect(
        `${back}?notice=${encodeURIComponent("Last draft pick undone.")}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Undo failed";
      if (isJson) {
        return new Response(JSON.stringify({ error: msg }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return redirect(`${back}?error=${encodeURIComponent(msg)}`);
    }
  });

  router.map(routes.seasonTradeProposePost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const fd = await request.formData();
    const back = `/${slug}/${params.season}/trades`;
    const fromTeamId = Number(fd.get("from_team_id"));
    const toTeamRaw = String(fd.get("to_team_id") ?? "").trim();
    const toTeamId = toTeamRaw ? Number(toTeamRaw) : null;
    const sendPlayerId = Number(fd.get("send_player_id"));
    const receivePlayerId = Number(fd.get("receive_player_id"));
    try {
      await deps.invokeLeagueOp?.(
        slug,
        "proposeTrade",
        {
          season_id: Number(fd.get("season_id")),
          from_team_id: fromTeamId,
          to_team_id: toTeamId,
          note: String(fd.get("note") ?? "").trim() || null,
          players: [
            {
              player_id: sendPlayerId,
              from_team_id: fromTeamId,
              to_team_id: toTeamId,
            },
            {
              player_id: receivePlayerId,
              from_team_id: toTeamId,
              to_team_id: fromTeamId,
            },
          ],
        },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      return redirect(
        `${back}?notice=${encodeURIComponent("Trade submitted.")}`,
      );
    } catch (err) {
      return redirect(
        `${back}?error=${encodeURIComponent(err instanceof Error ? err.message : "Trade failed")}`,
      );
    }
  });

  router.map(routes.seasonTradeRespondPost, async ({ request, params }) => {
    const viewer = await deps.getViewer(request);
    if (!viewer)
      return new Response("Authentication required", { status: 401 });
    const slug = params.league.toLowerCase();
    const fd = await request.formData();
    const back = `/${slug}/${params.season}/trades`;
    try {
      await deps.invokeLeagueOp?.(
        slug,
        "respondTrade",
        {
          trade_id: Number(params.id),
          action: String(fd.get("action") ?? ""),
        },
        { did: viewer.did, handle: viewer.handle ?? undefined },
      );
      return redirect(`${back}?notice=${encodeURIComponent("Trade updated.")}`);
    } catch (err) {
      return redirect(
        `${back}?error=${encodeURIComponent(err instanceof Error ? err.message : "Trade action failed")}`,
      );
    }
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
