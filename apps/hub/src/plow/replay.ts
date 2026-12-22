/**
 * Replay studio model: shareable URL state, plow "visits" inside an area, and
 * the smart pacing that maps video time to real time (quiet stretches fast-
 * forward, visits play at a steady pace). Pure, shared by browser and tests.
 */

import { inBbox, parseBbox, type PlowBbox } from "./coverage.ts";

export type ReplayAspect = "16:9" | "1:1" | "9:16";
export type ReplayPacing = "smart" | "uniform";

export interface ReplayState {
  readonly bbox: PlowBbox | null;
  readonly since: number;
  readonly until: number;
  readonly lengthSec: number;
  readonly aspect: ReplayAspect;
  readonly pacing: ReplayPacing;
}

export const REPLAY_MAX_RANGE_MS = 7 * 86_400_000;
const REPLAY_LENGTHS = [15, 30, 60] as const;
const ASPECTS: readonly ReplayAspect[] = ["16:9", "1:1", "9:16"];

/** Output pixel size of the whole frame and the map area above the footer. */
export function replayFrameSize(aspect: ReplayAspect) {
  const size =
    aspect === "1:1"
      ? { width: 1080, height: 1080 }
      : aspect === "9:16"
        ? { width: 720, height: 1280 }
        : { width: 1280, height: 720 };
  const footer = Math.round(size.height * (aspect === "9:16" ? 0.09 : 0.12));
  return { ...size, footer, mapHeight: size.height - footer };
}

function defaultReplayState(now: number): ReplayState {
  return {
    bbox: null,
    since: now - 24 * 3_600_000,
    until: now,
    lengthSec: 30,
    aspect: "16:9",
    pacing: "smart",
  };
}

function parseTime(raw: string | null): number | null {
  if (!raw) return null;
  const n = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(n) ? n : null;
}

/** Reads `/replay?bbox=&since=&until=&len=&aspect=&pace=`; anything invalid falls back. */
export function parseReplayState(
  params: URLSearchParams,
  now: number,
): ReplayState {
  const base = defaultReplayState(now);
  let until = parseTime(params.get("until")) ?? base.until;
  let since = parseTime(params.get("since")) ?? until - 24 * 3_600_000;
  if (until > now) until = now;
  if (since >= until) since = until - 3_600_000;
  if (until - since > REPLAY_MAX_RANGE_MS) since = until - REPLAY_MAX_RANGE_MS;
  const len = Number(params.get("len"));
  const aspect = params.get("aspect") as ReplayAspect;
  return {
    bbox: parseBbox(params.get("bbox")),
    since,
    until,
    lengthSec: (REPLAY_LENGTHS as readonly number[]).includes(len)
      ? len
      : base.lengthSec,
    aspect: ASPECTS.includes(aspect) ? aspect : base.aspect,
    pacing: params.get("pace") === "uniform" ? "uniform" : "smart",
  };
}

export function serializeReplayState(state: ReplayState): URLSearchParams {
  const p = new URLSearchParams();
  if (state.bbox) {
    const { west, south, east, north } = state.bbox;
    p.set(
      "bbox",
      [west, south, east, north].map((n) => n.toFixed(5)).join(","),
    );
  }
  p.set("since", new Date(state.since).toISOString());
  p.set("until", new Date(state.until).toISOString());
  p.set("len", String(state.lengthSec));
  p.set("aspect", state.aspect);
  p.set("pace", state.pacing);
  return p;
}

// ── Visits ──────────────────────────────────────────────────────────────

export interface ReplayTrail {
  readonly sourceId: string;
  readonly vehicleId: string;
  readonly description: string;
  readonly vehicleType: string;
  readonly coordinates: readonly (readonly [number, number])[];
  readonly timestamps: readonly number[];
}

export interface ReplayVisit {
  readonly start: number;
  readonly end: number;
  readonly vehicles: readonly string[];
  readonly sources: readonly string[];
}

/** Quiet time longer than this splits two visits. */
const VISIT_GAP_MS = 15 * 60_000;

/** When plows were inside the area: in-area points grouped by gaps longer than `gapMs`. */
export function findVisits(
  trails: readonly ReplayTrail[],
  bbox: PlowBbox | null,
  gapMs = VISIT_GAP_MS,
): ReplayVisit[] {
  const hits: { t: number; vehicle: string; source: string }[] = [];
  for (const trail of trails) {
    trail.coordinates.forEach(([lng, lat], i) => {
      if (inBbox({ lng, lat }, bbox ?? undefined)) {
        hits.push({
          t: trail.timestamps[i]!,
          vehicle: trail.description,
          source: trail.sourceId,
        });
      }
    });
  }
  hits.sort((a, b) => a.t - b.t);

  const visits: ReplayVisit[] = [];
  let current: {
    start: number;
    end: number;
    vehicles: Set<string>;
    sources: Set<string>;
  } | null = null;
  for (const hit of hits) {
    if (!current || hit.t - current.end > gapMs) {
      if (current) visits.push(freeze(current));
      current = {
        start: hit.t,
        end: hit.t,
        vehicles: new Set(),
        sources: new Set(),
      };
    }
    current.end = hit.t;
    current.vehicles.add(hit.vehicle);
    current.sources.add(hit.source);
  }
  if (current) visits.push(freeze(current));
  return visits;
}

function freeze(v: {
  start: number;
  end: number;
  vehicles: Set<string>;
  sources: Set<string>;
}): ReplayVisit {
  return {
    start: v.start,
    end: v.end,
    vehicles: [...v.vehicles],
    sources: [...v.sources],
  };
}

// ── Pacing ──────────────────────────────────────────────────────────────

export interface ReplaySpan {
  readonly kind: "active" | "quiet";
  readonly realStart: number;
  readonly realEnd: number;
  readonly videoStart: number;
  readonly videoEnd: number;
}

/** Visits are padded so the approach and departure are visible. */
const VISIT_PAD_MS = 5 * 60_000;
/** A quiet stretch never takes more than this much video time. */
const MAX_QUIET_VIDEO_SEC = 1.5;
const QUIET_SHARE = 0.25;

/**
 * Builds the piecewise-linear video→real time mapping. Uniform pacing is one span;
 * smart pacing gives visits most of the runtime and fast-forwards the gaps.
 */
export function buildReplayTimeline(
  since: number,
  until: number,
  visits: readonly ReplayVisit[],
  lengthSec: number,
  pacing: ReplayPacing,
): ReplaySpan[] {
  if (pacing === "uniform" || visits.length === 0) {
    return [
      {
        kind: visits.length ? "active" : "quiet",
        realStart: since,
        realEnd: until,
        videoStart: 0,
        videoEnd: lengthSec,
      },
    ];
  }

  const raw: { kind: "active" | "quiet"; start: number; end: number }[] = [];
  let cursor = since;
  for (const v of visits) {
    const start = Math.max(since, v.start - VISIT_PAD_MS);
    const end = Math.min(until, v.end + VISIT_PAD_MS);
    if (start > cursor) raw.push({ kind: "quiet", start: cursor, end: start });
    const prev = raw.at(-1);
    if (prev?.kind === "active" && start <= prev.end)
      prev.end = Math.max(prev.end, end);
    else raw.push({ kind: "active", start: Math.max(start, cursor), end });
    cursor = Math.max(cursor, end);
  }
  if (cursor < until) raw.push({ kind: "quiet", start: cursor, end: until });

  const quiet = raw.filter((s) => s.kind === "quiet");
  const active = raw.filter((s) => s.kind === "active");
  const quietBudget = lengthSec * QUIET_SHARE;
  const quietTotal = quiet.reduce((n, s) => n + (s.end - s.start), 0) || 1;
  const quietSeconds = (s: { start: number; end: number }) =>
    Math.min(
      MAX_QUIET_VIDEO_SEC,
      (quietBudget * (s.end - s.start)) / quietTotal,
    );
  // Active spans absorb whatever the (capped) quiet spans don't use, so the total is exact.
  const activeBudget =
    lengthSec - quiet.reduce((n, s) => n + quietSeconds(s), 0);
  const activeTotal = active.reduce((n, s) => n + (s.end - s.start), 0) || 1;

  let video = 0;
  return raw.map((s) => {
    const seconds =
      s.kind === "quiet"
        ? quietSeconds(s)
        : (activeBudget * (s.end - s.start)) / activeTotal;
    const span: ReplaySpan = {
      kind: s.kind,
      realStart: s.start,
      realEnd: s.end,
      videoStart: video,
      videoEnd: video + seconds,
    };
    video += seconds;
    return span;
  });
}

/** Real timestamp shown at a given video second. */
export function realTimeAt(
  timeline: readonly ReplaySpan[],
  videoSec: number,
): number {
  const first = timeline[0]!;
  if (videoSec <= first.videoStart) return first.realStart;
  for (const s of timeline) {
    if (videoSec <= s.videoEnd) {
      const f =
        s.videoEnd === s.videoStart
          ? 1
          : (videoSec - s.videoStart) / (s.videoEnd - s.videoStart);
      return s.realStart + f * (s.realEnd - s.realStart);
    }
  }
  return timeline.at(-1)!.realEnd;
}

/** Inverse of `realTimeAt`, for jumping to a visit. */
export function videoTimeAt(
  timeline: readonly ReplaySpan[],
  realTime: number,
): number {
  for (const s of timeline) {
    if (realTime <= s.realEnd) {
      const f =
        s.realEnd === s.realStart
          ? 0
          : Math.max(0, realTime - s.realStart) / (s.realEnd - s.realStart);
      return s.videoStart + f * (s.videoEnd - s.videoStart);
    }
  }
  return timeline.at(-1)!.videoEnd;
}

export function formatDuration(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return mins % 60 ? `${h}h ${mins % 60}m` : `${h}h`;
}
