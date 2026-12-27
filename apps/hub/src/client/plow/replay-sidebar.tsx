/** Replay Studio settings sidebar component: Area, When, Video, Plow visits, and Share/MP4 export. */
import { formatDuration } from "@harrhy/orbit/std";
import { Button, Input, Stack } from "@harrhy/ui/native";
import { on, type Handle } from "remix/component";
import type {
  ReplayAspect,
  ReplayPacing,
  ReplayState,
  ReplayVisit,
} from "../../plow/replay.ts";
import { plowRoutes } from "../../plow/routes.ts";
import {
  fieldRowStyles,
  progressStyles,
  sideStyles,
  visitListStyles,
} from "../../views/plow/replay.tsx";
import {
  compactStyles,
  mutedStyles,
  segmentedStyles,
} from "../../views/plow/shell.tsx";
import { describeReplayArea, NL_TIME } from "./replay-render.ts";
import { PlowAddressSearch, type PlowSearchResult } from "./search.tsx";

export const PRESET_OPTIONS: readonly [number, string][] = [
  [12, "12h"],
  [24, "24h"],
  [48, "2 days"],
  [168, "7 days"],
];

const LENGTH_OPTIONS: readonly [number, string][] = [
  [15, "15s"],
  [30, "30s"],
  [60, "60s"],
];

const ASPECT_OPTIONS: readonly [ReplayAspect, string][] = [
  ["16:9", "Wide"],
  ["1:1", "Square"],
  ["9:16", "Tall"],
];

const PACING_OPTIONS: readonly [ReplayPacing, string, string][] = [
  ["smart", "Smart pacing", "Skip quiet time, linger on plow visits"],
  ["uniform", "Steady", "Steady speed across the whole range"],
];

function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export interface ReplaySidebarProps {
  readonly state: ReplayState;
  readonly activePreset: number | null;
  readonly drawMode: boolean;
  readonly areaOverride: string | null;
  readonly statusText: string;
  readonly hasReplay: boolean;
  readonly visits: readonly ReplayVisit[];
  readonly exporting: boolean;
  readonly exportProgress: number | null;
  readonly exportStatus: string;
  onPickAddress(result: PlowSearchResult): void;
  onToggleDraw(): void;
  onUseView(): void;
  onSelectPreset(hours: number): void;
  onChangeRange(sinceLocal: string, untilLocal: string): void;
  onSelectLength(lengthSec: number): void;
  onSelectAspect(aspect: ReplayAspect): void;
  onSelectPacing(pacing: ReplayPacing): void;
  onLoadReplay(): void;
  onSelectVisit(visit: ReplayVisit): void;
  onExport(): void;
  onCopyShareLink(): void;
}

export function ReplaySidebar(handle: Handle<ReplaySidebarProps>) {
  return () => {
    const p = handle.props;
    return (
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
            <PlowAddressSearch id="replay-search" onPick={p.onPickAddress} />
            <div mix={[segmentedStyles]} role="group" aria-label="Area tools">
              <button
                type="button"
                id="replay-draw"
                aria-pressed={p.drawMode ? "true" : "false"}
                mix={on("click", p.onToggleDraw)}
              >
                Draw area
              </button>
              <button
                type="button"
                id="replay-use-view"
                aria-pressed="false"
                mix={on("click", p.onUseView)}
              >
                Use map view
              </button>
            </div>
            <p id="replay-area" mix={[mutedStyles]}>
              {p.areaOverride ?? describeReplayArea(p.state.bbox)}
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
              {PRESET_OPTIONS.map(([hours, label]) => (
                <button
                  key={hours}
                  type="button"
                  data-hours={String(hours)}
                  aria-pressed={p.activePreset === hours ? "true" : "false"}
                  mix={on("click", () => p.onSelectPreset(hours))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div mix={[fieldRowStyles]}>
              <label>
                From
                <Input
                  id="replay-since"
                  type="datetime-local"
                  value={toLocalInput(p.state.since)}
                  mix={on("change", (event) => {
                    p.onChangeRange(
                      event.currentTarget.value,
                      toLocalInput(p.state.until),
                    );
                  })}
                />
              </label>
              <label>
                To
                <Input
                  id="replay-until"
                  type="datetime-local"
                  value={toLocalInput(p.state.until)}
                  mix={on("change", (event) => {
                    p.onChangeRange(
                      toLocalInput(p.state.since),
                      event.currentTarget.value,
                    );
                  })}
                />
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
              {LENGTH_OPTIONS.map(([len, label]) => (
                <button
                  key={len}
                  type="button"
                  data-len={String(len)}
                  aria-pressed={p.state.lengthSec === len ? "true" : "false"}
                  mix={on("click", () => p.onSelectLength(len))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              mix={[segmentedStyles]}
              role="group"
              aria-label="Aspect ratio"
              id="replay-aspect"
            >
              {ASPECT_OPTIONS.map(([aspect, label]) => (
                <button
                  key={aspect}
                  type="button"
                  data-aspect={aspect}
                  aria-pressed={p.state.aspect === aspect ? "true" : "false"}
                  mix={on("click", () => p.onSelectAspect(aspect))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              mix={[segmentedStyles]}
              role="group"
              aria-label="Pacing"
              id="replay-pacing"
            >
              {PACING_OPTIONS.map(([pace, label, title]) => (
                <button
                  key={pace}
                  type="button"
                  data-pace={pace}
                  aria-pressed={p.state.pacing === pace ? "true" : "false"}
                  title={title}
                  mix={on("click", () => p.onSelectPacing(pace))}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button
              id="replay-load"
              type="button"
              variant="primary"
              mix={on("click", p.onLoadReplay)}
            >
              Load replay
            </Button>
            <p id="replay-status" mix={[mutedStyles]} aria-live="polite">
              {p.statusText}
            </p>
          </Stack>
        </section>

        {p.visits.length > 0 ? (
          <section id="replay-visits-section">
            <h2 id="replay-visits-title">{`Plow visits (${p.visits.length})`}</h2>
            <ul id="replay-visits" mix={[visitListStyles]}>
              {[...p.visits]
                .toReversed()
                .slice(0, 50)
                .map((v) => (
                  <li key={`${v.start}-${v.end}`}>
                    <button
                      type="button"
                      mix={on("click", () => p.onSelectVisit(v))}
                    >
                      {`${NL_TIME.format(v.start)} · ${formatDuration(Math.max(60_000, v.end - v.start))}`}
                      <small>
                        {v.vehicles.slice(0, 4).join(", ") +
                          (v.vehicles.length > 4
                            ? ` +${v.vehicles.length - 4}`
                            : "")}
                      </small>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ) : null}

        {p.hasReplay ? (
          <section id="replay-export-section">
            <h2>4. Share</h2>
            <Stack>
              <Button
                id="replay-export"
                type="button"
                variant="primary"
                disabled={p.exporting}
                mix={on("click", p.onExport)}
              >
                Export MP4
              </Button>
              {p.exportProgress !== null ? (
                <progress
                  id="replay-progress"
                  max="1"
                  value={String(p.exportProgress)}
                  mix={[progressStyles]}
                />
              ) : null}
              <Button
                id="replay-copy"
                type="button"
                variant="secondary"
                mix={on("click", p.onCopyShareLink)}
              >
                Copy share link
              </Button>
              <p
                id="replay-export-status"
                mix={[mutedStyles]}
                aria-live="polite"
              >
                {p.exportStatus}
              </p>
            </Stack>
          </section>
        ) : null}
      </aside>
    );
  };
}
