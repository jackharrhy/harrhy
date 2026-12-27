/**
 * Pure coverage calendar math & timelapse frame selection for camera archives
 * in `America/St_Johns` local time (DST-safe).
 */

export const ARCHIVE_TIMEZONE = "America/St_Johns";

export interface DailyCoverageRow {
  readonly day_local: string; // YYYY-MM-DD
  readonly frame_count: number;
  readonly plow_frame_count: number;
  readonly first_at: number;
  readonly last_at: number;
}

export interface ArchiveFrameItem {
  readonly at: number;
  readonly url: string;
  readonly plows: number;
  readonly content_type: string;
  readonly bytes: number;
}

export interface MonthCoverageSummary {
  readonly yearMonth: string; // YYYY-MM
  readonly year: number;
  readonly month: number; // 1..12
  readonly label: string;
  readonly daysInMonth: number;
  readonly coveredDays: number;
  readonly totalFrames: number;
  readonly totalPlowFrames: number;
  readonly coveragePct: number;
  readonly daysByDate: ReadonlyMap<string, DailyCoverageRow>;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const LOCAL_PARTS_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: ARCHIVE_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

interface LocalDateTimeParts {
  readonly day: string; // YYYY-MM-DD
  readonly hour: number; // 0..23
  readonly minute: number; // 0..59
  readonly second: number; // 0..59
}

function localDateTimeParts(epochMs: number): LocalDateTimeParts {
  const parts = LOCAL_PARTS_FMT.formatToParts(new Date(epochMs));
  let y = "1970";
  let m = "01";
  let d = "01";
  let h = 0;
  let min = 0;
  let s = 0;
  for (const p of parts) {
    if (p.type === "year") y = p.value;
    else if (p.type === "month") m = p.value;
    else if (p.type === "day") d = p.value;
    else if (p.type === "hour") h = Number(p.value) % 24;
    else if (p.type === "minute") min = Number(p.value);
    else if (p.type === "second") s = Number(p.value);
  }
  return { day: `${y}-${m}-${d}`, hour: h, minute: min, second: s };
}

function findLocalMidnight(utcBase: number, targetDay: string): number {
  for (let offsetMin = 120; offsetMin <= 270; offsetMin += 30) {
    const candidate = utcBase + offsetMin * 60_000;
    const p = localDateTimeParts(candidate);
    if (p.day === targetDay && p.hour === 0 && p.minute === 0) {
      return candidate;
    }
  }
  return utcBase + 210 * 60_000; // fallback NST (-03:30)
}

/**
 * Returns exact UTC `[since, until]` epoch ms bounds for a `YYYY-MM-DD` local day
 * in `America/St_Johns`, handling both NST (-03:30) and NDT (-02:30) DST shifts.
 */
export function localDayBounds(dayLocal: string): {
  since: number;
  until: number;
} {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayLocal);
  if (!m) {
    const now = Date.now();
    return { since: now - 86_400_000, until: now };
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  // NST is UTC-3:30, NDT is UTC-2:30. Find the exact midnight boundary by probing
  // from UTC 02:00..04:30 in 30-min steps (Newfoundland is always half-hour offset).
  const startUtcBase = Date.UTC(y, mo - 1, d, 0, 0, 0);
  const nextUtcBase = Date.UTC(y, mo - 1, d + 1, 0, 0, 0);
  const nextDate = new Date(nextUtcBase);
  const nextDay = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, "0")}-${String(nextDate.getUTCDate()).padStart(2, "0")}`;
  const since = findLocalMidnight(startUtcBase, dayLocal);
  const until = findLocalMidnight(nextUtcBase, nextDay) - 1;
  return { since, until };
}

function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function buildMonthSummaries(
  days: readonly DailyCoverageRow[],
): MonthCoverageSummary[] {
  const byMonth = new Map<string, DailyCoverageRow[]>();
  for (const row of days) {
    const ym = row.day_local.slice(0, 7);
    const list = byMonth.get(ym);
    if (list) list.push(row);
    else byMonth.set(ym, [row]);
  }
  return [...byMonth.entries()]
    .toSorted(([a], [b]) => b.localeCompare(a))
    .map(([yearMonth, rows]) => {
      const year = Number(yearMonth.slice(0, 4));
      const month = Number(yearMonth.slice(5, 7));
      const dim = daysInCalendarMonth(year, month);
      const map = new Map<string, DailyCoverageRow>();
      let totalFrames = 0;
      let totalPlowFrames = 0;
      for (const r of rows) {
        map.set(r.day_local, r);
        totalFrames += r.frame_count;
        totalPlowFrames += r.plow_frame_count;
      }
      const coveredDays = rows.filter((r) => r.frame_count > 0).length;
      return {
        yearMonth,
        year,
        month,
        label: `${MONTH_NAMES[month - 1] ?? yearMonth} ${year}`,
        daysInMonth: dim,
        coveredDays,
        totalFrames,
        totalPlowFrames,
        coveragePct: Math.round((coveredDays / dim) * 100),
        daysByDate: map,
      };
    });
}

export interface HourBucket {
  readonly hour: number;
  readonly count: number;
  readonly plowCount: number;
  readonly frames: ArchiveFrameItem[];
}

export function buildDayHourBuckets(
  frames: readonly ArchiveFrameItem[],
): HourBucket[] {
  const buckets: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: 0,
    plowCount: 0,
    frames: [],
  }));
  for (const frame of frames) {
    const { hour } = localDateTimeParts(frame.at);
    const b = buckets[hour];
    if (!b) continue;
    (b.frames as ArchiveFrameItem[]).push(frame);
    (b as { count: number }).count += 1;
    if (frame.plows > 0) (b as { plowCount: number }).plowCount += 1;
  }
  return buckets;
}

export type TimelapseSamplingMode = "all" | "every_n" | "daily_hour";

export function selectTimelapseFrames(
  frames: readonly ArchiveFrameItem[],
  mode: TimelapseSamplingMode,
  options?: { readonly everyN?: number; readonly targetHour?: number },
): ArchiveFrameItem[] {
  if (frames.length === 0) return [];
  if (mode === "all") return [...frames];
  if (mode === "every_n") {
    const step = Math.max(1, Math.floor(options?.everyN ?? 2));
    return frames.filter((_, idx) => idx % step === 0);
  }
  // daily_hour: pick the single frame closest to targetHour:00 local time per calendar day.
  const targetMin = Math.max(0, Math.min(23, options?.targetHour ?? 12)) * 60;
  const bestByDay = new Map<
    string,
    { frame: ArchiveFrameItem; dist: number }
  >();
  for (const frame of frames) {
    const p = localDateTimeParts(frame.at);
    const minuteOfDay = p.hour * 60 + p.minute;
    const dist = Math.abs(minuteOfDay - targetMin);
    const cur = bestByDay.get(p.day);
    if (!cur || dist < cur.dist) {
      bestByDay.set(p.day, { frame, dist });
    }
  }
  return [...bestByDay.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => v.frame);
}
