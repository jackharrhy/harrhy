import assert from "node:assert/strict";
import test from "node:test";
import {
  createRoadFeed,
  decodePolyline,
  parseRoadEvents,
  parseWinterRoads,
  type RoadReport,
} from "../src/orbs/roads/client.ts";
import { ROAD_EVENT_KINDS, ROAD_LEVELS } from "../src/shared/map-legends.ts";
import { property, type Rng } from "./random.ts";

/** Google's polyline algorithm, written independently of the decoder under test. */
function encodePolyline(points: readonly [number, number][]): string {
  let out = "";
  let prevLat = 0;
  let prevLng = 0;
  const encode = (delta: number) => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of points) {
    const y = Math.round(lat * 1e5);
    const x = Math.round(lng * 1e5);
    encode(y - prevLat);
    encode(x - prevLng);
    prevLat = y;
    prevLng = x;
  }
  return out;
}

const randomLine = (r: Rng, min = 0): [number, number][] =>
  Array.from({ length: r.int(min, 30) }, () => [
    r.float(-180, 180),
    r.float(-90, 90),
  ]);

const ROAD_KEYS = [
  "Id",
  "LocationDescription",
  "Primary Condition",
  "Secondary Conditions",
  "Visibility",
  "AreaName",
  "RoadwayName",
  "EncodedPolyline",
  "LastUpdated",
];
const EVENT_KEYS = [
  "ID",
  "RoadwayName",
  "Description",
  "Comment",
  "EventType",
  "EventSubType",
  "Severity",
  "IsFullClosure",
  "Latitude",
  "Longitude",
  "LastUpdated",
  "StartDate",
  "PlannedEndDate",
];

test("polylines round-trip through encode and decode at 1e-5 precision", async () => {
  await property(300, (r) => {
    const line = randomLine(r);
    const decoded = decodePolyline(encodePolyline(line));
    assert.deepEqual(
      decoded,
      line.map(([x, y]) => [
        Math.round(x * 1e5) / 1e5,
        Math.round(y * 1e5) / 1e5,
      ]),
    );
  });
});

test("decoding garbage yields finite points or the documented truncation error", async () => {
  await property(500, (r) => {
    const s = r.bool(0.5)
      ? r.string(40, "?@_`abc~\u007f\u0080 !#09AZ|{}")
      : encodePolyline(randomLine(r, 1)).slice(0, -r.int(1, 3));
    let points: [number, number][];
    try {
      points = decodePolyline(s);
    } catch (err) {
      assert.equal((err as Error).message, "truncated polyline");
      return;
    }
    assert.ok(points.length <= s.length / 2);
    for (const [x, y] of points)
      assert.ok(Number.isFinite(x) && Number.isFinite(y), s);
  });
});

/** A plausible 511 row with a few fields swapped for junk. */
function mutate(r: Rng, row: Record<string, unknown>, keys: string[]) {
  const out: Record<string, unknown> = { ...row };
  for (let i = r.int(0, 3); i > 0; i--) {
    const key = r.pick(keys);
    if (r.bool(0.2)) delete out[key];
    else out[key] = r.junk(keys, 2);
  }
  return out;
}

test("parseWinterRoads never throws on junk and only emits drawable, well-typed roads", async () => {
  await property(600, (r) => {
    const valid = {
      Id: r.int(1, 9999),
      LocationDescription: r.string(),
      "Primary Condition": r.pick([
        "Bare Dry",
        "Partly Covered",
        "Covered Snow",
      ]),
      "Secondary Conditions": [r.string()],
      Visibility: r.pick(["Good", "Poor"]),
      AreaName: r.string(),
      RoadwayName: r.string(),
      EncodedPolyline: encodePolyline(randomLine(r, 2)),
      LastUpdated: r.int(1, 2e9),
    };
    const input = r.bool(0.15)
      ? r.junk(ROAD_KEYS)
      : Array.from({ length: r.int(0, 6) }, () =>
          r.bool(0.7) ? mutate(r, valid, ROAD_KEYS) : r.junk(ROAD_KEYS),
        );
    const levels = new Set(ROAD_LEVELS.map((l) => l.key));
    for (const f of parseWinterRoads(input)) {
      const p = f.properties;
      assert.equal(typeof p.id, "number");
      assert.ok(levels.has(p.level));
      assert.ok(p.condition && p.condition === p.condition.trim());
      for (const text of [p.roadway, p.location])
        assert.equal(typeof text, "string");
      assert.ok(p.secondary.every((s) => typeof s === "string" && s.trim()));
      assert.ok(f.geometry.coordinates.length >= 2);
      for (const c of f.geometry.coordinates)
        assert.ok(c.every(Number.isFinite));
      assert.ok(p.updated_at === null || Number.isFinite(p.updated_at));
    }
  });
});

test("parseRoadEvents never throws on junk and only emits located, categorised events", async () => {
  await property(600, (r) => {
    const valid = {
      ID: r.int(1, 9999),
      RoadwayName: r.string(),
      Description: r.string(),
      Comment: r.pick(["None", "No Data", r.string()]),
      EventType: r.pick(["roadwork", "accidentsAndIncidents", "closures"]),
      EventSubType: r.string(),
      Severity: r.pick(["Minor", "None"]),
      IsFullClosure: r.bool(),
      Latitude: r.float(46, 52),
      Longitude: r.float(-60, -52),
      StartDate: r.int(1, 2e9),
    };
    const input = r.bool(0.15)
      ? r.junk(EVENT_KEYS)
      : Array.from({ length: r.int(0, 6) }, () =>
          r.bool(0.7) ? mutate(r, valid, EVENT_KEYS) : r.junk(EVENT_KEYS),
        );
    const kinds = new Set(ROAD_EVENT_KINDS.map((k) => k.key));
    for (const e of parseRoadEvents(input)) {
      const p = e.properties;
      assert.equal(typeof p.id, "number");
      assert.ok(kinds.has(p.kind));
      assert.ok(e.geometry.coordinates.every(Number.isFinite));
      assert.equal(typeof p.closure, "boolean");
      for (const text of [p.roadway, p.description])
        assert.equal(typeof text, "string");
      for (const optional of [p.subtype, p.comment, p.severity])
        assert.ok(
          optional === null ||
            (typeof optional === "string" &&
              !/^(none|no data|unknown)$/i.test(optional)),
        );
    }
  });
});

const TTL_MS = 5 * 60_000;
const RETRY_MS = 60_000;

test("road feeds respect the TTL and failure backoff under random clocks and outages", async () => {
  await property(150, async (r) => {
    const read = createRoadFeed("event", parseRoadEvents);
    let up = r.bool();
    const calls: { at: number; ok: boolean }[] = [];
    let now = r.int(0, 1e9);
    const fetchFn = async () => {
      calls.push({ at: now, ok: up });
      return up
        ? Response.json([{ ID: calls.length, Latitude: 47, Longitude: -53 }])
        : new Response("down", { status: r.pick([429, 500, 503]) });
    };
    let lastGood: number | null = null;
    for (let step = 0; step < 40; step++) {
      now += r.pick([
        0,
        1_000,
        30_000,
        59_999,
        60_000,
        61_000,
        TTL_MS,
        4 * TTL_MS,
      ]);
      if (r.bool(0.2)) up = !up;
      const before = calls.length;
      const burst = r.int(1, 3);
      const results = await Promise.allSettled(
        Array.from({ length: burst }, () => read("k", fetchFn, now)),
      );
      assert.ok(
        calls.length - before <= 1,
        "concurrent reads share one upstream call",
      );
      const called = calls.length > before;
      const prev = calls[before - 1];
      if (called && prev)
        assert.ok(
          now - prev.at >= (prev.ok ? TTL_MS : RETRY_MS),
          `asked 511 again ${now - prev.at} ms after a ${prev.ok ? "success" : "failure"}`,
        );
      if (!called && prev)
        assert.ok(
          now - prev.at < (prev.ok ? TTL_MS : RETRY_MS),
          "never stuck: a due refresh always asks 511",
        );
      if (called && calls.at(-1)!.ok) lastGood = now;
      for (const res of results) {
        if (lastGood === null) {
          assert.equal(
            res.status,
            "rejected",
            "nothing cached yet, so the error surfaces",
          );
          assert.doesNotMatch(
            String((res as PromiseRejectedResult).reason),
            /key=/,
          );
        } else {
          assert.equal(res.status, "fulfilled");
          const report = (res as PromiseFulfilledResult<RoadReport<unknown>>)
            .value;
          assert.equal(
            report.fetched_at,
            lastGood,
            "always the newest good copy",
          );
        }
      }
    }
  });
});
