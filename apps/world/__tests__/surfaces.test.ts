import assert from "node:assert/strict";
import test from "node:test";
import {
  clearSurfacesCache,
  handleSurfacesRequest,
  normalizeFourmPayload,
  normalizeRefSnapshot,
  normalizeSlidesPayload,
  parseFourmRssPages,
  parseSlidesDeckHtml,
  stripHtmlToText,
} from "../celld/surfaces.ts";
import { isStreetPositionClear } from "../shared/street.ts";
import {
  isValidSurfaceId,
  isValidSurfaceMediaId,
  parseSurfaceOrigin,
  resolveRefBoardId,
} from "../shared/surface-config.ts";
import {
  HALL_SURFACES,
  STREET_KIOSK,
  nearestSurfaceInRange,
} from "../shared/surfaces.ts";

test("parseSurfaceOrigin and ID validation enforce strict origin and identifier bounds", () => {
  assert.equal(
    parseSurfaceOrigin("https://4orm.harrhy.xyz"),
    "https://4orm.harrhy.xyz",
  );
  assert.equal(
    parseSurfaceOrigin("http://127.0.0.1:8788"),
    "http://127.0.0.1:8788",
  );
  assert.equal(
    parseSurfaceOrigin("http://ref.localhost"),
    "http://ref.localhost",
  );

  assert.equal(parseSurfaceOrigin("https://4orm.harrhy.xyz/"), null);
  assert.equal(parseSurfaceOrigin("https://4orm.harrhy.xyz/forum"), null);
  assert.equal(parseSurfaceOrigin("https://user:pass@4orm.harrhy.xyz"), null);
  assert.equal(parseSurfaceOrigin("http://4orm.example.com"), null);
  assert.equal(parseSurfaceOrigin("javascript:alert(1)"), null);
  assert.equal(parseSurfaceOrigin("ftp://127.0.0.1"), null);

  assert.equal(isValidSurfaceId("board-1_a"), true);
  assert.equal(isValidSurfaceId("../etc"), false);
  assert.equal(isValidSurfaceMediaId("slide-01.mp4"), true);
  assert.equal(isValidSurfaceMediaId(".."), false);
  assert.equal(resolveRefBoardId(undefined), "default");
  assert.equal(resolveRefBoardId("bad/id"), "default");
  assert.equal(resolveRefBoardId("moodboard-1"), "moodboard-1");
});

test("4orm normalizer strips HTML/scripts, parses RSS pages, and handles unconfigured/offline cleanly", async () => {
  clearSurfacesCache();
  assert.equal(
    stripHtmlToText(
      "<p>Hello <script>alert(1)</script><b>World</b> &amp; Co</p>",
    ),
    "Hello World & Co",
  );
  assert.equal(
    stripHtmlToText(
      "&lt;script&gt;window.xssFiredForTest=true&lt;/script&gt;Zine",
    ),
    "Zine",
  );

  const origin = "https://4orm.example";
  const pages = parseFourmRssPages(
    `<?xml version="1.0"?><rss><channel>
      <item><title>Alice: Hello &amp; Zine</title><link>https://4orm.example/u/alice/page/hello-zine</link><pubDate>Mon, 01 Jan 2026 00:00:00 +0000</pubDate></item>
      <item><title>Evil</title><link>https://evil.example/u/alice/page/phish</link></item>
    </channel></rss>`,
    origin,
  );
  assert.equal(pages.length, 1);
  assert.equal(pages[0]?.username, "alice");
  assert.equal(pages[0]?.slug, "hello-zine");

  const normalized = normalizeFourmPayload({
    origin,
    homeData: {
      cards: [
        {
          username: "alice",
          headline: "Builder",
          rendered_content:
            "<p>Making <b>3D worlds</b></p><script>bad()</script>",
          accent_color: "#e09f3e",
          border_style: "solid",
        },
      ],
      recent_forum_posts: [
        {
          id: 9,
          thread_id: 3,
          thread_title: "Pool Hall notes",
          author_username: "bob",
          rendered_content: "<p>Shot physics feel crisp</p>",
        },
      ],
    },
    forumData: {
      threads: [
        {
          id: 3,
          title: "Pool Hall notes",
          author_username: "bob",
          author_display_name: "Bob",
          reply_count: 4,
          is_pinned: true,
        },
      ],
    },
    feedXml: `<rss><channel><item><title>Zine</title><link>${origin}/u/alice/page/zine</link></item></channel></rss>`,
  });
  assert.equal(normalized.cards[0]?.excerpt, "Making 3D worlds");
  assert.equal(normalized.threads[0]?.isPinned, true);
  assert.equal(normalized.pages[0]?.slug, "zine");

  // Unconfigured returns HTTP 200 status payload
  const unconfigured = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm"),
    {},
  );
  assert.equal(unconfigured.status, 200);
  assert.equal(unconfigured.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(unconfigured.headers.get("Cache-Control") ?? "", /no-store/);
  assert.deepEqual((await unconfigured.json()).status, "unconfigured");

  // Offline upstream falls back cleanly to HTTP 200 offline
  const offline = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm"),
    { HARRHY_WORLD_4ORM_ORIGIN: "http://127.0.0.1:41991" },
    {
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    },
  );
  assert.equal(offline.status, 200);
  assert.equal((await offline.json()).status, "offline");
});

test("ref normalizer and proxy enforce auth forwarding, media rewriting, and safe fallbacks", async () => {
  const snap = normalizeRefSnapshot({
    boardId: "default",
    snapshot: {
      boardId: "default",
      sequence: 7,
      items: [
        {
          id: "i1",
          assetId: "asset-1",
          filename: "chair.png",
          x: 10,
          y: 20,
          width: 200,
          height: 150,
          rotation: 0,
          z: 1,
          link: {
            url: "https://example.com/chair",
            title: "Chair",
            siteName: "Example",
          },
        },
        {
          id: "i2",
          assetId: "../bad",
          filename: "evil.png",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          rotation: 0,
          z: 2,
        },
      ],
    },
  });
  assert.equal(snap?.items.length, 1);
  assert.equal(snap?.items[0]?.mediaUrl, "/surfaces/ref/media/default/asset-1");

  // Auth forwarding and 401/403 handling
  let seenAuth: string | null = null;
  const unauthRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/ref"),
    {
      HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992",
      HARRHY_WORLD_REF_TOKEN: "secret-token",
    },
    {
      fetchImpl: async (_input, init) => {
        seenAuth = new Headers(init?.headers).get("Authorization");
        return new Response(null, { status: 401 });
      },
    },
  );
  assert.equal(seenAuth, "Bearer secret-token");
  assert.equal(unauthRes.status, 200);
  const unauthBody = (await unauthRes.json()) as { status: string };
  assert.equal(unauthBody.status, "unauthorized");
  assert.equal(JSON.stringify(unauthBody).includes("secret-token"), false);

  // Media proxy allowlist & nosniff
  const mediaRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/ref/media/default/asset-1"),
    { HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992" },
    {
      fetchImpl: async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "Content-Type": "image/png", "Content-Length": "3" },
        }),
    },
  );
  assert.equal(mediaRes.status, 200);
  assert.equal(mediaRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(mediaRes.headers.get("Content-Type"), "image/png");

  const badBoardRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/ref/media/other/asset-1"),
    {
      HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992",
      HARRHY_WORLD_REF_BOARD_ID: "default",
    },
  );
  assert.equal(badBoardRes.status, 404);
});

test("slides HTML/position parser and proxy support Range/206 and offline fallback", async () => {
  const html = `<!doctype html><html><body data-position="1" data-revision="4">
    <section class="slide cover" data-slide-id="s0"><div class="copy"><h1>Opening</h1></div></section>
    <section class="slide image" data-slide-id="s1"><div class="copy"><h2>Diagram</h2><img src="/media/pic.webp" style="left:15%;top:20%;width:60%"><p>Caption here</p></div></section>
    <section class="slide video" data-slide-id="s2"><div class="copy"><h2>Demo</h2><video src="/media/demo.mp4"></video></div></section>
  </body></html>`;
  const parsed = parseSlidesDeckHtml(html);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0]?.kind, "poster");
  assert.equal(parsed[1]?.mediaUrl, "/surfaces/slides/media/pic.webp");
  assert.equal(parsed[1]?.x, 15);
  assert.equal(parsed[1]?.width, 60);
  assert.equal(parsed[2]?.kind, "video");
  assert.equal(parsed[2]?.mediaUrl, "/surfaces/slides/media/demo.mp4");

  const payload = normalizeSlidesPayload({
    position: {
      scope: "talk",
      cursor: 1,
      position: 1,
      slideId: "s1",
      alternate: false,
      revision: 4,
    },
    deckBody: html,
  });
  assert.equal(payload?.position?.position, 1);
  assert.equal(payload?.slides.length, 3);

  // Range proxy
  const rangeRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/slides/media/demo.mp4", {
      headers: { Range: "bytes=0-3" },
    }),
    { HARRHY_WORLD_SLIDES_ORIGIN: "http://127.0.0.1:41993" },
    {
      fetchImpl: async (_url, init) => {
        assert.equal(new Headers(init?.headers).get("Range"), "bytes=0-3");
        return new Response(new Uint8Array([0, 1, 2, 3]), {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Range": "bytes 0-3/100",
            "Content-Length": "4",
            "Accept-Ranges": "bytes",
          },
        });
      },
    },
  );
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("Content-Range"), "bytes 0-3/100");
  assert.equal(rangeRes.headers.get("X-Content-Type-Options"), "nosniff");

  const offlinePos = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/slides/position"),
    { HARRHY_WORLD_SLIDES_ORIGIN: "http://127.0.0.1:41993" },
    {
      fetchImpl: async () => new Response(null, { status: 503 }),
    },
  );
  assert.equal(offlinePos.status, 200);
  assert.equal((await offlinePos.json()).status, "offline");
});

test("authored surface coordinates fit cleanly inside hall and street without blocking obstacles", () => {
  for (const s of HALL_SURFACES) {
    assert.ok(Math.abs(s.pos.x) <= 5.875, `${s.id} x inside hall`);
    assert.ok(Math.abs(s.pos.z) <= 7.275, `${s.id} z inside hall`);
    assert.ok(s.pos.y > 1.06, `${s.id} above wainscot`);
    assert.ok(
      Math.hypot(s.pos.x, s.pos.z - 6.94) > 2.5,
      `${s.id} clear of street door`,
    );
    assert.ok(
      Math.hypot(s.pos.x - 2.1, s.pos.z + 1.33) > 2.0,
      `${s.id} clear of east pool table`,
    );
    assert.ok(
      Math.hypot(s.pos.x + 2.1, s.pos.z + 1.33) > 2.0,
      `${s.id} clear of west pool table`,
    );
  }
  const nearRef = nearestSurfaceInRange(
    "hall",
    { x: 4.5, y: 0, z: -1.35 },
    3.2,
  );
  assert.equal(nearRef?.id, "ref-wall");
  assert.equal(
    isStreetPositionClear(STREET_KIOSK.pos.x, STREET_KIOSK.pos.z),
    true,
  );
  assert.equal(
    isStreetPositionClear(STREET_KIOSK.stand.x, STREET_KIOSK.stand.z),
    true,
  );
});

test("surfaces handle malformed percent-encoding gracefully without throwing URIError", async () => {
  clearSurfacesCache();

  // 4orm RSS with malformed percent-encoding skips bad item and returns 200
  const rssPages = parseFourmRssPages(
    `<?xml version="1.0"?><rss><channel>
      <item><title>Bad</title><link>https://4orm.example/u/%E0%A4%A/page/zine</link></item>
      <item><title>Good</title><link>https://4orm.example/u/alice/page/zine</link></item>
    </channel></rss>`,
    "https://4orm.example",
  );
  assert.equal(rssPages.length, 1);
  assert.equal(rssPages[0]?.username, "alice");

  const fourmRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm"),
    { HARRHY_WORLD_4ORM_ORIGIN: "https://4orm.example" },
    {
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith("/feed.xml")) {
          return new Response(
            `<rss><channel>
              <item><title>Bad</title><link>https://4orm.example/u/%E0%A4%A/page/zine</link></item>
              <item><title>Good</title><link>https://4orm.example/u/alice/page/zine</link></item>
            </channel></rss>`,
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ cards: [], threads: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  );
  assert.equal(fourmRes.status, 200);
  const fourmJson = (await fourmRes.json()) as {
    ok: boolean;
    pages: Array<{ slug: string }>;
  };
  assert.equal(fourmJson.ok, true);
  assert.equal(fourmJson.pages.length, 1);

  // ref/media and slides/media with malformed percent-encoding return 404 cleanly
  const badRefMedia = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/ref/media/default/%E0%A4%A"),
    { HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992" },
  );
  assert.equal(badRefMedia.status, 404);

  const badSlidesMedia = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/slides/media/%E0%A4%A"),
    { HARRHY_WORLD_SLIDES_ORIGIN: "http://127.0.0.1:41993" },
  );
  assert.equal(badSlidesMedia.status, 404);

  // Slides HTML with malformed media src does not throw
  const parsedSlides = parseSlidesDeckHtml(
    `<section class="slide image" data-slide-id="s0"><img src="/media/%E0%A4%A"></section>`,
  );
  assert.equal(parsedSlides.length, 1);
  assert.equal(parsedSlides[0]?.mediaUrl, null);
});

test("4orm rejects truncated/malformed feed.xml, supports explicit cache bypass, and bounds oversized upstream responses", async () => {
  clearSurfacesCache();

  // 1. Malformed /feed.xml when / and /forum fail must return status: "offline" and not poison cache
  let mode: "malformed" | "ok" | "offline" = "malformed";
  let upstreamCalls = 0;
  const malformedRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm"),
    { HARRHY_WORLD_4ORM_ORIGIN: "https://4orm.example" },
    {
      fetchImpl: async (input) => {
        upstreamCalls += 1;
        const u = String(input);
        if (mode === "offline") return new Response(null, { status: 503 });
        if (mode === "malformed") {
          if (u.endsWith("/feed.xml")) {
            return new Response("<rss><broken", {
              status: 200,
              headers: { "Content-Type": "application/rss+xml" },
            });
          }
          return new Response("{ invalid json", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (u.endsWith("/feed.xml")) {
          return new Response(
            `<rss><channel><item><title>Zine</title><link>https://4orm.example/u/alice/page/zine</link></item></channel></rss>`,
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ cards: [], threads: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  );
  assert.equal(malformedRes.status, 200);
  assert.equal((await malformedRes.json()).status, "offline");

  // 2. Immediately following healthy request succeeds without hitting any poisoned cache,
  // and subsequent cached request stays warm until bypassed with Cache-Control: no-cache or ?refresh=1
  mode = "ok";
  const fakeNow = 10_000;
  const callsBeforeWarm = upstreamCalls;
  const warmRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm"),
    { HARRHY_WORLD_4ORM_ORIGIN: "https://4orm.example" },
    {
      now: () => fakeNow,
      fetchImpl: async (input) => {
        upstreamCalls += 1;
        const u = String(input);
        if (u.endsWith("/feed.xml")) {
          return new Response(
            `<rss><channel><item><title>Zine</title><link>https://4orm.example/u/alice/page/zine</link></item></channel></rss>`,
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ cards: [], threads: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  );
  assert.equal((await warmRes.json()).status, "ok");
  assert.equal(upstreamCalls - callsBeforeWarm, 3);

  const callsBeforeHit = upstreamCalls;
  const hitRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm"),
    { HARRHY_WORLD_4ORM_ORIGIN: "https://4orm.example" },
    {
      now: () => fakeNow + 1000,
      fetchImpl: async () => {
        upstreamCalls += 1;
        return new Response(null, { status: 503 });
      },
    },
  );
  assert.equal((await hitRes.json()).status, "ok");
  assert.equal(upstreamCalls, callsBeforeHit);

  // Explicit Cache-Control: no-cache bypasses cache and sees offline upstream
  const bypassRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm", {
      headers: { "Cache-Control": "no-cache" },
    }),
    { HARRHY_WORLD_4ORM_ORIGIN: "https://4orm.example" },
    {
      now: () => fakeNow + 1000,
      fetchImpl: async () => {
        upstreamCalls += 1;
        return new Response(null, { status: 503 });
      },
    },
  );
  assert.equal((await bypassRes.json()).status, "offline");
  assert.ok(upstreamCalls > callsBeforeHit);

  // ?refresh=1 also bypasses cache
  mode = "ok";
  const refreshOk = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm?refresh=1"),
    { HARRHY_WORLD_4ORM_ORIGIN: "https://4orm.example" },
    {
      now: () => fakeNow + 2000,
      fetchImpl: async (input) => {
        upstreamCalls += 1;
        if (String(input).endsWith("/feed.xml")) {
          return new Response("<rss><channel></channel></rss>", {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ cards: [], threads: [] }), {
          status: 200,
        });
      },
    },
  );
  assert.equal((await refreshOk.json()).status, "ok");

  // 3. Oversized JSON snapshot (>1 MiB) on /surfaces/ref degrades cleanly to status: "offline"
  const oversizedPayload = JSON.stringify({
    boardId: "default",
    items: [{ id: "huge", text: "x".repeat(2 * 1024 * 1024) }],
  });
  const oversizedRef = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/ref"),
    { HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992" },
    {
      fetchImpl: async () =>
        new Response(oversizedPayload, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    },
  );
  assert.equal(oversizedRef.status, 200);
  const oversizedRefJson = (await oversizedRef.json()) as {
    ok: boolean;
    status: string;
  };
  assert.equal(oversizedRefJson.ok, false);
  assert.equal(oversizedRefJson.status, "offline");
});

function makeChunkedStream(
  totalBytes: number,
  chunkSize: number,
  onCancel?: () => void,
) {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(chunkSize, totalBytes - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size));
    },
    cancel() {
      onCancel?.();
    },
  });
}

test("media proxies enforce byte caps on chunked streams without Content-Length and cancel rejected upstream bodies", async () => {
  // 1. Chunked ref/media >20 MiB without Content-Length aborts before yielding >20 MiB
  let refCancelled = false;
  const refBigRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/ref/media/default/big"),
    { HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992" },
    {
      fetchImpl: async () =>
        new Response(
          makeChunkedStream(25 * 1024 * 1024, 1024 * 1024, () => {
            refCancelled = true;
          }),
          {
            status: 200,
            headers: { "Content-Type": "image/png" },
          },
        ),
    },
  );
  if (refBigRes.status === 200) {
    await assert.rejects(refBigRes.arrayBuffer());
  } else {
    assert.equal(refBigRes.status, 502);
  }
  assert.equal(refCancelled, true);

  // 2. Chunked slides/media >16 MiB without Content-Length aborts before yielding >16 MiB
  let slidesCancelled = false;
  const slidesBigRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/slides/media/big.mp4"),
    { HARRHY_WORLD_SLIDES_ORIGIN: "http://127.0.0.1:41993" },
    {
      fetchImpl: async () =>
        new Response(
          makeChunkedStream(20 * 1024 * 1024, 1024 * 1024, () => {
            slidesCancelled = true;
          }),
          {
            status: 200,
            headers: { "Content-Type": "video/mp4" },
          },
        ),
    },
  );
  if (slidesBigRes.status === 200) {
    await assert.rejects(slidesBigRes.arrayBuffer());
  } else {
    assert.equal(slidesBigRes.status, 502);
  }
  assert.equal(slidesCancelled, true);

  // 3. Rejected upstream responses (404, image/svg+xml, oversized Content-Length) cancel upstream.body
  const scenarios: ReadonlyArray<{
    status: number;
    headers: Record<string, string>;
    expectedStatus: number;
  }> = [
    {
      status: 404,
      headers: { "Content-Type": "text/plain" },
      expectedStatus: 404,
    },
    {
      status: 200,
      headers: { "Content-Type": "image/svg+xml" },
      expectedStatus: 502,
    },
    {
      status: 200,
      headers: { "Content-Type": "image/png", "Content-Length": "99999999" },
      expectedStatus: 502,
    },
  ];
  for (const scenario of scenarios) {
    let cancelled = false;
    const res = await handleSurfacesRequest(
      new Request("http://127.0.0.1:3189/surfaces/ref/media/default/a1"),
      { HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992" },
      {
        fetchImpl: async () =>
          new Response(
            makeChunkedStream(64, 64, () => {
              cancelled = true;
            }),
            { status: scenario.status, headers: scenario.headers },
          ),
      },
    );
    assert.equal(res.status, scenario.expectedStatus);
    assert.equal(cancelled, true);
  }

  let slidesSvgCancelled = false;
  const slidesSvgRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/slides/media/bad.svg"),
    { HARRHY_WORLD_SLIDES_ORIGIN: "http://127.0.0.1:41993" },
    {
      fetchImpl: async () =>
        new Response(
          makeChunkedStream(64, 64, () => {
            slidesSvgCancelled = true;
          }),
          { status: 200, headers: { "Content-Type": "image/svg+xml" } },
        ),
    },
  );
  assert.equal(slidesSvgRes.status, 502);
  assert.equal(slidesSvgCancelled, true);
});

test("normalizers clamp extreme numeric coordinates and reject 5/7-digit hex colors", () => {
  const fourm = normalizeFourmPayload({
    origin: "https://4orm.example",
    homeData: {
      cards: [
        { username: "a", accent_color: "#12345" },
        { username: "b", accent_color: "#1234567" },
        { username: "c", accent_color: "#abc" },
        { username: "d", accent_color: "#aabbccdd" },
      ],
    },
    forumData: {},
    feedXml: null,
  });
  assert.equal(fourm.cards[0]?.accentColor, "#d99b43");
  assert.equal(fourm.cards[1]?.accentColor, "#d99b43");
  assert.equal(fourm.cards[2]?.accentColor, "#abc");
  assert.equal(fourm.cards[3]?.accentColor, "#aabbccdd");

  const ref = normalizeRefSnapshot({
    boardId: "default",
    snapshot: {
      sequence: 1e308,
      items: [
        {
          id: "x".repeat(300),
          assetId: "a1",
          x: 1e308,
          y: -1e308,
          width: 1e308,
          height: 1e308,
          rotation: 1e308,
          z: 1e308,
        },
      ],
    },
  })!;
  assert.ok(ref.items[0]!.id.length <= 128);
  assert.ok(ref.items[0]!.x <= 100_000);
  assert.ok(ref.items[0]!.y >= -100_000);
  assert.ok(ref.items[0]!.width <= 100_000);
  assert.ok(ref.items[0]!.rotation <= 3600);

  const slides = normalizeSlidesPayload({
    position: {
      scope: "s".repeat(300),
      cursor: 1e308,
      position: 1e308,
      slideId: "id".repeat(100),
      revision: 1e308,
    },
    deckBody: {
      slides: [
        {
          id: "sl".repeat(100),
          title: "Slide",
          x: 1e308,
          y: -1e308,
          width: 1e308,
        },
      ],
    },
  })!;
  assert.ok((slides.position?.scope.length ?? 0) <= 128);
  assert.ok((slides.position?.position ?? 0) <= 10_000);
  assert.ok((slides.position?.slideId?.length ?? 0) <= 128);
  assert.ok(slides.slides[0]!.id.length <= 128);
  assert.ok(slides.slides[0]!.x <= 1000);
  assert.ok(slides.slides[0]!.y >= -1000);
  assert.ok(slides.slides[0]!.width <= 1000);
});

test("fetchJsonSafe and fetchTextSafe cancel non-2xx upstream response bodies", async () => {
  clearSurfacesCache();

  const fourmCancelled: string[] = [];
  const fourmRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/4orm"),
    { HARRHY_WORLD_4ORM_ORIGIN: "https://4orm.example" },
    {
      fetchImpl: async (input) => {
        const url = String(input);
        return new Response(
          makeChunkedStream(64, 64, () => {
            fourmCancelled.push(url);
          }),
          { status: 503, headers: { "Content-Type": "text/plain" } },
        );
      },
    },
  );
  assert.equal(fourmRes.status, 200);
  assert.equal((await fourmRes.json()).status, "offline");
  assert.equal(fourmCancelled.length, 3);

  let refCancelled = false;
  const refRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/ref"),
    { HARRHY_WORLD_REF_ORIGIN: "http://127.0.0.1:41992" },
    {
      fetchImpl: async () =>
        new Response(
          makeChunkedStream(64, 64, () => {
            refCancelled = true;
          }),
          { status: 503, headers: { "Content-Type": "text/plain" } },
        ),
    },
  );
  assert.equal(refRes.status, 200);
  assert.equal((await refRes.json()).status, "offline");
  assert.equal(refCancelled, true);

  let slidesPosCancelled = false;
  const slidesPosRes = await handleSurfacesRequest(
    new Request("http://127.0.0.1:3189/surfaces/slides/position"),
    { HARRHY_WORLD_SLIDES_ORIGIN: "http://127.0.0.1:41993" },
    {
      fetchImpl: async () =>
        new Response(
          makeChunkedStream(64, 64, () => {
            slidesPosCancelled = true;
          }),
          { status: 503, headers: { "Content-Type": "text/plain" } },
        ),
    },
  );
  assert.equal(slidesPosRes.status, 200);
  assert.equal((await slidesPosRes.json()).status, "offline");
  assert.equal(slidesPosCancelled, true);
});
