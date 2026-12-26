/** Bottom mode switcher, coverage time-scrubber dock, and changelog dialog components. */
import { useStore } from "@harrhy/orbit/remix";
import { Button, Input } from "@harrhy/ui/native";
import { on, ref, type Handle } from "remix/component";
import {
  PLOW_CHANGELOG,
  parseChangelog,
  parseInline,
} from "../../plow/changelog.ts";
import {
  changelogStyles,
  dockStyles,
  dockToggleStyles,
  floatStyles,
  formatChangelogDate,
  rangeStyles,
} from "../../views/plow/map-styles.ts";
import {
  compactStyles,
  growStyles,
  mutedStyles,
  segmentedStyles,
} from "../../views/plow/shell.tsx";
import type { CoveragePreset, CoverageStyle, PlowStore } from "./store.ts";

const COVERAGE_PRESETS: readonly [CoveragePreset, string][] = [
  ["6", "6h"],
  ["12", "12h"],
  ["24", "24h"],
  ["48", "48h"],
  ["custom", "Custom"],
];

const COVERAGE_STYLES: readonly [CoverageStyle, string][] = [
  ["lines", "Lines"],
  ["heatmap", "Heat"],
];

const PLAYBACK_SPEEDS: readonly [number, string][] = [
  [30_000, "Slow"],
  [15_000, "Normal"],
  [6_000, "Fast"],
];

export function PlowDock(handle: Handle<{ store: PlowStore }>) {
  useStore(handle, handle.props.store);

  return () => {
    const { store } = handle.props;
    const isCoverage = store.mode === "coverage";
    const toggleLabel = store.dockCollapsed
      ? "Show time controls"
      : "Hide time controls";

    return (
      <section
        id="plow-dock"
        data-collapsed={store.dockCollapsed ? "true" : "false"}
        mix={[
          floatStyles,
          compactStyles,
          dockStyles,
          ref((node, signal) => {
            const observer = new ResizeObserver(([entry]) => {
              document.documentElement.style.setProperty(
                "--plow-dock-height",
                `${Math.ceil(entry?.borderBoxSize[0]?.blockSize ?? 0)}px`,
              );
            });
            observer.observe(node);
            signal.addEventListener("abort", () => observer.disconnect());
          }),
        ]}
        aria-label="Map mode"
      >
        <div data-row>
          <span mix={[mutedStyles]}>Show</span>
          <div
            role="group"
            aria-label="Map mode"
            mix={[segmentedStyles, growStyles]}
          >
            <button
              type="button"
              id="plow-mode-live"
              aria-pressed={!isCoverage ? "true" : "false"}
              mix={on("click", () => store.setMode("live"))}
            >
              Plows now
            </button>
            <button
              type="button"
              id="plow-mode-coverage"
              aria-pressed={isCoverage ? "true" : "false"}
              mix={on("click", () => store.setMode("coverage"))}
            >
              Where they've been
            </button>
          </div>
          <button
            type="button"
            id="plow-dock-toggle"
            mix={[
              dockToggleStyles,
              on("click", () => store.setDockCollapsed(!store.dockCollapsed)),
            ]}
            aria-controls="plow-coverage"
            aria-expanded={!store.dockCollapsed ? "true" : "false"}
            aria-label={toggleLabel}
            title={toggleLabel}
            hidden={!isCoverage}
          />
        </div>

        <div id="plow-coverage" hidden={!isCoverage}>
          <div data-row>
            <div
              role="group"
              aria-label="Coverage window"
              mix={[segmentedStyles, growStyles]}
              id="plow-hours"
            >
              {COVERAGE_PRESETS.map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  data-hours={preset}
                  aria-pressed={
                    store.coveragePreset === preset ? "true" : "false"
                  }
                  mix={on("click", () => store.setCoveragePreset(preset))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              role="group"
              aria-label="Coverage style"
              mix={[segmentedStyles]}
              id="plow-style"
            >
              {COVERAGE_STYLES.map(([style, label]) => (
                <button
                  key={style}
                  type="button"
                  data-style={style}
                  aria-pressed={
                    store.coverageStyle === style ? "true" : "false"
                  }
                  mix={on("click", () => store.setCoverageStyle(style))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div
            id="plow-range"
            data-row
            mix={[rangeStyles]}
            hidden={store.coveragePreset !== "custom"}
          >
            <Input
              id="plow-range-from"
              type="datetime-local"
              aria-label="From"
              value={store.customFromInput}
              mix={on("change", (event) => {
                store.setCoverageCustomRange(
                  event.currentTarget.value,
                  store.customToInput,
                );
              })}
            />
            <span aria-hidden="true">to</span>
            <Input
              id="plow-range-to"
              type="datetime-local"
              aria-label="To"
              value={store.customToInput}
              max={store.customMaxInput || undefined}
              mix={on("change", (event) => {
                store.setCoverageCustomRange(
                  store.customFromInput,
                  event.currentTarget.value,
                );
              })}
            />
          </div>

          <div
            data-row
            mix={on("change", (event) => {
              if (event.target instanceof HTMLSelectElement) {
                store.setPlaybackSpeedMs(Number(event.target.value));
              }
            })}
          >
            <Button
              id="plow-play"
              type="button"
              variant="secondary"
              mix={on("click", () => store.toggleCoveragePlay())}
            >
              {store.isPlayingCoverage ? "Pause" : "Play"}
            </Button>
            <input
              id="plow-time"
              type="range"
              min="0"
              max="1000"
              value={String(Math.round(store.sliderValue))}
              aria-label="Show coverage up to this time"
              mix={on("input", (event) => {
                store.scrubCoverage(Number(event.currentTarget.value));
              })}
            />
            <select
              id="plow-speed"
              aria-label="Playback speed"
              value={String(store.playbackSpeedMs)}
            >
              {PLAYBACK_SPEEDS.map(([ms, label]) => (
                <option
                  key={ms}
                  value={String(ms)}
                  selected={store.playbackSpeedMs === ms}
                >
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div data-row data-footer>
            <span id="plow-time-label" mix={[growStyles]}>
              {store.coverageTimeLabel}
            </span>
            <span id="plow-coverage-status">{store.coverageStatusText}</span>
            <a class="plow-replay-link" href={store.replayHref}>
              Make video
            </a>
          </div>
        </div>
      </section>
    );
  };
}

export function PlowChangelogDialog(handle: Handle<{ store: PlowStore }>) {
  const entries = parseChangelog(PLOW_CHANGELOG);
  let dialogEl: HTMLDialogElement | undefined;

  function syncDialog() {
    if (!dialogEl) return;
    if (handle.props.store.changelogOpen && !dialogEl.open) {
      dialogEl.showModal();
    } else if (!handle.props.store.changelogOpen && dialogEl.open) {
      dialogEl.close();
    }
  }

  useStore(handle, handle.props.store, syncDialog);

  return () => (
    <dialog
      id="plow-changelog"
      mix={[
        changelogStyles,
        ref((node) => {
          dialogEl = node;
          syncDialog();
        }),
        on("click", (event) => {
          if (event.target === event.currentTarget) {
            event.currentTarget.close();
          }
        }),
        on("close", () => {
          handle.props.store.closeChangelog();
        }),
      ]}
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
      {entries.map((e) => (
        <article key={`${e.date}-${e.title}`}>
          <time dateTime={e.date}>{formatChangelogDate(e.date)}</time>
          <h3>{e.title}</h3>
          {e.paragraphs.map((p, i) => (
            <p key={i}>
              {parseInline(p).map((part, j) =>
                "strong" in part ? (
                  <strong key={j}>{part.strong}</strong>
                ) : "link" in part ? (
                  <a key={j} href={part.href}>
                    {part.link}
                  </a>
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
