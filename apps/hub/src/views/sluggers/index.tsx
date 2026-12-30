import {
  BaseballField,
  type BaseballPosition,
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

const cardGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(19rem, 1fr))",
  gap: space(1.5),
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
  background: "rgba(59, 100, 168, 0.72)",
  border: `1.5px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  textDecoration: "none",
  color: tokens.ink,
  boxShadow: "0 3px 0 rgba(0,0,0,0.16)",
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
  background: "rgba(17, 45, 112, 0.48)",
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
  background: "rgba(17, 45, 112, 0.55)",
  border: "1.5px solid rgba(255,255,255,0.35)",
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
  background: "rgba(17, 45, 112, 0.34)",
  borderRadius: tokens.control.radius,
  border: "1px solid rgba(255,255,255,0.18)",
});

const playerChipStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.45rem",
  padding: "0.25rem 0.65rem 0.25rem 0.25rem",
  background: "rgba(59, 100, 168, 0.85)",
  border: "1.5px solid rgba(255,255,255,0.35)",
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

const statGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(9.5rem, 1fr))",
  gap: space(1),
});

const statCellStyles = css({
  padding: `${space(0.75)} ${space(1)}`,
  background: tokens.elevated,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  display: "flex",
  flexDirection: "column",
  gap: "0.15rem",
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
  background: "rgba(22, 46, 94, 0.62)",
  border: `1.5px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  boxShadow: "0 3px 0 rgba(0, 0, 0, 0.16)",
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
  border: `1.5px solid ${tokens.border}`,
  background: "rgba(15, 31, 64, 0.45)",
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
                    style={`border-top: 4px solid ${preset.swatch}`}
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
  }>,
) {
  return () => {
    const { leagues, viewer, createdSlug } = handle.props;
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
  handle: Handle<{
    league: SluggersLeagueRow;
    archive: SluggersLeagueArchive;
    basePath: string;
    origin: string;
    members: readonly SluggersMembershipRow[];
    invites: readonly SluggersInviteRow[];
    viewerRole: SluggersRole | null;
    createdInviteCode?: string | null;
    savedNotice?: boolean;
  }>,
) {
  return () => {
    const {
      league,
      archive,
      basePath,
      origin,
      members,
      invites,
      viewerRole,
      createdInviteCode,
      savedNotice,
    } = handle.props;
    return (
      <SluggersPageShell
        title="Manage"
        activeNavId="manage"
        basePath={basePath}
        archive={archive}
        showManage
      >
        <div mix={headerRowStyles}>
          <Stack>
            <Heading level={1}>{league.name} Settings &amp; Invites</Heading>
            <Text tone="muted">
              /{league.slug} ({viewerRole ?? "none"})
            </Text>
          </Stack>
          <a href={`${basePath}/`} mix={linkStyles}>
            ← Back to league
          </a>
        </div>

        {savedNotice ? (
          <Notice tone="success">League settings saved.</Notice>
        ) : null}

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
            <form method="post" action={`${basePath}/manage/settings`}>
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
            <form method="post" action={`${basePath}/manage/invites`}>
              <div mix={formRowStyles}>
                <Field id="invite-role" label="Role">
                  <select id="invite-role" name="role">
                    <option value="manager">Manager (edit team lineup)</option>
                    <option value="viewer">Viewer (read-only access)</option>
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
                          <a href={`/invite/${inv.code}`} mix={linkStyles}>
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
                      <TableCell>{m.handle ? `@${m.handle}` : m.did}</TableCell>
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
      </SluggersPageShell>
    );
  };
}

function SluggersPageShell(
  handle: Handle<{
    title: string;
    activeNavId: string;
    basePath: string;
    archive: SluggersLeagueArchive;
    showManage?: boolean;
    children?: RemixNode;
  }>,
) {
  return () => {
    const { title, activeNavId, basePath, archive, showManage, children } =
      handle.props;
    const leagueName = archive.meta?.name ?? "Lil' Slug Crew";
    const leagueEmoji = archive.meta?.emoji || DEFAULT_LEAGUE_EMOJI;
    const themePreset = resolveSluggersTheme(archive.meta?.theme);

    return (
      <html
        lang="en"
        data-rmx-document
        mix={[sluggersThemeMixin, themeRoot, docStyles]}
        style={`--sluggers-bg:${themePreset.bg};--sluggers-header-bg:${themePreset.headerBg};--hui-surface:${themePreset.surface};--hui-surface-raised:${themePreset.surfaceRaised};--hui-accent:${themePreset.accent}`}
      >
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>
            {title} - {leagueName}
          </title>
          <link rel="stylesheet" href="/fonts.css" />
        </head>
        <body>
          <header data-topbar-shell mix={topbarShellStyles}>
            <div data-topbar mix={topbarInnerStyles}>
              <Inline>
                <a
                  href="/"
                  style="font-size:0.85rem;color:var(--hui-muted);text-decoration:none"
                >
                  Leagues /
                </a>
                <a href={basePath || "/"} data-brand mix={brandLinkStyles}>
                  <span>{leagueEmoji}</span>
                  <span>{leagueName}</span>
                </a>
              </Inline>
              <nav aria-label="League navigation" mix={topNavStyles}>
                {NAV_ITEMS.map((item) => (
                  <a
                    key={item.id}
                    href={`${basePath}${item.path}`}
                    aria-current={activeNavId === item.id ? "page" : undefined}
                  >
                    {item.label}
                  </a>
                ))}
                {showManage ? (
                  <a
                    href={`${basePath}/manage`}
                    aria-current={activeNavId === "manage" ? "page" : undefined}
                  >
                    Manage
                  </a>
                ) : null}
              </nav>
            </div>
          </header>
          <main mix={mainContainerStyles}>{children}</main>
        </body>
      </html>
    );
  };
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
            {loc?.name ??
              (m.state === "upcoming" ? "Upcoming" : `Match #${m.id}`)}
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
  handle: Handle<{
    archive: SluggersLeagueArchive;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, basePath, showManage } = handle.props;
    const confById = new Map(archive.conferences.map((c) => [c.id, c]));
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

    return (
      <SluggersPageShell
        title="Home"
        activeNavId="overview"
        basePath={basePath}
        archive={archive}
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
          </>
        )}
      </SluggersPageShell>
    );
  };
}

export function SluggersTeamsPage(
  handle: Handle<{
    archive: SluggersLeagueArchive;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, basePath, showManage } = handle.props;
    const standingById = new Map(archive.standings.map((s) => [s.teamId, s]));
    const confById = new Map(archive.conferences.map((c) => [c.id, c]));
    const playerById = new Map(archive.players.map((p) => [p.id, p]));
    const playerCountByTeam = new Map<number, number>();
    for (const p of archive.players) {
      if (p.team_id !== null) {
        playerCountByTeam.set(
          p.team_id,
          (playerCountByTeam.get(p.team_id) ?? 0) + 1,
        );
      }
    }

    return (
      <SluggersPageShell
        title="Teams"
        activeNavId="teams"
        basePath={basePath}
        archive={archive}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Heading level={1}>Teams ({archive.teams.length})</Heading>
        </div>
        <div mix={cardGridStyles}>
          {archive.teams.map((t) => {
            const st = standingById.get(t.id);
            const conf =
              t.conference_id !== null
                ? confById.get(t.conference_id)
                : undefined;
            const captain =
              t.captain_id !== null ? playerById.get(t.captain_id) : undefined;
            const bannerLogo = teamLogoUrl(archive, t.id, "large");
            return (
              <Panel key={t.id}>
                <Stack>
                  {bannerLogo ? (
                    <a href={`${basePath}/teams/${t.id}`}>
                      <img
                        src={bannerLogo}
                        alt={t.name}
                        mix={teamBannerLogoStyles}
                      />
                    </a>
                  ) : null}
                  <Inline>
                    <a href={`${basePath}/teams/${t.id}`} mix={linkStyles}>
                      {t.name}
                    </a>
                    <Badge>{t.abbreviation}</Badge>
                  </Inline>
                  <Text tone="muted">
                    {st
                      ? `${st.wins}-${st.losses}${st.ties ? `-${st.ties}` : ""}`
                      : "0-0"}{" "}
                    ({st?.managerName ?? "Manager"},{" "}
                    {playerCountByTeam.get(t.id) ?? 0} players)
                  </Text>
                  <Inline>
                    {conf ? <Badge>{conf.name}</Badge> : null}
                    {captain ? <Badge>Captain: {captain.name}</Badge> : null}
                  </Inline>
                </Stack>
              </Panel>
            );
          })}
        </div>
      </SluggersPageShell>
    );
  };
}

export function SluggersTeamDetailPage(
  handle: Handle<{
    archive: SluggersLeagueArchive;
    teamId: number;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, teamId, basePath, showManage } = handle.props;
    const team = archive.teams.find((t) => t.id === teamId);
    if (!team) {
      return (
        <SluggersPageShell
          title="Team not found"
          activeNavId="teams"
          basePath={basePath}
          archive={archive}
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
      </SluggersPageShell>
    );
  };
}

export function SluggersPlayersPage(
  handle: Handle<{
    archive: SluggersLeagueArchive;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, basePath, showManage } = handle.props;
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));
    const statByChar = new Map(archive.stats.map((s) => [s.character, s]));

    return (
      <SluggersPageShell
        title="Players"
        activeNavId="players"
        basePath={basePath}
        archive={archive}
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

export function SluggersPlayerDetailPage(
  handle: Handle<{
    archive: SluggersLeagueArchive;
    playerId: number;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, playerId, basePath, showManage } = handle.props;
    const player = archive.players.find((p) => p.id === playerId);
    if (!player) {
      return (
        <SluggersPageShell
          title="Player not found"
          activeNavId="players"
          basePath={basePath}
          archive={archive}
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
    const positiveChem = chemRows
      .filter((c) => c.relationship === "positive")
      .map((c) =>
        c.character1 === player.stats_character ? c.character2 : c.character1,
      );
    const negativeChem = chemRows
      .filter((c) => c.relationship === "negative")
      .map((c) =>
        c.character1 === player.stats_character ? c.character2 : c.character1,
      );
    const playerStats = archive.matchPlayerStats.filter(
      (s) => s.player_id === player.id,
    );
    const avatar = playerHeadshotUrl(player.image_url);

    return (
      <SluggersPageShell
        title={player.name}
        activeNavId="players"
        basePath={basePath}
        archive={archive}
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
              <div mix={statGridStyles}>
                {(
                  [
                    ["Class", st.character_class],
                    ["Ability", st.ability],
                    [
                      "Throws / Bats",
                      `${st.throwing_arm} / ${st.batting_stance}`,
                    ],
                    ["Trajectory", st.hitting_trajectory],
                    ["Weight", st.weight],
                    ["Batting CSS", st.batting_css],
                    ["Pitching CSS", st.pitching_css],
                    ["Fielding CSS", st.fielding_css],
                    ["Speed CSS", st.speed_css],
                    ["Slap Contact", st.slap_hit_contact_size],
                    ["Charge Contact", st.charge_hit_contact_size],
                    ["Slap Power", st.slap_hit_power],
                    ["Charge Power", st.charge_hit_power],
                    ["Bunting", st.bunting],
                    ["Speed", st.speed],
                    ["Throw Speed", st.throwing_speed],
                    ["Fielding", st.fielding],
                    ["Fastball", st.fastball_speed],
                    ["Curveball", st.curveball_speed],
                    ["Curve / Stamina", `${st.curve} / ${st.stamina}`],
                  ] as const
                ).map(([label, val]) => (
                  <div key={label} mix={statCellStyles}>
                    <span style="font-size:0.72rem;color:var(--hui-muted)">
                      {label}
                    </span>
                    <strong style="font-size:0.95rem">{String(val)}</strong>
                  </div>
                ))}
              </div>
            </Stack>
          </Panel>
        ) : null}

        <Panel>
          <Stack>
            <Heading level={2}>Chemistry</Heading>
            <Text>
              <strong>Positive ({positiveChem.length}):</strong>{" "}
              {positiveChem.length > 0 ? positiveChem.join(", ") : "None"}
            </Text>
            <Text>
              <strong>Negative ({negativeChem.length}):</strong>{" "}
              {negativeChem.length > 0 ? negativeChem.join(", ") : "None"}
            </Text>
          </Stack>
        </Panel>

        <Panel>
          <Stack>
            <Heading level={2}>
              Recorded Match Appearances ({playerStats.length})
            </Heading>
            {playerStats.length === 0 ? (
              <Text tone="muted">No recorded match box-score stats yet.</Text>
            ) : (
              <TableContainer>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Match</TableHead>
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
                    {playerStats.map((r) => (
                      <TableRow key={`${r.match_id}-${r.player_id}`}>
                        <TableCell>
                          <a
                            href={`${basePath}/matches/${r.match_id}`}
                            mix={linkStyles}
                          >
                            Match #{r.match_id}
                          </a>
                        </TableCell>
                        <TableCell>{formatStat(r.plate_appearances)}</TableCell>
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
                    ))}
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
  handle: Handle<{
    archive: SluggersLeagueArchive;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, basePath, showManage } = handle.props;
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
  handle: Handle<{
    archive: SluggersLeagueArchive;
    matchId: number;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, matchId, basePath, showManage } = handle.props;
    const match = archive.matches.find((m) => m.id === matchId);
    if (!match) {
      return (
        <SluggersPageShell
          title="Match not found"
          activeNavId="matches"
          basePath={basePath}
          archive={archive}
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

    return (
      <SluggersPageShell
        title={`Match #${match.id}`}
        activeNavId="matches"
        basePath={basePath}
        archive={archive}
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
                Match #{match.id} ({match.state}), {loc?.name ?? "TBD Stadium"}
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
            No frozen match lineup recorded for Match #{match.id}.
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
  handle: Handle<{
    archive: SluggersLeagueArchive;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, basePath, showManage } = handle.props;
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));
    const playerById = new Map(archive.players.map((p) => [p.id, p]));
    const picks = archive.eventDraft.toSorted(
      (a, b) => a.pick_number - b.pick_number,
    );

    return (
      <SluggersPageShell
        title="Draft"
        activeNavId="draft"
        basePath={basePath}
        archive={archive}
        showManage={showManage}
      >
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
      </SluggersPageShell>
    );
  };
}

export function SluggersTradesPage(
  handle: Handle<{
    archive: SluggersLeagueArchive;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, basePath, showManage } = handle.props;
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

        <div mix={tradeListStyles}>
          {archive.trades.map((tr) => {
            const moved = archive.tradePlayers.filter(
              (tp) => tp.trade_id === tr.id,
            );
            const fromTeam =
              teamByUserId.get(tr.from_user_id) ??
              (moved[0] ? teamById.get(moved[0].from_team_id) : undefined);
            const toTeam =
              teamByUserId.get(tr.to_user_id) ??
              (moved[0] ? teamById.get(moved[0].to_team_id) : undefined);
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
                  <Text tone="muted">{formatDate(tr.created_at)}</Text>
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
                          {userById.get(tr.to_user_id)?.name ??
                            `User ${tr.to_user_id}`}
                        </strong>
                      )}
                      <Text tone="muted">
                        ({userById.get(tr.to_user_id)?.name ?? "-"}) sends:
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
  handle: Handle<{
    archive: SluggersLeagueArchive;
    basePath: string;
    showManage?: boolean;
  }>,
) {
  return () => {
    const { archive, basePath, showManage } = handle.props;
    const draftByEvent = new Map(
      archive.eventDraft.map((e) => [e.event_id, e]),
    );
    const matchByEvent = new Map(
      archive.eventMatchStateChange.map((e) => [e.event_id, e]),
    );
    const seasonByEvent = new Map(
      archive.eventSeasonStateChange.map((e) => [e.event_id, e]),
    );
    const tradeByEvent = new Map(
      archive.eventTrade.map((e) => [e.event_id, e]),
    );
    const playerById = new Map(archive.players.map((p) => [p.id, p]));
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));

    return (
      <SluggersPageShell
        title="Events"
        activeNavId="events"
        basePath={basePath}
        archive={archive}
        showManage={showManage}
      >
        <div mix={headerRowStyles}>
          <Heading level={1}>League Events ({archive.events.length})</Heading>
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
                {archive.events.slice(0, 150).map((ev) => {
                  let detail: RemixNode = "-";
                  const dr = draftByEvent.get(ev.id);
                  const mc = matchByEvent.get(ev.id);
                  const sc = seasonByEvent.get(ev.id);
                  const tc = tradeByEvent.get(ev.id);
                  if (dr) {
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
                  } else if (mc) {
                    detail = (
                      <a
                        href={`${basePath}/matches/${mc.match_id}`}
                        mix={linkStyles}
                      >
                        Match #{mc.match_id}: {mc.from_state ?? "none"} →{" "}
                        {mc.to_state}
                      </a>
                    );
                  } else if (sc) {
                    detail = `Season ${ev.season_id}: ${sc.from_state ?? "none"} → ${sc.to_state}`;
                  } else if (tc) {
                    detail = (
                      <a href={`${basePath}/trades`} mix={linkStyles}>
                        Trade #{tc.trade_id}: {tc.action}
                      </a>
                    );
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
