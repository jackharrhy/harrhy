import { Button, Input, Stack } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import { PlowAddressSearch } from "../../client/plow/search.tsx";
import { plowRoutes } from "../../plow/routes.ts";
import { PlowShell, segmentButtons } from "./shell.tsx";
import {
  compactStyles,
  fieldRowStyles,
  frameFooterStyles,
  frameStyles,
  mutedStyles,
  segmentedStyles,
  sideStyles,
  SITE_TITLE,
  stageBodyStyles,
  stageStyles,
  studioStyles,
  transportStyles,
} from "./styles.ts";

export function PlowReplayPage(_handle: Handle) {
  return () => (
    <PlowShell title={`Replay studio · ${SITE_TITLE}`}>
      <div id="plow-replay-root">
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
                <PlowAddressSearch id="replay-search" />
                <div
                  mix={[segmentedStyles]}
                  role="group"
                  aria-label="Area tools"
                >
                  <button type="button" id="replay-draw" aria-pressed="false">
                    Draw area
                  </button>
                  <button
                    type="button"
                    id="replay-use-view"
                    aria-pressed="false"
                  >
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
          </aside>
        </div>
      </div>
      <script type="module" src="/assets/plow-replay-client.js" />
    </PlowShell>
  );
}
