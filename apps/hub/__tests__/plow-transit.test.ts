import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { gunzipNdjson } from "../src/plow/coverage.ts";
import {
  createPlowTransitStore,
  transitArchiveKey,
} from "../src/orbs/plow/transit-store.ts";
import {
  parseCsv,
  parseFleetTime,
  parseGtfsRoutes,
  unzipText,
} from "../src/plow/transit.ts";
import { setup } from "./plow-fixture.ts";
import {
  fleetTime,
  gtfs,
  NOW,
  status,
  transitUpstream,
  vehicle,
} from "./plow-transit-fixture.ts";

async function transitStore() {
  const up = transitUpstream();
  const bucket = new Map<string, Uint8Array>();
  let now = NOW;
  const store = await createPlowTransitStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: up.fetchFn,
      now: () => now,
      bucket: {
        put: async (key, body) => void bucket.set(key, body),
        get: async (key) => {
          const b = bucket.get(key);
          return b ? { body: new Blob([b.slice()]).stream() } : null;
        },
      },
    },
  );
  return { store, up, bucket, setNow: (t: number) => (now = t) };
}

test("FleetView times are St. John's wall clock, daylight time included", () => {
  assert.equal(
    parseFleetTime("12/23/2026 1:17:59 PM"),
    Date.UTC(2026, 11, 23, 16, 47, 59),
  );
  assert.equal(
    parseFleetTime("7/1/2026 12:05:00 AM"),
    Date.UTC(2026, 6, 1, 2, 35, 0),
  );
  assert.equal(parseFleetTime(fleetTime(NOW)), NOW);
  assert.equal(parseFleetTime("yesterday"), null);
});

test("GTFS: zip, CSV quotes and BOM, one outline per distinct shape", async () => {
  const files = await unzipText(gtfs(), [
    "routes.txt",
    "trips.txt",
    "shapes.txt",
  ]);
  assert.deepEqual([...files.keys()].toSorted(), [
    "routes.txt",
    "shapes.txt",
    "trips.txt",
  ]);
  assert.deepEqual(parseCsv('a,b\n"x, y","say ""hi"""\n'), [
    { a: "x, y", b: 'say "hi"' },
  ]);
  const [r1] = parseGtfsRoutes(files);
  assert.equal(r1!.longName, "Route 1, the long way");
  assert.equal(r1!.color, "#003333");
  assert.equal(r1!.lines.length, 1);
  // Points come back in sequence order.
  assert.deepEqual(
    r1!.lines[0]!.map((p) => p[1]),
    [47.501, 47.502, 47.503],
  );
  await assert.rejects(unzipText(new Uint8Array(40), ["x"]), /Not a zip/);
});

test("buses: live board joins lateness; positions stored only when they move", async () => {
  const { store, up, setNow } = await transitStore();
  assert.deepEqual(await store.poll(), { buses: 1, stored: 1 });
  const live = store.live();
  assert.equal(live.buses[0]!.status, "late");
  assert.equal(live.buses[0]!.mins_off, 6);
  // Same spot 20 s later: not stored. Moved 100 m: stored.
  up.state.vehicles = [vehicle("2570", 1, -52.72925, 47.59021, NOW + 5_000)];
  setNow(NOW + 20_000);
  assert.equal((await store.poll()).stored, 0);
  up.state.vehicles = [
    vehicle("2570", 1, -52.72925, 47.5911, NOW + 25_000),
    vehicle("1525", 2, -52.75, 47.53, NOW - 60 * 60_000), // stopped reporting an hour ago
  ];
  up.state.status = [
    status("2570", 1, "late", 6, "Route 1 detoured via Kenmount Rd"),
  ];
  setNow(NOW + 40_000);
  assert.deepEqual(await store.poll(), { buses: 1, stored: 1 });
  assert.deepEqual(store.live().notices, [
    { route: "1", text: "Route 1 detoured via Kenmount Rd" },
  ]);
  // Lateness rows are kept about once a minute.
  setNow(NOW + 70_000);
  await store.poll();
  assert.deepEqual(store.lateness(1).polls, [
    [NOW, 1, 1, 0, 6],
    [NOW + 70_000, 1, 1, 0, 6],
  ]);
});

test("a FleetView failure keeps the last board", async () => {
  const { store, up } = await transitStore();
  await store.poll();
  up.state.vehicles = { error: "nope" } as unknown as unknown[];
  await assert.rejects(store.poll(), /no vehicle list/);
  assert.equal(store.live().buses.length, 1);
});

test("routes sync from GTFS and refuse a short list", async () => {
  const { store, up } = await transitStore();
  assert.equal(store.hasRoutes(), false);
  assert.deepEqual(await store.syncRoutes(), { routes: 6 });
  const routes = store.routes();
  assert.deepEqual(
    routes.features.map((f) => f.properties.short_name),
    ["1", "2", "3", "9", "10", "11"],
  );
  up.state.gtfs = new Uint8Array(0);
  await assert.rejects(store.syncRoutes(), /Not a zip/);
  assert.equal(store.routes().features.length, 6);
});

test("positions older than two weeks move to R2 by day", async () => {
  const { store, bucket, setNow } = await transitStore();
  await store.poll();
  setNow(NOW + 16 * 86_400_000);
  assert.deepEqual(await store.archiveExpiredDays(), ["2026-12-22"]);
  const lines = await gunzipNdjson(
    bucket.get(transitArchiveKey("2026-12-22"))!,
  );
  assert.deepEqual(lines, [
    {
      v: "2570",
      t: NOW - 15_000,
      x: -52.72925,
      y: 47.59021,
      b: 90,
      s: 30,
      r: "1",
      m: 6,
    },
  ]);
  assert.deepEqual(await store.archiveExpiredDays(), []);
});

test("GET /api/transit and routes", async () => {
  const { fetch } = await setup();
  const live = (await (await fetch("/api/transit")).json()) as {
    credit: string;
    buses: unknown[];
  };
  assert.equal(live.credit, "Metrobus Transit");
  assert.equal(live.buses.length, 1);
  const routes = (await (await fetch("/api/transit/routes")).json()) as {
    features: unknown[];
  };
  assert.equal(routes.features.length, 6);
  const late = (await (await fetch("/api/transit/lateness?days=1")).json()) as {
    polls: unknown[];
  };
  assert.equal(late.polls.length, 1);
});

test("bus timing and summary read naturally", async () => {
  const { busSummary, busTiming } =
    await import("../src/client/plow/transit-text.ts");
  assert.equal(busTiming("late", 6), "6 minutes late");
  assert.equal(busTiming("early", 1), "1 minute early");
  assert.equal(busTiming("on_time", 0), "On time");
  assert.equal(busTiming("community_bus", null), "");
  assert.equal(busSummary([]), "No Metrobus buses reporting right now.");
  assert.equal(
    busSummary([
      { status: "late", mins_off: 6 },
      { status: "late", mins_off: 2 },
      { status: "on_time", mins_off: 0 },
    ]),
    "3 buses running, 1 at least 5 minutes late.",
  );
});
