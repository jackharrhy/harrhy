import assert from "node:assert/strict";
import test from "node:test";
import {
  createRoadFeed,
  decodePolyline,
  parseRoadEvents,
  parseWinterRoads,
  roadLevel,
} from "../src/orbs/roads/client.ts";

test("decodes Google encoded polylines to [lng, lat]", () => {
  assert.deepEqual(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@"), [
    [-120.2, 38.5],
    [-120.95, 40.7],
    [-126.453, 43.252],
  ]);
});

test("winter conditions bucket into bare, partly and covered", () => {
  assert.equal(roadLevel("Bare Wet"), "bare");
  assert.equal(roadLevel("Partly Covered Snow Packed"), "partly");
  assert.equal(roadLevel("Covered Snow Packed"), "covered");
  const [road, ...rest] = parseWinterRoads([
    {
      Id: 1,
      "Primary Condition": "Bare Dry",
      "Secondary Conditions": [],
      RoadwayName: "HWY-1",
      EncodedPolyline: "_p~iF~ps|U_ulLnnqC",
      LastUpdated: 100,
    },
    { Id: 2, "Primary Condition": "Covered Snow", EncodedPolyline: "@" },
    { Id: 3, "Primary Condition": "Covered Snow" },
  ]);
  assert.equal(rest.length, 0, "broken or missing geometry is skipped");
  assert.equal(road!.properties.level, "bare");
  assert.equal(road!.properties.updated_at, 100_000);
});

test("road events map to incident, roadwork and restriction", () => {
  const events = parseRoadEvents([
    {
      ID: 1,
      EventType: "accidentsAndIncidents",
      EventSubType: "Washout",
      Severity: "None",
      Comment: "No Data",
      Latitude: 47,
      Longitude: -53,
    },
    { ID: 2, EventType: "restrictionClass", Latitude: 47, Longitude: -53 },
    { ID: 3, EventType: "roadwork" },
  ]);
  assert.deepEqual(
    events.map((e) => [
      e.properties.kind,
      e.properties.severity,
      e.properties.comment,
    ]),
    [
      ["incident", null, null],
      ["restriction", null, null],
    ],
  );
});

test("road feeds call 511 once per window and fall back to the last good copy", async () => {
  let calls = 0;
  let up = true;
  const read = createRoadFeed("event", parseRoadEvents);
  const fetchFn = async () => {
    calls += 1;
    return up
      ? Response.json([{ ID: 1, Latitude: 47, Longitude: -53 }])
      : new Response("down", { status: 500 });
  };
  const t = 1_000_000;
  await Promise.all([read("k", fetchFn, t), read("k", fetchFn, t)]);
  await read("k", fetchFn, t + 60_000);
  assert.equal(calls, 1);
  up = false;
  const stale = await read("k", fetchFn, t + 10 * 60_000);
  assert.equal(calls, 2);
  assert.equal(stale.features.length, 1);
  await read("k", fetchFn, t + 10 * 60_000 + 30_000);
  assert.equal(calls, 2, "a failure backs off before asking 511 again");
  await assert.rejects(
    createRoadFeed("event", parseRoadEvents)("k", fetchFn, t),
    (err: Error) => !err.message.includes("key="),
  );
});
