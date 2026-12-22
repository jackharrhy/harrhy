import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTrails,
  daysInRange,
  gunzipNdjson,
  gzipNdjson,
  parseBbox,
  utcDayBounds,
  type PlowArchiveLine,
  type PlowPositionPoint,
} from "../src/plow/coverage.ts";
import {
  parseAatracking,
  parseAvl,
  parseGeotab,
  parseHitechmaps,
  parsePlowtrackerKml,
  type PlowReading,
} from "../src/plow/sources.ts";
import { property, type Rng } from "./random.ts";

function randomPoints(r: Rng): PlowPositionPoint[] {
  const points: PlowPositionPoint[] = [];
  for (let v = r.int(1, 4); v > 0; v--) {
    let t = r.int(1e12, 2e12);
    const used = new Set<number>();
    for (let i = r.int(0, 40); i > 0; i--) {
      t += r.pick([
        1_000, 10_000, 29_999, 30_000, 45_000, 119_999, 120_000, 120_001,
        600_000,
      ]);
      if (used.has(t)) continue;
      used.add(t);
      points.push({
        vehicleId: `v${v}`,
        observedAt: t,
        lng: r.float(-53, -52),
        lat: r.float(47, 48),
      });
    }
  }
  return points;
}

const shuffle = <T>(r: Rng, items: readonly T[]) => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

const trailKey = (t: { vehicleId: string; timestamps: number[] }) =>
  `${t.vehicleId}@${t.timestamps[0]}`;

test("trails are split on gaps, thinned per 30 s, and independent of input order", async () => {
  await property(400, (r) => {
    const points = randomPoints(r);
    const trails = buildTrails("st_johns", points, new Map());
    assert.deepEqual(
      buildTrails("st_johns", shuffle(r, points), new Map()).toSorted((a, b) =>
        trailKey(a).localeCompare(trailKey(b)),
      ),
      trails.toSorted((a, b) => trailKey(a).localeCompare(trailKey(b))),
    );
    const input = new Map(
      points.map((p) => [`${p.vehicleId}@${p.observedAt}`, p]),
    );
    for (const t of trails) {
      assert.ok(t.coordinates.length >= 2);
      assert.equal(t.coordinates.length, t.timestamps.length);
      t.timestamps.forEach((at, i) => {
        const p = input.get(`${t.vehicleId}@${at}`);
        assert.deepEqual(
          t.coordinates[i],
          [p!.lng, p!.lat],
          "every vertex is a real reading",
        );
        if (i === 0) return;
        const prev = t.timestamps[i - 1]!;
        assert.ok(
          Math.floor(at / 30_000) > Math.floor(prev / 30_000),
          "one point per 30 s bucket",
        );
      });
      const span = points
        .filter(
          (p) =>
            p.vehicleId === t.vehicleId &&
            p.observedAt >= t.timestamps[0]! &&
            p.observedAt <= t.timestamps.at(-1)!,
        )
        .map((p) => p.observedAt)
        .toSorted((a, b) => a - b);
      span.forEach((at, i) => {
        if (i)
          assert.ok(
            at - span[i - 1]! <= 120_000,
            "a trail never spans a quiet gap over two minutes",
          );
      });
    }
    // A vehicle with readings a minute apart for its whole run is one trail.
    for (const vehicle of new Set(points.map((p) => p.vehicleId))) {
      const times = points
        .filter((p) => p.vehicleId === vehicle)
        .map((p) => p.observedAt);
      const unbroken = times.every(
        (t, i) => i === 0 || t - times[i - 1]! <= 120_000,
      );
      const buckets = new Set(times.map((t) => Math.floor(t / 30_000))).size;
      if (unbroken && buckets >= 2)
        assert.equal(trails.filter((t) => t.vehicleId === vehicle).length, 1);
    }
  });
});

test("bounding boxes parse to ordered, in-range boxes or null", async () => {
  await property(500, (r) => {
    const parts = Array.from({ length: r.pick([3, 4, 4, 4, 5]) }, () =>
      r.pick([
        String(r.float(-200, 200)),
        String(r.int(-90, 90)),
        "",
        "x",
        "1e3",
        " 4 ",
        "NaN",
      ]),
    );
    const box = parseBbox(parts.join(","));
    if (!box) return;
    assert.ok(box.west < box.east && box.south < box.north);
    assert.ok(Math.abs(box.south) <= 90 && Math.abs(box.north) <= 90);
    assert.deepEqual(
      parseBbox([box.west, box.south, box.east, box.north].join(",")),
      box,
    );
  });
});

test("archived days round-trip through gzip NDJSON and survive corrupt lines", async () => {
  await property(40, async (r) => {
    const lines: PlowArchiveLine[] = Array.from(
      { length: r.int(0, 50) },
      () => ({
        v: r.string(8),
        t: r.int(1e12, 2e12),
        x: r.float(-60, -52),
        y: r.float(46, 52),
        b: r.bool() ? r.int(0, 359) : null,
        s: r.bool() ? r.float(0, 90) : null,
        d: r.bool() ? r.string() : null,
      }),
    );
    assert.deepEqual(await gunzipNdjson(await gzipNdjson(lines)), lines);
    const text = lines.map((l) => JSON.stringify(l)).join("\n");
    const corrupt = `${text}\n{not json\n\n`;
    const gz = new Response(
      new Blob([corrupt]).stream().pipeThrough(new CompressionStream("gzip")),
    );
    assert.deepEqual(
      await gunzipNdjson(new Uint8Array(await gz.arrayBuffer())),
      lines,
    );
  });
});

test("daysInRange lists exactly the UTC days overlapping [since, until)", async () => {
  await property(500, (r) => {
    const since = r.int(1e12, 2e12);
    const until = since + r.int(1, 30 * 86_400_000);
    const days = daysInRange(since, until);
    const first = utcDayBounds(days[0]!);
    assert.ok(first.start <= since && since < first.end);
    const last = utcDayBounds(days.at(-1)!);
    assert.ok(last.start < until && until <= last.end);
    days.forEach((d, i) => {
      if (i)
        assert.equal(utcDayBounds(d).start, utcDayBounds(days[i - 1]!).end);
    });
  });
});

function assertReadings(readings: PlowReading[]) {
  for (const p of readings) {
    assert.ok(typeof p.vehicleId === "string" && p.vehicleId);
    assert.equal(typeof p.description, "string");
    assert.equal(typeof p.vehicleType, "string");
    assert.ok(
      Math.abs(p.lat) <= 90 &&
        Math.abs(p.lng) <= 180 &&
        !(p.lat === 0 && p.lng === 0),
    );
    assert.ok(Number.isFinite(p.bearing) && Number.isFinite(p.observedAt));
    assert.ok(p.speed === null || Number.isFinite(p.speed));
  }
}

test("AVL feed parsers never throw on junk and only emit valid readings", async () => {
  const keys = [
    "features",
    "attributes",
    "geometry",
    "OBJECTID",
    "LocationDateTime",
    "VehicleType",
    "Bearing",
    "x",
    "y",
    "VEH_ID",
    "vehId",
    "vehEventLatitude",
    "vehEventLongitude",
    "vehEventDateTime",
    "vehName",
    "looType",
    "VID",
    "Latitude",
    "longitude",
    "Bearing",
    "Speed",
    "TruckType",
    "DateTime",
    "DeviceName",
  ];
  await property(800, (r) => {
    const now = r.int(1e12, 2e12);
    const coord = () =>
      r.pick<unknown>([
        r.float(-53, -52),
        r.float(47, 48),
        String(r.float(-53, 48)),
        0,
        91,
        "x",
        null,
      ]);
    const avl = {
      features: Array.from({ length: r.int(0, 4) }, () =>
        r.bool(0.8)
          ? {
              attributes: {
                OBJECTID: r.pick<unknown>([r.int(1, 9999), "12", null]),
                LocationDateTime: r.pick<unknown>([now, "x"]),
                Bearing: r.junk(keys, 1),
              },
              geometry: { x: coord(), y: coord() },
            }
          : r.junk(keys),
      ),
    };
    assertReadings(parseAvl(r.bool(0.2) ? r.junk(keys) : avl));
    const rows = Array.from({ length: r.int(0, 4) }, () => {
      const row: Record<string, unknown> = {};
      for (const k of keys)
        if (r.bool(0.4)) row[k] = r.bool(0.6) ? coord() : r.junk(keys, 1);
      return row;
    });
    for (const parse of [parseAatracking, parseHitechmaps, parseGeotab]) {
      assertReadings(parse(r.bool(0.2) ? r.junk(keys) : rows, now));
      assertReadings(
        parse(
          Object.fromEntries(
            rows.map((row, i) => [`v${i}`, Object.values(row)]),
          ),
          now,
        ),
      );
    }
    const placemark = () =>
      `<Placemark><description><![CDATA[<strong><span class="atr-name">asset_id</span>:</strong> <span class="atr-value">${r.string(6, "ab01<&")}</span>` +
      `<strong><span class="atr-name">heading</span>:</strong> <span class="atr-value">${r.int(-720, 720)}</span>]]></description>` +
      `<coordinates>${String(coord())},${String(coord())}</coordinates></Placemark>`;
    const kml =
      Array.from({ length: r.int(0, 3) }, placemark).join(r.string(4)) +
      r.string(20, "<>/Placemark");
    const torbay = parsePlowtrackerKml(kml, now);
    assertReadings(torbay);
    for (const p of torbay)
      assert.ok(p.bearing !== null && p.bearing >= 0 && p.bearing < 360);
  });
});
