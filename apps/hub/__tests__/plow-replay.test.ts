import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReplayTimeline,
  findVisits,
  parseReplayState,
  realTimeAt,
  REPLAY_MAX_RANGE_MS,
  replayFrameSize,
  serializeReplayState,
  videoTimeAt,
  type ReplayTrail,
} from "../src/plow/replay.ts";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const H = 3_600_000;
const M = 60_000;

test("replay state round-trips through a share link and clamps bad input", () => {
  const state = parseReplayState(
    new URLSearchParams(
      "bbox=-52.72,47.55,-52.70,47.57&since=2026-12-21T00:00:00Z&until=2026-12-22T00:00:00Z&len=60&aspect=9:16&pace=uniform",
    ),
    NOW,
  );
  assert.deepEqual(state.bbox, {
    west: -52.72,
    south: 47.55,
    east: -52.7,
    north: 47.57,
  });
  assert.equal(state.lengthSec, 60);
  assert.equal(state.aspect, "9:16");
  assert.equal(state.pacing, "uniform");
  assert.deepEqual(parseReplayState(serializeReplayState(state), NOW), state);

  const bad = parseReplayState(
    new URLSearchParams(
      "bbox=1,2&since=2020-01-01&until=2099-01-01&len=7&aspect=4:3",
    ),
    NOW,
  );
  assert.equal(bad.bbox, null);
  assert.equal(bad.until, NOW, "future end clamps to now");
  assert.equal(
    bad.until - bad.since,
    REPLAY_MAX_RANGE_MS,
    "range clamps to 7 days",
  );
  assert.equal(bad.lengthSec, 30);
  assert.equal(bad.aspect, "16:9");
});

test("frame sizes leave room for the footer", () => {
  for (const aspect of ["16:9", "1:1", "9:16"] as const) {
    const f = replayFrameSize(aspect);
    assert.equal(f.mapHeight + f.footer, f.height);
    assert.equal(f.width % 2, 0, "H.264 needs even dimensions");
    assert.equal(f.height % 2, 0);
  }
});

const trail = (
  vehicle: string,
  points: [number, number, number][],
): ReplayTrail => ({
  sourceId: "st_johns",
  vehicleId: vehicle,
  description: vehicle,
  vehicleType: "SA PLOW TRUCK",
  coordinates: points.map(([x, y]) => [x, y] as [number, number]),
  timestamps: points.map(([, , t]) => t),
});

test("findVisits groups in-area points into visits split by quiet gaps", () => {
  const bbox = { west: -52.72, south: 47.55, east: -52.7, north: 47.57 };
  const trails = [
    trail("A", [
      [-52.71, 47.56, NOW - 10 * H],
      [-52.71, 47.561, NOW - 10 * H + 5 * M],
      [-52.9, 47.9, NOW - 9 * H], // outside the area
    ]),
    trail("B", [
      [-52.705, 47.565, NOW - 10 * H + 8 * M],
      [-52.705, 47.565, NOW - 2 * H],
    ]),
  ];
  const visits = findVisits(trails, bbox);
  assert.equal(visits.length, 2);
  assert.deepEqual(visits[0]!.vehicles.toSorted(), ["A", "B"]);
  assert.equal(visits[0]!.end - visits[0]!.start, 8 * M);
  assert.deepEqual(visits[1]!.vehicles, ["B"]);
  assert.equal(
    findVisits(trails, { west: 0, south: 0, east: 1, north: 1 }).length,
    0,
  );
});

test("smart pacing spends most of the video on visits and is monotonic", () => {
  const since = NOW - 48 * H;
  const visits = [
    {
      start: NOW - 40 * H,
      end: NOW - 39 * H,
      vehicles: ["A"],
      sources: ["st_johns"],
    },
    {
      start: NOW - 5 * H,
      end: NOW - 4 * H,
      vehicles: ["B"],
      sources: ["st_johns"],
    },
  ];
  const tl = buildReplayTimeline(since, NOW, visits, 30, "smart");
  assert.equal(tl[0]!.videoStart, 0);
  assert.ok(Math.abs(tl.at(-1)!.videoEnd - 30) < 1e-9);
  const activeVideo = tl
    .filter((s) => s.kind === "active")
    .reduce((n, s) => n + s.videoEnd - s.videoStart, 0);
  assert.ok(activeVideo >= 30 * 0.75 - 1e-9, `active ${activeVideo}s`);
  for (const s of tl.filter((x) => x.kind === "quiet")) {
    assert.ok(
      s.videoEnd - s.videoStart <= 1.5 + 1e-9,
      "quiet stretches fast-forward",
    );
  }

  let last = -Infinity;
  for (let v = 0; v <= 30; v += 0.25) {
    const t = realTimeAt(tl, v);
    assert.ok(t >= last, "real time never goes backwards");
    last = t;
  }
  assert.equal(realTimeAt(tl, 0), since);
  assert.equal(realTimeAt(tl, 30), NOW);
  const v = videoTimeAt(tl, visits[1]!.start);
  assert.ok(
    Math.abs(realTimeAt(tl, v) - visits[1]!.start) < 1000,
    "videoTimeAt inverts realTimeAt",
  );
});

test("uniform pacing (and no visits) is one linear span", () => {
  const tl = buildReplayTimeline(NOW - 24 * H, NOW, [], 15, "smart");
  assert.equal(tl.length, 1);
  assert.equal(realTimeAt(tl, 7.5), NOW - 12 * H);
});
