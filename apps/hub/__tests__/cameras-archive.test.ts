import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import { parseAnnexBKeyframe } from "../src/client/plow/h264-viewer.tsx";
import {
  ARCHIVE_COLD_AFTER_MS,
  ARCHIVE_INTERVAL_MS,
  ARCHIVE_THIN_AFTER_MS,
  cameraLocalDay,
  frameKey,
} from "../src/orbs/cameras/client.ts";
import { unsafeStorageDbValue } from "@harrhy/orbit/storage";
import { cameraFrames, cameras } from "../src/orbs/camera-schema.gen.ts";
import {
  extractAnnexBKeyframeFromTs,
  extractHlsKeyframe,
  parseM3u8,
} from "../src/orbs/cameras/hls-keyframe.ts";
import { createCameraStore } from "../src/orbs/cameras/store.ts";
import { setup } from "./plow-fixture.ts";

/** Builds a valid 188-byte MPEG-TS packet. */
function makeTsPacket(
  pid: number,
  pusi: boolean,
  payload: Uint8Array,
): Uint8Array {
  const pkt = new Uint8Array(188);
  pkt.fill(0xff);
  pkt[0] = 0x47;
  pkt[1] = (pusi ? 0x40 : 0x00) | ((pid >> 8) & 0x1f);
  pkt[2] = pid & 0xff;
  pkt[3] = 0x10; // payload only, cc = 0
  pkt.set(payload.subarray(0, 184), 4);
  return pkt;
}

/** Synthesizes a minimal valid MPEG-TS stream containing PAT, PMT (H.264), and SPS+PPS+IDR+P-frame PES packets. */
function buildSyntheticH264Ts(idrBodySize = 256): Uint8Array {
  // PAT (PID 0) -> program 1 on PMT PID 0x100
  const pat = new Uint8Array([
    0x00, // pointer_field
    0x00, // table_id (PAT)
    0xb0,
    0x0d, // section_length = 13
    0x00,
    0x01, // transport_stream_id
    0xc1,
    0x00,
    0x00,
    0x00,
    0x01, // program_number = 1
    0xe1,
    0x00, // PMT PID = 0x0100
    0x00,
    0x00,
    0x00,
    0x00, // CRC32 placeholder
  ]);

  // PMT (PID 0x100) -> H.264 (stream_type 0x1b) on video PID 0x101
  const pmt = new Uint8Array([
    0x00, // pointer_field
    0x02, // table_id (PMT)
    0xb0,
    0x12, // section_length = 18
    0x00,
    0x01, // program_number = 1
    0xc1,
    0x00,
    0x00,
    0xe1,
    0x01, // PCR PID
    0xf0,
    0x00, // program_info_length = 0
    0x1b, // stream_type = H.264
    0xe1,
    0x01, // elementary_PID = 0x0101
    0xf0,
    0x00, // ES_info_length = 0
    0x00,
    0x00,
    0x00,
    0x00, // CRC32 placeholder
  ]);

  // Minimal valid High profile 1080p-ish SPS (type 7), PPS (type 8), IDR (type 5), and trailing P-frame (type 1)
  const sps = new Uint8Array([0x67, 0x64, 0x00, 0x28, 0xac, 0xd9, 0x40, 0x78]);
  const pps = new Uint8Array([0x68, 0xee, 0x3c, 0x80]);
  const idr = new Uint8Array(idrBodySize);
  idr[0] = 0x65;
  idr.fill(0xab, 1);
  const pFrame = new Uint8Array([0x41, 0x9a, 0x01, 0x02]);

  const pesHeader = new Uint8Array([
    0x00, 0x00, 0x01, 0xe0, 0x00, 0x00, 0x80, 0x00, 0x00,
  ]);
  const sc = new Uint8Array([0x00, 0x00, 0x00, 0x01]);
  const esParts = [pesHeader, sc, sps, sc, pps, sc, idr, sc, pFrame];
  const totalEs = esParts.reduce((n, p) => n + p.byteLength, 0);
  const esBuf = new Uint8Array(totalEs);
  let pos = 0;
  for (const part of esParts) {
    esBuf.set(part, pos);
    pos += part.byteLength;
  }

  const packets: Uint8Array[] = [
    makeTsPacket(0x0000, true, pat),
    makeTsPacket(0x0100, true, pmt),
  ];
  for (let off = 0; off < esBuf.byteLength; off += 184) {
    packets.push(
      makeTsPacket(0x0101, off === 0, esBuf.subarray(off, off + 184)),
    );
  }
  const ts = new Uint8Array(packets.length * 188);
  packets.forEach((p, i) => ts.set(p, i * 188));
  return ts;
}

test("parseM3u8 resolves master variants (highest bandwidth first) and media segments against redirected baseUrl", () => {
  const master = [
    "#EXTM3U",
    "#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720",
    "low/chunklist.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080",
    "high/chunklist.m3u8",
  ].join("\n");
  const parsedMaster = parseM3u8(
    master,
    "https://cdn.example.net/live/playlist.m3u8",
  );
  assert.equal(parsedMaster.isMaster, true);
  assert.equal(
    parsedMaster.urls[0],
    "https://cdn.example.net/live/high/chunklist.m3u8",
  );

  const media = [
    "#EXTM3U",
    "#EXTINF:6.0,",
    "seg001.ts",
    "#EXTINF:6.0,",
    "seg002.ts",
  ].join("\n");
  const parsedMedia = parseM3u8(
    media,
    "https://cdn.example.net/live/high/chunklist.m3u8",
  );
  assert.equal(parsedMedia.isMaster, false);
  assert.equal(
    parsedMedia.urls.at(-1),
    "https://cdn.example.net/live/high/seg002.ts",
  );
});

test("extractAnnexBKeyframeFromTs extracts SPS+PPS+IDR and parseAnnexBKeyframe builds avcC", () => {
  const ts = buildSyntheticH264Ts(512);
  const kf = extractAnnexBKeyframeFromTs(ts, false);
  assert.ok(kf, "should extract complete keyframe when trailing NAL exists");
  assert.equal(kf.sps[0]! & 0x1f, 7);
  assert.equal(kf.pps[0]! & 0x1f, 8);
  assert.equal(kf.idr[0]! & 0x1f, 5);
  assert.equal(kf.idr.byteLength, 512);

  const parsed = parseAnnexBKeyframe(kf.annexB);
  assert.ok(parsed, "Annex B keyframe should parse back for WebCodecs/MP4");
  assert.equal(parsed.codec, "avc1.640028");
  assert.equal(parsed.avcC[0], 1);
  assert.ok(parsed.avccPayload.byteLength === 4 + 512);
});

test("extractHlsKeyframe follows redirected playlist URL and cancels segment stream early", async () => {
  // Build a large synthetic TS where the IDR finishes in the first ~20 KB,
  // followed by 300 KB of padding that should never be downloaded in full.
  const validTs = buildSyntheticH264Ts(20_000);
  let chunksPulled = 0;
  let cancelled = false;

  const fetchFn = async (url: string) => {
    if (url === "https://c.streamhoster.example/link/hls/playlist.m3u8") {
      const res = new Response(
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\nchunklist.m3u8\n",
      );
      Object.defineProperty(res, "url", {
        value: "https://cdn-edge.example/stream/playlist.m3u8",
      });
      return res;
    }
    if (url === "https://cdn-edge.example/stream/chunklist.m3u8") {
      return new Response("#EXTM3U\n#EXTINF:6.0,\nmedia_100.ts\n");
    }
    if (url === "https://cdn-edge.example/stream/media_100.ts") {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksPulled += 1;
          if (chunksPulled === 1) {
            controller.enqueue(validTs);
          } else if (chunksPulled <= 20) {
            controller.enqueue(new Uint8Array(32_768));
          } else {
            controller.close();
          }
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream);
    }
    return new Response("not found", { status: 404 });
  };

  const result = await extractHlsKeyframe(
    "https://c.streamhoster.example/link/hls/playlist.m3u8",
    fetchFn,
  );
  assert.equal(
    result.segmentUrl,
    "https://cdn-edge.example/stream/media_100.ts",
  );
  assert.ok(result.annexB.byteLength > 20_000);
  assert.equal(cancelled, true, "stream reader should cancel after IDR ends");
  assert.ok(chunksPulled <= 3, `expected early cancel, pulled ${chunksPulled}`);
});

test("CameraOrb archives NTV H.264 keyframes, updates camera_daily_coverage, and enforces 5m cadence", async () => {
  const tsBytes = buildSyntheticH264Ts(1024);
  let now = Date.UTC(2026, 11, 22, 15, 0, 0); // 2026-12-22 11:30 NST
  const stored = new Map<string, { body: Uint8Array; contentType?: string }>();

  const fetchFn = async (url: string) => {
    if (url.endsWith("/map/mapIcons/Cameras")) {
      return Response.json({ item2: [] });
    }
    if (url.startsWith("https://ntvplus.ca/")) {
      return Response.json({
        serverLoadedFeeds: [
          {
            feed: {
              entry: [
                {
                  title: "St. John's - Harbour",
                  link: { href: "https://ntv.example/harbour" },
                },
              ],
            },
          },
        ],
      });
    }
    if (url === "https://ntv.example/harbour") {
      return Response.json({
        entry: [
          {
            content: {
              src: "https://cdn.example/harbour/playlist.m3u8",
            },
          },
        ],
      });
    }
    if (url === "https://cdn.example/harbour/playlist.m3u8") {
      return new Response("#EXTM3U\n#EXTINF:6.0,\nseg1.ts\n");
    }
    if (url === "https://cdn.example/harbour/seg1.ts") {
      return new Response(new Uint8Array(tsBytes));
    }
    return new Response("not found", { status: 404 });
  };

  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn,
      now: () => now,
      cityCameras: [],
      bucket: {
        async put(key, body, opts) {
          stored.set(key, {
            body,
            contentType: opts?.httpMetadata?.contentType,
          });
        },
        async delete(keys) {
          for (const k of Array.isArray(keys) ? keys : [keys]) stored.delete(k);
        },
      },
    },
  );

  await store.syncRegistry();
  const first = await store.pollFrames();
  assert.equal(first.stored, 1);

  const expectedKey = frameKey("ntv:harbour", now, "h264");
  assert.equal(stored.get(expectedKey)?.contentType, "video/h264");

  // 2 minutes later: still within 5-minute NTV interval -> skipped.
  now += 2 * 60_000;
  const second = await store.pollFrames();
  assert.equal(second.stored, 0);

  // Advance past 5 minutes -> archived again.
  now += ARCHIVE_INTERVAL_MS;
  const third = await store.pollFrames();
  assert.equal(third.stored, 1);

  const cov = store.cameraCoverage("ntv:harbour")!;
  assert.equal(cov.total_frames, 2);
  assert.equal(cov.days.length, 1);
  assert.equal(cov.days[0]!.day_local, cameraLocalDay(now));
  assert.equal(cov.days[0]!.frame_count, 2);

  const range = store.cameraFramesInRange("ntv:harbour", 0, now + 1)!;
  assert.equal(range.frames.length, 2);
  assert.equal(range.frames[0]!.content_type, "video/h264");
});

test("Plow router serves camera coverage & frames APIs uniformly across providers", async () => {
  const { fetch } = await setup();

  const missingRes = await fetch("/api/cameras/does-not-exist/coverage");
  assert.equal(missingRes.status, 404);

  const covRes = await fetch("/api/cameras/nl511%3A7/coverage");
  assert.equal(covRes.status, 200);
  const covJson = (await covRes.json()) as {
    id: string;
    total_frames: number;
    timezone: string;
  };
  assert.equal(covJson.id, "nl511:7");
  assert.equal(covJson.total_frames, 1);
  assert.equal(covJson.timezone, "America/St_Johns");

  const framesRes = await fetch("/api/cameras/nl511%3A7/frames");
  assert.equal(framesRes.status, 200);
  const framesJson = (await framesRes.json()) as {
    frames: { content_type: string; url: string }[];
  };
  assert.equal(framesJson.frames.length, 1);
  assert.equal(framesJson.frames[0]!.content_type, "image/jpeg");
});

function makeMemBucket(
  map: Map<string, { body: Uint8Array; contentType?: string }>,
  failPut = () => false,
) {
  return {
    async put(
      key: string,
      body: Uint8Array,
      opts?: { httpMetadata?: { contentType?: string } },
    ) {
      if (failPut()) throw new Error("Newport unreachable");
      map.set(key, { body, contentType: opts?.httpMetadata?.contentType });
    },
    async get(key: string) {
      const hit = map.get(key);
      if (!hit) return null;
      return {
        async arrayBuffer() {
          return new Uint8Array(hit.body).buffer;
        },
      };
    },
    async head(key: string) {
      return map.has(key) ? {} : null;
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k);
    },
  };
}

test("CameraOrb tiers frames older than 24h from warm VPS to cold Newport, recovers from outages, and prunes remote tier at 30d", async () => {
  let now = Date.UTC(2026, 11, 27, 12, 0, 0);
  const warmMap = new Map<string, { body: Uint8Array; contentType?: string }>();
  const coldMap = new Map<string, { body: Uint8Array; contentType?: string }>();
  let coldOffline = false;

  const store = await createCameraStore(
    createNodeSqlStorage(new DatabaseSync(":memory:")),
    {
      fetchFn: async () => new Response("?", { status: 404 }),
      now: () => now,
      cityCameras: [],
      bucket: makeMemBucket(warmMap),
      coldBucket: makeMemBucket(coldMap, () => coldOffline),
    },
  );

  // Seed one old frame (>24h) and one recent frame (<24h) on warm VPS
  const oldAt = now - ARCHIVE_COLD_AFTER_MS - 10 * 60_000;
  const freshAt = now - 2 * 3_600_000;
  const oldKey = frameKey("ntv:harbour", oldAt, "h264");
  const freshKey = frameKey("ntv:harbour", freshAt, "h264");
  warmMap.set(oldKey, {
    body: new Uint8Array([1, 2, 3]),
    contentType: "video/h264",
  });
  warmMap.set(freshKey, {
    body: new Uint8Array([4, 5, 6]),
    contentType: "video/h264",
  });
  store.runtime.db
    .insert(cameras)
    .values({
      camera_id: "ntv:harbour",
      provider: "ntv",
      camera_name: "Harbour",
      lat: 47.56,
      lng: -52.71,
      image_url: "https://example.test/harbour.jpg",
      camera_state: "live",
      updated_at: now,
    })
    .run();
  store.runtime.db
    .insert(cameraFrames)
    .values([
      {
        camera_id: "ntv:harbour",
        captured_at: oldAt,
        r2_key: unsafeStorageDbValue<"plow-cameras">(oldKey),
        byte_size: 3,
        content_type: "video/h264",
        storage_tier: "vps",
      },
      {
        camera_id: "ntv:harbour",
        captured_at: freshAt,
        r2_key: unsafeStorageDbValue<"plow-cameras">(freshKey),
        byte_size: 3,
        content_type: "video/h264",
        storage_tier: "vps",
      },
    ])
    .run();

  // If Newport is offline, tierFrames fails safely without deleting warm copy.
  coldOffline = true;
  const failed = await store.tierFrames();
  assert.equal(failed.tiered, 0);
  assert.equal(failed.errors, 1);
  assert.equal(warmMap.has(oldKey), true);
  assert.equal(coldMap.has(oldKey), false);

  // Newport comes back online -> oldKey moves to coldMap, freshKey stays warm.
  coldOffline = false;
  const ok = await store.tierFrames();
  assert.equal(ok.tiered, 1);
  assert.equal(ok.errors, 0);
  assert.equal(warmMap.has(oldKey), false);
  assert.equal(coldMap.get(oldKey)?.contentType, "video/h264");
  assert.equal(warmMap.has(freshKey), true);

  // Advance 35 days and seed a mid-slot remote frame -> pruneFrames deletes from coldMap.
  now += ARCHIVE_THIN_AFTER_MS + 5 * 86_400_000;
  const slotMid =
    Math.floor((oldAt - 3_600_000) / 3_600_000) * 3_600_000 + 20 * 60_000;
  const midKey = frameKey("ntv:harbour", slotMid, "h264");
  coldMap.set(midKey, { body: new Uint8Array([9]), contentType: "video/h264" });
  store.runtime.db
    .insert(cameraFrames)
    .values({
      camera_id: "ntv:harbour",
      captured_at: slotMid,
      r2_key: unsafeStorageDbValue<"plow-cold-cameras">(midKey),
      byte_size: 1,
      content_type: "video/h264",
      storage_tier: "remote",
    })
    .run();

  const pruned = await store.pruneFrames(0);
  assert.ok(pruned.pruned >= 1);
  assert.equal(coldMap.has(midKey), false);
});
