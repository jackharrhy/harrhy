import {
  BaseballField,
  ChemistryGraph,
  type BaseballPosition,
  type ChemistryNode,
  type FieldPlayer,
} from "@harrhy/ui/baseball";
import {
  Badge,
  Button,
  ButtonLink,
  Field,
  Heading,
  Inline,
  Input,
  Notice,
  Panel,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import {
  sluggersTheme,
  themeRoot,
  themeStyles,
  tokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import {
  SluggersAppAdminPanel,
  SluggersCommissionerConsole,
  SluggersTeamEditPanel,
  SluggersTradeActionPanel,
  type SluggersManageTab,
} from "./manage-panels.tsx";
import { buildDraftBootPayload } from "./draft-boot.ts";
import { SluggersDraftRoom } from "../../client/sluggers/draft-room.tsx";
import { FlashToaster } from "../../client/ui-islands.tsx";
import type {
  InvitePreview,
  LeagueWithRole,
  SluggersInviteRow,
  SluggersLeagueRow,
  SluggersMembershipRow,
  SluggersRole,
} from "../../orbs/sluggers/directory-store.ts";
import type { SluggersLeagueArchive } from "../../orbs/sluggers/store.ts";
import {
  DEFAULT_LEAGUE_EMOJI,
  SLUGGERS_THEMES,
  formatSeasonStatus,
  resolveSluggersTheme,
} from "../../shared/sluggers-themes.ts";

const VALID_POSITIONS = new Set<BaseballPosition>([
  "P",
  "C",
  "1B",
  "2B",
  "3B",
  "SS",
  "LF",
  "CF",
  "RF",
]);

function isBaseballPosition(v: string | null): v is BaseballPosition {
  return v !== null && VALID_POSITIONS.has(v as BaseballPosition);
}

const CAPTAIN_TO_TEAM_LOGO: Readonly<Record<string, string>> = {
  Mario: "fireballs",
  Luigi: "knights",
  Peach: "monarchs",
  Daisy: "flowers",
  Yoshi: "eggs",
  Birdo: "bows",
  Wario: "muscles",
  Waluigi: "spitballs",
  Bowser: "monsters",
  "Bowser Jr.": "rookies",
  "Donkey Kong": "wilds",
  "Diddy Kong": "monkeys",
};

function teamLogoUrl(
  archive: SluggersLeagueArchive,
  teamId: number,
  size: "small" | "large" = "small",
): string | null {
  const team = archive.teams.find((t) => t.id === teamId);
  if (!team || team.captain_id === null) return null;
  const captain = archive.players.find((p) => p.id === team.captain_id);
  const slug = captain?.stats_character
    ? CAPTAIN_TO_TEAM_LOGO[captain.stats_character]
    : undefined;
  return slug ? `/images/teams/logos/${size}/${slug}.png` : null;
}

/**
 * Converts a stored historical `image_url` (e.g. `/images/players/sideview/right/mario.png`
 * or `/images/miis/flappy pal.png`) into a properly encoded headshot URL for circular
 * BaseballField medallions and roster avatars.
 */
function playerHeadshotUrl(imageUrl: string | null): string | null {
  if (!imageUrl) return null;
  let mapped = imageUrl;
  if (mapped.startsWith("/images/players/sideview/right/")) {
    mapped = mapped.replace(
      "/images/players/sideview/right/",
      "/images/players/headshots/",
    );
  }
  return mapped
    .split("/")
    .map((seg, i) => (i === 0 ? seg : encodeURIComponent(seg)))
    .join("/");
}

const sluggersThemeMixin = themeStyles(sluggersTheme);

// Original Mario Super Sluggers staggered polka-dot stadium backdrop
const docStyles = css({
  minHeight: "100dvh",
  backgroundColor: "var(--sluggers-bg, #1d56bf)",
  backgroundImage:
    "linear-gradient(var(--sluggers-bg, #1d56bf), transparent), radial-gradient(circle, rgb(255 255 255 / 0.045) 40%, transparent 21%), radial-gradient(circle, rgb(255 255 255 / 0.045) 40%, transparent 21%)",
  backgroundSize: "100% 70dvh, 112px 112px, 112px 112px",
  backgroundPosition: "0 0, 0 0, 56px 56px",
  backgroundRepeat: "no-repeat, repeat, repeat",
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  lineHeight: 1.5,
  "& *": { boxSizing: "border-box" },
  "& body": { margin: 0, minHeight: "100dvh" },
  "& a": { color: "inherit", textUnderlineOffset: "0.2em" },
});

const topbarShellStyles = css({
  borderBottom: `1px solid ${tokens.border}`,
  background: "var(--sluggers-header-bg, rgba(14, 38, 88, 0.42))",
  backdropFilter: "blur(6px)",
});

const topbarInnerStyles = css({
  maxWidth: "1280px",
  margin: "0 auto",
  padding: `${space(1.25)} ${space(2.5)}`,
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: `${space(1)} ${space(4)}`,
});

const brandLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(1),
  fontFamily: '"SluggersHappiness", var(--hui-font-display)',
  fontSize: "1.3rem",
  fontWeight: 800,
  letterSpacing: "0.01em",
  color: tokens.ink,
  textDecoration: "none",
  whiteSpace: "nowrap",
  "&:hover": { color: tokens.accent },
});

const topNavStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: `${space(0.5)} ${space(2.5)}`,
  "& a": {
    display: "inline-flex",
    alignItems: "center",
    minHeight: "2.5rem",
    fontFamily: tokens.font.display,
    fontSize: "0.95rem",
    fontWeight: 700,
    color: tokens.muted,
    textDecoration: "none",
    borderBottom: "2.5px solid transparent",
    paddingBlock: "0.2rem",
    transition: "color 120ms ease, border-color 120ms ease",
  },
  "& a:hover": {
    color: tokens.ink,
  },
  '& a[aria-current="page"]': {
    color: tokens.accent,
    borderBottomColor: tokens.accent,
  },
});

const mainContainerStyles = css({
  maxWidth: "1280px",
  margin: "0 auto",
  padding: `${space(2.5)} ${space(2.5)} ${space(5)}`,
  display: "flex",
  flexDirection: "column",
  gap: space(2.5),
});

const headerRowStyles = css({
  display: "flex",
  alignItems: "flex-end",
  justifyContent: "space-between",
  gap: space(1.5),
  flexWrap: "wrap",
});

const linkStyles = css({
  color: tokens.accent,
  textDecoration: "none",
  fontWeight: 700,
  "&:hover": { textDecoration: "underline" },
});

const teamBannerLogoStyles = css({
  height: "3.25rem",
  width: "auto",
  maxWidth: "11rem",
  objectFit: "contain",
  display: "block",
  filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.28))",
});

const teamEmblemSmallStyles = css({
  height: "1.6rem",
  width: "1.6rem",
  objectFit: "contain",
  verticalAlign: "middle",
  flexShrink: 0,
  filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.25))",
});

const teamSplitStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(22rem, 1fr) minmax(0, 1.25fr)",
  gap: space(2),
  alignItems: "start",
  "@media (max-width: 62rem)": {
    gridTemplateColumns: "1fr",
  },
});

const twoColFieldsStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: space(2),
  "@media (max-width: 58rem)": {
    gridTemplateColumns: "1fr",
  },
});

const avatarSmallStyles = css({
  width: "28px",
  height: "28px",
  borderRadius: "50%",
  objectFit: "cover",
  verticalAlign: "middle",
  marginRight: "0.45rem",
  background: "rgba(255,255,255,0.14)",
  border: "1.5px solid rgba(255,255,255,0.65)",
});

const avatarChipStyles = css({
  width: "34px",
  height: "34px",
  borderRadius: "50%",
  objectFit: "cover",
  background: "rgba(255,255,255,0.16)",
  border: "2px solid rgba(255,255,255,0.85)",
  boxShadow: "0 2px 0 rgba(0,0,0,0.2)",
  flexShrink: 0,
});

const avatarLargeStyles = css({
  width: "68px",
  height: "68px",
  borderRadius: "50%",
  objectFit: "cover",
  background: "rgba(255,255,255,0.16)",
  border: "3px solid rgba(255,255,255,0.9)",
  boxShadow: "0 3px 0 rgba(0,0,0,0.24)",
  flexShrink: 0,
});

const matchCardListStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(26rem, 1fr))",
  gap: space(1.25),
  "@media (max-width: 34rem)": {
    gridTemplateColumns: "1fr",
  },
});

const matchCardStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr auto 1fr",
  alignItems: "center",
  gap: space(1.25),
  padding: `${space(1.25)} ${space(1.5)}`,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  textDecoration: "none",
  color: tokens.ink,
  transition: "transform 120ms ease, border-color 120ms ease",
  "&:hover": {
    transform: "translateY(-1px)",
    borderColor: tokens.accent,
  },
});

const matchTeamSideStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  textAlign: "center",
  gap: "0.25rem",
  minWidth: 0,
});

const matchScoreBoxStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "0.2rem",
  padding: `${space(0.5)} ${space(1)}`,
  background: tokens.elevated,
  borderRadius: tokens.control.radius,
  border: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.display,
  whiteSpace: "nowrap",
});

const tradeListStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  maxWidth: "56rem",
  margin: "0 auto",
  width: "100%",
});

const tradeCardBaseStyles = css({
  position: "relative",
  borderRadius: tokens.panel.radius,
  padding: `${space(1.5)} ${space(2)}`,
  border: "2px solid rgba(255,255,255,0.28)",
  boxShadow: "0 4px 0 rgba(0,0,0,0.18)",
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
});

const tradeCardStatusStyles: Record<string, string> = {
  accepted:
    "background:rgba(34, 197, 94, 0.24);border-color:rgba(134, 239, 172, 0.5)",
  denied:
    "background:rgba(239, 68, 68, 0.22);border-color:rgba(252, 165, 165, 0.45)",
  cancelled:
    "background:rgba(249, 115, 22, 0.22);border-color:rgba(253, 186, 116, 0.45)",
  pending:
    "background:rgba(250, 204, 21, 0.26);border-color:rgba(253, 224, 71, 0.55)",
};

const tradeStampStyles = css({
  position: "absolute",
  top: "0.7rem",
  right: "1rem",
  transform: "rotate(2.5deg)",
  fontFamily: tokens.font.display,
  fontSize: "0.75rem",
  fontWeight: 800,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  padding: "0.12rem 0.55rem",
  borderRadius: "999px",
  background: tokens.elevated,
  border: `1px solid ${tokens.border}`,
});

const tradeSidesGridStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr auto 1fr",
  alignItems: "center",
  gap: space(1.5),
  "@media (max-width: 44rem)": {
    gridTemplateColumns: "1fr",
  },
});

const tradeSideBoxStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.75),
  padding: space(1.25),
  background: tokens.elevated,
  borderRadius: tokens.control.radius,
  border: `1px solid ${tokens.border}`,
});

const playerChipStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.45rem",
  padding: "0.25rem 0.65rem 0.25rem 0.25rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "999px",
  textDecoration: "none",
  color: tokens.ink,
  fontWeight: 700,
  fontSize: "0.82rem",
  "&:hover": {
    borderColor: tokens.accent,
    color: tokens.accent,
  },
});

function formatStat(val: number | null): string {
  return val === null ? "-" : String(val);
}

function formatDate(raw: string | null): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toISOString().slice(0, 10);
}

const NAV_ITEMS = [
  { id: "overview", label: "Home", path: "/" },
  { id: "teams", label: "Teams", path: "/teams" },
  { id: "players", label: "Players", path: "/players" },
  { id: "matches", label: "Matches", path: "/matches" },
  { id: "draft", label: "Draft", path: "/draft" },
  { id: "trades", label: "Trades", path: "/trades" },
  { id: "events", label: "Events", path: "/events" },
] as const;

export interface SluggersViewerSession {
  readonly did: string;
  readonly handle?: string | null;
  readonly isOperator?: boolean;
}

const simpleColumnStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(2),
  width: "100%",
});

const leagueListStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(17rem, 21rem))",
  gap: space(1.5),
});

const leagueCardLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  padding: `${space(1.25)} ${space(1.5)}`,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  textDecoration: "none",
  color: "inherit",
  transition: "transform 120ms ease, border-color 120ms ease",
  "&:hover": {
    transform: "translateY(-2px)",
    borderColor: tokens.accent,
  },
});

const leagueEmojiTileStyles = css({
  width: "2.35rem",
  height: "2.35rem",
  borderRadius: "0.6rem",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "1.25rem",
  flexShrink: 0,
  border: "1.5px solid rgba(255, 255, 255, 0.22)",
  boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.18)",
});

const themePickerGridStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.75),
  marginTop: space(0.5),
});

const themeOptionStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.45rem",
  padding: "0.4rem 0.7rem",
  borderRadius: tokens.control.radius,
  border: `1px solid ${tokens.border}`,
  background: tokens.elevated,
  cursor: "pointer",
  fontSize: "0.85rem",
  fontWeight: 600,
  "& input": {
    accentColor: tokens.accent,
    margin: 0,
  },
});

const formRowStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))",
  gap: space(1.25),
  alignItems: "end",
  "& select": {
    minHeight: tokens.control.height,
    padding: "0 0.65rem",
    fontFamily: tokens.font.ui,
    fontSize: tokens.control.textSize,
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.control.border}`,
    borderRadius: tokens.control.radius,
  },
});

export function SluggersGlobalShell(
  handle: Handle<{
    title: string;
    activeNav?: "leagues" | "manage";
    viewer?: SluggersViewerSession | null;
    loginHref?: string;
    children?: RemixNode;
  }>,
) {
  return () => {
    const {
      title,
      activeNav = "leagues",
      viewer,
      loginHref = "/login",
      children,
    } = handle.props;
    return (
      <html
        lang="en"
        data-rmx-document
        mix={[sluggersThemeMixin, themeRoot, docStyles]}
      >
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title} - Sluggers</title>
          <link rel="stylesheet" href="/fonts.css" />
          <style>{`@keyframes sluggersFadeIn{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}::view-transition-group(*){animation-duration:220ms;animation-timing-function:cubic-bezier(0.22,1,0.36,1)}@media(prefers-reduced-motion:reduce){::view-transition-group(*){animation-duration:0ms}}`}</style>
          <script type="module" src="/assets/sluggers-client.js" />
        </head>
        <body>
          <header data-topbar-shell mix={topbarShellStyles}>
            <div data-topbar mix={topbarInnerStyles}>
              <a href="/" data-brand mix={brandLinkStyles}>
                <span>⚾</span>
                <span>Sluggers</span>
              </a>
              <nav aria-label="Primary navigation" mix={topNavStyles}>
                <a
                  href="/"
                  aria-current={activeNav === "leagues" ? "page" : undefined}
                >
                  Leagues
                </a>
                {viewer?.isOperator ? (
                  <a
                    href="/manage"
                    aria-current={activeNav === "manage" ? "page" : undefined}
                  >
                    Manage
                  </a>
                ) : null}
                {viewer ? (
                  <span style="font-size:0.85rem;color:var(--hui-muted)">
                    @{viewer.handle ?? viewer.did.slice(0, 16)}
                  </span>
                ) : (
                  <a href={loginHref}>Sign in</a>
                )}
              </nav>
            </div>
          </header>
          <main mix={mainContainerStyles}>{children}</main>
          <FlashToaster position="top" />
        </body>
      </html>
    );
  };
}

export function SluggersLandingPage(
  handle: Handle<{
    publicLeagues: readonly SluggersLeagueRow[];
    myLeagues: readonly LeagueWithRole[];
    viewer?: SluggersViewerSession | null;
    loginHref?: string;
    notice?: string | null;
  }>,
) {
  return () => {
    const { publicLeagues, myLeagues, viewer, loginHref, notice } =
      handle.props;

    // Single deduplicated list of visible leagues (no duplicate "Your Leagues" vs "Public Leagues").
    const bySlug = new Map<
      string,
      { league: SluggersLeagueRow; role: SluggersRole | null }
    >();
    for (const item of myLeagues) {
      bySlug.set(item.league.slug, { league: item.league, role: item.role });
    }
    for (const league of publicLeagues) {
      if (!bySlug.has(league.slug)) {
        bySlug.set(league.slug, { league, role: null });
      }
    }
    const leagues = [...bySlug.values()];

    return (
      <SluggersGlobalShell
        title="Leagues"
        viewer={viewer}
        loginHref={loginHref}
      >
        <div mix={simpleColumnStyles}>
          {notice ? <Notice tone="success">{notice}</Notice> : null}

          <div mix={headerRowStyles}>
            <Stack>
              <Heading level={1}>Sluggers</Heading>
              <Text tone="muted">
                Mario Super Sluggers leagues, lineups, box scores, and trades.
              </Text>
            </Stack>
            {!viewer ? (
              <ButtonLink href={loginHref ?? "/login"} variant="secondary">
                Sign in
              </ButtonLink>
            ) : null}
          </div>

          {leagues.length === 0 ? (
            <Notice tone="neutral">No leagues yet.</Notice>
          ) : (
            <div mix={leagueListStyles}>
              {leagues.map(({ league }) => {
                const preset = resolveSluggersTheme(league.theme);
                const emoji = league.emoji || DEFAULT_LEAGUE_EMOJI;
                const status = formatSeasonStatus({
                  seasonNumber: league.latest_season_number,
                  state: league.latest_season_state,
                  startedAt: league.latest_season_started_at,
                  endedAt: league.latest_season_ended_at,
                });
                return (
                  <a
                    key={league.slug}
                    href={`/${league.slug}`}
                    mix={leagueCardLinkStyles}
                    title={status.tooltip ?? undefined}
                  >
                    <div style="display:flex;align-items:center;gap:0.75rem">
                      <span
                        mix={leagueEmojiTileStyles}
                        style={`background:${preset.bg}`}
                      >
                        {emoji}
                      </span>
                      <div style="min-width:0;flex:1">
                        <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
                          <span style="font-family:var(--hui-font-display);font-size:1.1rem;font-weight:800;line-height:1.2">
                            {league.name}
                          </span>
                          {league.visibility !== "public" ? (
                            <Badge>{league.visibility}</Badge>
                          ) : null}
                        </div>
                        <div style="font-size:0.8rem;color:var(--hui-muted);margin-top:0.15rem">
                          {status.detail}
                        </div>
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-top:0.15rem">
                      <Badge
                        style={
                          status.inSeason
                            ? "border-color:rgba(110, 231, 183, 0.55);color:#bbf7d0"
                            : undefined
                        }
                      >
                        {status.badge}
                      </Badge>
                      <span style="font-size:0.8rem;color:var(--hui-muted)">
                        Open →
                      </span>
                    </div>
                  </a>
                );
              })}
            </div>
          )}
        </div>
      </SluggersGlobalShell>
    );
  };
}

export function SluggersOperatorManagePage(
  handle: Handle<{
    leagues: readonly SluggersLeagueRow[];
    viewer: SluggersViewerSession;
    createdSlug?: string | null;
    appAdmins?: readonly string[];
  }>,
) {
  return () => {
    const { leagues, viewer, createdSlug, appAdmins = [] } = handle.props;
    return (
      <SluggersGlobalShell
        title="Manage Sluggers"
        activeNav="manage"
        viewer={viewer}
      >
        <div mix={headerRowStyles}>
          <Stack>
            <Heading level={1}>Manage Sluggers</Heading>
            <Text tone="muted">
              Operator console ({leagues.length} league
              {leagues.length === 1 ? "" : "s"})
            </Text>
          </Stack>
          <a href="/" mix={linkStyles}>
            ← Back to leagues
          </a>
        </div>

        {createdSlug ? (
          <Notice tone="success">
            Created league{" "}
            <a href={`/${createdSlug}/manage`} mix={linkStyles}>
              /{createdSlug}
            </a>
            .
          </Notice>
        ) : null}

        <Panel>
          <Stack>
            <Heading level={2}>Create League</Heading>
            <form method="post" action="/manage/leagues">
              <div mix={formRowStyles}>
                <Field id="op-slug" label="Slug">
                  <Input
                    id="op-slug"
                    name="slug"
                    placeholder="season-2"
                    required
                  />
                </Field>
                <Field id="op-name" label="Name">
                  <Input
                    id="op-name"
                    name="name"
                    placeholder="Season 2"
                    required
                  />
                </Field>
                <Field id="op-desc" label="Description">
                  <Input
                    id="op-desc"
                    name="description"
                    placeholder="Optional subtitle"
                  />
                </Field>
                <Field id="op-vis" label="Visibility">
                  <select id="op-vis" name="visibility">
                    <option value="private">Private (invite-only)</option>
                    <option value="unlisted">Unlisted (link only)</option>
                    <option value="public">Public (listed on /)</option>
                  </select>
                </Field>
                <Button type="submit" variant="primary">
                  Create league
                </Button>
              </div>
            </form>
          </Stack>
        </Panel>

        <Panel>
          <Stack>
            <Heading level={2}>All Leagues ({leagues.length})</Heading>
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>League</TableHead>
                    <TableHead>Slug</TableHead>
                    <TableHead>Visibility</TableHead>
                    <TableHead>Teams</TableHead>
                    <TableHead>Matches</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {leagues.map((l) => (
                    <TableRow key={l.slug}>
                      <TableCell>
                        <a href={`/${l.slug}`} mix={linkStyles}>
                          {l.name}
                        </a>
                      </TableCell>
                      <TableCell>/{l.slug}</TableCell>
                      <TableCell>
                        <Badge>{l.visibility}</Badge>
                      </TableCell>
                      <TableCell>{l.teams_count}</TableCell>
                      <TableCell>{l.matches_count}</TableCell>
                      <TableCell>
                        <Inline>
                          <a href={`/${l.slug}`} mix={linkStyles}>
                            Open
                          </a>
                          <a href={`/${l.slug}/manage`} mix={linkStyles}>
                            Settings &amp; Invites
                          </a>
                        </Inline>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Stack>
        </Panel>
        <SluggersAppAdminPanel
          appAdmins={appAdmins}
          isOperator={Boolean(viewer.isOperator)}
        />
      </SluggersGlobalShell>
    );
  };
}

export function SluggersInvitePage(
  handle: Handle<{
    invite: InvitePreview | null;
    viewer?: SluggersViewerSession | null;
    loginHref: string;
    error?: string | null;
  }>,
) {
  return () => {
    const { invite, viewer, loginHref, error } = handle.props;
    return (
      <SluggersGlobalShell
        title="League Invite"
        viewer={viewer}
        loginHref={loginHref}
      >
        <div style="max-width:36rem;margin:2rem auto;width:100%">
          <Panel>
            <Stack>
              <Heading level={1}>League Invite</Heading>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {!invite ? (
                <Notice tone="danger">
                  This invite link is invalid or no longer exists.
                </Notice>
              ) : invite.expired ? (
                <Notice tone="danger">
                  This invite to {invite.leagueName} has expired. Ask your
                  league commissioner for a fresh link.
                </Notice>
              ) : invite.claimed ? (
                <Notice tone="neutral">
                  This invite to {invite.leagueName} has already been claimed.
                </Notice>
              ) : (
                <>
                  <Text>
                    You&apos;ve been invited to join{" "}
                    <strong>{invite.leagueName}</strong> as{" "}
                    <Badge>{invite.role}</Badge>.
                  </Text>
                  <Text tone="muted">
                    Access is scoped strictly to {invite.leagueName}. If you
                    already have a Harrhy account (e.g. from 4orm), signing in
                    links this league to your existing account.
                  </Text>
                  {viewer ? (
                    <form method="post" action={`/invite/${invite.code}`}>
                      <Inline>
                        <Button type="submit" variant="primary">
                          Accept Invite as @
                          {viewer.handle ?? viewer.did.slice(0, 14)}
                        </Button>
                        <a href="/" mix={linkStyles}>
                          Cancel
                        </a>
                      </Inline>
                    </form>
                  ) : (
                    <Inline>
                      <ButtonLink href={loginHref} variant="primary">
                        Sign in / Create account to join
                      </ButtonLink>
                    </Inline>
                  )}
                </>
              )}
            </Stack>
          </Panel>
        </div>
      </SluggersGlobalShell>
    );
  };
}

export function SluggersManagePage(
  handle: Handle<
    {
      league: SluggersLeagueRow;
      archive: SluggersLeagueArchive;
      basePath: string;
      origin: string;
      members: readonly SluggersMembershipRow[];
      invites: readonly SluggersInviteRow[];
      viewerRole: SluggersRole | null;
      createdInviteCode?: string | null;
      savedNotice?: boolean;
      activeTab?: SluggersManageTab;
      notice?: string | null;
      error?: string | null;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      league,
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      origin,
      members,
      invites,
      viewerRole,
      createdInviteCode,
      savedNotice,
      activeTab = "season",
      notice,
      error,
    } = handle.props;
    const manageRoot = leagueBasePath ?? basePath;
    return (
      <SluggersPageShell
        title="Manage"
        activeNavId="manage"
        basePath={basePath}
        leagueBasePath={manageRoot}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        archive={archive}
        showManage
      >
        <div mix={headerRowStyles}>
          <Stack>
            <Heading level={1}>{league.name} Manage</Heading>
            <Text tone="muted">
              /{league.slug} ({viewerRole ?? "none"})
            </Text>
          </Stack>
          <a href={basePath} mix={linkStyles}>
            ← Back to league
          </a>
        </div>

        <SluggersCommissionerConsole
          archive={archive}
          basePath={basePath}
          leagueBasePath={manageRoot}
          activeTab={activeTab}
          notice={notice ?? (savedNotice ? "League settings saved." : null)}
          error={error}
          leagueSettingsSlot={
            <Stack>
              {createdInviteCode ? (
                <Notice tone="success">
                  Invite link:{" "}
                  <strong>
                    {origin}/invite/{createdInviteCode}
                  </strong>
                </Notice>
              ) : null}

              <Panel>
                <Stack>
                  <Heading level={2}>League Details</Heading>
                  <form method="post" action={`${manageRoot}/manage/settings`}>
                    <Stack>
                      <div mix={formRowStyles}>
                        <Field id="settings-name" label="League name">
                          <Input
                            id="settings-name"
                            name="name"
                            defaultValue={league.name}
                            required
                          />
                        </Field>
                        <Field id="settings-emoji" label="Icon emoji">
                          <Input
                            id="settings-emoji"
                            name="emoji"
                            defaultValue={league.emoji || DEFAULT_LEAGUE_EMOJI}
                            maxLength={8}
                          />
                        </Field>
                        <Field id="settings-desc" label="Description">
                          <Input
                            id="settings-desc"
                            name="description"
                            defaultValue={league.description}
                            placeholder="Short league note..."
                          />
                        </Field>
                        <Field id="settings-vis" label="Visibility">
                          <select id="settings-vis" name="visibility">
                            <option
                              value="public"
                              selected={league.visibility === "public"}
                            >
                              Public
                            </option>
                            <option
                              value="unlisted"
                              selected={league.visibility === "unlisted"}
                            >
                              Unlisted
                            </option>
                            <option
                              value="private"
                              selected={league.visibility === "private"}
                            >
                              Private
                            </option>
                          </select>
                        </Field>
                      </div>
                      <div>
                        <Text tone="muted">Theme color</Text>
                        <div mix={themePickerGridStyles}>
                          {SLUGGERS_THEMES.map((preset) => (
                            <label key={preset.id} mix={themeOptionStyles}>
                              <input
                                type="radio"
                                name="theme"
                                value={preset.id}
                                checked={(league.theme || "sky") === preset.id}
                              />
                              <span
                                style={`width:0.85rem;height:0.85rem;border-radius:999px;background:${preset.swatch};display:inline-block;border:1px solid rgba(255,255,255,0.45)`}
                              />
                              <span>{preset.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <div>
                        <Button type="submit" variant="primary">
                          Save settings
                        </Button>
                      </div>
                    </Stack>
                  </form>
                </Stack>
              </Panel>

              <Panel>
                <Stack>
                  <Heading level={2}>Create League Invite</Heading>
                  <form method="post" action={`${manageRoot}/manage/invites`}>
                    <div mix={formRowStyles}>
                      <Field id="invite-role" label="Role">
                        <select id="invite-role" name="role">
                          <option value="manager">
                            Manager (edit team lineup)
                          </option>
                          <option value="viewer">
                            Viewer (read-only access)
                          </option>
                          <option value="commissioner">
                            Commissioner (full league control &amp; invites)
                          </option>
                        </select>
                      </Field>
                      <Button type="submit" variant="primary">
                        Generate invite link
                      </Button>
                    </div>
                  </form>
                </Stack>
              </Panel>

              <Panel>
                <Stack>
                  <Heading level={2}>Invites ({invites.length})</Heading>
                  {invites.length === 0 ? (
                    <Text tone="muted">No invites created yet.</Text>
                  ) : (
                    <TableContainer>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Invite Link</TableHead>
                            <TableHead>Role</TableHead>
                            <TableHead>Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {invites.map((inv) => (
                            <TableRow key={inv.code}>
                              <TableCell>
                                <a
                                  href={`/invite/${inv.code}`}
                                  mix={linkStyles}
                                >
                                  /invite/{inv.code}
                                </a>
                              </TableCell>
                              <TableCell>
                                <Badge>{inv.role}</Badge>
                              </TableCell>
                              <TableCell>
                                {inv.claimed_by_did ? "Claimed" : "Active"}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </Stack>
              </Panel>

              <Panel>
                <Stack>
                  <Heading level={2}>Members ({members.length})</Heading>
                  <TableContainer>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Account</TableHead>
                          <TableHead>Role</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {members.map((m) => (
                          <TableRow key={`${m.did}-${m.league_slug}`}>
                            <TableCell>
                              {m.handle ? `@${m.handle}` : m.did}
                            </TableCell>
                            <TableCell>
                              <Badge>{m.role}</Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Stack>
              </Panel>
            </Stack>
          }
        />
      </SluggersPageShell>
    );
  };
}

interface LeagueSeasonProps {
  readonly leagueBasePath?: string;
  readonly allSeasons?: readonly number[];
  readonly activeSeasonId?: number | null;
  readonly showManage?: boolean;
}

const seasonDropdownStyles = css({
  position: "relative",
  "& summary": {
    listStyle: "none",
    display: "inline-flex",
    alignItems: "center",
    gap: "0.35rem",
    padding: "0.26rem 0.7rem",
    borderRadius: tokens.control.radius,
    fontSize: "0.82rem",
    fontWeight: 700,
    cursor: "pointer",
    userSelect: "none",
    border: `1px solid ${tokens.border}`,
    background: "rgba(0, 0, 0, 0.22)",
    color: tokens.ink,
    transition: "border-color 120ms ease, background 120ms ease",
  },
  "& summary::-webkit-details-marker": {
    display: "none",
  },
  "& summary:hover, &[open] summary": {
    borderColor: tokens.accent,
    background: "rgba(0, 0, 0, 0.34)",
  },
  "& [data-season-menu]": {
    position: "absolute",
    top: "calc(100% + 0.35rem)",
    left: 0,
    minWidth: "9.5rem",
    padding: "0.3rem",
    borderRadius: tokens.control.radius,
    border: `1.5px solid ${tokens.border}`,
    background: tokens.surface,
    boxShadow: "0 10px 24px rgba(0, 0, 0, 0.38)",
    display: "flex",
    flexDirection: "column",
    gap: "0.15rem",
    zIndex: 50,
  },
  "& [data-season-menu] a": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "0.4rem 0.65rem",
    borderRadius: "0.4rem",
    fontSize: "0.84rem",
    fontWeight: 600,
    textDecoration: "none",
    color: tokens.ink,
  },
  "& [data-season-menu] a:hover": {
    background: "rgba(255, 255, 255, 0.12)",
  },
  '& [data-season-menu] a[aria-current="page"]': {
    background: "rgba(255, 255, 255, 0.18)",
    color: tokens.accent,
  },
});

function SluggersPageShell(
  handle: Handle<
    {
      title: string;
      activeNavId: string;
      basePath: string;
      archive: SluggersLeagueArchive;
      children?: RemixNode;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      title,
      activeNavId,
      basePath,
      leagueBasePath,
      archive,
      allSeasons,
      activeSeasonId,
      showManage,
      children,
    } = handle.props;
    const leagueName = archive.meta?.name ?? "Lil' Slug Crew";
    const leagueEmoji = archive.meta?.emoji || DEFAULT_LEAGUE_EMOJI;
    const themePreset = resolveSluggersTheme(archive.meta?.theme);
    const isDrafting = archive.seasons[0]?.state === "drafting";
    const visibleNavItems = NAV_ITEMS.filter(
      (item) => item.id !== "draft" || isDrafting,
    );
    const activeNavItem = NAV_ITEMS.find((i) => i.id === activeNavId);
    const currentTabPath =
      activeNavItem && activeNavItem.path !== "/" ? activeNavItem.path : "";
    const manageRoot = leagueBasePath ?? basePath;

    return (
      <html
        lang="en"
        data-rmx-document
        mix={[sluggersThemeMixin, themeRoot, docStyles]}
        style={`--sluggers-bg:${themePreset.bg};--sluggers-header-bg:${themePreset.headerBg};--hui-surface:${themePreset.surface};--hui-elevated:${themePreset.surfaceRaised};--hui-table-surface:${themePreset.surfaceRaised};--hui-table-header:${themePreset.surfaceRaised};--hui-accent:${themePreset.accent}`}
      >
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>
            {title} - {leagueName}
          </title>
          <link rel="stylesheet" href="/fonts.css" />
          <style>{`@keyframes sluggersFadeIn{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}::view-transition-group(*){animation-duration:220ms;animation-timing-function:cubic-bezier(0.22,1,0.36,1)}@media(prefers-reduced-motion:reduce){::view-transition-group(*){animation-duration:0ms}}`}</style>
          <script type="module" src="/assets/sluggers-client.js" />
        </head>
        <body>
          <header data-topbar-shell mix={topbarShellStyles}>
            <div data-topbar mix={topbarInnerStyles}>
              <Inline>
                <a href={basePath || "/"} data-brand mix={brandLinkStyles}>
                  <span>{leagueEmoji}</span>
                  <span>{leagueName}</span>
                </a>
                {allSeasons && allSeasons.length > 1 ? (
                  <details mix={seasonDropdownStyles}>
                    <summary aria-label="Switch season">
                      <span>Season {activeSeasonId ?? allSeasons[0]}</span>
                      <span
                        aria-hidden="true"
                        style="font-size:0.7rem;opacity:0.75"
                      >
                        ▾
                      </span>
                    </summary>
                    <div
                      data-season-menu
                      role="navigation"
                      aria-label="Seasons"
                    >
                      {allSeasons.map((sid) => (
                        <a
                          key={sid}
                          href={`${manageRoot}/s${sid}${currentTabPath}`}
                          aria-current={
                            activeSeasonId === sid ? "page" : undefined
                          }
                        >
                          <span>Season {sid}</span>
                          {activeSeasonId === sid ? <span>✓</span> : null}
                        </a>
                      ))}
                    </div>
                  </details>
                ) : null}
              </Inline>
              <nav aria-label="League navigation" mix={topNavStyles}>
                {visibleNavItems.map((item) => (
                  <a
                    key={item.id}
                    href={
                      item.path === "/" ? basePath : `${basePath}${item.path}`
                    }
                    aria-current={activeNavId === item.id ? "page" : undefined}
                  >
                    {item.label}
                  </a>
                ))}
                {showManage ? (
                  <a
                    href={`${manageRoot}/manage`}
                    aria-current={activeNavId === "manage" ? "page" : undefined}
                  >
                    Manage
                  </a>
                ) : null}
              </nav>
            </div>
          </header>
          <main mix={mainContainerStyles}>{children}</main>
          <FlashToaster position="top" />
        </body>
      </html>
    );
  };
}

function seasonMatchNumber(
  archive: SluggersLeagueArchive,
  matchId: number,
): number {
  const ordered = archive.matches.toSorted(
    (a, b) =>
      (a.match_day_id ?? Number.MAX_SAFE_INTEGER) -
        (b.match_day_id ?? Number.MAX_SAFE_INTEGER) || a.id - b.id,
  );
  const idx = ordered.findIndex((m) => m.id === matchId);
  return idx >= 0 ? idx + 1 : matchId;
}

function MatchCard(
  handle: Handle<{
    match: SluggersLeagueArchive["matches"][number];
    archive: SluggersLeagueArchive;
    basePath: string;
  }>,
) {
  return () => {
    const { match: m, archive, basePath } = handle.props;
    const teamA = archive.teams.find((t) => t.id === m.team_a_id);
    const teamB = archive.teams.find((t) => t.id === m.team_b_id);
    const logoA = teamLogoUrl(archive, m.team_a_id, "small");
    const logoB = teamLogoUrl(archive, m.team_b_id, "small");
    const loc =
      m.location_id !== null
        ? archive.matchLocations.find((l) => l.id === m.location_id)
        : undefined;
    const aWon =
      m.state === "finished" &&
      m.team_a_score !== null &&
      m.team_b_score !== null &&
      m.team_a_score > m.team_b_score;
    const bWon =
      m.state === "finished" &&
      m.team_a_score !== null &&
      m.team_b_score !== null &&
      m.team_b_score > m.team_a_score;

    return (
      <a href={`${basePath}/matches/${m.id}`} mix={matchCardStyles}>
        <div mix={matchTeamSideStyles}>
          {logoA ? (
            <img
              src={logoA}
              alt=""
              width="34"
              height="34"
              style="height:2.15rem;width:auto;object-fit:contain;filter:drop-shadow(0 2px 3px rgba(0,0,0,0.3))"
            />
          ) : null}
          <span
            style={`font-weight:700;font-size:0.84rem;${aWon ? "color:var(--hui-accent)" : ""}`}
          >
            {teamA?.name ?? `Team ${m.team_a_id}`}
          </span>
        </div>

        <div mix={matchScoreBoxStyles}>
          <span style="font-size:1.25rem;font-weight:800;letter-spacing:0.03em">
            <span style={aWon ? "color:var(--hui-accent)" : undefined}>
              {formatStat(m.team_a_score)}
            </span>
            <span style="opacity:0.65;margin:0 0.25rem">–</span>
            <span style={bWon ? "color:var(--hui-accent)" : undefined}>
              {formatStat(m.team_b_score)}
            </span>
          </span>
          <span style="font-size:0.68rem;color:var(--hui-muted)">
            {m.label ??
              loc?.name ??
              (m.state === "upcoming"
                ? "Upcoming"
                : `Match #${seasonMatchNumber(archive, m.id)}`)}
          </span>
        </div>

        <div mix={matchTeamSideStyles}>
          {logoB ? (
            <img
              src={logoB}
              alt=""
              width="34"
              height="34"
              style="height:2.15rem;width:auto;object-fit:contain;filter:drop-shadow(0 2px 3px rgba(0,0,0,0.3))"
            />
          ) : null}
          <span
            style={`font-weight:700;font-size:0.84rem;${bWon ? "color:var(--hui-accent)" : ""}`}
          >
            {teamB?.name ?? `Team ${m.team_b_id}`}
          </span>
        </div>
      </a>
    );
  };
}

export function SluggersOverviewPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      basePath: string;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
    } = handle.props;
    const confById = new Map(archive.conferences.map((c) => [c.id, c]));
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));
    const playerById = new Map(archive.players.map((p) => [p.id, p]));
    const season = archive.seasons[archive.seasons.length - 1];
    const seasonStatus = formatSeasonStatus({
      seasonNumber: season?.id ?? null,
      state: season?.state ?? null,
      startedAt: season?.started_at ?? null,
      endedAt: season?.ended_at ?? null,
    });
    const finishedCount = archive.matches.filter(
      (m) => m.state === "finished",
    ).length;
    const recentFinished = archive.matches
      .filter((m) => m.state === "finished")
      .slice(-6)
      .toReversed();
    const topSeasonLeaders = archive.seasonPlayerStats
      .filter(
        (s) =>
          (s.home_runs ?? 0) > 0 ||
          (s.rbi ?? 0) > 0 ||
          (s.hits ?? 0) > 0 ||
          (s.mvps ?? 0) > 0,
      )
      .toSorted(
        (a, b) =>
          (b.home_runs ?? 0) - (a.home_runs ?? 0) ||
          (b.rbi ?? 0) - (a.rbi ?? 0) ||
          (b.hits ?? 0) - (a.hits ?? 0) ||
          (b.mvps ?? 0) - (a.mvps ?? 0),
      )
      .slice(0, 10);

    return (
      <SluggersPageShell
        title="Home"
        activeNavId="overview"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Stack>
            <Heading level={1}>
              {archive.meta?.name ?? "Lil' Slug Crew"}
            </Heading>
            <Text tone="muted" title={seasonStatus.tooltip ?? undefined}>
              {seasonStatus.detail}, {archive.teams.length} teams,{" "}
              {finishedCount}/{archive.matches.length} matches played
            </Text>
          </Stack>
          <Inline>
            <Badge
              style={
                seasonStatus.inSeason
                  ? "border-color:rgba(110, 231, 183, 0.55);color:#bbf7d0"
                  : undefined
              }
            >
              {seasonStatus.badge}
            </Badge>
            <Badge>{archive.meta?.slug ?? "lil-slug-crew"}</Badge>
          </Inline>
        </div>

        {archive.teams.length === 0 ? (
          <Notice tone="neutral">
            No league data imported yet for this SluggersOrb instance.
          </Notice>
        ) : (
          <>
            <Panel>
              <Stack>
                <Heading level={2}>Standings</Heading>
                <TableContainer>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Team</TableHead>
                        <TableHead>Conference</TableHead>
                        <TableHead>Manager</TableHead>
                        <TableHead>W</TableHead>
                        <TableHead>L</TableHead>
                        <TableHead>RF</TableHead>
                        <TableHead>RA</TableHead>
                        <TableHead>Diff</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {archive.standings.map((row, idx) => {
                        const conf =
                          row.conferenceId !== null
                            ? confById.get(row.conferenceId)
                            : undefined;
                        const diff = row.runsFor - row.runsAgainst;
                        const logo = teamLogoUrl(archive, row.teamId, "small");
                        const fullTeam = teamById.get(row.teamId);
                        return (
                          <TableRow key={row.teamId}>
                            <TableCell>{idx + 1}</TableCell>
                            <TableCell>
                              <Inline>
                                {logo ? (
                                  <img
                                    src={logo}
                                    alt=""
                                    width="26"
                                    height="26"
                                    mix={teamEmblemSmallStyles}
                                  />
                                ) : null}
                                <a
                                  href={`${basePath}/teams/${row.teamId}`}
                                  mix={linkStyles}
                                >
                                  {row.name}
                                </a>
                                <Badge>{row.abbreviation}</Badge>
                                {fullTeam?.final_rank === 1 ? (
                                  <Badge style="border-color:rgba(255,212,59,0.7);color:#ffd43b">
                                    🏆 Champion
                                  </Badge>
                                ) : fullTeam?.final_rank ? (
                                  <Badge>#{fullTeam.final_rank} Final</Badge>
                                ) : null}
                              </Inline>
                            </TableCell>
                            <TableCell>{conf?.name ?? "-"}</TableCell>
                            <TableCell>{row.managerName ?? "-"}</TableCell>
                            <TableCell>
                              <strong>{row.wins}</strong>
                            </TableCell>
                            <TableCell>{row.losses}</TableCell>
                            <TableCell>{row.runsFor}</TableCell>
                            <TableCell>{row.runsAgainst}</TableCell>
                            <TableCell>
                              {diff > 0 ? `+${diff}` : String(diff)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Stack>
            </Panel>

            <Stack>
              <Inline>
                <Heading level={2}>Recent Results</Heading>
                <a href={`${basePath}/matches`} mix={linkStyles}>
                  All {archive.matches.length} matches →
                </a>
              </Inline>
              <div mix={matchCardListStyles}>
                {recentFinished.map((m) => (
                  <MatchCard
                    key={m.id}
                    match={m}
                    archive={archive}
                    basePath={basePath}
                  />
                ))}
              </div>
            </Stack>

            {topSeasonLeaders.length > 0 ? (
              <Panel>
                <Stack>
                  <Heading level={2}>Season Leaders</Heading>
                  <TableContainer>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Player</TableHead>
                          <TableHead>Team</TableHead>
                          <TableHead>G</TableHead>
                          <TableHead>H</TableHead>
                          <TableHead>HR</TableHead>
                          <TableHead>RBI</TableHead>
                          <TableHead>MVP</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {topSeasonLeaders.map((st) => {
                          const p = playerById.get(st.player_id);
                          const t =
                            st.team_id !== null
                              ? teamById.get(st.team_id)
                              : undefined;
                          const avatar = playerHeadshotUrl(
                            p?.image_url ?? null,
                          );
                          return (
                            <TableRow key={`${st.season_id}-${st.player_id}`}>
                              <TableCell>
                                {avatar ? (
                                  <img
                                    src={avatar}
                                    alt=""
                                    width="24"
                                    height="24"
                                    mix={avatarSmallStyles}
                                  />
                                ) : null}
                                {p ? (
                                  <a
                                    href={`${basePath}/players/${p.id}`}
                                    mix={linkStyles}
                                  >
                                    {p.name}
                                  </a>
                                ) : (
                                  `#${st.player_id}`
                                )}
                              </TableCell>
                              <TableCell>{t?.name ?? "Free Agent"}</TableCell>
                              <TableCell>
                                {formatStat(st.games_played)}
                              </TableCell>
                              <TableCell>{formatStat(st.hits)}</TableCell>
                              <TableCell>
                                <strong>{formatStat(st.home_runs)}</strong>
                              </TableCell>
                              <TableCell>{formatStat(st.rbi)}</TableCell>
                              <TableCell>{formatStat(st.mvps)}</TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Stack>
              </Panel>
            ) : null}
          </>
        )}
      </SluggersPageShell>
    );
  };
}

const conferenceSectionStyles = css({
  border: `2px solid rgba(255, 255, 255, 0.22)`,
  borderRadius: "12px",
  padding: `${space(1.75)} ${space(2)} ${space(2.25)}`,
  background: "transparent",
  display: "flex",
  flexDirection: "column",
  gap: space(2),
});

const conferenceHeadingStyles = css({
  textAlign: "center",
  margin: 0,
  color: tokens.ink,
  fontFamily: '"SluggersHappiness", var(--hui-font-display)',
  fontSize: "1.45rem",
  fontWeight: 800,
  letterSpacing: "0.02em",
  textShadow: "0 2px 4px rgba(0, 0, 0, 0.28)",
});

const conferenceTeamsGridStyles = css({
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: space(2),
});

const teamDugoutCardStyles = css({
  position: "relative",
  width: "min(100%, 384px)",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: space(1.25),
  padding: `${space(1.5)} ${space(1.25)}`,
  borderRadius: tokens.panel.radius,
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: "inherit",
  textAlign: "center",
});

const teamHeaderLinkStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: space(0.75),
  textDecoration: "none",
  color: "inherit",
  "&::after": {
    content: '""',
    position: "absolute",
    inset: 0,
    zIndex: 1,
    borderRadius: tokens.panel.radius,
  },
  "&:hover strong, &:focus-visible strong": {
    color: tokens.accent,
    textDecoration: "underline",
    textUnderlineOffset: "0.18em",
  },
});

const playerAvatarLinkStyles = css({
  position: "relative",
  zIndex: 2,
  display: "inline-flex",
  borderRadius: "999px",
  textDecoration: "none",
  color: "inherit",
  transition: "transform 120ms ease",
  "&:hover, &:focus-visible": {
    transform: "scale(1.12)",
  },
  "&:hover img, &:hover span, &:focus-visible img, &:focus-visible span": {
    outline: `2px solid ${tokens.accent}`,
    outlineOffset: "1px",
  },
});

const SHORT_FIELD_NAMES: Record<string, string> = {
  "Koopa Paratroopa": "Paratroopa",
  "Koopa Troopa": "K. Troopa",
  "Donkey Kong": "DK",
  "Diddy Kong": "Diddy",
  "Dixie Kong": "Dixie",
  "Funky Kong": "Funky",
  "Tiny Kong": "Tiny",
  "Baby Donkey Kong": "Baby DK",
  "King K. Rool": "K. Rool",
  "Petey Piranha": "Petey",
  "Monty Mole": "Monty",
  "Baby Mario": "B. Mario",
  "Baby Luigi": "B. Luigi",
  "Baby Peach": "B. Peach",
  "Baby Daisy": "B. Daisy",
  "Hammer Bro.": "Hammer B.",
  "Boomerang Bro.": "Boom. Bro.",
  "Dark Bones": "D. Bones",
};

function abbreviateFieldName(raw: string): string {
  const base = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const mapped = SHORT_FIELD_NAMES[base];
  if (mapped) return mapped;
  if (base.length <= 10) return base;
  const parts = base.split(/\s+/);
  if (parts.length >= 2) {
    const mlb = `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
    if (mlb.length <= 11) return mlb;
  }
  return base;
}

const teamOrderStripStyles = css({
  display: "flex",
  justifyContent: "center",
  flexWrap: "wrap",
  gap: "0.4rem",
  width: "100%",
  paddingBottom: space(1),
  borderBottom: `1px solid ${tokens.border}`,
});

const teamOrderSlotStyles = css({
  position: "relative",
  zIndex: 2,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "0.15rem",
  fontSize: "0.72rem",
  lineHeight: 1,
  textDecoration: "none",
  color: "inherit",
  transition: "transform 120ms ease",
  "&:hover, &:focus-visible": {
    transform: "scale(1.1)",
  },
  "&:hover img, &:hover span, &:focus-visible img, &:focus-visible span": {
    outline: `2px solid ${tokens.accent}`,
    outlineOffset: "1px",
  },
});

const teamBenchStripStyles = css({
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "0.45rem",
  width: "100%",
  marginTop: "auto",
  paddingTop: space(0.75),
  borderTop: `1px solid ${tokens.border}`,
});

export function SluggersTeamsPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      basePath: string;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
    } = handle.props;
    const standingRankById = new Map(
      archive.standings.map((s, idx) => [s.teamId, idx + 1]),
    );
    const standingById = new Map(archive.standings.map((s) => [s.teamId, s]));
    const confById = new Map(archive.conferences.map((c) => [c.id, c]));
    const lineupByPlayer = new Map(
      archive.teamLineup.map((l) => [l.player_id, l]),
    );

    // Group teams by conference, ordered by standings rank within each conference
    const groups = new Map<number | null, (typeof archive.teams)[number][]>();
    for (const t of archive.teams) {
      const key = t.conference_id ?? null;
      const list = groups.get(key) ?? [];
      list.push(t);
      groups.set(key, list);
    }
    const sortedGroups = [...groups.entries()].toSorted(([a], [b]) => {
      if (a === null) return 1;
      if (b === null) return -1;
      return (confById.get(a)?.name ?? "").localeCompare(
        confById.get(b)?.name ?? "",
      );
    });

    return (
      <SluggersPageShell
        title="Teams"
        activeNavId="teams"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div style="text-align:center">
          <Heading level={1}>Teams</Heading>
        </div>

        <Stack>
          {sortedGroups.map(([confId, groupTeams]) => {
            const conf = confId !== null ? confById.get(confId) : undefined;
            const confColor =
              conf?.color && /^#[0-9a-f]{6}$/i.test(conf.color)
                ? conf.color
                : null;
            const orderedTeams = groupTeams.toSorted(
              (a, b) =>
                (standingRankById.get(a.id) ?? 99) -
                (standingRankById.get(b.id) ?? 99),
            );
            return (
              <section
                key={String(confId ?? "none")}
                data-conference
                mix={conferenceSectionStyles}
                style={confColor ? `border-color:${confColor}66` : undefined}
              >
                <h2 mix={conferenceHeadingStyles}>
                  {conf?.name ?? "No Conference"}
                </h2>
                <div mix={conferenceTeamsGridStyles}>
                  {orderedTeams.map((t) => {
                    const st = standingById.get(t.id);
                    const rank = standingRankById.get(t.id);
                    const bannerLogo = teamLogoUrl(archive, t.id, "large");
                    const roster = archive.players.filter(
                      (p) => p.team_id === t.id,
                    );
                    const battingOrder = roster
                      .map((p) => ({
                        player: p,
                        lineup: lineupByPlayer.get(p.id),
                      }))
                      .filter(
                        (x) =>
                          x.lineup?.batting_order !== null &&
                          x.lineup?.batting_order !== undefined,
                      )
                      .toSorted(
                        (a, b) =>
                          (a.lineup?.batting_order ?? 99) -
                          (b.lineup?.batting_order ?? 99),
                      );
                    const fieldPlayers: FieldPlayer[] = [];
                    const bench: typeof roster = [];
                    for (const p of roster) {
                      const l = lineupByPlayer.get(p.id);
                      if (l && isBaseballPosition(l.fielding_position)) {
                        fieldPlayers.push({
                          id: String(p.id),
                          name: p.name,
                          shortName: abbreviateFieldName(p.name),
                          href: `${basePath}/players/${p.id}`,
                          position: l.fielding_position,
                          image: playerHeadshotUrl(p.image_url),
                          detail: t.captain_id === p.id ? "Captain" : undefined,
                        });
                      } else {
                        bench.push(p);
                      }
                    }

                    return (
                      <article key={t.id} mix={teamDugoutCardStyles}>
                        <a
                          href={`${basePath}/teams/${t.id}`}
                          mix={teamHeaderLinkStyles}
                        >
                          <div style="display:flex;flex-direction:column;align-items:center;gap:0.2rem">
                            <div style="display:flex;align-items:center;justify-content:center;gap:0.4rem;flex-wrap:wrap">
                              {rank ? (
                                <span style="font-size:0.8rem;font-weight:700;color:var(--hui-muted)">
                                  #{rank}
                                </span>
                              ) : null}
                              <strong style="font-family:var(--hui-font-display);font-size:1.12rem;line-height:1.2">
                                {t.name}
                              </strong>
                              {t.final_rank === 1 ? (
                                <Badge style="border-color:rgba(255,212,59,0.7);color:#ffd43b">
                                  🏆
                                </Badge>
                              ) : null}
                            </div>
                            <div style="font-size:0.8rem;color:var(--hui-muted)">
                              {st?.managerName ?? "Manager"} (
                              {st
                                ? `${st.wins}-${st.losses}${st.ties ? `-${st.ties}` : ""}`
                                : "0-0"}
                              )
                            </div>
                          </div>

                          {bannerLogo ? (
                            <img
                              src={bannerLogo}
                              alt={t.name}
                              style="height:56px;width:auto;max-width:160px;object-fit:contain;filter:drop-shadow(0 3px 5px rgba(0,0,0,0.35))"
                            />
                          ) : null}
                        </a>

                        {battingOrder.length > 0 ? (
                          <div mix={teamOrderStripStyles}>
                            {battingOrder.map(({ player, lineup }) => {
                              const avatar = playerHeadshotUrl(
                                player.image_url,
                              );
                              return (
                                <a
                                  key={player.id}
                                  href={`${basePath}/players/${player.id}`}
                                  title={`#${lineup?.batting_order} ${player.name}`}
                                  mix={teamOrderSlotStyles}
                                >
                                  <strong style="color:var(--hui-accent)">
                                    {lineup?.batting_order}
                                  </strong>
                                  {avatar ? (
                                    <img
                                      src={avatar}
                                      alt={player.name}
                                      width="28"
                                      height="28"
                                      style="width:28px;height:28px;border-radius:999px;object-fit:contain;background:rgba(255,255,255,0.14)"
                                    />
                                  ) : (
                                    <span style="width:28px;height:28px;border-radius:999px;display:inline-grid;place-items:center;background:rgba(255,255,255,0.14);font-size:0.65rem;font-weight:700">
                                      {player.name.slice(0, 2).toUpperCase()}
                                    </span>
                                  )}
                                </a>
                              );
                            })}
                          </div>
                        ) : null}

                        {fieldPlayers.length > 0 ? (
                          <div style="width:100%;position:relative;z-index:2;pointer-events:none">
                            <BaseballField
                              label={`${t.name} defense`}
                              players={fieldPlayers}
                            />
                          </div>
                        ) : null}

                        {bench.length > 0 ? (
                          <div mix={teamBenchStripStyles}>
                            <span style="font-size:0.7rem;color:var(--hui-muted);font-weight:700;text-transform:uppercase;letter-spacing:0.05em">
                              Bench
                            </span>
                            {bench.map((p) => {
                              const avatar = playerHeadshotUrl(p.image_url);
                              return (
                                <a
                                  key={p.id}
                                  href={`${basePath}/players/${p.id}`}
                                  title={p.name}
                                  mix={playerAvatarLinkStyles}
                                >
                                  {avatar ? (
                                    <img
                                      src={avatar}
                                      alt={p.name}
                                      width="24"
                                      height="24"
                                      style="width:24px;height:24px;border-radius:999px;object-fit:contain;background:rgba(255,255,255,0.12)"
                                    />
                                  ) : (
                                    <span style="width:24px;height:24px;border-radius:999px;display:inline-grid;place-items:center;background:rgba(255,255,255,0.14);font-size:0.6rem;font-weight:700">
                                      {p.name.slice(0, 2).toUpperCase()}
                                    </span>
                                  )}
                                </a>
                              );
                            })}
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </Stack>
      </SluggersPageShell>
    );
  };
}

export function SluggersTeamDetailPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      teamId: number;
      basePath: string;
      canEdit?: boolean;
      notice?: string | null;
      error?: string | null;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      teamId,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
      canEdit,
      notice,
      error,
    } = handle.props;
    const team = archive.teams.find((t) => t.id === teamId);
    if (!team) {
      return (
        <SluggersPageShell
          title="Team not found"
          activeNavId="teams"
          basePath={basePath}
          archive={archive}
          leagueBasePath={leagueBasePath}
          allSeasons={allSeasons}
          activeSeasonId={activeSeasonId}
          showManage={showManage}
        >
          <Notice tone="danger">Team #{teamId} was not found.</Notice>
        </SluggersPageShell>
      );
    }

    const standing = archive.standings.find((s) => s.teamId === team.id);
    const bannerLogo = teamLogoUrl(archive, team.id, "large");
    const lineupByPlayer = new Map(
      archive.teamLineup.map((l) => [l.player_id, l]),
    );
    const statByChar = new Map(archive.stats.map((s) => [s.character, s]));
    const roster = archive.players
      .filter((p) => p.team_id === team.id)
      .toSorted((a, b) => {
        const oa = lineupByPlayer.get(a.id)?.batting_order ?? 99;
        const ob = lineupByPlayer.get(b.id)?.batting_order ?? 99;
        return oa - ob || a.sort_position - b.sort_position;
      });

    const fieldPlayers: FieldPlayer[] = [];
    for (const p of roster) {
      const lu = lineupByPlayer.get(p.id);
      if (!lu || !isBaseballPosition(lu.fielding_position)) continue;
      const st = p.stats_character
        ? statByChar.get(p.stats_character)
        : undefined;
      fieldPlayers.push({
        id: String(p.id),
        name: p.name,
        position: lu.fielding_position,
        image: playerHeadshotUrl(p.image_url),
        detail: st ? `BAT ${st.batting_css}` : undefined,
      });
    }

    return (
      <SluggersPageShell
        title={team.name}
        activeNavId="teams"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Inline>
            {bannerLogo ? (
              <img
                src={bannerLogo}
                alt={team.name}
                mix={teamBannerLogoStyles}
              />
            ) : null}
            <Stack>
              <Heading level={1}>
                {team.name} ({team.abbreviation})
              </Heading>
              <Text tone="muted">
                Manager: {standing?.managerName ?? "-"}, Record:{" "}
                {standing
                  ? `${standing.wins}-${standing.losses}${standing.ties ? `-${standing.ties}` : ""}`
                  : "0-0"}
                , RF {standing?.runsFor ?? 0} / RA {standing?.runsAgainst ?? 0}
              </Text>
            </Stack>
          </Inline>
          <a href={`${basePath}/teams`} mix={linkStyles}>
            ← All teams
          </a>
        </div>

        <div mix={teamSplitStyles}>
          {fieldPlayers.length > 0 ? (
            <Panel>
              <Stack>
                <Heading level={2}>Starting Lineup</Heading>
                <BaseballField
                  label={`${team.name} starting defense`}
                  players={fieldPlayers}
                  selectedId={
                    team.captain_id !== null
                      ? String(team.captain_id)
                      : undefined
                  }
                />
              </Stack>
            </Panel>
          ) : null}

          <Panel>
            <Stack>
              <Heading level={2}>Roster ({roster.length})</Heading>
              <TableContainer>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>Pos</TableHead>
                      <TableHead>Player</TableHead>
                      <TableHead>Profile</TableHead>
                      <TableHead>BAT</TableHead>
                      <TableHead>PIT</TableHead>
                      <TableHead>FLD</TableHead>
                      <TableHead>SPD</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {roster.map((p) => {
                      const lu = lineupByPlayer.get(p.id);
                      const st = p.stats_character
                        ? statByChar.get(p.stats_character)
                        : undefined;
                      const avatar = playerHeadshotUrl(p.image_url);
                      return (
                        <TableRow key={p.id}>
                          <TableCell>
                            {lu?.batting_order !== null &&
                            lu?.batting_order !== undefined
                              ? lu.batting_order
                              : "-"}
                          </TableCell>
                          <TableCell>
                            <strong>{lu?.fielding_position ?? "BN"}</strong>
                          </TableCell>
                          <TableCell>
                            {avatar ? (
                              <img
                                src={avatar}
                                alt=""
                                width="28"
                                height="28"
                                mix={avatarSmallStyles}
                              />
                            ) : null}
                            <a
                              href={`${basePath}/players/${p.id}`}
                              mix={linkStyles}
                            >
                              {p.name}
                            </a>{" "}
                            {team.captain_id === p.id ? (
                              <Badge>Captain</Badge>
                            ) : null}
                            {lu?.is_starred ? <Badge>★</Badge> : null}
                          </TableCell>
                          <TableCell>{p.stats_character ?? "-"}</TableCell>
                          <TableCell>{st ? st.batting_css : "-"}</TableCell>
                          <TableCell>{st ? st.pitching_css : "-"}</TableCell>
                          <TableCell>{st ? st.fielding_css : "-"}</TableCell>
                          <TableCell>{st ? st.speed_css : "-"}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </Stack>
          </Panel>
        </div>
        {canEdit ? (
          <SluggersTeamEditPanel
            archive={archive}
            teamId={team.id}
            basePath={basePath}
            notice={notice}
            error={error}
          />
        ) : null}
      </SluggersPageShell>
    );
  };
}

export function SluggersPlayersPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      basePath: string;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
    } = handle.props;
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));
    const statByChar = new Map(archive.stats.map((s) => [s.character, s]));

    return (
      <SluggersPageShell
        title="Players"
        activeNavId="players"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Stack>
            <Heading level={1}>Players ({archive.players.length})</Heading>
            <Text tone="muted">
              All {archive.stats.length} league character &amp; custom Mii stat
              profiles.
            </Text>
          </Stack>
        </div>

        <Panel>
          <TableContainer>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Player</TableHead>
                  <TableHead>Team</TableHead>
                  <TableHead>Stat Profile</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead>Ability</TableHead>
                  <TableHead>BAT</TableHead>
                  <TableHead>PIT</TableHead>
                  <TableHead>FLD</TableHead>
                  <TableHead>SPD</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {archive.players.map((p) => {
                  const team =
                    p.team_id !== null ? teamById.get(p.team_id) : undefined;
                  const teamLogo =
                    p.team_id !== null
                      ? teamLogoUrl(archive, p.team_id, "small")
                      : null;
                  const st = p.stats_character
                    ? statByChar.get(p.stats_character)
                    : undefined;
                  const avatar = playerHeadshotUrl(p.image_url);
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        {avatar ? (
                          <img
                            src={avatar}
                            alt=""
                            width="28"
                            height="28"
                            mix={avatarSmallStyles}
                          />
                        ) : null}
                        <a
                          href={`${basePath}/players/${p.id}`}
                          mix={linkStyles}
                        >
                          {p.name}
                        </a>
                      </TableCell>
                      <TableCell>
                        {team ? (
                          <Inline>
                            {teamLogo ? (
                              <img
                                src={teamLogo}
                                alt=""
                                width="22"
                                height="22"
                                mix={teamEmblemSmallStyles}
                              />
                            ) : null}
                            <a
                              href={`${basePath}/teams/${team.id}`}
                              mix={linkStyles}
                            >
                              {team.abbreviation}
                            </a>
                          </Inline>
                        ) : (
                          "FA"
                        )}
                      </TableCell>
                      <TableCell>{p.stats_character ?? "-"}</TableCell>
                      <TableCell>{st?.character_class ?? "-"}</TableCell>
                      <TableCell>{st?.ability ?? "-"}</TableCell>
                      <TableCell>{st ? st.batting_css : "-"}</TableCell>
                      <TableCell>{st ? st.pitching_css : "-"}</TableCell>
                      <TableCell>{st ? st.fielding_css : "-"}</TableCell>
                      <TableCell>{st ? st.speed_css : "-"}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Panel>
      </SluggersPageShell>
    );
  };
}

const playerAttrsGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: space(2.5),
  "@media (max-width: 64rem)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: space(2),
  },
  "@media (max-width: 34rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "& section": {
    display: "flex",
    flexDirection: "column",
    gap: space(0.75),
    minWidth: 0,
  },
  "& h3": {
    margin: 0,
    paddingBottom: space(0.5),
    borderBottom: `1px solid ${tokens.border}`,
    fontFamily: "var(--hui-font-display)",
    fontSize: "0.95rem",
    fontWeight: 800,
    letterSpacing: "0.02em",
    color: tokens.accent,
  },
  "& dl": {
    margin: 0,
    display: "flex",
    flexDirection: "column",
    gap: "0.3rem",
    fontSize: "0.86rem",
  },
  "& dl > div": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space(1),
    paddingBlock: "0.18rem",
    borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
  },
  "& dl > div:last-child": {
    borderBottom: "none",
  },
  "& dt": {
    color: tokens.muted,
  },
  "& dd": {
    margin: 0,
    textAlign: "right",
    fontWeight: 700,
    fontVariantNumeric: "tabular-nums",
  },
});

const cssRatingBarRowStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.28rem",
  paddingBlock: "0.22rem",
});

const cssRatingSegmentsStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(10, 1fr)",
  gap: "3px",
  height: "9px",
  "& span": {
    borderRadius: "2px",
    background: "rgba(255, 255, 255, 0.14)",
  },
});

const gameLogResultBadgeStyles = css({
  display: "inline-grid",
  placeItems: "center",
  width: "1.6rem",
  height: "1.6rem",
  borderRadius: "6px",
  fontFamily: "var(--hui-font-display)",
  fontWeight: 800,
  fontSize: "0.75rem",
  flexShrink: 0,
  '&[data-result="W"]': {
    background: "rgba(74, 222, 128, 0.22)",
    border: "1.5px solid rgba(74, 222, 128, 0.65)",
    color: "#86efac",
  },
  '&[data-result="L"]': {
    background: "rgba(248, 113, 113, 0.22)",
    border: "1.5px solid rgba(248, 113, 113, 0.65)",
    color: "#fca5a5",
  },
  '&[data-result="T"]': {
    background: "rgba(255, 255, 255, 0.12)",
    border: "1.5px solid rgba(255, 255, 255, 0.3)",
    color: tokens.muted,
  },
});

const gameLogStatsStripStyles = css({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "0.45rem",
});

const gameLogStatPillStyles = css({
  display: "inline-flex",
  flexDirection: "column",
  alignItems: "center",
  minWidth: "3.1rem",
  padding: "0.22rem 0.5rem",
  borderRadius: tokens.control.radius,
  background: tokens.elevated,
  border: `1px solid ${tokens.border}`,
  fontVariantNumeric: "tabular-nums",
  lineHeight: 1.15,
  "& small": {
    fontSize: "0.62rem",
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: tokens.muted,
  },
  "& strong": {
    fontSize: "0.86rem",
    fontWeight: 800,
  },
});

const gameLogSummaryStripStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.5rem",
  alignItems: "center",
});

const gameLogMatchLinkStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.65rem",
  textDecoration: "none",
  color: "inherit",
  "&:hover [data-opp-name], &:focus-visible [data-opp-name]": {
    color: tokens.accent,
    textDecoration: "underline",
    textUnderlineOffset: "0.18em",
  },
});

const numCellStyle = "text-align:right;font-variant-numeric:tabular-nums";

export function SluggersPlayerDetailPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      playerId: number;
      basePath: string;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      playerId,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
    } = handle.props;
    const player = archive.players.find((p) => p.id === playerId);
    if (!player) {
      return (
        <SluggersPageShell
          title="Player not found"
          activeNavId="players"
          basePath={basePath}
          archive={archive}
          leagueBasePath={leagueBasePath}
          allSeasons={allSeasons}
          activeSeasonId={activeSeasonId}
          showManage={showManage}
        >
          <Notice tone="danger">Player #{playerId} was not found.</Notice>
        </SluggersPageShell>
      );
    }

    const team =
      player.team_id !== null
        ? archive.teams.find((t) => t.id === player.team_id)
        : undefined;
    const teamLogo =
      player.team_id !== null
        ? teamLogoUrl(archive, player.team_id, "small")
        : null;
    const st = player.stats_character
      ? archive.stats.find((s) => s.character === player.stats_character)
      : undefined;
    const chemRows = player.stats_character
      ? archive.chemistry.filter(
          (c) =>
            c.character1 === player.stats_character ||
            c.character2 === player.stats_character,
        )
      : [];
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));
    const playersByChar = new Map<string, (typeof archive.players)[number][]>();
    for (const p of archive.players) {
      if (p.id === player.id || !p.stats_character) continue;
      const list = playersByChar.get(p.stats_character) ?? [];
      list.push(p);
      playersByChar.set(p.stats_character, list);
    }
    const chemNodes: ChemistryNode[] = [];
    const seenNodeIds = new Set<string>();
    for (const c of chemRows) {
      const partnerChar =
        c.character1 === player.stats_character ? c.character2 : c.character1;
      const kind = c.relationship === "negative" ? "negative" : "positive";
      const matched = playersByChar.get(partnerChar) ?? [];
      if (matched.length > 0) {
        for (const mp of matched) {
          const id = `player-${mp.id}`;
          if (seenNodeIds.has(id)) continue;
          seenNodeIds.add(id);
          const partnerTeam =
            mp.team_id !== null ? teamById.get(mp.team_id) : undefined;
          chemNodes.push({
            id,
            name: mp.name,
            shortName: abbreviateFieldName(mp.name),
            kind,
            image: playerHeadshotUrl(mp.image_url),
            href: `${basePath}/players/${mp.id}`,
            badge: partnerTeam?.abbreviation ?? "FA",
            active: mp.team_id !== null && mp.team_id === player.team_id,
          });
        }
      } else {
        const id = `char-${partnerChar}`;
        if (seenNodeIds.has(id)) continue;
        seenNodeIds.add(id);
        chemNodes.push({
          id,
          name: partnerChar,
          shortName: abbreviateFieldName(partnerChar),
          kind,
        });
      }
    }
    const playerStats = archive.matchPlayerStats.filter(
      (s) => s.player_id === player.id,
    );
    const seasonStat = archive.seasonPlayerStats.find(
      (s) => s.player_id === player.id,
    );
    const matchById = new Map(archive.matches.map((m) => [m.id, m]));
    const locationById = new Map(archive.matchLocations.map((l) => [l.id, l]));
    const matchBattingByMatchId = new Map(
      archive.matchBattingOrders
        .filter((b) => b.player_id === player.id)
        .map((b) => [b.match_id, b]),
    );
    const totals = playerStats.reduce(
      (acc, r) => {
        acc.pa += r.plate_appearances ?? 0;
        acc.hits += r.hits ?? 0;
        acc.hr += r.home_runs ?? 0;
        acc.rbi += r.rbi ?? 0;
        acc.outs +=
          (r.innings_pitched_whole ?? 0) * 3 + (r.innings_pitched_partial ?? 0);
        acc.k += r.strikeouts ?? 0;
        acc.er += r.earned_runs ?? 0;
        acc.err += r.errors ?? 0;
        return acc;
      },
      { pa: 0, hits: 0, hr: 0, rbi: 0, outs: 0, k: 0, er: 0, err: 0 },
    );
    const totalIp =
      totals.outs > 0
        ? `${Math.floor(totals.outs / 3)}.${totals.outs % 3}`
        : null;
    const battingAvg =
      totals.pa > 0
        ? (totals.hits / totals.pa).toFixed(3).replace(/^0/, "")
        : null;
    const avatar = playerHeadshotUrl(player.image_url);

    return (
      <SluggersPageShell
        title={player.name}
        activeNavId="players"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Inline>
            {avatar ? (
              <img
                src={avatar}
                alt=""
                width="68"
                height="68"
                mix={avatarLargeStyles}
              />
            ) : null}
            <Stack>
              <Heading level={1}>{player.name}</Heading>
              <Inline>
                <Text tone="muted">
                  Profile: {player.stats_character ?? "-"}, Team:
                </Text>
                {team ? (
                  <>
                    {teamLogo ? (
                      <img
                        src={teamLogo}
                        alt=""
                        width="24"
                        height="24"
                        mix={teamEmblemSmallStyles}
                      />
                    ) : null}
                    <a href={`${basePath}/teams/${team.id}`} mix={linkStyles}>
                      {team.name}
                    </a>
                  </>
                ) : (
                  <Text tone="muted">Free Agent</Text>
                )}
              </Inline>
            </Stack>
          </Inline>
          <a href={`${basePath}/players`} mix={linkStyles}>
            ← All players
          </a>
        </div>

        {st ? (
          <Panel>
            <Stack>
              <Heading level={2}>Character Attributes</Heading>
              <div mix={playerAttrsGridStyles}>
                <section>
                  <h3>Displayed Stats</h3>
                  <div style="display:flex;flex-direction:column;gap:0.45rem">
                    {(
                      [
                        ["Pitching", st.pitching_css, "#38bdf8"],
                        ["Batting", st.batting_css, "#f87171"],
                        ["Fielding", st.fielding_css, "#4ade80"],
                        ["Running", st.speed_css, "#facc15"],
                      ] as const
                    ).map(([label, score, color]) => {
                      const filled = Math.max(0, Math.min(10, score));
                      return (
                        <div key={label} mix={cssRatingBarRowStyles}>
                          <div style="display:flex;justify-content:space-between;align-items:baseline;font-size:0.84rem">
                            <span style="color:var(--hui-muted)">{label}</span>
                            <strong style="font-variant-numeric:tabular-nums">
                              {score}
                              <span style="color:var(--hui-muted);font-weight:500;font-size:0.74rem">
                                /10
                              </span>
                            </strong>
                          </div>
                          <div
                            mix={cssRatingSegmentsStyles}
                            role="meter"
                            aria-label={label}
                            aria-valuenow={filled}
                            aria-valuemin={0}
                            aria-valuemax={10}
                          >
                            {Array.from({ length: 10 }, (_, idx) => (
                              <span
                                key={idx}
                                style={
                                  idx < filled
                                    ? `background:${color};box-shadow:0 0 6px ${color}55`
                                    : undefined
                                }
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section>
                  <h3>Basic Info</h3>
                  <dl>
                    <div>
                      <dt>Character</dt>
                      <dd>{st.character}</dd>
                    </div>
                    <div>
                      <dt>Class</dt>
                      <dd>{st.character_class}</dd>
                    </div>
                    <div>
                      <dt>Captain</dt>
                      <dd>{st.captain ? "Yes" : "No"}</dd>
                    </div>
                    <div>
                      <dt>Ability</dt>
                      <dd>{st.ability}</dd>
                    </div>
                    <div>
                      <dt>Weight</dt>
                      <dd>{st.weight}</dd>
                    </div>
                    <div>
                      <dt>Speed</dt>
                      <dd>{st.speed}</dd>
                    </div>
                  </dl>
                </section>

                <section>
                  <h3>Batting</h3>
                  <dl>
                    <div>
                      <dt>Stance</dt>
                      <dd>{st.batting_stance}</dd>
                    </div>
                    <div>
                      <dt>Trajectory</dt>
                      <dd>{st.hitting_trajectory}</dd>
                    </div>
                    <div>
                      <dt>Slap Contact</dt>
                      <dd>{st.slap_hit_contact_size}</dd>
                    </div>
                    <div>
                      <dt>Charge Contact</dt>
                      <dd>{st.charge_hit_contact_size}</dd>
                    </div>
                    <div>
                      <dt>Slap Power</dt>
                      <dd>{st.slap_hit_power}</dd>
                    </div>
                    <div>
                      <dt>Charge Power</dt>
                      <dd>{st.charge_hit_power}</dd>
                    </div>
                    <div>
                      <dt>Bunting</dt>
                      <dd>{st.bunting}</dd>
                    </div>
                  </dl>
                </section>

                <section>
                  <h3>Pitching &amp; Fielding</h3>
                  <dl>
                    <div>
                      <dt>Throwing Arm</dt>
                      <dd>{st.throwing_arm}</dd>
                    </div>
                    <div>
                      <dt>Throwing Speed</dt>
                      <dd>{st.throwing_speed}</dd>
                    </div>
                    <div>
                      <dt>Fielding</dt>
                      <dd>{st.fielding}</dd>
                    </div>
                    <div>
                      <dt>Fastball Speed</dt>
                      <dd>{st.fastball_speed}</dd>
                    </div>
                    <div>
                      <dt>Curveball Speed</dt>
                      <dd>{st.curveball_speed}</dd>
                    </div>
                    <div>
                      <dt>Curve</dt>
                      <dd>{st.curve}</dd>
                    </div>
                    <div>
                      <dt>Stamina</dt>
                      <dd>{st.stamina}</dd>
                    </div>
                  </dl>
                </section>
              </div>
            </Stack>
          </Panel>
        ) : null}

        <Panel>
          <Stack>
            <Heading level={2}>Chemistry</Heading>
            <ChemistryGraph
              label={`${player.name} chemistry`}
              subject={{
                id: String(player.id),
                name: player.name,
                image: avatar,
                detail: team?.abbreviation,
              }}
              relations={chemNodes}
            />
          </Stack>
        </Panel>

        <Panel>
          <Stack>
            <div mix={headerRowStyles}>
              <Heading level={2}>
                {playerStats.length > 0
                  ? `Match Appearances (${playerStats.length})`
                  : seasonStat
                    ? "Season Stats"
                    : "Match Appearances (0)"}
              </Heading>
              {playerStats.length > 0 ? (
                <div mix={gameLogSummaryStripStyles}>
                  {totals.pa > 0 ? (
                    <Badge>
                      {totals.hits}-{totals.pa}
                      {battingAvg ? ` (${battingAvg})` : ""}
                    </Badge>
                  ) : null}
                  {totals.hr > 0 ? <Badge>{totals.hr} HR</Badge> : null}
                  {totals.rbi > 0 ? <Badge>{totals.rbi} RBI</Badge> : null}
                  {totalIp ? <Badge>{totalIp} IP</Badge> : null}
                  {totals.k > 0 ? <Badge>{totals.k} K</Badge> : null}
                  {totals.er > 0 ? <Badge>{totals.er} ER</Badge> : null}
                </div>
              ) : null}
            </div>

            {playerStats.length === 0 ? (
              seasonStat ? (
                <div mix={gameLogStatsStripStyles}>
                  {(
                    [
                      ["GP", seasonStat.games_played],
                      ["PA", seasonStat.plate_appearances],
                      ["H", seasonStat.hits],
                      ["HR", seasonStat.home_runs],
                      ["RBI", seasonStat.rbi],
                      ["R", seasonStat.runs],
                      ["SB", seasonStat.steals],
                      [
                        "IP",
                        seasonStat.innings_pitched_whole !== null ||
                        seasonStat.innings_pitched_partial !== null
                          ? `${seasonStat.innings_pitched_whole ?? 0}.${seasonStat.innings_pitched_partial ?? 0}`
                          : null,
                      ],
                    ] as const
                  )
                    .filter(([, v]) => v !== null && v !== undefined)
                    .map(([label, val]) => (
                      <div key={label} mix={gameLogStatPillStyles}>
                        <small>{label}</small>
                        <strong>{String(val)}</strong>
                      </div>
                    ))}
                </div>
              ) : (
                <Text tone="muted">No recorded match box-score stats yet.</Text>
              )
            ) : (
              <TableContainer>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Match</TableHead>
                      <TableHead style={numCellStyle}>PA</TableHead>
                      <TableHead style={numCellStyle}>H</TableHead>
                      <TableHead style={numCellStyle}>HR</TableHead>
                      <TableHead style={numCellStyle}>RBI</TableHead>
                      <TableHead style={numCellStyle}>IP</TableHead>
                      <TableHead style={numCellStyle}>K</TableHead>
                      <TableHead style={numCellStyle}>ER</TableHead>
                      <TableHead style={numCellStyle}>E</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {playerStats.map((r) => {
                      const match = matchById.get(r.match_id);
                      const isTeamA = match
                        ? match.team_a_id === r.team_id
                        : true;
                      const oppId = match
                        ? isTeamA
                          ? match.team_b_id
                          : match.team_a_id
                        : null;
                      const oppTeam =
                        oppId !== null ? teamById.get(oppId) : undefined;
                      const oppLogo =
                        oppId !== null
                          ? teamLogoUrl(archive, oppId, "small")
                          : null;
                      const myScore = match
                        ? isTeamA
                          ? match.team_a_score
                          : match.team_b_score
                        : null;
                      const oppScore = match
                        ? isTeamA
                          ? match.team_b_score
                          : match.team_a_score
                        : null;
                      const resultCode =
                        myScore !== null && oppScore !== null
                          ? myScore > oppScore
                            ? "W"
                            : myScore < oppScore
                              ? "L"
                              : "T"
                          : null;
                      const stadium =
                        match?.location_id !== null &&
                        match?.location_id !== undefined
                          ? locationById.get(match.location_id)?.name
                          : null;
                      const battingRow = matchBattingByMatchId.get(r.match_id);
                      const playedTeam =
                        r.team_id !== player.team_id
                          ? teamById.get(r.team_id)
                          : undefined;
                      const ipStr =
                        r.innings_pitched_whole === null &&
                        r.innings_pitched_partial === null
                          ? "-"
                          : `${r.innings_pitched_whole ?? 0}.${r.innings_pitched_partial ?? 0}`;
                      const hitsVal = r.hits ?? 0;
                      const hrVal = r.home_runs ?? 0;
                      const rbiVal = r.rbi ?? 0;
                      const errVal = r.errors ?? 0;

                      return (
                        <TableRow key={`${r.match_id}-${r.player_id}`}>
                          <TableCell>
                            <a
                              href={`${basePath}/matches/${r.match_id}`}
                              mix={gameLogMatchLinkStyles}
                            >
                              {resultCode ? (
                                <span
                                  data-result={resultCode}
                                  mix={gameLogResultBadgeStyles}
                                >
                                  {resultCode}
                                </span>
                              ) : null}
                              <div style="display:flex;flex-direction:column;gap:0.15rem;min-width:0">
                                <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap">
                                  {myScore !== null && oppScore !== null ? (
                                    <strong style="font-variant-numeric:tabular-nums">
                                      {myScore}–{oppScore}
                                    </strong>
                                  ) : null}
                                  <span style="font-size:0.78rem;color:var(--hui-muted)">
                                    vs
                                  </span>
                                  {oppLogo ? (
                                    <img
                                      src={oppLogo}
                                      alt=""
                                      width="22"
                                      height="22"
                                      mix={teamEmblemSmallStyles}
                                    />
                                  ) : null}
                                  <strong data-opp-name>
                                    {oppTeam?.name ??
                                      `Match #${seasonMatchNumber(archive, r.match_id)}`}
                                  </strong>
                                  {match?.label ? (
                                    <Badge>{match.label}</Badge>
                                  ) : null}
                                </div>
                                <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;font-size:0.74rem;color:var(--hui-muted)">
                                  <span>
                                    Match #
                                    {seasonMatchNumber(archive, r.match_id)}
                                  </span>
                                  {battingRow?.fielding_position ? (
                                    <span>
                                      {battingRow.fielding_position} #
                                      {battingRow.batting_order}
                                      {battingRow.is_starred ? " ★" : ""}
                                    </span>
                                  ) : null}
                                  {stadium ? <span>{stadium}</span> : null}
                                  {playedTeam ? (
                                    <span>with {playedTeam.abbreviation}</span>
                                  ) : null}
                                </div>
                              </div>
                            </a>
                          </TableCell>
                          <TableCell style={numCellStyle}>
                            {formatStat(r.plate_appearances)}
                          </TableCell>
                          <TableCell
                            style={
                              hitsVal >= 3
                                ? `${numCellStyle};color:var(--hui-accent);font-weight:800`
                                : numCellStyle
                            }
                          >
                            {formatStat(r.hits)}
                          </TableCell>
                          <TableCell
                            style={
                              hrVal > 0
                                ? `${numCellStyle};color:var(--hui-accent);font-weight:800`
                                : numCellStyle
                            }
                          >
                            {formatStat(r.home_runs)}
                          </TableCell>
                          <TableCell
                            style={
                              rbiVal >= 3
                                ? `${numCellStyle};color:var(--hui-accent);font-weight:800`
                                : numCellStyle
                            }
                          >
                            {formatStat(r.rbi)}
                          </TableCell>
                          <TableCell style={numCellStyle}>{ipStr}</TableCell>
                          <TableCell style={numCellStyle}>
                            {formatStat(r.strikeouts)}
                          </TableCell>
                          <TableCell style={numCellStyle}>
                            {formatStat(r.earned_runs)}
                          </TableCell>
                          <TableCell
                            style={
                              errVal > 0
                                ? `${numCellStyle};color:#fca5a5;font-weight:800`
                                : numCellStyle
                            }
                          >
                            {formatStat(r.errors)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    <TableRow style="font-weight:800;border-top:2px solid var(--hui-border)">
                      <TableCell>Total ({playerStats.length})</TableCell>
                      <TableCell style={numCellStyle}>
                        {totals.pa || "-"}
                      </TableCell>
                      <TableCell style={numCellStyle}>
                        {totals.hits || "-"}
                      </TableCell>
                      <TableCell style={numCellStyle}>
                        {totals.hr || "-"}
                      </TableCell>
                      <TableCell style={numCellStyle}>
                        {totals.rbi || "-"}
                      </TableCell>
                      <TableCell style={numCellStyle}>
                        {totalIp ?? "-"}
                      </TableCell>
                      <TableCell style={numCellStyle}>
                        {totals.k || "-"}
                      </TableCell>
                      <TableCell style={numCellStyle}>
                        {totals.er || "-"}
                      </TableCell>
                      <TableCell style={numCellStyle}>
                        {totals.err || "-"}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Stack>
        </Panel>
      </SluggersPageShell>
    );
  };
}

export function SluggersMatchesPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      basePath: string;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
    } = handle.props;
    const days = archive.matchDays.toSorted(
      (a, b) => (a.order_in_season ?? 99) - (b.order_in_season ?? 99),
    );
    const matchesByDay = new Map<
      number | null,
      SluggersLeagueArchive["matches"][number][]
    >();
    for (const m of archive.matches) {
      const list = matchesByDay.get(m.match_day_id) ?? [];
      list.push(m);
      matchesByDay.set(m.match_day_id, list);
    }

    return (
      <SluggersPageShell
        title="Matches"
        activeNavId="matches"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Heading level={1}>Matches ({archive.matches.length})</Heading>
        </div>

        {days.map((day) => {
          const dayMatches = matchesByDay.get(day.id) ?? [];
          if (dayMatches.length === 0) return null;
          return (
            <Stack key={day.id}>
              <Inline>
                <Heading level={2}>{day.name ?? `Match Day ${day.id}`}</Heading>
                {day.date ? (
                  <Text tone="muted">{formatDate(day.date)}</Text>
                ) : null}
              </Inline>
              <div mix={matchCardListStyles}>
                {dayMatches.map((m) => (
                  <MatchCard
                    key={m.id}
                    match={m}
                    archive={archive}
                    basePath={basePath}
                  />
                ))}
              </div>
            </Stack>
          );
        })}
      </SluggersPageShell>
    );
  };
}

export function SluggersMatchDetailPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      matchId: number;
      basePath: string;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      matchId,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
    } = handle.props;
    const match = archive.matches.find((m) => m.id === matchId);
    if (!match) {
      return (
        <SluggersPageShell
          title="Match not found"
          activeNavId="matches"
          basePath={basePath}
          archive={archive}
          leagueBasePath={leagueBasePath}
          allSeasons={allSeasons}
          activeSeasonId={activeSeasonId}
          showManage={showManage}
        >
          <Notice tone="danger">Match #{matchId} was not found.</Notice>
        </SluggersPageShell>
      );
    }

    const teamA = archive.teams.find((t) => t.id === match.team_a_id);
    const teamB = archive.teams.find((t) => t.id === match.team_b_id);
    const logoA = teamLogoUrl(archive, match.team_a_id, "large");
    const logoB = teamLogoUrl(archive, match.team_b_id, "large");
    const loc =
      match.location_id !== null
        ? archive.matchLocations.find((l) => l.id === match.location_id)
        : undefined;
    const playerById = new Map(archive.players.map((p) => [p.id, p]));

    const frozenOrders = archive.matchBattingOrders.filter(
      (o) => o.match_id === match.id,
    );
    const buildField = (tid: number): FieldPlayer[] =>
      frozenOrders
        .filter(
          (o) => o.team_id === tid && isBaseballPosition(o.fielding_position),
        )
        .map((o) => {
          const p = playerById.get(o.player_id);
          return {
            id: String(o.player_id),
            name: p?.name ?? `#${o.player_id}`,
            position: o.fielding_position as BaseballPosition,
            image: playerHeadshotUrl(p?.image_url ?? null),
            detail: `#${o.batting_order}`,
          };
        });

    const fieldA = buildField(match.team_a_id);
    const fieldB = buildField(match.team_b_id);
    const boxStats = archive.matchPlayerStats.filter(
      (s) => s.match_id === match.id,
    );
    const matchNum = seasonMatchNumber(archive, match.id);

    return (
      <SluggersPageShell
        title={`Match #${matchNum}`}
        activeNavId="matches"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Inline>
            {logoA ? (
              <img src={logoA} alt="" mix={teamBannerLogoStyles} />
            ) : null}
            <Stack>
              <Heading level={1}>
                {teamA?.name ?? `Team ${match.team_a_id}`}{" "}
                {formatStat(match.team_a_score)} –{" "}
                {formatStat(match.team_b_score)}{" "}
                {teamB?.name ?? `Team ${match.team_b_id}`}
              </Heading>
              <Text tone="muted">
                Match #{matchNum} ({match.state}), {loc?.name ?? "TBD Stadium"}
                {match.scheduled_date
                  ? `, ${formatDate(match.scheduled_date)}`
                  : ""}
              </Text>
            </Stack>
            {logoB ? (
              <img src={logoB} alt="" mix={teamBannerLogoStyles} />
            ) : null}
          </Inline>
          <a href={`${basePath}/matches`} mix={linkStyles}>
            ← All matches
          </a>
        </div>

        {fieldA.length > 0 || fieldB.length > 0 ? (
          <div mix={twoColFieldsStyles}>
            <Panel>
              <Stack>
                <Heading level={2}>
                  {teamA?.name ?? "Team A"} (Frozen Lineup)
                </Heading>
                <BaseballField
                  label={`${teamA?.name ?? "Team A"} frozen defense`}
                  players={fieldA}
                />
              </Stack>
            </Panel>
            <Panel>
              <Stack>
                <Heading level={2}>
                  {teamB?.name ?? "Team B"} (Frozen Lineup)
                </Heading>
                <BaseballField
                  label={`${teamB?.name ?? "Team B"} frozen defense`}
                  players={fieldB}
                />
              </Stack>
            </Panel>
          </div>
        ) : (
          <Notice tone="neutral">
            No frozen match lineup recorded for Match #{matchNum}.
          </Notice>
        )}

        <Panel>
          <Stack>
            <Heading level={2}>Recorded Box Score ({boxStats.length})</Heading>
            {boxStats.length === 0 ? (
              <Text tone="muted">No player statistics recorded.</Text>
            ) : (
              <TableContainer>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Team</TableHead>
                      <TableHead>Player</TableHead>
                      <TableHead>PA</TableHead>
                      <TableHead>H</TableHead>
                      <TableHead>HR</TableHead>
                      <TableHead>RBI</TableHead>
                      <TableHead>IP</TableHead>
                      <TableHead>K</TableHead>
                      <TableHead>ER</TableHead>
                      <TableHead>E</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {boxStats.map((r) => {
                      const p = playerById.get(r.player_id);
                      const t = r.team_id === match.team_a_id ? teamA : teamB;
                      const avatar = playerHeadshotUrl(p?.image_url ?? null);
                      return (
                        <TableRow key={`${r.match_id}-${r.player_id}`}>
                          <TableCell>{t?.abbreviation ?? r.team_id}</TableCell>
                          <TableCell>
                            {avatar ? (
                              <img
                                src={avatar}
                                alt=""
                                width="28"
                                height="28"
                                mix={avatarSmallStyles}
                              />
                            ) : null}
                            <a
                              href={`${basePath}/players/${r.player_id}`}
                              mix={linkStyles}
                            >
                              {p?.name ?? `#${r.player_id}`}
                            </a>
                          </TableCell>
                          <TableCell>
                            {formatStat(r.plate_appearances)}
                          </TableCell>
                          <TableCell>{formatStat(r.hits)}</TableCell>
                          <TableCell>{formatStat(r.home_runs)}</TableCell>
                          <TableCell>{formatStat(r.rbi)}</TableCell>
                          <TableCell>
                            {r.innings_pitched_whole === null &&
                            r.innings_pitched_partial === null
                              ? "-"
                              : `${r.innings_pitched_whole ?? 0}.${r.innings_pitched_partial ?? 0}`}
                          </TableCell>
                          <TableCell>{formatStat(r.strikeouts)}</TableCell>
                          <TableCell>{formatStat(r.earned_runs)}</TableCell>
                          <TableCell>{formatStat(r.errors)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Stack>
        </Panel>
      </SluggersPageShell>
    );
  };
}

export function SluggersDraftPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      basePath: string;
      actorUserId?: number | null;
      isCommissioner?: boolean;
      myPreMoves?: readonly number[];
      notice?: string | null;
      error?: string | null;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
      actorUserId = null,
      isCommissioner = false,
      myPreMoves = [],
      notice,
      error,
    } = handle.props;
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));
    const playerById = new Map(archive.players.map((p) => [p.id, p]));
    const picks = archive.typedEvents
      .filter(
        (ev): ev is Extract<typeof ev, { event_type: "draft" }> =>
          ev.event_type === "draft",
      )
      .map((ev) => ({
        event_id: ev.id,
        player_id: ev.payload.player_id,
        team_id: ev.payload.team_id,
        pick_number: ev.payload.pick_number,
      }))
      .toSorted((a, b) => a.pick_number - b.pick_number);

    const season = archive.seasons[0];
    const draftBoot =
      season?.state === "drafting"
        ? buildDraftBootPayload({
            archive,
            basePath,
            actorUserId,
            isCommissioner,
            myPreMoves,
          })
        : null;

    return (
      <SluggersPageShell
        title="Draft"
        activeNavId="draft"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {draftBoot ? (
          <SluggersDraftRoom initial={draftBoot} />
        ) : (
          <>
            <div mix={headerRowStyles}>
              <Heading level={1}>Draft Board ({picks.length} picks)</Heading>
            </div>
            <Panel>
              <TableContainer>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pick</TableHead>
                      <TableHead>Team</TableHead>
                      <TableHead>Player</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {picks.map((pick) => {
                      const t = teamById.get(pick.team_id);
                      const tLogo = teamLogoUrl(archive, pick.team_id, "small");
                      const p = playerById.get(pick.player_id);
                      const avatar = playerHeadshotUrl(p?.image_url ?? null);
                      return (
                        <TableRow key={pick.event_id}>
                          <TableCell>
                            <strong>#{pick.pick_number}</strong>
                          </TableCell>
                          <TableCell>
                            <Inline>
                              {tLogo ? (
                                <img
                                  src={tLogo}
                                  alt=""
                                  width="24"
                                  height="24"
                                  mix={teamEmblemSmallStyles}
                                />
                              ) : null}
                              {t ? (
                                <a
                                  href={`${basePath}/teams/${t.id}`}
                                  mix={linkStyles}
                                >
                                  {t.name}
                                </a>
                              ) : (
                                `Team ${pick.team_id}`
                              )}
                            </Inline>
                          </TableCell>
                          <TableCell>
                            {avatar ? (
                              <img
                                src={avatar}
                                alt=""
                                width="28"
                                height="28"
                                mix={avatarSmallStyles}
                              />
                            ) : null}
                            {p ? (
                              <a
                                href={`${basePath}/players/${p.id}`}
                                mix={linkStyles}
                              >
                                {p.name}
                              </a>
                            ) : (
                              `Player ${pick.player_id}`
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </Panel>
          </>
        )}
      </SluggersPageShell>
    );
  };
}

export function SluggersTradesPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      basePath: string;
      actorUserId?: number | null;
      isCommissioner?: boolean;
      myPreMoves?: readonly number[];
      notice?: string | null;
      error?: string | null;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
      actorUserId = null,
      isCommissioner = false,

      notice,
      error,
    } = handle.props;
    const userById = new Map(archive.users.map((u) => [u.id, u]));
    const teamByUserId = new Map(archive.teams.map((t) => [t.user_id, t]));
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));
    const playerById = new Map(archive.players.map((p) => [p.id, p]));

    return (
      <SluggersPageShell
        title="Trades"
        activeNavId="trades"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Stack>
            <Heading level={1}>Trade History ({archive.trades.length})</Heading>
            <Text tone="muted">
              {archive.trades.filter((t) => t.status === "accepted").length}{" "}
              accepted,{" "}
              {archive.trades.filter((t) => t.status === "denied").length}{" "}
              denied,{" "}
              {archive.trades.filter((t) => t.status === "cancelled").length}{" "}
              cancelled
            </Text>
          </Stack>
        </div>

        <SluggersTradeActionPanel
          archive={archive}
          basePath={basePath}
          actorUserId={actorUserId}
          isCommissioner={isCommissioner}
          notice={notice}
          error={error}
        />

        <div mix={tradeListStyles}>
          {archive.trades.map((tr) => {
            const moved = archive.tradePlayers.filter(
              (tp) => tp.trade_id === tr.id,
            );
            const fromTeam =
              teamByUserId.get(tr.from_user_id) ??
              (moved[0]?.from_team_id != null
                ? teamById.get(moved[0].from_team_id)
                : undefined);
            const toTeam =
              tr.to_user_id !== null
                ? (teamByUserId.get(tr.to_user_id) ??
                  (moved[0]?.to_team_id != null
                    ? teamById.get(moved[0].to_team_id)
                    : undefined))
                : undefined;
            const fromLogo = fromTeam
              ? teamLogoUrl(archive, fromTeam.id, "small")
              : null;
            const toLogo = toTeam
              ? teamLogoUrl(archive, toTeam.id, "small")
              : null;

            const sentByFrom = moved.filter(
              (tp) => !fromTeam || tp.from_team_id === fromTeam.id,
            );
            const sentByTo = moved.filter(
              (tp) => fromTeam && tp.from_team_id !== fromTeam.id,
            );

            const renderChips = (items: typeof moved) =>
              items.length === 0 ? (
                <Text tone="muted">No players</Text>
              ) : (
                <Inline>
                  {items.map((tp) => {
                    const p = playerById.get(tp.player_id);
                    const avatar = playerHeadshotUrl(p?.image_url ?? null);
                    return (
                      <a
                        key={`${tp.trade_id}-${tp.player_id}`}
                        href={`${basePath}/players/${tp.player_id}`}
                        mix={playerChipStyles}
                      >
                        {avatar ? (
                          <img
                            src={avatar}
                            alt=""
                            width="34"
                            height="34"
                            mix={avatarChipStyles}
                          />
                        ) : null}
                        <span>{p?.name ?? `#${tp.player_id}`}</span>
                      </a>
                    );
                  })}
                </Inline>
              );

            return (
              <article
                key={tr.id}
                mix={tradeCardBaseStyles}
                style={tradeCardStatusStyles[tr.status] ?? ""}
              >
                <span mix={tradeStampStyles}>{tr.status}</span>
                <Inline>
                  <strong style="font-family:var(--hui-font-display);font-size:0.9rem">
                    Trade #{tr.id}
                  </strong>
                  {tr.week !== null ? <Badge>Week {tr.week}</Badge> : null}
                  {tr.created_at ? (
                    <Text tone="muted">{formatDate(tr.created_at)}</Text>
                  ) : null}
                  {tr.note ? <Text tone="muted">{tr.note}</Text> : null}
                </Inline>

                <div mix={tradeSidesGridStyles}>
                  <div mix={tradeSideBoxStyles}>
                    <Inline>
                      {fromLogo ? (
                        <img
                          src={fromLogo}
                          alt=""
                          width="28"
                          height="28"
                          mix={teamEmblemSmallStyles}
                        />
                      ) : null}
                      {fromTeam ? (
                        <a
                          href={`${basePath}/teams/${fromTeam.id}`}
                          mix={linkStyles}
                        >
                          {fromTeam.name}
                        </a>
                      ) : (
                        <strong>
                          {userById.get(tr.from_user_id)?.name ??
                            `User ${tr.from_user_id}`}
                        </strong>
                      )}
                      <Text tone="muted">
                        ({userById.get(tr.from_user_id)?.name ?? "-"}) sends:
                      </Text>
                    </Inline>
                    {renderChips(sentByFrom)}
                  </div>

                  <div style="text-align:center;font-size:1.4rem;font-weight:800;color:var(--hui-accent)">
                    ⇄
                  </div>

                  <div mix={tradeSideBoxStyles}>
                    <Inline>
                      {toLogo ? (
                        <img
                          src={toLogo}
                          alt=""
                          width="28"
                          height="28"
                          mix={teamEmblemSmallStyles}
                        />
                      ) : null}
                      {toTeam ? (
                        <a
                          href={`${basePath}/teams/${toTeam.id}`}
                          mix={linkStyles}
                        >
                          {toTeam.name}
                        </a>
                      ) : (
                        <strong>
                          {tr.to_user_id !== null
                            ? (userById.get(tr.to_user_id)?.name ??
                              `User ${tr.to_user_id}`)
                            : "Free Agents"}
                        </strong>
                      )}
                      <Text tone="muted">
                        {tr.to_user_id !== null
                          ? `(${userById.get(tr.to_user_id)?.name ?? "-"}) sends:`
                          : "sends:"}
                      </Text>
                    </Inline>
                    {renderChips(sentByTo)}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </SluggersPageShell>
    );
  };
}

export function SluggersEventsPage(
  handle: Handle<
    {
      archive: SluggersLeagueArchive;
      basePath: string;
    } & LeagueSeasonProps
  >,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      allSeasons,
      activeSeasonId,
      showManage,
    } = handle.props;
    const playerById = new Map(archive.players.map((p) => [p.id, p]));
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));

    return (
      <SluggersPageShell
        title="Events"
        activeNavId="events"
        basePath={basePath}
        archive={archive}
        leagueBasePath={leagueBasePath}
        allSeasons={allSeasons}
        activeSeasonId={activeSeasonId}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Heading level={1}>
            League Events ({archive.typedEvents.length})
          </Heading>
        </div>
        <Panel>
          <TableContainer>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Details</TableHead>
                  <TableHead>Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {archive.typedEvents.slice(0, 150).map((ev) => {
                  let detail: RemixNode = "-";
                  switch (ev.event_type) {
                    case "draft": {
                      const dr = ev.payload;
                      const p = playerById.get(dr.player_id);
                      const t = teamById.get(dr.team_id);
                      const avatar = playerHeadshotUrl(p?.image_url ?? null);
                      const logo = teamLogoUrl(archive, dr.team_id, "small");
                      detail = (
                        <Inline>
                          <span>Pick #{dr.pick_number}:</span>
                          {avatar ? (
                            <img
                              src={avatar}
                              alt=""
                              width="24"
                              height="24"
                              mix={avatarSmallStyles}
                              style="margin-right:0"
                            />
                          ) : null}
                          <a
                            href={`${basePath}/players/${dr.player_id}`}
                            mix={linkStyles}
                          >
                            {p?.name ?? dr.player_id}
                          </a>
                          <span>→</span>
                          {logo ? (
                            <img
                              src={logo}
                              alt=""
                              width="22"
                              height="22"
                              mix={teamEmblemSmallStyles}
                            />
                          ) : null}
                          <a
                            href={`${basePath}/teams/${dr.team_id}`}
                            mix={linkStyles}
                          >
                            {t?.name ?? dr.team_id}
                          </a>
                        </Inline>
                      );
                      break;
                    }
                    case "match_state_change": {
                      const mc = ev.payload;
                      detail =
                        mc.match_id !== null ? (
                          <a
                            href={`${basePath}/matches/${mc.match_id}`}
                            mix={linkStyles}
                          >
                            Match #{seasonMatchNumber(archive, mc.match_id)}:{" "}
                            {mc.from_state ?? "none"} → {mc.to_state}
                          </a>
                        ) : (
                          <span>
                            Match: {mc.from_state ?? "none"} → {mc.to_state}
                          </span>
                        );
                      break;
                    }
                    case "season_state_change": {
                      const sc = ev.payload;
                      detail = `Season ${ev.season_id}: ${sc.from_state ?? "none"} → ${sc.to_state}`;
                      break;
                    }
                    case "trade": {
                      const tc = ev.payload;
                      detail = (
                        <a href={`${basePath}/trades`} mix={linkStyles}>
                          Trade #{tc.trade_id}: {tc.action}
                        </a>
                      );
                      break;
                    }
                    case "trade_preferences_update": {
                      const tp = ev.payload;
                      const t = tp.team_id ? teamById.get(tp.team_id) : null;
                      detail = t
                        ? `${t.name} updated trade block`
                        : "Updated trade preferences";
                      break;
                    }
                    case "lineup_update": {
                      const t = teamById.get(ev.payload.team_id);
                      detail = t ? (
                        <a href={`${basePath}/teams/${t.id}`} mix={linkStyles}>
                          {t.name} updated starting lineup
                        </a>
                      ) : (
                        `Team #${ev.payload.team_id} updated lineup`
                      );
                      break;
                    }
                    case "roster_edit": {
                      const p = playerById.get(ev.payload.player_id);
                      detail =
                        ev.payload.summary ??
                        `Roster edit for ${p?.name ?? `#${ev.payload.player_id}`}`;
                      break;
                    }
                  }
                  return (
                    <TableRow key={ev.id}>
                      <TableCell>#{ev.id}</TableCell>
                      <TableCell>
                        <Badge>{ev.event_type}</Badge>
                      </TableCell>
                      <TableCell>{detail}</TableCell>
                      <TableCell>{formatDate(ev.created_at)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Panel>
      </SluggersPageShell>
    );
  };
}
