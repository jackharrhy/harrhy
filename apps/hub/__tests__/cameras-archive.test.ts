import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createNodeSqlStorage } from "@harrhy/orbit";
import {
  buildDayHourBuckets,
  buildMonthSummaries,
  localDayBounds,
  selectTimelapseFrames,
  type ArchiveFrameItem,
} from "../src/client/plow/camera-coverage.ts";
import { parseAnnexBKeyframe } from "../src/client/plow/h264-viewer.tsx";
import {
  cameraLocalDay,
  frameKey,
  NTV_ARCHIVE_INTERVAL_MS,
} from "../src/feeds/cameras.ts";
import {
  extractAnnexBKeyframeFromTs,
  extractHlsKeyframe,
  parseM3u8,
} from "../src/feeds/hls-keyframe.ts";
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
  now += NTV_ARCHIVE_INTERVAL_MS;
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

test("camera-coverage localDayBounds handles NST (-03:30) and NDT (-02:30) plus timelapse sampling", () => {
  // Winter day (NST = UTC-03:30)
  const winter = localDayBounds("2026-01-15");
  assert.equal(winter.since, Date.UTC(2026, 0, 15, 3, 30, 0));
  assert.equal(winter.until, Date.UTC(2026, 0, 16, 3, 29, 59, 999));

  // Summer day (NDT = UTC-02:30)
  const summer = localDayBounds("2026-07-15");
  assert.equal(summer.since, Date.UTC(2026, 6, 15, 2, 30, 0));
  assert.equal(summer.until, Date.UTC(2026, 6, 16, 2, 29, 59, 999));

  const months = buildMonthSummaries([
    {
      day_local: "2026-12-22",
      frame_count: 100,
      plow_frame_count: 3,
      first_at: 1000,
      last_at: 2000,
    },
    {
      day_local: "2026-12-23",
      frame_count: 80,
      plow_frame_count: 0,
      first_at: 3000,
      last_at: 4000,
    },
  ]);
  assert.equal(months.length, 1);
  assert.equal(months[0]!.coveredDays, 2);
  assert.equal(months[0]!.totalFrames, 180);
  assert.equal(months[0]!.coveragePct, Math.round((2 / 31) * 100));

  const frames: ArchiveFrameItem[] = [
    {
      at: Date.UTC(2026, 0, 15, 11, 30, 0), // 08:00 NST
      url: "/a",
      plows: 0,
      content_type: "video/h264",
      bytes: 1000,
    },
    {
      at: Date.UTC(2026, 0, 15, 15, 35, 0), // 12:05 NST
      url: "/b",
      plows: 1,
      content_type: "video/h264",
      bytes: 1000,
    },
    {
      at: Date.UTC(2026, 0, 15, 20, 30, 0), // 17:00 NST
      url: "/c",
      plows: 0,
      content_type: "video/h264",
      bytes: 1000,
    },
  ];
  const buckets = buildDayHourBuckets(frames);
  assert.equal(buckets[8]!.count, 1);
  assert.equal(buckets[12]!.plowCount, 1);
  assert.equal(
    selectTimelapseFrames(frames, "every_n", { everyN: 2 }).length,
    2,
  );
  const noonPick = selectTimelapseFrames(frames, "daily_hour", {
    targetHour: 12,
  });
  assert.equal(noonPick.length, 1);
  assert.equal(noonPick[0]!.url, "/b");
});

test("Plow router serves /cameras directory, /cameras/:id detail, coverage & frames APIs", async () => {
  const { fetch } = await setup();

  const dirRes = await fetch("/cameras");
  assert.equal(dirRes.status, 200);
  const dirHtml = await dirRes.text();
  assert.match(dirHtml, /Camera Archive/);
  assert.match(dirHtml, /Foxtrap Route 1/);

  const detailRes = await fetch("/cameras/nl511%3A7");
  assert.equal(detailRes.status, 200);
  const detailHtml = await detailRes.text();
  assert.match(detailHtml, /plow-camera-archive-client\.js/);
  assert.match(detailHtml, /Foxtrap Route 1/);

  const missingRes = await fetch("/cameras/does-not-exist");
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
