import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchPlowReadings,
  getPlowSource,
  parseAatracking,
  parseAvl,
  parseGeotab,
  parseHitechmaps,
  parsePlowtrackerKml,
  PLOW_SOURCES,
} from "../src/plow/sources.ts";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

test("plow sources are uniquely keyed with sane poll intervals", () => {
  const ids = PLOW_SOURCES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, [
    "st_johns",
    "mt_pearl",
    "provincial",
    "paradise",
    "cbs",
    "corner_brook",
    "torbay",
  ]);
  for (const s of PLOW_SOURCES) {
    assert.ok(s.pollIntervalMs >= 5_000, s.id);
    assert.ok(s.urls.length >= 1, s.id);
  }
  assert.equal(getPlowSource("corner_brook")?.urls.length, 2);
});

test("parseAvl corrects NST-encoded timestamps and keeps bearings", () => {
  const readings = parseAvl({
    features: [
      {
        attributes: {
          OBJECTID: 6819,
          VehicleType: "SA PLOW TRUCK",
          LocationDateTime: 1771491812000,
          Bearing: 135,
        },
        geometry: { x: -52.731, y: 47.564 },
      },
      { attributes: { OBJECTID: 1 }, geometry: { x: 0, y: 0 } },
    ],
  });
  assert.equal(readings.length, 1);
  assert.deepEqual(readings[0], {
    vehicleId: "6819",
    description: "SA PLOW TRUCK",
    vehicleType: "SA PLOW TRUCK",
    lng: -52.731,
    lat: 47.564,
    bearing: 135,
    speed: null,
    observedAt: Date.UTC(2026, 1, 19, 12, 33, 32),
  });
  assert.deepEqual(parseAvl({}), []);
});

test("parseAatracking handles legacy and camelCase payloads", () => {
  const legacy = parseAatracking(
    [
      {
        VEH_ID: 15644,
        VEH_NAME: "7452 F",
        VEH_EVENT_LATITUDE: 48.986115,
        VEH_EVENT_LONGITUDE: -55.55174,
        VEH_EVENT_HEADING: 46.03,
        LOO_TYPE: "TRUCK_TYPE",
        LOO_DESCRIPTION: "Large Plow Full Plow Side Yellow",
      },
    ],
    NOW,
  );
  assert.equal(legacy[0]!.vehicleType, "SA PLOW TRUCK");
  assert.equal(
    legacy[0]!.description,
    "7452 F (Large Plow Full Plow Side Yellow)",
  );
  assert.equal(legacy[0]!.observedAt, NOW);
  assert.equal(legacy[0]!.bearing, 46);

  const current = parseAatracking(
    [
      {
        vehId: 17181,
        vehName: "23-02D",
        vehEventDateTime: "2026-12-21T18:58:43",
        vehEventLatitude: 47.50284,
        vehEventLongitude: -52.8070133,
        vehEventHeading: 298.3,
        looType: "HEAVY_TYPE",
        looDescription: "Large Snow Plow_Blue",
      },
      { vehName: "no id" },
    ],
    NOW,
  );
  assert.equal(current.length, 1);
  assert.equal(current[0]!.vehicleId, "17181");
  assert.equal(current[0]!.vehicleType, "LOADER");
  assert.equal(current[0]!.observedAt, Date.UTC(2026, 11, 21, 18, 58, 43));
  assert.equal(current[0]!.bearing, 298);
});

test("parseHitechmaps reads UTC times, string numbers, and vehicle types", () => {
  const readings = parseHitechmaps(
    [
      {
        VID: "b3C",
        Latitude: "47.5314178",
        longitude: "-52.8553162",
        Bearing: "244",
        Speed: "26",
        DateTime: "2026-02-26 01:05:26",
        DeviceName: "101",
        TruckType: "Plows",
      },
      { VID: "bad", Latitude: "nope", longitude: "-52.8" },
    ],
    NOW,
  );
  assert.equal(readings.length, 1);
  assert.deepEqual(readings[0], {
    vehicleId: "b3C",
    description: "101",
    vehicleType: "SA PLOW TRUCK",
    lng: -52.8553162,
    lat: 47.5314178,
    bearing: 244,
    speed: 26,
    observedAt: Date.UTC(2026, 1, 26, 1, 5, 26),
  });
});

test("parseGeotab skips malformed coordinates", () => {
  const readings = parseGeotab(
    {
      good: [-52.9, 47.5],
      bad_list: [null, null],
      short: [-52.9],
      not_list: "garbage",
    },
    NOW,
  );
  assert.deepEqual(
    readings.map((r) => [r.vehicleId, r.lng, r.lat, r.observedAt]),
    [["good", -52.9, 47.5, NOW]],
  );
});

const SAMPLE_PLOWTRACKER_KML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document><Folder><name>vehicle_positions</name>
    <Placemark id="vehicle_positions.64867428">
      <name>vehicle_positions.64867428</name>
      <description>&lt;ul class="textattributes"&gt;
  &lt;li&gt;&lt;strong&gt;&lt;span class="atr-name"&gt;asset_id&lt;/span&gt;:&lt;/strong&gt; &lt;span class="atr-value"&gt;6568ad9adc0f71475801a031&lt;/span&gt;&lt;/li&gt;
  &lt;li&gt;&lt;strong&gt;&lt;span class="atr-name"&gt;heading&lt;/span&gt;:&lt;/strong&gt; &lt;span class="atr-value"&gt;-50.0&lt;/span&gt;&lt;/li&gt;
&lt;/ul&gt;</description>
      <Point><coordinates>-52.739625999999994,47.647065</coordinates></Point>
    </Placemark>
    <Placemark id="no-asset">
      <description>nothing useful</description>
      <Point><coordinates>-52.7,47.6</coordinates></Point>
    </Placemark>
  </Folder></Document>
</kml>`;

test("parsePlowtrackerKml reads escaped attribute lists and normalizes heading", () => {
  const readings = parsePlowtrackerKml(SAMPLE_PLOWTRACKER_KML, NOW);
  assert.deepEqual(readings, [
    {
      vehicleId: "6568ad9adc0f71475801a031",
      description: "Torbay a031",
      vehicleType: "SA PLOW TRUCK",
      lng: -52.739625999999994,
      lat: 47.647065,
      bearing: 310,
      speed: null,
      observedAt: NOW,
    },
  ]);
  assert.deepEqual(
    parsePlowtrackerKml(
      '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder/></Document></kml>',
      NOW,
    ),
    [],
  );
});

test("fetchPlowReadings merges Geotab files and rejects foreign signed URLs", async () => {
  const source = getPlowSource("corner_brook")!;
  const calls: string[] = [];
  const files: Record<string, unknown> = {
    "https://storage.googleapis.com/a.json": { b1: [-57.95, 48.95] },
    "https://storage.googleapis.com/b.json": { b2: [-57.96, 48.96] },
  };
  const fetchFn = async (url: string) => {
    calls.push(url);
    if (url.includes("b2795")) {
      return Response.json({ url: "https://storage.googleapis.com/a.json" });
    }
    if (url.includes("b2794")) {
      return Response.json({ url: "https://storage.googleapis.com/b.json" });
    }
    return Response.json(files[url]);
  };
  const readings = await fetchPlowReadings(source, fetchFn, NOW);
  assert.deepEqual(readings.map((r) => r.vehicleId).toSorted(), ["b1", "b2"]);
  assert.equal(calls.length, 4);

  await assert.rejects(
    fetchPlowReadings(
      getPlowSource("cbs")!,
      async () => Response.json({ url: "https://evil.example/x.json" }),
      NOW,
    ),
    /unexpected signed URL/,
  );
  await assert.rejects(
    fetchPlowReadings(
      getPlowSource("st_johns")!,
      async () => new Response("down", { status: 503 }),
      NOW,
    ),
    /responded 503/,
  );
});

test("depotAt finds trucks parked in a fleet's own yards only", async () => {
  const { depotAt } = await import("../src/plow/sources.ts");
  const stJohns = getPlowSource("st_johns");
  assert.equal(depotAt(stJohns, -52.7395, 47.5473)?.id, "blackmarsh");
  assert.equal(
    depotAt(stJohns, -52.7395 + 0.0015, 47.5473)?.id,
    "blackmarsh",
    "~110 m east is inside",
  );
  assert.equal(
    depotAt(stJohns, -52.7395 + 0.004, 47.5473),
    null,
    "~300 m east is on the road",
  );
  assert.equal(
    depotAt(getPlowSource("mt_pearl"), -52.7395, 47.5473),
    null,
    "other fleets' yards don't apply",
  );
  assert.equal(depotAt(getPlowSource("torbay"), -52.7395, 47.5473), null);
});
