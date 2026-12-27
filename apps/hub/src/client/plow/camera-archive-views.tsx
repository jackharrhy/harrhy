/**
 * Modular Remix 3 sub-components for the Riley-style camera archive browser:
 * - `CoverageCalendar`: Year/Month selector with coverage % + clickable day grid
 * - `DayHourGrid`: 24-hour density bars in `America/St_Johns` with plow markers
 * - `ArchiveFrameStage`: H.264 WebCodecs / JPEG frame viewer + playback scrubber
 * - `TimelapsePanel`: Instant zero-reencode MP4 timelapse builder
 */
import { Button, Panel } from "@harrhy/ui/native";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import {
  ARCHIVE_TIMEZONE,
  type ArchiveFrameItem,
  type HourBucket,
  type MonthCoverageSummary,
  type TimelapseSamplingMode,
} from "./camera-coverage.ts";
import { H264KeyframeCanvas } from "./h264-viewer.tsx";

const LOCAL_FULL_TIME = new Intl.DateTimeFormat("en-CA", {
  timeZone: ARCHIVE_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

// ── CoverageCalendar ────────────────────────────────────────────────────

const monthTabsStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: space(0.5),
  marginBottom: space(1),
  "& button": {
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    color: tokens.ink,
    borderRadius: tokens.control.radius,
    padding: `${space(0.375)} ${space(0.75)}`,
    font: "inherit",
    fontSize: "0.8125rem",
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: space(0.5),
  },
  "& button[aria-pressed='true']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    borderColor: tokens.accent,
    fontWeight: 600,
  },
  "& small": {
    opacity: 0.75,
    fontVariantNumeric: "tabular-nums",
  },
});

const calendarGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
  gap: "4px",
  "& [data-dow]": {
    textAlign: "center",
    fontSize: "0.7rem",
    color: tokens.muted,
    paddingBottom: "2px",
  },
  "& button[data-day]": {
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    padding: "6px 4px",
    background: tokens.canvas,
    color: tokens.muted,
    font: "inherit",
    fontSize: "0.75rem",
    fontVariantNumeric: "tabular-nums",
    cursor: "pointer",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "2px",
    minHeight: "2.75rem",
  },
  "& button[data-day][disabled]": {
    opacity: 0.35,
    cursor: "default",
  },
  "& button[data-day][data-level='1']": {
    background: "#dbeafe",
    color: "#1e3a8a",
    borderColor: "#93c5fd",
  },
  "& button[data-day][data-level='2']": {
    background: "#93c5fd",
    color: "#1e3a8a",
    borderColor: "#60a5fa",
  },
  "& button[data-day][data-level='3']": {
    background: "#2563eb",
    color: "#ffffff",
    borderColor: "#1d4ed8",
  },
  "& button[data-day][aria-pressed='true']": {
    outline: `2px solid ${tokens.ink}`,
    outlineOffset: "1px",
  },
  "& .day-count": {
    fontSize: "0.65rem",
    opacity: 0.85,
  },
});

function densityLevel(frameCount: number, maxFrames: number): string {
  if (frameCount <= 0) return "0";
  if (maxFrames <= 0) return "1";
  const ratio = frameCount / maxFrames;
  if (ratio >= 0.65) return "3";
  if (ratio >= 0.25) return "2";
  return "1";
}

export function CoverageCalendar(
  handle: Handle<{
    months: readonly MonthCoverageSummary[];
    selectedMonth: string;
    selectedDay: string | null;
    onSelectMonth: (ym: string) => void;
    onSelectDay: (day: string) => void;
  }>,
) {
  return () => {
    const { months, selectedMonth, selectedDay, onSelectMonth, onSelectDay } =
      handle.props;
    const active =
      months.find((m) => m.yearMonth === selectedMonth) ?? months[0];
    if (!active) {
      return (
        <Panel>
          <p style={{ margin: 0, color: tokens.muted }}>
            No archived frames recorded yet for this camera.
          </p>
        </Panel>
      );
    }

    const firstDow = new Date(
      Date.UTC(active.year, active.month - 1, 1),
    ).getUTCDay();
    const maxFrames = Math.max(
      1,
      ...[...active.daysByDate.values()].map((d) => d.frame_count),
    );
    const blanks = Array.from({ length: firstDow }, (_, i) => i);
    const dayNumbers = Array.from(
      { length: active.daysInMonth },
      (_, i) => i + 1,
    );

    return (
      <Panel>
        <div mix={[monthTabsStyles]} role="group" aria-label="Archive months">
          {months.map((m) => (
            <button
              key={m.yearMonth}
              type="button"
              aria-pressed={m.yearMonth === active.yearMonth ? "true" : "false"}
              mix={on("click", () => onSelectMonth(m.yearMonth))}
            >
              <span>{m.label}</span>
              <small>{m.coveragePct}%</small>
            </button>
          ))}
        </div>

        <div mix={[calendarGridStyles]}>
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <span key={d} data-dow>
              {d}
            </span>
          ))}
          {blanks.map((i) => (
            <span key={`blank-${i}`} aria-hidden="true" />
          ))}
          {dayNumbers.map((dayNum) => {
            const isoDay = `${active.yearMonth}-${String(dayNum).padStart(2, "0")}`;
            const row = active.daysByDate.get(isoDay);
            const count = row?.frame_count ?? 0;
            const plowCount = row?.plow_frame_count ?? 0;
            return (
              <button
                key={isoDay}
                type="button"
                data-day={isoDay}
                data-level={densityLevel(count, maxFrames)}
                disabled={count === 0}
                aria-pressed={selectedDay === isoDay ? "true" : "false"}
                title={
                  count > 0
                    ? `${isoDay}: ${count} frames${plowCount ? ` (${plowCount} with plows)` : ""}`
                    : `${isoDay}: no frames`
                }
                mix={on("click", () => onSelectDay(isoDay))}
              >
                <strong>{dayNum}</strong>
                {count > 0 ? (
                  <span class="day-count">
                    {count}
                    {plowCount > 0 ? "★" : ""}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </Panel>
    );
  };
}

// ── DayHourGrid ─────────────────────────────────────────────────────────

const hourGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(24, minmax(0, 1fr))",
  gap: "3px",
  alignItems: "end",
  minHeight: "5rem",
  "@media (max-width: 720px)": {
    gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
  },
  "& button": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: "3px",
    padding: "2px 0",
    border: `1px solid transparent`,
    borderRadius: "4px",
    background: "transparent",
    cursor: "pointer",
    font: "inherit",
    fontSize: "0.65rem",
    color: tokens.muted,
    fontVariantNumeric: "tabular-nums",
  },
  "& button[disabled]": {
    opacity: 0.3,
    cursor: "default",
  },
  "& button[aria-pressed='true']": {
    borderColor: tokens.accent,
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
  "& .bar": {
    width: "100%",
    maxWidth: "18px",
    borderRadius: "2px 2px 0 0",
    background: "#3b82f6",
    minHeight: "3px",
  },
  "& .bar[data-plow='1']": {
    background: "#eab308",
  },
});

export function DayHourGrid(
  handle: Handle<{
    dayLocal: string;
    buckets: readonly HourBucket[];
    selectedHour: number | null;
    onSelectHour: (hour: number | null) => void;
  }>,
) {
  return () => {
    const { dayLocal, buckets, selectedHour, onSelectHour } = handle.props;
    const maxCount = Math.max(1, ...buckets.map((b) => b.count));
    return (
      <Panel>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: space(0.75),
            gap: space(0.5),
            flexWrap: "wrap",
          }}
        >
          <strong style={{ fontSize: "0.875rem" }}>
            {dayLocal} · Hourly coverage (NST/NDT)
          </strong>
          {selectedHour !== null ? (
            <Button
              type="button"
              variant="secondary"
              mix={on("click", () => onSelectHour(null))}
            >
              Show whole day
            </Button>
          ) : null}
        </div>
        <div mix={[hourGridStyles]} role="group" aria-label="Hours of day">
          {buckets.map((b) => {
            const pct =
              b.count > 0 ? Math.max(12, (b.count / maxCount) * 100) : 0;
            return (
              <button
                key={b.hour}
                type="button"
                disabled={b.count === 0}
                aria-pressed={selectedHour === b.hour ? "true" : "false"}
                title={`${String(b.hour).padStart(2, "0")}:00 — ${b.count} frames${b.plowCount ? ` (${b.plowCount} with plows)` : ""}`}
                mix={on("click", () =>
                  onSelectHour(selectedHour === b.hour ? null : b.hour),
                )}
              >
                <span
                  class="bar"
                  data-plow={b.plowCount > 0 ? "1" : "0"}
                  style={{ height: `${Math.round(pct * 0.44)}px` }}
                />
                <span>{String(b.hour).padStart(2, "0")}</span>
              </button>
            );
          })}
        </div>
      </Panel>
    );
  };
}

// ── ArchiveFrameStage ───────────────────────────────────────────────────

const stageWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.75),
  "& .media-box": {
    position: "relative",
    width: "100%",
    background: "#111",
    borderRadius: tokens.control.radius,
    overflow: "hidden",
  },
  "& img": {
    display: "block",
    width: "100%",
    height: "auto",
    aspectRatio: "16 / 9",
    objectFit: "contain",
    background: "#111",
  },
  "& .controls": {
    display: "flex",
    alignItems: "center",
    gap: space(0.75),
    flexWrap: "wrap",
  },
  "& input[type=range]": {
    flex: 1,
    minWidth: "10rem",
    accentColor: tokens.accent,
  },
  "& .meta": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space(0.75),
    flexWrap: "wrap",
    fontSize: "0.8125rem",
    color: tokens.muted,
    fontVariantNumeric: "tabular-nums",
  },
  "& mark": {
    background: "#facc15",
    color: "#1f2933",
    padding: "1px 6px",
    borderRadius: "3px",
    fontWeight: 600,
  },
});

export function ArchiveFrameStage(
  handle: Handle<{
    cameraName: string;
    frames: readonly ArchiveFrameItem[];
    index: number;
    playing: boolean;
    loading: boolean;
    onSelectIndex: (idx: number) => void;
    onTogglePlay: () => void;
  }>,
) {
  return () => {
    const {
      cameraName,
      frames,
      index,
      playing,
      loading,
      onSelectIndex,
      onTogglePlay,
    } = handle.props;
    const frame = frames[index] ?? null;

    if (loading) {
      return (
        <Panel>
          <p style={{ margin: 0, color: tokens.muted }}>Loading frames…</p>
        </Panel>
      );
    }
    if (!frame) {
      return (
        <Panel>
          <p style={{ margin: 0, color: tokens.muted }}>
            Select a day on the calendar to inspect archived frames.
          </p>
        </Panel>
      );
    }

    const isH264 = frame.content_type === "video/h264";

    return (
      <Panel>
        <div mix={[stageWrapStyles]}>
          <div class="media-box">
            {isH264 ? (
              <H264KeyframeCanvas
                url={frame.url}
                alt={`${cameraName} at ${LOCAL_FULL_TIME.format(frame.at)}`}
              />
            ) : (
              <img
                src={frame.url}
                alt={`${cameraName} at ${LOCAL_FULL_TIME.format(frame.at)}`}
              />
            )}
          </div>

          <div class="controls">
            <Button
              type="button"
              variant="primary"
              disabled={frames.length < 2}
              mix={on("click", onTogglePlay)}
            >
              {playing ? "Pause" : "Play"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={index <= 0}
              mix={on("click", () => onSelectIndex(Math.max(0, index - 1)))}
            >
              Prev
            </Button>
            <input
              type="range"
              min="0"
              max={String(Math.max(0, frames.length - 1))}
              value={String(index)}
              aria-label="Scrub archived frames"
              mix={on("input", (e) => {
                onSelectIndex(Number(e.currentTarget.value));
              })}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={index >= frames.length - 1}
              mix={on("click", () =>
                onSelectIndex(Math.min(frames.length - 1, index + 1)),
              )}
            >
              Next
            </Button>
          </div>

          <div class="meta">
            <span>
              <strong>{LOCAL_FULL_TIME.format(frame.at)}</strong> · Frame{" "}
              {index + 1} / {frames.length}
              {frame.plows > 0 ? (
                <>
                  {" "}
                  <mark>
                    {frame.plows} plow{frame.plows === 1 ? "" : "s"} nearby
                  </mark>
                </>
              ) : null}
            </span>
            <span>
              {(frame.bytes / 1024).toFixed(1)} KB (
              {isH264 ? "H.264 IDR" : "JPEG"}) ·{" "}
              <a href={frame.url} download>
                Download raw
              </a>
            </span>
          </div>
        </div>
      </Panel>
    );
  };
}

// ── TimelapsePanel ──────────────────────────────────────────────────────

const timelapseFormStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "flex-end",
  gap: space(1),
  "& label": {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    fontSize: "0.75rem",
    color: tokens.muted,
  },
  "& select, & input": {
    font: "inherit",
    fontSize: "0.8125rem",
    padding: "5px 8px",
    borderRadius: tokens.control.radius,
    border: `1px solid ${tokens.control.border}`,
    background: tokens.surface,
    color: tokens.ink,
  },
});

export function TimelapsePanel(
  handle: Handle<{
    isH264: boolean;
    availableCount: number;
    mode: TimelapseSamplingMode;
    everyN: number;
    targetHour: number;
    fps: number;
    busy: boolean;
    progress: number | null;
    status: string | null;
    onChangeMode: (mode: TimelapseSamplingMode) => void;
    onChangeEveryN: (n: number) => void;
    onChangeTargetHour: (hour: number) => void;
    onChangeFps: (fps: number) => void;
    onExport: () => void;
  }>,
) {
  return () => {
    const p = handle.props;
    return (
      <Panel>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: space(0.75),
            flexWrap: "wrap",
            gap: space(0.5),
          }}
        >
          <strong style={{ fontSize: "0.875rem" }}>
            MP4 Timelapse Builder{" "}
            {p.isH264 ? "(Instant Zero-Reencode H.264)" : "(Browser WebCodecs)"}
          </strong>
          <span style={{ fontSize: "0.75rem", color: tokens.muted }}>
            {p.availableCount} frames loaded for current selection
          </span>
        </div>

        <div mix={[timelapseFormStyles]}>
          <label
            mix={on("change", (e) => {
              if (e.target instanceof HTMLSelectElement) {
                p.onChangeMode(e.target.value as TimelapseSamplingMode);
              }
            })}
          >
            Sampling
            <select value={p.mode}>
              <option value="all">All frames</option>
              <option value="every_n">Every Nth frame</option>
              <option value="daily_hour">Daily at hour</option>
            </select>
          </label>

          {p.mode === "every_n" ? (
            <label>
              Step (N)
              <input
                type="number"
                min="2"
                max="60"
                value={String(p.everyN)}
                style={{ width: "4.5rem" }}
                mix={on("input", (e) => {
                  const n = Number(e.currentTarget.value);
                  if (Number.isFinite(n) && n >= 1) p.onChangeEveryN(n);
                })}
              />
            </label>
          ) : null}

          {p.mode === "daily_hour" ? (
            <label
              mix={on("change", (e) => {
                if (e.target instanceof HTMLSelectElement) {
                  p.onChangeTargetHour(Number(e.target.value));
                }
              })}
            >
              Local hour
              <select value={String(p.targetHour)}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={String(h)}>
                    {String(h).padStart(2, "0")}:00
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label
            mix={on("change", (e) => {
              if (e.target instanceof HTMLSelectElement) {
                p.onChangeFps(Number(e.target.value));
              }
            })}
          >
            Frame rate
            <select value={String(p.fps)}>
              <option value="4">4 fps</option>
              <option value="8">8 fps</option>
              <option value="15">15 fps</option>
              <option value="24">24 fps</option>
            </select>
          </label>

          <Button
            type="button"
            variant="primary"
            disabled={p.busy || p.availableCount === 0}
            mix={on("click", p.onExport)}
          >
            {p.busy ? "Building MP4…" : "Download MP4"}
          </Button>
        </div>

        {p.progress !== null ? (
          <progress
            value={String(p.progress)}
            max="1"
            style={{ width: "100%", marginTop: space(0.75) }}
          />
        ) : null}
        {p.status ? (
          <p
            style={{
              margin: `${space(0.5)} 0 0`,
              fontSize: "0.8125rem",
              color: tokens.muted,
            }}
            aria-live="polite"
          >
            {p.status}
          </p>
        ) : null}
      </Panel>
    );
  };
}
