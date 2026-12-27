import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import {
  ARCHIVE_INTERVAL_MS,
  ARCHIVE_THIN_AFTER_MS,
  ARCHIVE_THIN_INTERVAL_MS,
  frameKey,
  isContractorSite,
  NL511_ORIGIN,
  nl511ApiUrl,
  parse511ApiCameras,
  parse511Detail,
  parse511Icons,
  parseNtvFeed,
  plowsNearCamera,
  type CameraRecord,
  type LiveVehicleLike,
} from "../src/feeds/cameras.ts";
import { createCameraStore } from "../src/orbs/cameras/store.ts";
import {
  cameraFrames,
  cameraSightings,
} from "../src/orbs/camera-schema.gen.ts";
import { property, type Rng } from "./random.ts";

function assertCameraRecord(c: CameraRecord) {
  assert.ok(c.name.trim(), "named");
  assert.ok(Number.isFinite(c.lng) && Number.isFinite(c.lat));
  if (c.provider === "gov_nl") {
    assert.match(c.cameraId, /^nl511:\d+(:\d+)?$/);
    assert.equal(new URL(c.imageUrl!).origin, NL511_ORIGIN, c.imageUrl!);
    assert.equal(c.feedUrl, null);
    if (isContractorSite(c.name)) assert.equal(c.archive, false);
  } else {
    assert.match(c.cameraId, /^ntv:[a-z-]+$/);
    assert.equal(new URL(c.feedUrl!).protocol, "https:");
    assert.equal(c.imageUrl, null);
    assert.equal(c.archive, true, "NTV is archived as H.264 keyframes");
  }
  for (const v of [c.roadway, c.viewNote])
    assert.ok(v === null || (typeof v === "string" && v.trim() === v && v));
}

function mutate(r: Rng, value: unknown, keys: readonly string[]): unknown {
  if (Array.isArray(value))
    return value.map((v) =>
      r.bool(0.2) ? r.junk(keys, 2) : mutate(r, v, keys),
    );
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const roll = r.next();
      if (roll < 0.08) continue;
      out[k] = roll < 0.25 ? r.junk(keys, 2) : mutate(r, v, keys);
    }
    return out;
  }
  return value;
}

const KEYS_511 = [
  "item2",
  "itemId",
  "location",
  "id",
  "roadway",
  "images",
  "imageUrl",
  "description",
  "disabled",
  "blocked",
  "Id",
  "Location",
  "Roadway",
  "Direction",
  "Latitude",
  "Longitude",
  "Views",
  "Url",
  "Status",
  "Description",
];
const KEYS_NTV = [
  "serverLoadedFeeds",
  "feed",
  "entry",
  "title",
  "link",
  "href",
];

test("511 parsers never throw on junk and only emit well-formed cameras on 511's origin", async () => {
  await property(800, (r) => {
    const icons = mutate(
      r,
      {
        item2: Array.from({ length: r.int(0, 4) }, () => ({
          itemId: String(r.int(1, 900)),
          location: [r.float(46, 52), r.float(-60, -52)],
        })),
      },
      KEYS_511,
    );
    for (const site of parse511Icons(r.bool(0.1) ? r.junk(KEYS_511) : icons)) {
      assert.equal(typeof site.siteId, "string");
      assert.ok(site.siteId);
      assert.ok(Number.isFinite(site.lat) && Number.isFinite(site.lng));
    }

    const detail = mutate(
      r,
      {
        id: r.int(1, 900),
        location: r.pick(["Foxtrap Route 1", "Badger", " Port-au-Port "]),
        roadway: "Route 1",
        images: Array.from({ length: r.int(0, 3) }, (_, i) => ({
          id: i + 1,
          description: r.string(),
          imageUrl: r.pick([
            `/map/Cctv/${i}`,
            "https://511nl.ca/map/Cctv/1",
            "https://evil.example/x.jpg",
            "//evil.example/x.jpg",
          ]),
          disabled: r.bool(0.2),
          blocked: r.bool(0.1),
        })),
      },
      KEYS_511,
    );
    const at = { lat: r.float(46, 52), lng: r.float(-60, -52) };
    for (const cam of parse511Detail(
      r.bool(0.1) ? r.junk(KEYS_511) : detail,
      at,
    ))
      assertCameraRecord(cam);

    const api = mutate(
      r,
      Array.from({ length: r.int(0, 4) }, () => ({
        Id: r.int(1, 900),
        Location: r.pick(["Foxtrap  Route 1", "Ranger Lake", "Bay Roberts"]),
        Roadway: "Route 1",
        Direction: r.pick(["Eastbound", "Unknown"]),
        Latitude: r.float(46, 52),
        Longitude: r.float(-60, -52),
        Views: Array.from({ length: r.int(0, 3) }, (_, i) => ({
          Id: i + 1,
          Url: r.pick([
            "https://511nl.ca/map/Cctv/2",
            "https://evil.example/x.jpg",
            "not a url",
          ]),
          Status: r.pick(["Enabled", "Disabled"]),
          Description: r.string(),
        })),
      })),
      KEYS_511,
    );
    const apiCams = parse511ApiCameras(r.bool(0.1) ? r.junk(KEYS_511) : api);
    for (const cam of apiCams) assertCameraRecord(cam);
    const ids = apiCams.map((c) => c.cameraId);
    assert.equal(new Set(ids).size, ids.length, "camera ids are unique");
  });
});

test("parseNtvFeed never throws on junk and only places known NTV cameras", async () => {
  const titles = [
    "St. John's - Harbour",
    "St. John's - Downtown",
    "Corner Brook",
    "Unknown Place",
    "toString",
    "constructor",
    "__proto__",
  ];
  await property(500, (r) => {
    const feed = mutate(
      r,
      {
        serverLoadedFeeds: [
          {
            feed: {
              entry: Array.from({ length: r.int(0, 5) }, () => ({
                title: r.pick(titles),
                link: {
                  href: r.pick([
                    "https://zapp.example/streams/1",
                    "http://zapp.example/streams/1",
                    "javascript:alert(1)",
                  ]),
                },
              })),
            },
          },
        ],
      },
      KEYS_NTV,
    );
    for (const cam of parseNtvFeed(r.bool(0.1) ? r.junk(KEYS_NTV) : feed))
      assertCameraRecord(cam);
  });
});

test("contractor sites match regardless of case, apostrophes, dots and dashes", async () => {
  const sites = [
    "Badger",
    "Bay Roberts",
    "Port au Port",
    "Ranger Lake",
    "Harbour Breton",
  ];
  await property(300, (r) => {
    const site = r.pick(sites);
    const styled = Array.from(site)
      .map((ch) => {
        const c = r.bool() ? ch.toUpperCase() : ch.toLowerCase();
        return ch === " " ? r.pick([" ", "-", "  ", " - ", ". "]) : c;
      })
      .join("");
    assert.equal(
      isContractorSite(`${styled} ${r.string(8, "abc 01")}`),
      true,
      styled,
    );
    assert.equal(
      isContractorSite(`Route 1 ${styled}`),
      false,
      "only the site name's start counts",
    );
  });
});

/** Haversine metres: a different formula from the equirectangular one under test. */
function haversine(
  a: { lng: number; lat: number },
  b: { lng: number; lat: number },
) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

test("plowsNearCamera returns fresh on-road vehicles within 300 m, nearest first", async () => {
  await property(400, (r) => {
    const now = r.int(1e12, 2e12);
    const camera = { lng: r.float(-60, -52), lat: r.float(46, 52) };
    const live: LiveVehicleLike[] = Array.from(
      { length: r.int(0, 25) },
      (_, i) => ({
        source_id: r.pick(["st_johns", "provincial"]),
        vehicle_id: String(i),
        description: `Truck ${i}`,
        vehicle_type: "SA PLOW TRUCK",
        lng: camera.lng + r.float(-0.008, 0.008),
        lat: camera.lat + r.float(-0.005, 0.005),
        observed_at: now - r.int(-60_000, 20 * 60_000),
        depot: r.bool(0.2) ? "Yard" : r.pick([null, undefined, ""]),
      }),
    );
    const near = plowsNearCamera(camera, live, now);
    const ids = new Set(near.map((s) => s.vehicleId));
    for (let i = 1; i < near.length; i++)
      assert.ok(
        near[i - 1]!.distanceM <= near[i]!.distanceM,
        "sorted nearest first",
      );
    for (const v of live) {
      const eligible = !v.depot && now - v.observed_at <= 10 * 60_000;
      const d = haversine(camera, v);
      if (!eligible)
        assert.ok(
          !ids.has(v.vehicle_id),
          "parked or stale vehicles are skipped",
        );
      else if (d < 295)
        assert.ok(ids.has(v.vehicle_id), `missed a plow ${d} m away`);
      else if (d > 305)
        assert.ok(!ids.has(v.vehicle_id), `kept a plow ${d} m away`);
    }
    for (const s of near) {
      const v = live.find((x) => x.vehicle_id === s.vehicleId)!;
      assert.ok(Math.abs(s.distanceM - haversine(camera, v)) <= 2);
    }
  });
});

test("frame keys are valid archive paths that encode camera and capture second", async () => {
  const route = /^plow\/cameras\/[\w-]+\/\d{4}-\d{2}-\d{2}\/\d{6}\.jpg$/;
  await property(500, (r) => {
    const id = r.pick([
      `nl511:${r.int(1, 9999)}`,
      `nl511:${r.int(1, 999)}:${r.int(1, 9)}`,
    ]);
    const at = r.int(Date.UTC(2020, 0, 1), Date.UTC(2099, 0, 1));
    const key = frameKey(id, at);
    assert.match(key, route);
    const [, , cam, day, file] = key.split("/");
    assert.equal(cam, id.replaceAll(":", "_"));
    const t = file!.slice(0, 6);
    assert.equal(
      Date.parse(`${day}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4)}Z`),
      Math.floor(at / 1000) * 1000,
    );
  });
});

test("511 API URLs stay on 511 and carry any key verbatim", async () => {
  await property(300, (r) => {
    const key = r.string(30);
    const resource = r.pick(["cameras", "event", "winterroads"]);
    const url = new URL(nl511ApiUrl(resource, key));
    assert.equal(url.origin, NL511_ORIGIN);
    assert.equal(url.pathname, `/api/v2/get/${resource}`);
    assert.equal(url.searchParams.get("key"), key);
    assert.equal(url.searchParams.get("format"), "json");
  });
});

test("random weeks of polling archive and prune frames consistently", async () => {
  await property(4, async (r, run) => {
    const cams = [
      { Id: 1, Location: "Foxtrap Route 1", Latitude: 47.5, Longitude: -53 },
      { Id: 2, Location: "Holyrood Route 1", Latitude: 47.4, Longitude: -53.1 },
      { Id: 3, Location: "Badger Route 1", Latitude: 48.9, Longitude: -56 },
    ].map((c) => ({
      ...c,
      Views: [
        {
          Id: c.Id,
          Url: `https://511nl.ca/map/Cctv/${c.Id}`,
          Status: "Enabled",
        },
      ],
    }));
    const start = Date.UTC(2026, 11, 1) + r.int(0, 86_400_000);
    let now = start;
    let modified = 0;
    let plowAt: (typeof cams)[number] | null = null;
    const objects = new Map<string, Uint8Array>();
    const store = await createCameraStore(
      createNodeSqlStorage(new DatabaseSync(":memory:")),
      {
        nl511Key: "k",
        now: () => now,
        bucket: {
          async put(key, body) {
            objects.set(key, body);
          },
          async delete(keys) {
            for (const k of [keys].flat()) objects.delete(k);
          },
        },
        readLive: async () =>
          plowAt
            ? [
                {
                  source_id: "provincial",
                  vehicle_id: `v${run}`,
                  description: "Plow",
                  vehicle_type: "SA PLOW TRUCK",
                  lng: plowAt.Longitude,
                  lat: plowAt.Latitude + 0.001,
                  observed_at: now - 30_000,
                  depot: null,
                },
              ]
            : [],
        fetchFn: async (url, init) => {
          if (url.includes("/api/v2/get/cameras")) return Response.json(cams);
          if (url.includes("/map/Cctv/")) {
            if (r.bool(0.05)) return new Response("down", { status: 503 });
            return new Response(
              init?.method === "HEAD" ? null : new Uint8Array([0xff, 0xd8]),
              {
                headers: { "Last-Modified": new Date(modified).toUTCString() },
              },
            );
          }
          return new Response("?", { status: 404 });
        },
      },
    );
    await store.syncRegistry();
    const end = start + 9 * 86_400_000;
    while (now < end) {
      now +=
        r.pick([1, 2, 5, 10, 14, 15, 16, 30, 61]) * 60_000 + r.int(0, 59_999);
      if (r.bool(0.8)) modified = now - 30_000;
      plowAt = r.bool(0.1) ? r.pick(cams) : null;
      await store.pollFrames();
    }
    const db = store.runtime.db;
    const before = db.select().from(cameraFrames).all();
    assert.ok(
      before.length > 100,
      "the simulation archived a fair number of frames",
    );
    assert.ok(
      before.every((f) => f.camera_id !== "nl511:3"),
      "contractor sites are never archived",
    );
    const byCamera = Map.groupBy(
      before.toSorted((a, b) => a.captured_at - b.captured_at),
      (f) => f.camera_id,
    );
    for (const frames of byCamera.values())
      for (let i = 1; i < frames.length; i++)
        if (frames[i]!.plow_count === 0)
          assert.ok(
            frames[i]!.captured_at - frames[i - 1]!.captured_at >=
              ARCHIVE_INTERVAL_MS,
            "quiet frames are at least ARCHIVE_INTERVAL_MS apart",
          );
    const sightings = db.select().from(cameraSightings).all();
    for (const frame of before.filter((f) => f.plow_count > 0))
      assert.ok(
        sightings.some(
          (s) =>
            s.camera_id === frame.camera_id &&
            s.captured_at === frame.captured_at,
        ),
        "every plow frame has its sighting",
      );

    let cursor = 0;
    for (;;) {
      const { pruned, through } = await store.pruneFrames(cursor);
      assert.ok(through >= cursor, "the cursor never moves backwards");
      cursor = through;
      if (!pruned) break;
    }
    const after = db.select().from(cameraFrames).all();
    assert.deepEqual(
      new Set(objects.keys()),
      new Set(after.map((f) => f.r2_key)),
      "bucket and index agree",
    );
    const kept = new Set(after.map((f) => f.r2_key));
    const cutoff = now - ARCHIVE_THIN_AFTER_MS;
    for (const f of before)
      if (f.plow_count > 0 || f.captured_at >= cutoff)
        assert.ok(
          kept.has(f.r2_key),
          "plow frames and the last week are never pruned",
        );
    const slots = new Set<string>();
    for (const f of after.filter(
      (frame) => frame.plow_count === 0 && frame.captured_at < cutoff,
    )) {
      const slot = `${f.camera_id}@${Math.floor(f.captured_at / ARCHIVE_THIN_INTERVAL_MS)}`;
      assert.ok(
        !slots.has(slot),
        "at most one quiet old frame per camera per 30 minutes",
      );
      slots.add(slot);
    }
    assert.equal(
      (await store.pruneFrames(0)).pruned,
      0,
      "pruning again is a no-op",
    );
  });
});
