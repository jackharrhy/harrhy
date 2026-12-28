import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { createPowerStore } from "../src/orbs/power/store.ts";
import {
  parseAreas,
  parseObjectIds,
  parseOutages,
} from "../src/orbs/power/client.ts";
import { setup } from "./plow-fixture.ts";
import {
  areaFeatures,
  NOW,
  outage,
  powerUpstream,
} from "./plow-power-fixture.ts";

const byKey = (a: string, b: string) => a.localeCompare(b);

async function powerStore() {
  const up = powerUpstream();
  let now = NOW;
  const store = await createPowerStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    { fetchFn: up.fetchFn, now: () => now },
  );
  return { store, up, setNow: (t: number) => (now = t) };
}

test("parseOutages reads both layers and trims Newfoundland Power's padding", () => {
  const [o] = parseOutages({ features: [outage(1, 54)] }, "unplanned");
  assert.equal(o!.cause, "Severe Weather Conditions");
  assert.equal(o!.customers, 54);
  assert.equal(o!.restoreAt, NOW + 6 * 3_600_000);
  const planned = parseOutages(
    {
      features: [
        {
          attributes: {
            ID: 2,
            TIME_BEGIN: NOW,
            TIME_END: NOW + 1,
            CUSTOMER_COUNT: 5,
            REMARKS: " Pole work ",
          },
          geometry: { x: -52.7, y: 47.5 },
        },
      ],
    },
    "planned",
  );
  assert.deepEqual(
    [planned[0]!.restoreAt, planned[0]!.remarks],
    [NOW + 1, "Pole work"],
  );
  assert.deepEqual(
    parseOutages({ features: [null, { attributes: { ID: 3 } }] }, "unplanned"),
    [],
  );
  assert.deepEqual(parseOutages(null, "planned"), []);
});

test("area keys come from the shape, not Newfoundland Power's object id", () => {
  const [a] = parseAreas({ features: areaFeatures(1, 1) });
  const [b] = parseAreas({ features: areaFeatures(1, 500) });
  assert.notEqual(a!.objectId, b!.objectId);
  assert.equal(a!.key, b!.key);
  assert.match(a!.key, /^[0-9a-f]{16}$/);
  assert.deepEqual(parseObjectIds({ objectIds: [1, "2", 3] }), [1, 3]);
});

test("outages are kept after they end, with their peak and when they ended", async () => {
  const { store, up, setNow } = await powerStore();
  assert.deepEqual(await store.poll(), {
    outages: 1,
    customers: 54,
    areas: 2,
    syncedAreas: 150,
  });
  up.state.unplanned = [outage(113206831, 80)];
  setNow(NOW + 120_000);
  await store.poll();
  up.state.unplanned = [outage(113206831, 10)];
  setNow(NOW + 240_000);
  await store.poll();
  let snap = store.snapshot();
  assert.equal(snap.customers_out, 10);
  assert.equal(snap.outages[0]!.peak_customers, 80);

  up.state.unplanned = [];
  up.state.affected = [2];
  setNow(NOW + 360_000);
  await store.poll();
  snap = store.snapshot();
  assert.deepEqual(snap.outages, []);
  assert.equal(snap.customers_out, 0);
  // Area 1 is back on but still shown (faded) for a day; area 2 is still out.
  assert.deepEqual(
    snap.areas.features
      .map((f) => f.properties.out)
      .toSorted((a, b) => Number(a) - Number(b)),
    [false, true],
  );
  const history = store.history(7);
  assert.equal(history.outages[0]!.ended_at, NOW + 360_000);
  assert.deepEqual(
    history.polls.map((p) => p[1]),
    [54, 80, 10, 0],
  );
  setNow(NOW + 25 * 3_600_000);
  assert.equal(store.snapshot().areas.features.length, 1);
});

test("an area that goes out again gets a second entry in its history", async () => {
  const { store, up, setNow } = await powerStore();
  await store.poll();
  const key = store.snapshot().areas.features.find((f) => f.properties.out)!
    .properties.key;
  up.state.affected = [];
  setNow(NOW + 120_000);
  await store.poll();
  up.state.affected = [1, 2];
  setNow(NOW + 3 * 3_600_000);
  await store.poll();
  const past = store.areaHistory(key);
  assert.equal(past.length, 2);
  assert.equal(past[0]!.ended_at, null);
  assert.equal(past[1]!.ended_at, NOW + 120_000);
});

test("a failed read never marks outages restored", async () => {
  const { store, up, setNow } = await powerStore();
  await store.poll();
  up.state.failOutages = true;
  setNow(NOW + 120_000);
  await assert.rejects(store.poll(), /ArcGIS error: busy/);
  assert.equal(store.snapshot().outages.length, 1);
});

test("renumbered areas resync and keep their history", async () => {
  const { store, up, setNow } = await powerStore();
  await store.poll();
  const before = store
    .snapshot()
    .areas.features.filter((f) => f.properties.out)
    .map((f) => f.properties.key);
  // Newfoundland Power republishes: same shapes, new object ids.
  up.state.areas = areaFeatures(150, 1000);
  up.state.affected = [1000, 1001];
  setNow(NOW + 120_000);
  const r = await store.poll();
  assert.equal(r.syncedAreas, 150);
  const after = store
    .snapshot()
    .areas.features.filter((f) => f.properties.out)
    .map((f) => f.properties.key);
  assert.deepEqual(after.toSorted(byKey), before.toSorted(byKey));
  assert.equal(store.areaHistory(before[0]!).length, 1);
});

test("a short area list is refused", async () => {
  const { store, up } = await powerStore();
  up.state.areas = areaFeatures(5);
  await assert.rejects(store.poll(), /only 5 areas/);
});

test("GET /api/power, history and one area", async () => {
  const { fetch } = await setup();
  const power = (await (await fetch("/api/power")).json()) as {
    credit: string;
    customers_out: number;
    areas: { features: { properties: { key: string } }[] };
  };
  assert.equal(power.credit, "Newfoundland Power");
  assert.equal(power.customers_out, 54);
  const key = power.areas.features[0]!.properties.key;
  const area = (await (await fetch(`/api/power/areas/${key}`)).json()) as {
    outages: unknown[];
  };
  assert.equal(area.outages.length, 1);
  assert.equal((await fetch("/api/power/areas/nope")).status, 404);
  const history = (await (await fetch("/api/power/history?days=2")).json()) as {
    polls: unknown[];
  };
  assert.equal(history.polls.length, 1);
});

test("the power summary and durations read naturally", async () => {
  const { duration, powerSummary } =
    await import("../src/client/plow/power-text.ts");
  assert.equal(
    powerSummary(1599, 33),
    "1,599 customers without power in 33 outages.",
  );
  assert.equal(powerSummary(1, 1), "1 customer without power in 1 outage.");
  assert.equal(powerSummary(0, 0), "No power outages right now.");
  assert.equal(duration(45 * 60_000), "45 min");
  assert.equal(duration(200 * 60_000), "3 hrs 20 min");
  assert.equal(duration(60 * 60_000), "1 hr");
  assert.equal(duration(52 * 3_600_000), "2 days 4 hrs");
});
