/**
 * Dynamic, timezone-aware (`America/St_Johns`) job-import scheduler for
 * `HarbourOrbObject` Durable Object alarms.
 *
 * Schedule policy:
 *  - **Morning sweep (08:00–10:00 America/St_Johns):** dynamically spaces all N
 *    active sources across the 2-hour window (`floor(2h / N)`, min 15s) so
 *    every company is checked in the morning regardless of how N grows.
 *  - **Daytime sporadic check-ins (10:00–20:00 America/St_Johns):** checks one
 *    stalest due source every 45 minutes (if older than 6h) to catch mid-day
 *    postings without hammering ATS endpoints.
 *  - **Overnight quiet (20:00–08:00 America/St_Johns):** sleeps straight until
 *    the next 08:00 America/St_Johns.
 *  - **Per-source exponential backoff:** failing sources back off
 *    `1h -> 2h -> 6h -> 12h -> 24h` (and 429 rate limits start at `2h` minimum),
 *    resetting immediately on success.
 */

export const HARBOUR_TZ = "America/St_Johns";
export const MORNING_START_HOUR = 8;
export const MORNING_END_HOUR = 10;
export const DAYTIME_END_HOUR = 20;
export const MORNING_WINDOW_MS =
  (MORNING_END_HOUR - MORNING_START_HOUR) * 60 * 60 * 1000; // 2 hours
export const MIN_MORNING_SLOT_MS = 15_000;
export const DAYTIME_SPORADIC_INTERVAL_MS = 45 * 60 * 1000; // 45 min
export const DAYTIME_FRESHNESS_MS = 6 * 60 * 60 * 1000; // 6 hours

const BACKOFF_LADDER_MS = [
  1 * 60 * 60 * 1000, // 1h
  2 * 60 * 60 * 1000, // 2h
  6 * 60 * 60 * 1000, // 6h
  12 * 60 * 60 * 1000, // 12h
  24 * 60 * 60 * 1000, // 24h cap
] as const;

export interface SchedulableImportSource {
  source_id: string;
  source_kind: string;
  entity_id: string | null;
  source_identifier: string;
  source_url: string;
  enabled: boolean | number;
  last_synced_at: number | null;
}

export interface SourceBackoffState {
  failCount: number;
  nextEligibleAt: number;
  lastError?: string;
}

interface LocalWallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const tzFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: HARBOUR_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function getStJohnsClock(nowMs: number): LocalWallClock {
  const parts = tzFormatter.formatToParts(new Date(nowMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  }
  return {
    year: map.year!,
    month: map.month!,
    day: map.day!,
    hour: map.hour!,
    minute: map.minute!,
    second: map.second!,
  };
}

/**
 * Resolves a wall-clock `hour:00:00` on `year-month-day` in `America/St_Johns`
 * to a UTC epoch timestamp (ms), handling NST (-03:30) and NDT (-02:30) DST cleanly.
 */
export function stJohnsWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
): number {
  // Initial guess: assume UTC-3:30 (+210 min offset)
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0) + 210 * 60 * 1000;
  for (let i = 0; i < 3; i += 1) {
    const actual = getStJohnsClock(guess);
    const wantedTotalMin =
      Date.UTC(year, month - 1, day, hour, minute) / 60_000;
    const actualTotalMin =
      Date.UTC(
        actual.year,
        actual.month - 1,
        actual.day,
        actual.hour,
        actual.minute,
      ) / 60_000;
    const diffMin = wantedTotalMin - actualTotalMin;
    if (diffMin === 0) break;
    guess += diffMin * 60_000;
  }
  return guess;
}

/** Computes today's 08:00 America/St_Johns timestamp in UTC ms. */
export function todayMorningStartMs(nowMs: number): number {
  const c = getStJohnsClock(nowMs);
  return stJohnsWallClockToUtcMs(c.year, c.month, c.day, MORNING_START_HOUR, 0);
}

/** Computes the next upcoming 08:00 America/St_Johns timestamp strictly after `nowMs`. */
export function nextMorningStartMs(nowMs: number): number {
  const c = getStJohnsClock(nowMs);
  const today8am = stJohnsWallClockToUtcMs(
    c.year,
    c.month,
    c.day,
    MORNING_START_HOUR,
    0,
  );
  if (nowMs < today8am) return today8am;
  const tomorrow = new Date(Date.UTC(c.year, c.month - 1, c.day + 1));
  return stJohnsWallClockToUtcMs(
    tomorrow.getUTCFullYear(),
    tomorrow.getUTCMonth() + 1,
    tomorrow.getUTCDate(),
    MORNING_START_HOUR,
    0,
  );
}

/**
 * Dynamic spacing between sources during the 08:00–10:00 morning sweep.
 * Scales smoothly with `activeSourceCount` so all sources fit inside the 2h window.
 */
export function computeMorningSlotIntervalMs(
  activeSourceCount: number,
): number {
  const count = Math.max(1, activeSourceCount);
  return Math.max(MIN_MORNING_SLOT_MS, Math.floor(MORNING_WINDOW_MS / count));
}

/** Computes the next backoff state after a source fetch failure. */
export function computeFailureBackoff(
  prev: SourceBackoffState | undefined,
  errorMessage: string,
  nowMs: number,
): SourceBackoffState {
  const isRateLimited = /\b429\b|too many requests|rate limit/i.test(
    errorMessage,
  );
  const nextFailCount = (prev?.failCount ?? 0) + 1;
  const ladderIndex = Math.min(
    BACKOFF_LADDER_MS.length - 1,
    isRateLimited ? Math.max(1, nextFailCount - 1) : nextFailCount - 1,
  );
  const delayMs = BACKOFF_LADDER_MS[ladderIndex]!;
  return {
    failCount: nextFailCount,
    nextEligibleAt: nowMs + delayMs,
    lastError: errorMessage.slice(0, 300),
  };
}

/**
 * Picks the single stalest due import source at `nowMs`, or `null` if none are due.
 */
export function pickNextDueSource(
  sources: readonly SchedulableImportSource[],
  backoffs: ReadonlyMap<string, SourceBackoffState>,
  nowMs: number,
): SchedulableImportSource | null {
  const enabled = sources.filter((s) => Boolean(s.enabled));
  if (enabled.length === 0) return null;

  const clock = getStJohnsClock(nowMs);
  const inMorningWindow =
    clock.hour >= MORNING_START_HOUR && clock.hour < MORNING_END_HOUR;
  const inDaytimeWindow =
    clock.hour >= MORNING_END_HOUR && clock.hour < DAYTIME_END_HOUR;

  if (!inMorningWindow && !inDaytimeWindow) {
    return null;
  }

  const morningCutoff = todayMorningStartMs(nowMs);
  const daytimeCutoff = nowMs - DAYTIME_FRESHNESS_MS;

  const due = enabled.filter((s) => {
    const backoff = backoffs.get(s.source_id);
    if (backoff && nowMs < backoff.nextEligibleAt) return false;
    const last = s.last_synced_at ?? 0;
    if (inMorningWindow) {
      return last < morningCutoff;
    }
    return last < daytimeCutoff;
  });

  if (due.length === 0) return null;
  due.sort((a, b) => (a.last_synced_at ?? 0) - (b.last_synced_at ?? 0));
  return due[0]!;
}

/**
 * Computes the next Durable Object `setAlarm` UTC timestamp after an alarm tick.
 */
export function computeNextAlarmTimestamp(
  sources: readonly SchedulableImportSource[],
  backoffs: ReadonlyMap<string, SourceBackoffState>,
  nowMs: number,
): number {
  const enabled = sources.filter((s) => Boolean(s.enabled));
  if (enabled.length === 0) {
    return nextMorningStartMs(nowMs);
  }

  const clock = getStJohnsClock(nowMs);
  const inMorningWindow =
    clock.hour >= MORNING_START_HOUR && clock.hour < MORNING_END_HOUR;
  const inDaytimeWindow =
    clock.hour >= MORNING_END_HOUR && clock.hour < DAYTIME_END_HOUR;

  if (inMorningWindow) {
    const remaining = enabled.filter((s) => {
      const backoff = backoffs.get(s.source_id);
      if (backoff && nowMs < backoff.nextEligibleAt) return false;
      return (s.last_synced_at ?? 0) < todayMorningStartMs(nowMs);
    });
    if (remaining.length > 0) {
      const slotMs = computeMorningSlotIntervalMs(enabled.length);
      return nowMs + slotMs;
    }
    // Morning sweep finished! Transition to sporadic daytime check-ins.
    return nowMs + DAYTIME_SPORADIC_INTERVAL_MS;
  }

  if (inDaytimeWindow) {
    const nextCheck = nowMs + DAYTIME_SPORADIC_INTERVAL_MS;
    const nextClock = getStJohnsClock(nextCheck);
    if (
      nextClock.hour >= DAYTIME_END_HOUR ||
      nextClock.hour < MORNING_START_HOUR
    ) {
      return nextMorningStartMs(nowMs);
    }
    return nextCheck;
  }

  // Overnight quiet window (20:00–08:00 America/St_Johns) -> sleep until 08:00.
  return nextMorningStartMs(nowMs);
}
