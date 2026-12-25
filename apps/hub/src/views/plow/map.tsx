import {
  Button,
  Checkbox,
  Input,
  Notice,
  Stack,
  Textarea,
} from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, unsafeHTML, type Handle, type RemixNode } from "remix/component";
import {
  PLOW_CHANGELOG,
  parseChangelog,
  parseInline,
} from "../../plow/changelog.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { layersSection } from "./layers.tsx";
import {
  compactStyles,
  growStyles,
  mutedStyles,
  PLOW_TYPE_COLORS,
  PlowShell,
  SearchBox,
  sectionLabel,
  segmentButtons,
  segmentedStyles,
  SITE_TITLE,
  SOURCE_URL,
  type PlowPublicSource,
} from "./shell.tsx";

function bootJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

// ── Map frame & floating panel ──────────────────────────────────────────

const mapFrameStyles = css({ position: "fixed", inset: 0 });
const mapStyles = css({ width: "100%", height: "100%" });

const floatStyles = css({
  position: "fixed",
  zIndex: 10,
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  backdropFilter: "blur(8px)",
  boxShadow: tokens.overlayShadow,
  color: tokens.ink,
  boxSizing: "border-box",
  "&[hidden], & [hidden]": { display: "none !important" },
});

const panelStyles = css({
  top: space(1.5),
  right: space(1.5),
  width: "20rem",
  maxHeight: `calc(100dvh - ${space(3)} - 5rem)`,
  overflowY: "auto",
  padding: `${space(1.25)} ${space(1.5)}`,
  "& header": { display: "flex", alignItems: "flex-start", gap: space(1) },
  "& h1": { margin: 0, fontSize: "1rem", lineHeight: 1.3 },
  "& h2": { margin: `${space(1)} 0 ${space(0.5)}`, ...sectionLabel },
  "& details": { borderTop: `1px solid ${tokens.border}`, marginTop: space(1) },
  "& summary": {
    listStyle: "none",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    padding: `${space(1)} 0 0`,
    fontWeight: 600,
  },
  "& summary::-webkit-details-marker": { display: "none" },
  "& summary::after": {
    content: '""',
    marginLeft: "auto",
    width: "0.45rem",
    height: "0.45rem",
    borderRight: `2px solid ${tokens.muted}`,
    borderBottom: `2px solid ${tokens.muted}`,
    transform: "rotate(45deg)",
    transition: "transform 120ms",
  },
  "& details[open] > summary::after": { transform: "rotate(-135deg)" },
  "& summary small": {
    fontWeight: 400,
    color: tokens.muted,
    marginLeft: space(1),
  },
  "& details > div": { paddingTop: space(1) },
  "& a": { color: tokens.accent },
  "& [data-menu-toggle]": { display: "none !important" },
  "& [data-search]": { marginTop: space(1) },
  "@media (max-width: 640px)": {
    top: space(1.5),
    left: space(1.5),
    right: space(1.5),
    width: "auto",
    maxHeight: `calc(100dvh - 10rem)`,
    padding: `${space(1)} ${space(1.25)}`,
    "& [data-menu-toggle]": { display: "inline-flex !important" },
    "&[data-collapsed='true'] [data-panel-body]": { display: "none" },
  },
});

// ── Street alerts ───────────────────────────────────────────────────────

/** Bots fill every field; people never see this one. */
const honeypotStyles = css({ position: "absolute", left: "-9999px" });

function alertsSection(signup: string | null): RemixNode {
  return (
    <details id="plow-sec-alerts" open={signup ? true : undefined}>
      <summary>Street alerts</summary>
      <div>
        {signup === "check_email" ? (
          <Notice tone="success">Check your email to confirm.</Notice>
        ) : null}
        <form method="post" action={plowRoutes.signup.href()}>
          <Stack>
            <p mix={[mutedStyles]}>
              Plow alerts for your street are coming. Leave your email and we'll
              let you know.
            </p>
            <Input
              name="email"
              type="email"
              autocomplete="email"
              placeholder="you@example.com"
              required
              aria-label="Email"
            />
            <Input
              name="name"
              autocomplete="name"
              placeholder="Name (optional)"
              aria-label="Name"
            />
            <Textarea
              name="note"
              rows={2}
              maxLength={1000}
              placeholder="Anything you'd like to share? (optional)"
              aria-label="Note"
            />
            <input
              name="website"
              tabIndex={-1}
              autocomplete="off"
              aria-hidden="true"
              mix={[honeypotStyles]}
            />
            <label mix={[checkboxLabelStyles]}>
              <Checkbox name="wants_projects" />
              <span>Also tell me about Jack's other projects</span>
            </label>
            <label mix={[checkboxLabelStyles]}>
              <Checkbox name="wants_siliconharbour" />
              <span>Silicon Harbour tech news</span>
            </label>
            <Button type="submit" variant="primary">
              Email me
            </Button>
          </Stack>
        </form>
      </div>
    </details>
  );
}

// ── Storm, replay & more ────────────────────────────────────────────────

const stormLineStyles = css({
  display: "block",
  marginTop: space(0.5),
  padding: 0,
  border: "none",
  background: "none",
  color: tokens.accent,
  font: "inherit",
  fontSize: "13px",
  fontWeight: 600,
  textAlign: "left",
  cursor: "pointer",
  "&[hidden]": { display: "none" },
  "&:hover": { textDecoration: "underline" },
});

const stormStyles = css({
  "& section + section": { marginTop: space(1.25) },
  "& h3": {
    ...sectionLabel,
    margin: `0 0 ${space(0.5)}`,
  },
  "& ul": {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "grid",
    gap: space(0.75),
  },
  "& li": { display: "grid", gap: "2px", fontSize: "13px" },
  "& p": { margin: `${space(0.5)} 0 0`, fontSize: "13px" },
  "& .muted": { color: tokens.muted, fontSize: "12px" },
  "& .clamp": {
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
  },
  "& .dot": {
    display: "inline-block",
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    marginRight: "6px",
  },
  "& button": {
    padding: 0,
    border: "none",
    background: "none",
    color: tokens.accent,
    font: "inherit",
    cursor: "pointer",
    textDecoration: "underline",
  },
});

const linkListStyles = css({
  display: "flex",
  flexDirection: "column",
  "& > *": {
    padding: `${space(0.625)} 0`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& a": { textDecoration: "none" },
  "& button": {
    background: "none",
    border: "none",
    borderBottom: `1px solid ${tokens.border}`,
    color: tokens.accent,
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
  },
  "& > :last-child": { borderBottom: "none" },
});

const mcpStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(0.5),
  "& input": {
    flex: 1,
    minWidth: 0,
    fontFamily: tokens.font.mono,
    fontSize: "0.75rem",
  },
});

const kofiStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: space(0.75),
  marginTop: space(1.25),
  padding: `${space(0.75)} ${space(1)}`,
  background: "#4d0e0e",
  color: "#ffffff !important",
  fontWeight: 600,
  textDecoration: "none",
  "&:hover": { background: "#6a1414" },
  "& img": { display: "block" },
});

function moreSection(sources: readonly PlowPublicSource[]): RemixNode {
  return (
    <details id="plow-sec-more">
      <summary>Replay &amp; more</summary>
      <div>
        <nav mix={[linkListStyles]} aria-label="More">
          <a class="plow-replay-link" href={plowRoutes.replay.href()}>
            Make a replay video
          </a>
          <button type="button" id="plow-open-changelog">
            What's new
          </button>
          <a href={plowRoutes.apiIndex.href()}>Public API</a>
          <a href={SOURCE_URL}>Source code</a>
        </nav>
        <h2>MCP server</h2>
        <div mix={[mcpStyles]}>
          <Input
            id="plow-mcp-url"
            readOnly
            value={plowRoutes.mcp.href()}
            aria-label="MCP server URL"
          />
          <Button id="plow-mcp-copy" type="button" variant="secondary">
            Copy
          </Button>
        </div>
        <h2>About</h2>
        <p mix={[mutedStyles]}>
          Built by <a href="https://jackharrhy.dev">Jack Harrhy</a>. Vehicle
          positions come from {sources.map((s) => s.name).join(", ")}. Highway
          cameras © Government of Newfoundland and Labrador; webcams by NTV.
          Address search by Nominatim, map data © OpenStreetMap contributors.
        </p>
      </div>
    </details>
  );
}

// ── Bottom dock ─────────────────────────────────────────────────────────

const dockStyles = css({
  bottom: `calc(${space(1.5)} + env(safe-area-inset-bottom))`,
  left: "50%",
  transform: "translateX(-50%)",
  width: `min(28rem, calc(100vw - ${space(3)}))`,
  padding: space(0.75),
  display: "flex",
  flexDirection: "column",
  gap: space(0.625),
  "& [data-row]": { display: "flex", alignItems: "center", gap: space(0.625) },
  "& #plow-coverage": {
    display: "flex",
    flexDirection: "column",
    gap: space(0.625),
    paddingTop: space(0.625),
    borderTop: `1px solid ${tokens.border}`,
  },
  "& #plow-style": { minWidth: "7.5rem" },
  "& input[type=range]": { flex: 1, minWidth: 0 },
  "& select": {
    font: "inherit",
    fontSize: "0.8125rem",
    color: tokens.ink,
    background: tokens.surface,
    border: `1px solid ${tokens.control.border}`,
    borderRadius: 0,
    height: tokens.control.height,
    padding: `0 ${space(0.75)}`,
  },
  "& [data-footer]": { fontSize: "0.75rem", color: tokens.muted },
  "& [data-footer] a": { color: tokens.accent },
  "&[data-collapsed='true'] #plow-coverage": { display: "none" },
  "@media (max-width: 640px)": {
    bottom: 0,
    width: "100vw",
    borderRadius: `${tokens.panel.radius} ${tokens.panel.radius} 0 0`,
    borderBottom: "none",
    paddingBottom: `calc(${space(1)} + env(safe-area-inset-bottom))`,
  },
});

const dockToggleStyles = css({
  flexShrink: 0,
  width: tokens.control.height,
  height: tokens.control.height,
  display: "grid",
  placeItems: "center",
  background: tokens.surface,
  border: `1px solid ${tokens.control.border}`,
  borderRadius: 0,
  cursor: "pointer",
  "&::before": {
    content: '""',
    width: "0.5rem",
    height: "0.5rem",
    borderRight: `2px solid ${tokens.ink}`,
    borderBottom: `2px solid ${tokens.ink}`,
    transform: "translateY(-2px) rotate(45deg)",
  },
  "&[aria-expanded='false']::before": {
    transform: "translateY(2px) rotate(-135deg)",
  },
  "&:hover": { background: tokens.hoverSurface },
});

const rangeStyles = css({
  "& input": { flex: 1, minWidth: 0, fontSize: "0.75rem" },
  "& > span": { color: tokens.muted, fontSize: "0.75rem" },
});

function mapDock(): RemixNode {
  return (
    <section
      id="plow-dock"
      mix={[floatStyles, compactStyles, dockStyles]}
      aria-label="Map mode"
    >
      <div data-row>
        <span mix={[mutedStyles]}>Show</span>
        <div
          role="group"
          aria-label="Map mode"
          mix={[segmentedStyles, growStyles]}
        >
          <button type="button" id="plow-mode-live" aria-pressed="true">
            Plows now
          </button>
          <button type="button" id="plow-mode-coverage" aria-pressed="false">
            Where they've been
          </button>
        </div>
        <button
          type="button"
          id="plow-dock-toggle"
          mix={[dockToggleStyles]}
          aria-controls="plow-coverage"
          aria-expanded="true"
          aria-label="Hide time controls"
          title="Hide time controls"
          hidden
        />
      </div>
      <div id="plow-coverage" hidden>
        <div data-row>
          <div
            role="group"
            aria-label="Coverage window"
            mix={[segmentedStyles, growStyles]}
            id="plow-hours"
          >
            {segmentButtons(
              "data-hours",
              [
                ["6", "6h"],
                ["12", "12h"],
                ["24", "24h"],
                ["48", "48h"],
                ["custom", "Custom"],
              ],
              "24",
            )}
          </div>
          <div
            role="group"
            aria-label="Coverage style"
            mix={[segmentedStyles]}
            id="plow-style"
          >
            {segmentButtons(
              "data-style",
              [
                ["lines", "Lines"],
                ["heatmap", "Heat"],
              ],
              "lines",
            )}
          </div>
        </div>
        <div id="plow-range" data-row mix={[rangeStyles]} hidden>
          <Input id="plow-range-from" type="datetime-local" aria-label="From" />
          <span aria-hidden="true">to</span>
          <Input id="plow-range-to" type="datetime-local" aria-label="To" />
        </div>
        <div data-row>
          <Button id="plow-play" type="button" variant="secondary">
            Play
          </Button>
          <input
            id="plow-time"
            type="range"
            min="0"
            max="1000"
            value="1000"
            aria-label="Show coverage up to this time"
          />
          <select id="plow-speed" aria-label="Playback speed">
            <option value="30000">Slow</option>
            <option value="15000" selected>
              Normal
            </option>
            <option value="6000">Fast</option>
          </select>
        </div>
        <div data-row data-footer>
          <span id="plow-time-label" mix={[growStyles]}>
            Whole window
          </span>
          <span id="plow-coverage-status" />
          <a class="plow-replay-link" href={plowRoutes.replay.href()}>
            Make video
          </a>
        </div>
      </div>
    </section>
  );
}

// ── Changelog dialog ────────────────────────────────────────────────────

const changelogStyles = css({
  border: `1px solid ${tokens.border}`,
  borderRadius: 0,
  padding: 0,
  width: "min(40rem, calc(100vw - 2rem))",
  maxHeight: "min(80dvh, 48rem)",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 4px 24px rgb(0 0 0 / 0.18)",
  "&::backdrop": { background: "rgb(0 0 0 / 0.3)" },
  "& header": {
    position: "sticky",
    top: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: `${space(1.25)} ${space(2)}`,
    background: tokens.surface,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& header h2": { margin: 0, fontSize: "1.0625rem" },
  "& article": {
    padding: `${space(1.5)} ${space(2)}`,
    borderBottom: `1px solid ${tokens.border}`,
  },
  "& article:last-child": { borderBottom: "none" },
  "& article h3": { margin: 0, fontSize: "0.9375rem" },
  "& time": {
    display: "block",
    color: tokens.muted,
    fontSize: "0.75rem",
    marginBottom: space(0.5),
  },
  "& article p": { margin: `${space(0.75)} 0 0`, lineHeight: 1.55 },
  "& a": { color: tokens.accent },
});

function formatChangelogDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function changelogDialog(): RemixNode {
  return (
    <dialog
      id="plow-changelog"
      mix={[changelogStyles]}
      aria-labelledby="plow-changelog-title"
    >
      <header>
        <h2 id="plow-changelog-title">What's new</h2>
        <form method="dialog">
          <Button type="submit" variant="secondary">
            Close
          </Button>
        </form>
      </header>
      {parseChangelog(PLOW_CHANGELOG).map((e) => (
        <article>
          <time dateTime={e.date}>{formatChangelogDate(e.date)}</time>
          <h3>{e.title}</h3>
          {e.paragraphs.map((p) => (
            <p>
              {parseInline(p).map((part) =>
                "strong" in part ? (
                  <strong>{part.strong}</strong>
                ) : "link" in part ? (
                  <a href={part.href}>{part.link}</a>
                ) : (
                  part.text
                ),
              )}
            </p>
          ))}
        </article>
      ))}
    </dialog>
  );
}

export function PlowMapPage(
  handle: Handle<{
    sources: readonly PlowPublicSource[];
    live: unknown;
    signup: string | null;
  }>,
) {
  return () => {
    const props = handle.props;
    const boot = bootJson({
      sources: props.sources,
      live: props.live,
      types: PLOW_TYPE_COLORS,
    });
    return (
      <PlowShell title={`${SITE_TITLE} · Newfoundland snowplow tracker`}>
        <div mix={[mapFrameStyles]}>
          <div
            id="plow-map"
            mix={[mapStyles]}
            aria-label="Map of snowplow positions"
          />
        </div>

        <section
          id="plow-panel"
          data-collapsed="true"
          mix={[floatStyles, panelStyles]}
          aria-label="Where the Plow"
        >
          <header>
            <div mix={[growStyles]}>
              <h1>Where the Plow</h1>
              <p id="plow-status" mix={[mutedStyles]} aria-live="polite">
                Loading vehicles…
              </p>
              <button
                id="plow-storm-line"
                type="button"
                hidden
                mix={[stormLineStyles]}
                aria-controls="plow-sec-storm"
              />
            </div>
            <Button
              id="plow-menu-toggle"
              type="button"
              variant="secondary"
              data-menu-toggle
              aria-expanded="false"
              aria-controls="plow-panel-body"
            >
              Menu
            </Button>
          </header>
          <div data-search>
            <SearchBox id="plow-search" />
          </div>
          <div id="plow-panel-body" data-panel-body>
            <details id="plow-sec-storm" hidden mix={[stormStyles]}>
              <summary>Storm today</summary>
              <div id="plow-storm-body" />
            </details>
            {layersSection(props.sources)}
            {alertsSection(props.signup)}
            {moreSection(props.sources)}
            <a href="https://ko-fi.com/N4N0OLPJS" mix={[kofiStyles]}>
              <img
                src="https://storage.ko-fi.com/cdn/cup-border.png"
                alt=""
                width="22"
                height="15"
              />
              Support me on Ko-fi
            </a>
          </div>
        </section>

        {mapDock()}
        {changelogDialog()}

        <script
          type="application/json"
          id="plow-boot"
          innerHTML={unsafeHTML(boot)}
        />
        <script type="module" src="/assets/plow-client.js" />
      </PlowShell>
    );
  };
}
