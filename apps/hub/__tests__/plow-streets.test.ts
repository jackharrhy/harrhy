import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createPlowStreetsStore } from "../src/orbs/plow-streets-store.ts";
import {
  clearsStreets,
  indexStreets,
  matchStreets,
  parseSnowRemovalNotices,
  parseStreets,
  streetCase,
} from "../src/plow/streets.ts";
import { setup } from "./plow-fixture.ts";
import {
  DUCKWORTH,
  NOTICES,
  noticesXml,
  NOW,
  PRESCOTT,
  STREET_FEATURES,
  streetsUpstream,
  WATER,
  waterStreetTrail,
} from "./plow-streets-fixture.ts";

const segments = parseStreets({ features: STREET_FEATURES });
const index = indexStreets(segments);
const pings = (trail: ReturnType<typeof waterStreetTrail>) =>
  trail.coordinates.map(([lng, lat], i) => ({
    vehicleId: trail.vehicleId,
    observedAt: trail.timestamps[i]!,
    lng: lng!,
    lat: lat!,
  }));

test("city street names read in title case", () => {
  assert.equal(streetCase("WATER ST"), "Water St");
  assert.equal(streetCase("MCBRIDE'S HILL"), "McBride's Hill");
  assert.equal(streetCase("ST. CLARE AVE"), "St. Clare Ave");
  assert.equal(streetCase("TOPSAIL RD (OLD)"), "Topsail Rd (Old)");
});

test("parseStreets keeps the longest part and drops priorities the city doesn't use", () => {
  const water = segments.find((s) => s.id === WATER)!;
  assert.equal(water.name, "Water St");
  assert.equal(water.from, "McBride's Hill");
  assert.equal(water.priority, 1);
  const duckworth = segments.find((s) => s.id === DUCKWORTH)!;
  assert.equal(duckworth.priority, null);
  assert.equal(duckworth.coordinates.length, 2);
  assert.deepEqual(parseStreets({ features: [null, { id: 1 }] }), []);
  assert.deepEqual(parseStreets(null), []);
});

test("a plow driving along a street plows it, not the cross street or the one next door", () => {
  const passes = matchStreets(index, pings(waterStreetTrail(NOW)));
  assert.deepEqual(
    passes.map((p) => p.segmentId),
    [WATER],
  );
  assert.equal(passes[0]!.vehicleId, "2307");
  assert.equal(passes[0]!.plowedAt, NOW + 42_000);
  assert.ok(segments.some((s) => s.id === PRESCOTT));
});

test("half a street isn't a pass; parked, jumping or long-silent plows match nothing", () => {
  const trail = waterStreetTrail(NOW);
  const partial = pings({
    ...trail,
    coordinates: trail.coordinates.slice(0, 3),
    timestamps: trail.timestamps.slice(0, 3),
  });
  assert.deepEqual(matchStreets(index, partial), []);
  const parked = pings({
    ...trail,
    coordinates: trail.coordinates.map(() => [-52.71, 47.56]),
  });
  assert.deepEqual(matchStreets(index, parked), []);
  const silent = pings({
    ...trail,
    timestamps: trail.timestamps.map((_, i) => NOW + i * 5 * 60_000),
  });
  assert.deepEqual(matchStreets(index, silent), []);
  const teleport = pings({
    ...trail,
    timestamps: trail.timestamps.map((_, i) => NOW + i * 100),
  });
  assert.deepEqual(matchStreets(index, teleport), []);
});

test("only vehicles that clear streets count", () => {
  assert.ok(clearsStreets("TA PLOW TRUCK"));
  assert.ok(clearsStreets("LOADER"));
  assert.ok(clearsStreets("GRADER"));
  assert.ok(!clearsStreets("PICKUP"));
  assert.ok(!clearsStreets("MD DUMP TRUCK"));
});

async function streetsStore(trails: ReturnType<typeof waterStreetTrail>[]) {
  let now = NOW;
  const calls: string[] = [];
  const windows: [number, number][] = [];
  const store = await createPlowStreetsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: streetsUpstream(calls),
      now: () => now,
      readTrails: async (since, until) => {
        windows.push([since, until]);
        return trails.map((t) => ({
          ...t,
          coordinates: t.coordinates.filter(
            (_, i) => t.timestamps[i]! >= since && t.timestamps[i]! <= until,
          ),
          timestamps: t.timestamps.filter((x) => x >= since && x <= until),
        }));
      },
    },
  );
  return { store, calls, windows, setNow: (t: number) => (now = t) };
}

test("passes are recorded once, extended on overlap, and counted again an hour later", async () => {
  const first = waterStreetTrail(NOW - 10 * 60_000);
  const { store, windows, setNow } = await streetsStore([first]);
  // No streets yet: nothing to match against.
  assert.equal((await store.matchPasses(null)).passes, 0);
  await store.syncStreets();
  const run = await store.matchPasses(null);
  assert.deepEqual([run.passes, run.added], [1, 1]);
  assert.equal(windows.at(-1)![0], NOW - 24 * 60 * 60_000);
  // The overlap re-reads the same pings; still one pass.
  setNow(NOW + 2 * 60_000);
  assert.equal((await store.matchPasses(run.until)).added, 0);
  assert.equal(windows.at(-1)![0], NOW - 15 * 60_000);
  assert.deepEqual(store.passes().last, {
    [WATER]: first.timestamps.at(-1)!,
  });

  const { store: later, setNow: setLater } = await streetsStore([
    first,
    waterStreetTrail(NOW + 60 * 60_000),
  ]);
  await later.syncStreets();
  setLater(NOW + 70 * 60_000);
  assert.equal((await later.matchPasses(null)).added, 2);
  assert.equal(later.segmentPasses(WATER).length, 2);
  assert.ok(later.segmentPasses(WATER)[0]! > later.segmentPasses(WATER)[1]!);
  assert.deepEqual(later.segmentPasses(PRESCOTT), []);
});

test("a short street layer is refused rather than trusted", async () => {
  const store = await createPlowStreetsStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: async () =>
        Response.json({ features: STREET_FEATURES.slice(0, 3) }),
      now: () => NOW,
      readTrails: async () => [],
    },
  );
  await assert.rejects(store.syncStreets(), /only 3 segments/);
  assert.equal(store.hasStreets(), false);
});

test("snow-removal notices: history on the first poll, streets fetched once, staff names dropped", async () => {
  const { store, calls, setNow } = await streetsStore([]);
  assert.deepEqual(await store.pollSnowRemoval(), { notices: 2, added: 2 });
  const first = new URL(calls.find((u) => u.includes("GetSubmissions"))!);
  assert.ok(
    Date.parse(first.searchParams.get("strStartDateTime")! + "Z") <
      NOW - 365 * 86_400_000,
  );
  assert.deepEqual(await store.pollSnowRemoval(), { notices: 2, added: 0 });
  assert.equal(
    calls.filter((u) => u.includes("SnowRemoval/MapServer")).length,
    2,
  );
  const snap = store.snowRemoval();
  // The old one has ended.
  assert.deepEqual(
    snap.notices.map((n) => n.id),
    [186],
  );
  assert.equal(
    snap.notices[0]!.streets.features[0]!.properties.name,
    "Cathedral St",
  );
  assert.doesNotMatch(JSON.stringify(snap), /cityworker/);
  setNow(NOW + 19 * 3_600_000);
  assert.deepEqual(store.snowRemoval().notices, []);
});

test("parseSnowRemovalNotices survives junk", () => {
  assert.deepEqual(parseSnowRemovalNotices("nope"), []);
  assert.deepEqual(
    parseSnowRemovalNotices(noticesXml([{ OBJECTID: "x" }])),
    [],
  );
  assert.deepEqual(
    parseSnowRemovalNotices(noticesXml(NOTICES)).map((n) => n.id),
    [150, 186],
  );
  assert.deepEqual(parseSnowRemovalNotices("<string>[oops</string>"), []);
});

test("passes older than the retention window are pruned", async () => {
  const { store, setNow } = await streetsStore([
    waterStreetTrail(NOW - 10 * 60_000),
  ]);
  await store.syncStreets();
  await store.matchPasses(null);
  assert.equal(store.prunePasses().pruned, 0);
  setNow(NOW + 401 * 86_400_000);
  assert.equal(store.prunePasses().pruned, 1);
});

test("GET /api/streets, passes, history and snow removal", async () => {
  const { fetch } = await setup();
  const streets = await fetch("/api/streets");
  assert.equal(streets.status, 200);
  const body = (await streets.json()) as {
    credit: string;
    features: { id: number; properties: { name: string; priority: number } }[];
  };
  assert.match(body.credit, /City of St. John's/);
  const water = body.features.find((f) => f.id === WATER)!;
  assert.deepEqual(
    [water.properties.name, water.properties.priority],
    ["Water St", 1],
  );

  const passes = (await (await fetch("/api/streets/passes")).json()) as {
    last: Record<string, number>;
  };
  assert.deepEqual(Object.keys(passes.last), [String(WATER)]);

  const history = (await (
    await fetch(`/api/streets/${WATER}/passes`)
  ).json()) as { passes: number[] };
  assert.equal(history.passes.length, 1);
  assert.equal((await fetch("/api/streets/nope/passes")).status, 404);

  const removal = (await (await fetch("/api/snow-removal")).json()) as {
    notices: { id: number }[];
  };
  assert.deepEqual(
    removal.notices.map((n) => n.id),
    [186],
  );
});
