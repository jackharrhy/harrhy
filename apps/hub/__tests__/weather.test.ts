import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createWeatherStore } from "../src/orbs/weather/store.ts";
import {
  mergeConditions,
  parseAlerts,
  parseObservations,
  parseRadarTimes,
  radarFrameUrl,
  radarKey,
  RADAR_KEY_PATTERN,
} from "../src/orbs/weather/client.ts";
import { setup } from "./plow-fixture.ts";
import {
  ALERT,
  LATEST_FRAME,
  NOW,
  PNG_BYTES,
  SWOB,
  weatherUpstream,
} from "./plow-weather-fixture.ts";

test("parseRadarTimes expands a start/end/period range and a comma list", () => {
  const range = parseRadarTimes(
    '<Dimension name="time" units="ISO8601">2026-12-22T19:54:00Z/2026-12-22T20:06:00Z/PT6M</Dimension>',
  );
  assert.deepEqual(
    range.map((t) => new Date(t).toISOString()),
    [
      "2026-12-22T19:54:00.000Z",
      "2026-12-22T20:00:00.000Z",
      "2026-12-22T20:06:00.000Z",
    ],
  );
  const list = parseRadarTimes(
    '<Dimension name="time">2026-12-22T20:06:00Z,2026-12-22T19:54:00Z</Dimension>',
  );
  assert.equal(list.length, 2);
  assert.ok(list[0]! < list[1]!);
  assert.deepEqual(parseRadarTimes("<nothing/>"), []);
  assert.deepEqual(
    parseRadarTimes('<Dimension name="time">x/y/PT6M</Dimension>'),
    [],
  );
});

test("radar frames are requested at the exact advertised time, keyed by kind and minute", () => {
  const at = Date.UTC(2026, 11, 22, 22, 54);
  const url = new URL(radarFrameUrl("RADAR_1KM_RSNO", at));
  assert.equal(url.searchParams.get("TIME"), "2026-12-22T22:54:00Z");
  assert.equal(url.searchParams.get("CRS"), "EPSG:3857");
  assert.equal(url.searchParams.get("WIDTH"), "768");
  assert.ok(Number(url.searchParams.get("HEIGHT")) > 768);
  const key = radarKey("rate", at);
  assert.equal(key, "plow/weather/radar/rate/2026-12-22/2254.png");
  assert.match(key, RADAR_KEY_PATTERN);
  assert.doesNotMatch("plow/weather/radar/../secrets.png", RADAR_KEY_PATTERN);
});

test("parseAlerts keeps polygon alerts and drops junk and ended ones", () => {
  const ended = {
    ...ALERT,
    id: "ended",
    properties: { ...ALERT.properties, status_en: "ended" },
  };
  const point = {
    ...ALERT,
    id: "pt",
    geometry: { type: "Point", coordinates: [0, 0] },
  };
  const alerts = parseAlerts({
    features: [ALERT, ended, point, null, { id: 3 }],
  });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]!.name, "snowfall warning");
  assert.equal(alerts[0]!.area, "St. John's and vicinity");
  assert.deepEqual(parseAlerts({}), []);
  assert.deepEqual(parseAlerts(null), []);
});

test("conditions take each field from the newest report that has it", () => {
  const obs = parseObservations({ features: SWOB });
  assert.equal(obs.length, 2);
  const merged = mergeConditions(
    obs.map((o) => ({
      observed_at: o.observedAt,
      temp_c: o.tempC,
      wind_kmh: o.windKmh,
      wind_dir: o.windDir,
      gust_kmh: o.gustKmh,
      visibility_km: o.visibilityKm,
      snow_depth_cm: o.snowDepthCm,
      precip_1h_mm: o.precip1hMm,
      precip_24h_mm: o.precip24hMm,
    })),
  )!;
  // The airport is newest: its temperature and visibility win...
  assert.equal(merged.temp_c, -1.6);
  assert.equal(merged.visibility_km, 2.41);
  // ...and the climate station fills in what the airport didn't report.
  assert.equal(merged.snow_depth_cm, 9);
  assert.equal(merged.precip_24h_mm, 3.3);
  assert.equal(merged.gust_kmh, 25.5);
  assert.equal(mergeConditions([]), null);
});

async function weatherStore(fetchFn = weatherUpstream) {
  const puts: string[] = [];
  const deletes: string[][] = [];
  let now = NOW;
  const store = await createWeatherStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn,
      now: () => now,
      bucket: {
        async put(key) {
          puts.push(key);
        },
        async delete(keys) {
          deletes.push([keys].flat());
        },
      },
    },
  );
  return { store, puts, deletes, setNow: (t: number) => (now = t) };
}

test("radar backfills a few frames per poll, newest first, then stops", async () => {
  const { store, puts } = await weatherStore();
  const first = await store.pollRadar();
  // Two products, three frames each.
  assert.equal(first.stored, 6);
  assert.ok(puts.includes(radarKey("rate", LATEST_FRAME)));
  assert.ok(puts.includes(radarKey("type", LATEST_FRAME)));
  await store.pollRadar();
  await store.pollRadar();
  // The fake advertises 6 frames per product; nothing is fetched twice.
  assert.equal(puts.length, 12);
  assert.equal(new Set(puts).size, 12);
  assert.equal((await store.pollRadar()).stored, 0);
  const snap = store.snapshot("/weather-frames/");
  assert.equal(snap.radar.frames.length, 6);
  assert.equal(snap.radar.frames.at(-1)!.at, LATEST_FRAME);
  assert.equal(
    snap.radar.frames.at(-1)!.rate,
    `/weather-frames/${radarKey("rate", LATEST_FRAME).slice("plow/weather/radar/".length)}`,
  );
});

test("an XML error with a 200 is not stored as a radar frame", async () => {
  const { store, puts } = await weatherStore(async (url) =>
    url.includes("GetMap")
      ? new Response("<ServiceExceptionReport/>")
      : weatherUpstream(url),
  );
  await assert.rejects(store.pollRadar(), /non-PNG/);
  assert.equal(puts.length, 0);
});

test("alerts drop off the map once ECCC stops listing them", async () => {
  const { store, setNow } = await weatherStore();
  assert.deepEqual(await store.pollAlerts(), { active: 1, added: 1 });
  assert.deepEqual(await store.pollAlerts(), { active: 1, added: 0 });
  assert.equal(store.snapshot("/").alerts.length, 1);
  setNow(NOW + 30 * 60_000);
  assert.equal(store.snapshot("/").alerts.length, 0);
});

test("observations are stored once and old radar is pruned from R2", async () => {
  const { store, deletes, setNow } = await weatherStore();
  await store.pollObservations();
  await store.pollObservations();
  assert.equal(store.snapshot("/").conditions?.temp_c, -1.6);
  await store.pollRadar();
  setNow(NOW + 31 * 24 * 60 * 60_000);
  const { pruned } = await store.pruneFrames();
  assert.equal(pruned, 6);
  assert.equal(deletes.flat().length, 6);
  assert.equal((await store.pruneFrames()).pruned, 0);
  // Stale conditions aren't "now".
  assert.equal(store.snapshot("/").conditions, null);
});

test("GET /api/weather and /weather-frames serve the snapshot and PNGs", async () => {
  const { fetch } = await setup();
  const res = await fetch("/api/weather");
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    credit: string;
    radar: { frames: { rate: string }[] };
    alerts: unknown[];
    conditions: { temp_c: number };
  };
  assert.match(body.credit, /Environment and Climate Change Canada/);
  assert.equal(body.alerts.length, 1);
  assert.equal(body.conditions.temp_c, -1.6);
  const frame = await fetch(body.radar.frames.at(-1)!.rate);
  assert.equal(frame.status, 200);
  assert.equal(frame.headers.get("Content-Type"), "image/png");
  assert.deepEqual(new Uint8Array(await frame.arrayBuffer()), PNG_BYTES);
  assert.equal((await fetch("/weather-frames/rate/x.png")).status, 404);
  assert.equal(
    (await fetch("/weather-frames/rate/2026-01-01/0000.png")).status,
    404,
  );
});

test("the conditions line reads naturally and skips calm or missing values", async () => {
  const { conditionsText, radarFrames } =
    await import("../src/client/plow/weather-now.ts");
  assert.equal(
    conditionsText({
      observed_at: NOW,
      temp_c: -1.6,
      wind_kmh: 14.4,
      gust_kmh: 25.5,
      visibility_km: 2.41,
      snow_depth_cm: 9,
      precip_24h_mm: 3.3,
    }),
    "−2°, wind 14 km/h gusting 26, visibility 2.4 km, 9 cm on the ground, 3.3 mm in 24 hrs",
  );
  assert.equal(
    conditionsText({
      observed_at: NOW,
      temp_c: 3,
      wind_kmh: 10,
      gust_kmh: 12,
      visibility_km: 30,
      snow_depth_cm: 0,
      precip_24h_mm: null,
    }),
    "3°, wind 10 km/h",
  );
  const frames = [3, 1, 2].map((at) => ({
    at,
    rate: `r${at}`,
    type: at === 2 ? null : `t${at}`,
  }));
  assert.deepEqual(
    radarFrames(frames, "rate", 2).map((f) => f.url),
    ["r2", "r3"],
  );
  assert.deepEqual(
    radarFrames(frames, "type", 5).map((f) => f.url),
    ["t1", "t3"],
  );
});

test("wind grids become east and north components; snow tiles end at the run's 24 hours", async () => {
  const { parseAaigrid, windField, parseLayerTimes, snowTileUrl } =
    await import("../src/orbs/weather/client.ts");
  const {
    gridResponse,
    NOW: FORECAST_AT,
    FORECAST_RUN,
  } = await import("./plow-weather-fixture.ts");
  const speed = parseAaigrid(
    gridResponse([
      [10, 10, 10],
      [5, 0, -9999],
    ]),
  );
  assert.deepEqual(
    [speed.cols, speed.rows, speed.west, speed.south, speed.dx],
    [3, 2, -53, 47, 0.1],
  );
  assert.ok(Number.isNaN(speed.values[5]));
  const dir = parseAaigrid(
    gridResponse([
      [270, 180, 90],
      [0, 0, 0],
    ]),
  );
  const f = windField(speed, dir, { at: FORECAST_AT, run: FORECAST_RUN });
  // From the west blows east; from the south blows north; from the north blows south.
  assert.deepEqual(f.u, [10, 0, -10, 0, 0, null]);
  assert.deepEqual(f.v, [0, 10, 0, -5, 0, null]);
  assert.throws(() => parseAaigrid("<ExceptionReport/>"), /No grid/);
  assert.deepEqual(
    parseLayerTimes(
      '<Dimension name="time" default="2026-12-24T12:00:00Z">a</Dimension><Dimension name="reference_time" default="2026-12-23T12:00:00Z">b</Dimension>',
    ),
    { at: Date.UTC(2026, 11, 24, 12), run: Date.UTC(2026, 11, 23, 12) },
  );
  assert.match(
    snowTileUrl(Date.UTC(2026, 11, 24, 12)),
    /time=2026-12-24T12%3A00%3A00Z&bbox=\{bbox-epsg-3857\}$/,
  );
});

test("GET /api/weather/forecast", async () => {
  const { fetch } = await setup();
  const f = (await (await fetch("/api/weather/forecast")).json()) as {
    credit: string;
    wind: { cols: number; u: unknown[] };
    snow: { until: number; tiles: string };
  };
  assert.equal(f.credit, "Environment and Climate Change Canada");
  assert.equal(f.wind.cols, 3);
  assert.match(f.snow.tiles, /DIAG_SN_PT24H/);
});

test("wind is sampled between cell centres and banded by km/h", async () => {
  const { sampleWind, bandOf } =
    await import("../src/client/plow/wind-field.ts");
  const { WIND_BANDS } = await import("../src/shared/map-legends.ts");
  // 2 by 2 cells of 1 degree from (0,0): north row east wind 10, south row 0.
  const f = {
    west: 0,
    south: 0,
    dx: 1,
    dy: 1,
    cols: 2,
    rows: 2,
    u: [10, 10, 0, 0],
    v: [0, 0, 0, null],
  };
  assert.deepEqual(sampleWind(f, 0.5, 1.5), [10, 0]);
  assert.deepEqual(sampleWind(f, 0.75, 1), [5, 0]);
  assert.equal(sampleWind(f, 1.4, 0.6), null); // mostly the unknown cell
  assert.equal(sampleWind(f, -1, 1), null);
  assert.equal(WIND_BANDS[bandOf(WIND_BANDS, 3)]!.label, "Under 20 km/h");
  assert.equal(WIND_BANDS[bandOf(WIND_BANDS, 12)]!.label, "40 to 60 km/h");
  assert.equal(WIND_BANDS[bandOf(WIND_BANDS, 30)]!.label, "80 km/h and up");
});

test("GET /weather-tiles proxies one GeoMet radar tile and caches it for good", async () => {
  const asked: string[] = [];
  const { fetch } = await setup(null, (async (url: string) => {
    asked.push(url);
    return url.includes("TIME=2026-12-22T11%3A00%3A00Z")
      ? new Response("<ServiceExceptionReport/>", {
          headers: { "Content-Type": "text/xml" },
        })
      : new Response(new Uint8Array([137, 80, 78, 71]), {
          headers: { "Content-Type": "image/png" },
        });
  }) as typeof globalThis.fetch);
  const at = Date.UTC(2026, 11, 22, 11, 54);
  const res = await fetch(`/weather-tiles/rate/${at}/6/23/22.png`);
  assert.equal(res.status, 200);
  assert.equal(
    res.headers.get("Cache-Control"),
    "public, max-age=31536000, immutable",
  );
  assert.match(asked[0]!, /LAYERS=RADAR_1KM_RSNO/);
  assert.match(asked[0]!, /TIME=2026-12-22T11%3A54%3A00Z/);
  const gone = await fetch(
    `/weather-tiles/rate/${Date.UTC(2026, 11, 22, 11)}/6/23/22.png`,
  );
  assert.equal(gone.status, 404);
  for (const bad of [
    `/weather-tiles/rate/${at}/7/46/45.png`,
    `/weather-tiles/hail/${at}/6/23/22.png`,
    `/weather-tiles/rate/${at + 1}/6/23/22.png`,
  ])
    assert.equal((await fetch(bad)).status, 404, bad);
  assert.equal(asked.length, 2);
});
