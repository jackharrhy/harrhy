import assert from "node:assert/strict";
import test from "node:test";
import {
  DAYTIME_SPORADIC_INTERVAL_MS,
  MIN_MORNING_SLOT_MS,
  MORNING_WINDOW_MS,
  computeFailureBackoff,
  computeMorningSlotIntervalMs,
  computeNextAlarmTimestamp,
  getStJohnsClock,
  pickNextDueSource,
  stJohnsWallClockToUtcMs,
  type SchedulableImportSource,
  type SourceBackoffState,
} from "../src/orbs/harbour/scheduler.ts";

function makeSource(
  id: string,
  lastSyncedAt: number | null,
  enabled = true,
): SchedulableImportSource {
  return {
    source_id: id,
    source_kind: "rippling",
    entity_id: `company-${id}`,
    source_identifier: id,
    source_url: "",
    enabled,
    last_synced_at: lastSyncedAt,
  };
}

test("computeMorningSlotIntervalMs dynamically scales to fit all N sources inside 08:00-10:00", () => {
  const for46 = computeMorningSlotIntervalMs(46);
  assert.ok(for46 * 46 <= MORNING_WINDOW_MS);
  assert.ok(for46 >= 150_000 && for46 <= 160_000); // ~2.6 min

  const for200 = computeMorningSlotIntervalMs(200);
  assert.ok(for200 * 200 <= MORNING_WINDOW_MS);
  assert.equal(for200, 36_000); // 36s

  // Clamps to MIN_MORNING_SLOT_MS for extreme counts
  assert.equal(computeMorningSlotIntervalMs(10_000), MIN_MORNING_SLOT_MS);
});

test("morning sweep picks stalest unchecked source, respects backoffs, and sleeps overnight after 20:00", () => {
  // 2026-12-24 08:15 America/St_Johns (NST, UTC-3:30)
  const morningNow = stJohnsWallClockToUtcMs(2026, 12, 24, 8, 15);
  const yesterday = morningNow - 24 * 60 * 60 * 1000;
  const alreadyCheckedToday = stJohnsWallClockToUtcMs(2026, 12, 24, 8, 5);

  const sources = [
    makeSource("already-done", alreadyCheckedToday),
    makeSource("backed-off", yesterday - 1000),
    makeSource("stalest", yesterday),
    makeSource("disabled", yesterday - 5000, false),
  ];

  const backoffs = new Map<string, SourceBackoffState>([
    [
      "backed-off",
      { failCount: 1, nextEligibleAt: morningNow + 3_600_000 },
    ],
  ]);

  const picked = pickNextDueSource(sources, backoffs, morningNow);
  assert.equal(picked?.source_id, "stalest");

  // Next alarm during morning sweep uses dynamic slot interval
  const nextMorningAlarm = computeNextAlarmTimestamp(
    sources,
    backoffs,
    morningNow,
  );
  assert.equal(
    nextMorningAlarm - morningNow,
    computeMorningSlotIntervalMs(3),
  );

  // Overnight (21:00 St. John's) sleeps straight until 08:00 the next morning
  const nightNow = stJohnsWallClockToUtcMs(2026, 12, 24, 21, 0);
  assert.equal(pickNextDueSource(sources, backoffs, nightNow), null);
  const wakeAt = computeNextAlarmTimestamp(sources, backoffs, nightNow);
  const wakeClock = getStJohnsClock(wakeAt);
  assert.equal(wakeClock.year, 2026);
  assert.equal(wakeClock.month, 12);
  assert.equal(wakeClock.day, 25);
  assert.equal(wakeClock.hour, 8);
  assert.equal(wakeClock.minute, 0);

  // Daytime sporadic check-in (14:00 St. John's) schedules +45 min
  const daytimeNow = stJohnsWallClockToUtcMs(2026, 12, 24, 14, 0);
  const daytimeNext = computeNextAlarmTimestamp(sources, backoffs, daytimeNow);
  assert.equal(daytimeNext - daytimeNow, DAYTIME_SPORADIC_INTERVAL_MS);
});

test("computeFailureBackoff escalates exponentially and fast-tracks 429 rate limits", () => {
  const t0 = 1_700_000_000_000;
  const f1 = computeFailureBackoff(undefined, "ECONNREFUSED", t0);
  assert.equal(f1.failCount, 1);
  assert.equal(f1.nextEligibleAt - t0, 1 * 60 * 60 * 1000); // 1h

  const f2 = computeFailureBackoff(f1, "ECONNREFUSED", t0);
  assert.equal(f2.failCount, 2);
  assert.equal(f2.nextEligibleAt - t0, 2 * 60 * 60 * 1000); // 2h

  const f3 = computeFailureBackoff(f2, "ECONNREFUSED", t0);
  assert.equal(f3.nextEligibleAt - t0, 6 * 60 * 60 * 1000); // 6h

  // 429 starts at 2h immediately on first failure
  const rateLimited = computeFailureBackoff(
    undefined,
    "Workday API error: 429 Too Many Requests",
    t0,
  );
  assert.equal(rateLimited.nextEligibleAt - t0, 2 * 60 * 60 * 1000);
});
