import { Button, Input, Stack } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { plowRoutes } from "../../plow/routes.ts";
import {
  compactStyles,
  mutedStyles,
  PlowShell,
  SearchBox,
  sectionLabel,
  segmentButtons,
  segmentedStyles,
  SITE_TITLE,
} from "./shell.tsx";

const studioStyles = css({
  position: "fixed",
  inset: 0,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 22rem",
  "@media (max-width: 860px)": {
    position: "static",
    display: "flex",
    flexDirection: "column",
  },
});

const stageStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: "#e4e2dc",
});

const stageBodyStyles = css({
  flex: 1,
  minHeight: 0,
  display: "grid",
  placeItems: "center",
  padding: space(1.5),
  "@media (max-width: 860px)": { padding: space(1) },
});

const frameStyles = css({
  position: "relative",
  width: "100%",
  maxHeight: "100%",
  aspectRatio: "16 / 9",
  maxWidth: "100%",
  boxShadow: tokens.overlayShadow,
  overflow: "hidden",
  background: tokens.canvas,
  "& #replay-map": { position: "absolute", left: 0, right: 0, top: 0 },
  "& canvas#replay-canvas": {
    position: "absolute",
    zIndex: 5,
    inset: 0,
    width: "100%",
    height: "100%",
  },
  "& [hidden]": { display: "none !important" },
});

const frameFooterStyles = css({
  position: "absolute",
  left: 0,
  right: 0,
  bottom: 0,
  background: tokens.surface,
  borderTop: `1px solid ${tokens.border}`,
  color: tokens.muted,
  display: "flex",
  alignItems: "center",
  padding: `0 ${space(1.5)}`,
  fontSize: "0.75rem",
});

const transportStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  padding: `${space(0.75)} ${space(1.5)}`,
  borderTop: `1px solid ${tokens.border}`,
  background: tokens.surface,
  "& input[type=range]": { flex: 1, minWidth: 0 },
  "& [data-time]": {
    fontVariantNumeric: "tabular-nums",
    minWidth: "11rem",
    textAlign: "right",
  },
  "@media (max-width: 860px)": {
    flexWrap: "wrap",
    "& [data-time]": {
      minWidth: 0,
      width: "100%",
      textAlign: "left",
      order: 3,
    },
  },
});

const sideStyles = css({
  overflowY: "auto",
  borderLeft: `1px solid ${tokens.border}`,
  background: tokens.surface,
  padding: space(1.5),
  display: "flex",
  flexDirection: "column",
  gap: space(1.25),
  "--hui-space": space(1),
  "& h1": { margin: 0, fontSize: "1rem" },
  "& > section": {
    borderTop: `1px solid ${tokens.border}`,
    paddingTop: space(1.25),
  },
  "& input, & select": { fontSize: "0.8125rem" },
  "& h2": { margin: `0 0 ${space(0.625)}`, ...sectionLabel },
  "& header p": { margin: `${space(0.25)} 0 0`, opacity: 0.8 },
  "& a": { color: tokens.accent },
  "& [hidden]": { display: "none !important" },
  "& > *": { flexShrink: 0 },
  "@media (max-width: 860px)": {
    borderLeft: "none",
    borderTop: `1px solid ${tokens.border}`,
  },
});

const visitListStyles = css({
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: space(0.5),
  maxHeight: "14rem",
  overflowY: "auto",
  "& button": {
    width: "100%",
    textAlign: "left",
    background: tokens.hoverSurface,
    border: `1px solid ${tokens.border}`,
    borderRadius: tokens.control.radius,
    color: tokens.ink,
    font: "inherit",
    padding: `${space(0.75)} ${space(1)}`,
    cursor: "pointer",
  },
  "& small": { display: "block", color: tokens.muted },
});

const fieldRowStyles = css({
  display: "grid",
  gridTemplateColumns: "1fr",
  gap: space(0.5),
  "& label": {
    display: "grid",
    gridTemplateColumns: "2.25rem minmax(0, 1fr)",
    alignItems: "center",
    gap: space(0.5),
    fontSize: "0.75rem",
    color: tokens.muted,
  },
  "& input": { minWidth: 0, width: "100%", boxSizing: "border-box" },
});

const progressStyles = css({ width: "100%", accentColor: tokens.accent });

export function PlowReplayPage(_handle: Handle) {
  return () => (
    <PlowShell title={`Replay studio · ${SITE_TITLE}`}>
      <div mix={[studioStyles]}>
        <section mix={[stageStyles]} aria-label="Replay preview">
          <div mix={[stageBodyStyles]}>
            <div id="replay-frame" mix={[frameStyles]}>
              <div id="replay-map" />
              <div id="replay-frame-footer" mix={[frameFooterStyles]}>
                Draw an area, pick a time range, then load the replay.
              </div>
              <canvas id="replay-canvas" hidden />
            </div>
          </div>
          <div mix={[compactStyles, transportStyles]}>
            <Button id="replay-play" type="button" variant="primary" disabled>
              Play
            </Button>
            <input
              id="replay-scrub"
              type="range"
              min="0"
              max="1000"
              value="0"
              step="1"
              disabled
              aria-label="Replay position"
            />
            <span data-time id="replay-time">
              —
            </span>
          </div>
        </section>

        <aside mix={[compactStyles, sideStyles]} aria-label="Replay settings">
          <header>
            <h1>Replay studio</h1>
            <p>
              Make a video of when plows visited an area.{" "}
              <a href={plowRoutes.home.href()}>Back to the map</a>
            </p>
          </header>

          <section>
            <h2>1. Area</h2>
            <Stack>
              <SearchBox id="replay-search" />
              <div mix={[segmentedStyles]} role="group" aria-label="Area tools">
                <button type="button" id="replay-draw" aria-pressed="false">
                  Draw area
                </button>
                <button type="button" id="replay-use-view" aria-pressed="false">
                  Use map view
                </button>
              </div>
              <p id="replay-area" mix={[mutedStyles]}>
                Drag on the map to draw a box. Tap once for the few streets
                around a spot.
              </p>
            </Stack>
          </section>

          <section>
            <h2>2. When</h2>
            <Stack>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Time range presets"
                id="replay-presets"
              >
                {segmentButtons(
                  "data-hours",
                  [
                    ["12", "12h"],
                    ["24", "24h"],
                    ["48", "2 days"],
                    ["168", "7 days"],
                  ],
                  "24",
                )}
              </div>
              <div mix={[fieldRowStyles]}>
                <label>
                  From
                  <Input id="replay-since" type="datetime-local" />
                </label>
                <label>
                  To
                  <Input id="replay-until" type="datetime-local" />
                </label>
              </div>
            </Stack>
          </section>

          <section>
            <h2>3. Video</h2>
            <Stack>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Video length"
                id="replay-length"
              >
                {segmentButtons(
                  "data-len",
                  [
                    ["15", "15s"],
                    ["30", "30s"],
                    ["60", "60s"],
                  ],
                  "30",
                )}
              </div>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Aspect ratio"
                id="replay-aspect"
              >
                {segmentButtons(
                  "data-aspect",
                  [
                    ["16:9", "Wide"],
                    ["1:1", "Square"],
                    ["9:16", "Tall"],
                  ],
                  "16:9",
                )}
              </div>
              <div
                mix={[segmentedStyles]}
                role="group"
                aria-label="Pacing"
                id="replay-pacing"
              >
                <button
                  type="button"
                  data-pace="smart"
                  aria-pressed="true"
                  title="Skip quiet time, linger on plow visits"
                >
                  Smart pacing
                </button>
                <button
                  type="button"
                  data-pace="uniform"
                  aria-pressed="false"
                  title="Steady speed across the whole range"
                >
                  Steady
                </button>
              </div>
              <Button id="replay-load" type="button" variant="primary">
                Load replay
              </Button>
              <p id="replay-status" mix={[mutedStyles]} aria-live="polite" />
            </Stack>
          </section>

          <section id="replay-visits-section" hidden>
            <h2 id="replay-visits-title">Plow visits</h2>
            <ul id="replay-visits" mix={[visitListStyles]} />
          </section>

          <section id="replay-export-section" hidden>
            <h2>4. Share</h2>
            <Stack>
              <Button id="replay-export" type="button" variant="primary">
                Export MP4
              </Button>
              <progress
                id="replay-progress"
                max="1"
                value="0"
                hidden
                mix={[progressStyles]}
              />
              <Button id="replay-copy" type="button" variant="secondary">
                Copy share link
              </Button>
              <p
                id="replay-export-status"
                mix={[mutedStyles]}
                aria-live="polite"
              />
            </Stack>
          </section>
        </aside>
      </div>
      <script type="module" src="/assets/plow-replay-client.js" />
    </PlowShell>
  );
}
