import { Button, Input, Panel } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { plowTheme, themeRoot, themeStyles, tokens } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { siteBrand } from "../../brand.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { SocialMeta } from "../social-meta.tsx";

export interface PlowPublicSource {
  readonly id: string;
  readonly name: string;
  readonly center: [number, number];
  readonly zoom: number;
  readonly minCoverageZoom: number;
  readonly homepage: string | null;
  readonly health: string;
  readonly lastSuccessAt: number | null;
  readonly vehicleCount: number;
  readonly depots: readonly {
    name: string;
    lng: number;
    lat: number;
    radiusM: number;
  }[];
}

/** Data colours for vehicle types (shared with the client legend and map layers). */
export const PLOW_TYPE_COLORS = [
  { key: "plow", label: "Plow truck", color: "#2563eb" },
  { key: "loader", label: "Loader", color: "#ea580c" },
  { key: "grader", label: "Grader", color: "#16a34a" },
  { key: "other", label: "Other", color: "#6b7280" },
] as const;

export const SITE_TITLE = "where the plow";
export const SOURCE_URL =
  "https://github.com/jackharrhy/harrhy/tree/main/apps/hub";
const DESCRIPTION =
  "Real-time and historical snowplow tracker for Newfoundland: St. John's, Mount Pearl, Paradise, CBS, Torbay, Corner Brook, and Provincial routes.";

// ── Shell ───────────────────────────────────────────────────────────────

const bodyStyles = css({
  margin: 0,
  minHeight: "100dvh",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
});

export function PlowShell(
  handle: Handle<{ title: string; children: RemixNode }>,
) {
  return () => {
    const props = handle.props;
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta
            name="viewport"
            content="width=device-width, initial-scale=1, viewport-fit=cover"
          />
          <meta name="theme-color" content="#f2efe9" />
          <SocialMeta
            title={props.title}
            description={siteBrand("hub:plow").description ?? DESCRIPTION}
            image="/og.png"
            card="summary_large_image"
          />
          <link rel="icon" type="image/png" href="/favicon.png" />
          <title>{props.title}</title>
        </head>
        <body mix={[themeStyles(plowTheme), themeRoot, bodyStyles]}>
          {props.children}
        </body>
      </html>
    );
  };
}

// ── Shared controls ─────────────────────────────────────────────────────

export const segmentedStyles = css({
  display: "flex",
  border: `1px solid ${tokens.control.border}`,
  borderRadius: tokens.control.radius,
  overflow: "hidden",
  "& button": {
    flex: 1,
    border: "none",
    background: "transparent",
    color: tokens.muted,
    font: "inherit",
    padding: `${space(0.75)} 0`,
    cursor: "pointer",
    minHeight: "2.25rem",
  },
  "& button[aria-pressed='true']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
});

/** Segmented-control buttons that set `attr` (a data-* name) to one of `options`. */
export function segmentButtons(
  attr: string,
  options: readonly (readonly [value: string, label: string])[],
  selected: string,
): RemixNode[] {
  return options.map(([value, label]) => (
    <button
      type="button"
      {...{ [attr]: value }}
      aria-pressed={value === selected ? "true" : "false"}
    >
      {label}
    </button>
  ));
}

/** Smaller controls for the dense map dock and replay studio. */
export const compactStyles = css({
  fontSize: "0.8125rem",
  "--hui-control-height": "1.875rem",
  "--hui-control-padding": `0 ${space(0.75)}`,
  "& [role=group] button": {
    minHeight: "1.875rem",
    padding: `0 ${space(0.5)}`,
    fontSize: "0.8125rem",
  },
});

export const sectionLabel = {
  fontSize: "0.7rem",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: tokens.muted,
} as const;

export const mutedStyles = css({
  color: tokens.muted,
  fontSize: "0.8125rem",
  margin: 0,
});

export const growStyles = css({ flex: 1 });

const searchResultsStyles = css({
  listStyle: "none",
  margin: `${space(0.5)} 0 0`,
  padding: 0,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
  "&:empty": { display: "none" },
  "& button": {
    width: "100%",
    textAlign: "left",
    background: "none",
    border: "none",
    color: tokens.ink,
    font: "inherit",
    padding: `${space(0.75)} ${space(1)}`,
    cursor: "pointer",
  },
  "& li + li": { borderTop: `1px solid ${tokens.border}` },
  "& button:hover": { background: tokens.hoverSurface },
});

/** Address search used on the map page and in the replay studio. */
export function SearchBox(handle: Handle<{ id: string }>) {
  return () => (
    <form id={`${handle.props.id}-form`} role="search">
      <Input
        id={`${handle.props.id}-input`}
        type="search"
        placeholder="Search your street…"
        aria-label="Search an address"
        enterKeyHint="search"
        autocomplete="off"
      />
      <ul
        id={`${handle.props.id}-results`}
        mix={[searchResultsStyles]}
        aria-live="polite"
      />
    </form>
  );
}

// ── Simple pages ────────────────────────────────────────────────────────

const pageStyles = css({
  width: "min(36rem, 100%)",
  margin: "0 auto",
  padding: `${space(6)} ${space(2)}`,
  boxSizing: "border-box",
  "& h1": { fontSize: "1.5rem", margin: `0 0 ${space(1.5)}` },
  "& a": { color: tokens.accent },
});

export function PlowMessagePage(
  handle: Handle<{
    title: string;
    body: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <PlowShell title={`${props.title} · ${SITE_TITLE}`}>
        <main mix={[pageStyles]}>
          <Panel>
            <h1>{props.title}</h1>
            <p>{props.body}</p>
            <p>
              <a href={plowRoutes.home.href()}>Back to the map</a>
            </p>
          </Panel>
        </main>
      </PlowShell>
    );
  };
}

/** A real button (not a bare GET link) so email scanners can't unsubscribe people. */
export function PlowUnsubscribePage(
  handle: Handle<{
    token: string;
    listName?: string | null;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <PlowShell title={`Unsubscribe · ${SITE_TITLE}`}>
        <main mix={[pageStyles]}>
          <Panel>
            <h1>Unsubscribe</h1>
            <p>Stop all email from {props.listName ?? "Where the Plow"}?</p>
            <form method="post" action={plowRoutes.unsubscribeAction.href()}>
              <input type="hidden" name="token" value={props.token} />
              <Button type="submit" variant="danger">
                Unsubscribe
              </Button>
            </form>
          </Panel>
        </main>
      </PlowShell>
    );
  };
}
