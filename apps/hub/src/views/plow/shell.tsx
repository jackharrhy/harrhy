import { Button, Panel } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import { siteBrand } from "../../brand.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { MapPageShell } from "../map-kit/shell.tsx";
import { SITE_TITLE } from "./styles.ts";

const DESCRIPTION =
  "Real-time and historical snowplow tracker for Newfoundland: St. John's, Mount Pearl, Paradise, CBS, Torbay, Corner Brook, and Provincial routes.";

// ── Shell ───────────────────────────────────────────────────────────────

export function PlowShell(
  handle: Handle<{ title: string; children: RemixNode }>,
) {
  return () => {
    const props = handle.props;
    return (
      <MapPageShell
        title={props.title}
        description={siteBrand("hub:plow").description ?? DESCRIPTION}
      >
        {props.children}
      </MapPageShell>
    );
  };
}

// ── Shared controls ─────────────────────────────────────────────────────

/** Segmented-control buttons for initial SSR markup. */
export function segmentButtons(
  attr: string,
  options: readonly (readonly [value: string, label: string])[],
  selected: string,
): RemixNode[] {
  return options.map(([value, label]) => (
    <button
      key={value}
      type="button"
      {...{ [attr]: value }}
      aria-pressed={value === selected ? "true" : "false"}
    >
      {label}
    </button>
  ));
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
