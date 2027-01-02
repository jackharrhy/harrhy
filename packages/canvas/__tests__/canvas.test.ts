import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import {
  BoardCanvas,
  displaySiteName,
  isPlayableVideoLink,
} from "../src/canvas.tsx";
import {
  buildBoardUrlSearch,
  computeAutoSizedNodeBounds,
  findOpenPlacement,
  parseBoardUrlState,
} from "../src/interactive.ts";
import {
  MAX_CANVAS_EDGES,
  MAX_CANVAS_NODES,
  MAX_CANVAS_NODE_TEXT_LENGTH,
  canonicalPreviewUrlKey,
  cleanLinkUrl,
  fitMediaDimensions,
  lookupLinkPreview,
  parseJsonCanvas,
  sanitizeCanvasAssetUrl,
  sanitizePreviewImageUrl,
  sanitizePreviewVideoUrl,
  type BoardLinkPreview,
} from "../src/json-canvas.ts";
import { BoardOverlays } from "../src/overlays/BoardOverlays.tsx";
import { embedForUrl } from "../src/overlays/embed.ts";

describe("URL normalization & canonical preview matching", () => {
  it("normalizes Instagram Reel URLs across tracking params, trailing slashes, and /reels/ paths", () => {
    const base = "https://instagram.com/reel/DC9xYz123";
    assert.equal(
      canonicalPreviewUrlKey(
        "https://www.instagram.com/reel/DC9xYz123/?igsh=MzRlODBiNWFlZA==&avpt=eyJ0eXAiOiJKV1Qi",
      ),
      base,
    );
    assert.equal(
      canonicalPreviewUrlKey("https://m.instagram.com/reels/DC9xYz123/"),
      base,
    );
    assert.equal(
      canonicalPreviewUrlKey("https://instagram.com/reel/DC9xYz123#section"),
      base,
    );
  });

  it("strips tracking params on X/Twitter and YouTube while preserving meaningful query params", () => {
    assert.equal(
      canonicalPreviewUrlKey(
        "https://twitter.com/jack/status/187000123?s=46&t=AbCdEf",
      ),
      "https://x.com/jack/status/187000123",
    );
    assert.equal(
      canonicalPreviewUrlKey(
        "https://m.youtube.com/watch?si=track123&v=dQw4w9WgXcQ&t=42s&utm_source=share",
      ),
      "https://youtube.com/watch?t=42s&v=dQw4w9WgXcQ",
    );
    assert.equal(
      cleanLinkUrl(
        "https://www.instagram.com/reel/DC9xYz123/?igsh=abc123&avpt=xyz#top",
      ),
      "https://www.instagram.com/reel/DC9xYz123/",
    );
  });

  it("matches previews across tracking-param & trailing-slash differences and strips dead legacy /previews/ paths", () => {
    const previews: Record<string, BoardLinkPreview> = {
      "https://www.instagram.com/reel/AbC123/": {
        url: "https://www.instagram.com/reel/AbC123/",
        title: "Lighting study",
        description: "Warm tungsten bounce",
        imageUrl: "/asset/site/jack/ref/b1/previews/hash.jpg",
        videoUrl: null,
        siteName: "Instagram",
      },
      "https://example.com/legacy": {
        url: "https://example.com/legacy",
        title: "Legacy Imported Card",
        description: "",
        imageUrl: "/previews/board-old/dead-hash",
        videoUrl: null,
        siteName: "Example",
      },
    };

    const matched = lookupLinkPreview(
      previews,
      "https://instagram.com/reel/AbC123?avpt=1&igsh=foo",
    );
    assert.ok(matched);
    assert.equal(matched.title, "Lighting study");
    assert.equal(matched.imageUrl, "/asset/site/jack/ref/b1/previews/hash.jpg");

    const legacy = lookupLinkPreview(
      previews,
      "https://example.com/legacy/?utm_medium=social",
    );
    assert.ok(legacy);
    assert.equal(legacy.title, "Legacy Imported Card");
    assert.equal(legacy.imageUrl, null);
    assert.equal(sanitizePreviewImageUrl("/previews/b1/abc"), null);
  });
});

describe("fitMediaDimensions aspect-ratio sizing", () => {
  it("gives 9:16 portrait Reels a true vertical frame instead of squishing into 300x180", () => {
    const portrait = fitMediaDimensions(1080, 1920);
    assert.ok(
      portrait.height > portrait.width,
      "portrait height > portrait width",
    );
    assert.equal(portrait.width, 208);
    assert.equal(portrait.height, 370);
    assert.ok(Math.abs(portrait.width / portrait.height - 9 / 16) < 0.01);
  });

  it("sizes 16:9 landscape, 1:1 square, and 4:5 portrait media with balanced visual area", () => {
    const landscape = fitMediaDimensions(1280, 720);
    assert.deepEqual(landscape, { width: 320, height: 180 });

    const square = fitMediaDimensions(1080, 1080);
    assert.equal(square.width, square.height);
    assert.equal(square.width, 277);

    const fourFive = fitMediaDimensions(1080, 1350);
    assert.equal(fourFive.width, 248);
    assert.equal(fourFive.height, 310);

    assert.deepEqual(fitMediaDimensions(0, -10), { width: 300, height: 180 });
  });

  it("auto-sizes newly added or uncustomized default link boxes while preserving center and user-resized nodes", () => {
    // Freshly added 300x180 link node centered at (250, 190) loading a 9:16 portrait Reel (1080x1920)
    const freshReel = computeAutoSizedNodeBounds(
      {
        id: "n-reel",
        type: "link",
        x: 100,
        y: 100,
        width: 300,
        height: 180,
        url: "https://instagram.com/reel/abc",
      },
      1080,
      1920,
      true,
    );
    assert.deepEqual(freshReel, {
      x: 146,
      y: 5,
      width: 208,
      height: 370,
    });
    // Center remained anchored at (250, 190)
    assert.equal(freshReel.x + freshReel.width / 2, 250);
    assert.equal(freshReel.y + freshReel.height / 2, 190);

    // Existing uncustomized 300x180 node with a 9:16 Reel heals automatically on load even when flagged=false
    const legacySquished = computeAutoSizedNodeBounds(
      {
        id: "n-legacy-reel",
        type: "link",
        x: 100,
        y: 100,
        width: 300,
        height: 180,
        url: "https://instagram.com/reel/old",
      },
      1080,
      1920,
      false,
    );
    assert.deepEqual(legacySquished, {
      x: 146,
      y: 5,
      width: 208,
      height: 370,
    });

    // User-resized custom box (e.g. 480x480) is NEVER overwritten on mount when flagged=false
    const customResized = computeAutoSizedNodeBounds(
      {
        id: "n-custom",
        type: "link",
        x: 50,
        y: 50,
        width: 480,
        height: 480,
        url: "https://instagram.com/reel/custom",
      },
      1080,
      1920,
      false,
    );
    assert.equal(customResized, null);
  });
});

describe("video link detection & BoardCanvas SSR rendering", () => {
  it("identifies playable video/reel links accurately", () => {
    assert.equal(
      isPlayableVideoLink("https://www.instagram.com/reel/AbC123/?igsh=1"),
      true,
    );
    assert.equal(
      isPlayableVideoLink("https://www.instagram.com/p/StaticPhoto123/"),
      false,
    );
    assert.equal(isPlayableVideoLink("https://youtu.be/dQw4w9WgXcQ"), true);
    assert.equal(
      isPlayableVideoLink("https://www.youtube.com/shorts/dQw4w9WgXcQ"),
      true,
    );
    assert.equal(
      isPlayableVideoLink("https://www.tiktok.com/@creator/video/73123456789"),
      true,
    );
    assert.equal(
      isPlayableVideoLink("https://jsoncanvas.org/spec/1.0/"),
      false,
    );
    assert.equal(displaySiteName("https://x.com/jack/status/1"), "Twitter");
  });

  it("renders play badge on video thumbnails, matches tracking-param URLs, and omits dead /previews/ imgs", async () => {
    const doc = parseJsonCanvas({
      nodes: [
        {
          id: "n-reel",
          type: "link",
          x: 0,
          y: 0,
          width: 208,
          height: 370,
          url: "https://www.instagram.com/reel/DC123/?avpt=foo&igsh=bar",
        },
        {
          id: "n-article",
          type: "link",
          x: 300,
          y: 0,
          width: 320,
          height: 168,
          url: "https://jsoncanvas.org/spec/1.0/",
        },
        {
          id: "n-legacy",
          type: "link",
          x: 680,
          y: 0,
          width: 300,
          height: 180,
          url: "https://youtu.be/dQw4w9WgXcQ?si=tracking",
        },
      ],
      edges: [],
    });

    const html = await renderToString(
      createElement(BoardCanvas, {
        boardId: "b-test",
        canvas: doc,
        linkPreviews: {
          "https://instagram.com/reel/DC123": {
            url: "https://instagram.com/reel/DC123",
            title: "Reel Study",
            description: "",
            imageUrl: "/asset/site/jack/ref/b-test/previews/reel.jpg",
            videoUrl: null,
            siteName: "Instagram",
          },
          "https://jsoncanvas.org/spec/1.0": {
            url: "https://jsoncanvas.org/spec/1.0",
            title: "JSON Canvas Spec",
            description: "",
            imageUrl: "/asset/site/jack/ref/b-test/previews/spec.png",
            videoUrl: null,
            siteName: "JSON Canvas",
          },
          "https://youtu.be/dQw4w9WgXcQ": {
            url: "https://youtu.be/dQw4w9WgXcQ",
            title: "Legacy Dead Thumb Video",
            description: "",
            imageUrl: "/previews/b-old/missing",
            videoUrl: null,
            siteName: "YouTube",
          },
        },
      }),
    );

    // Reel matches canonical preview and renders play badge over cached thumbnail
    assert.match(
      html,
      /src="\/asset\/site\/jack\/ref\/b-test\/previews\/reel\.jpg"/,
    );
    assert.match(html, /class="hb-play-badge"/);
    // Static article renders thumbnail without extra play badge (only 1 play-badge total)
    assert.equal((html.match(/class="hb-play-badge"/g) ?? []).length, 1);
    // Dead /previews/ image URL is stripped and falls back cleanly to card with video tag
    assert.doesNotMatch(html, /\/previews\/b-old\/missing/);
    assert.match(html, /Legacy Dead Thumb Video/);
    assert.match(html, /hb-link-video-tag/);
    // Interactive overlays are server-rendered
    assert.match(html, /data-board-connect-banner/);
    assert.match(html, /data-board-dropzone/);
  });

  it("renders Remix 3 BoardOverlays for Link Inspector (Refresh preview, YouTube/Instagram embeds) and Connection Inspector", async () => {
    assert.deepEqual(embedForUrl("https://youtu.be/dQw4w9WgXcQ/?si=abc"), {
      url: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      title: "YouTube video",
      aspect: "wide",
    });
    assert.deepEqual(
      embedForUrl("https://www.instagram.com/reels/DC999/?igsh=1"),
      {
        url: "https://www.instagram.com/reel/DC999/embed/",
        title: "Instagram Reel",
        aspect: "tall",
      },
    );

    const linkInspectorHtml = await renderToString(
      createElement(BoardOverlays, {
        connectMode: true,
        connectHasSource: true,
        onCancelConnect: () => {},
        inspectorOpen: true,
        selectedNode: {
          id: "n-yt",
          type: "link",
          x: 0,
          y: 0,
          width: 320,
          height: 180,
          url: "https://youtu.be/dQw4w9WgXcQ",
        },
        selectedPreview: {
          url: "https://youtu.be/dQw4w9WgXcQ",
          title: "Video Reference",
          description: "Lighting cue",
          imageUrl: "/asset/site/jack/ref/b1/previews/yt.jpg",
          videoUrl: null,
          siteName: "YouTube",
        },
        selectedLoading: false,
        selectedEdge: null,
        focusToken: 0,
        autoExpandEmbed: true,
        canRefreshPreview: true,
        onCloseInspector: () => {},
        onUpdateNode: () => {},
        onChangeLinkUrl: () => {},
        onRefreshPreview: async () => {},
        onDeleteNode: () => {},
        onUpdateEdge: () => {},
        onDeleteEdge: () => {},
      }),
    );

    assert.match(linkInspectorHtml, /Click target item to connect/);
    assert.match(linkInspectorHtml, /Refresh preview/);
    assert.match(linkInspectorHtml, /strict-origin-when-cross-origin/);
    assert.match(linkInspectorHtml, /data-aspect="wide"/);

    const edgeInspectorHtml = await renderToString(
      createElement(BoardOverlays, {
        connectMode: false,
        connectHasSource: false,
        onCancelConnect: () => {},
        inspectorOpen: true,
        selectedNode: null,
        selectedPreview: undefined,
        selectedLoading: false,
        selectedEdge: {
          id: "e-1",
          fromNode: "n1",
          toNode: "n2",
          label: "inspired by",
          toEnd: "arrow",
        },
        focusToken: 0,
        autoExpandEmbed: false,
        canRefreshPreview: false,
        onCloseInspector: () => {},
        onUpdateNode: () => {},
        onChangeLinkUrl: () => {},
        onDeleteNode: () => {},
        onUpdateEdge: () => {},
        onDeleteEdge: () => {},
      }),
    );

    assert.match(edgeInspectorHtml, /Connection/);
    assert.match(edgeInspectorHtml, /inspired by/);
    assert.match(edgeInspectorHtml, /Remove connection/);
  });
});

describe("Canvas URL scheme hardening & size/count caps", () => {
  it("rejects dangerous schemes and protocol-relative paths on link nodes, file nodes, and preview media", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(document.domain)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "//evil.example/payload.png",
      "/\\evil.example/payload.png",
      "/\t/evil.example/payload.png",
      "relative/without-leading-slash.png",
    ]) {
      assert.equal(sanitizeCanvasAssetUrl(bad), null, `asset rejected: ${bad}`);
      assert.equal(
        sanitizePreviewImageUrl(bad),
        null,
        `imageUrl rejected: ${bad}`,
      );
      assert.equal(
        sanitizePreviewVideoUrl(bad),
        null,
        `videoUrl rejected: ${bad}`,
      );
    }

    assert.equal(
      sanitizeCanvasAssetUrl("/asset/site/jack/ref/b1/photo.jpg"),
      "/asset/site/jack/ref/b1/photo.jpg",
    );
    assert.equal(
      sanitizePreviewVideoUrl("https://video.twimg.com/ext_tw_video/1/vid.mp4"),
      "https://video.twimg.com/ext_tw_video/1/vid.mp4",
    );

    const parsed = parseJsonCanvas({
      nodes: [
        {
          id: "bad-link-js",
          type: "link",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          url: "javascript:alert(1)",
        },
        {
          id: "bad-link-data",
          type: "link",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          url: "data:text/html,<script>alert(1)</script>",
        },
        {
          id: "bad-file-js",
          type: "file",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          file: "javascript:alert(1)",
        },
        {
          id: "bad-file-proto-rel",
          type: "file",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          file: "//evil.example/xss.svg",
        },
        {
          id: "bad-file-backslash",
          type: "file",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          file: "/\\evil.example/xss.svg",
        },
        {
          id: "ok-link",
          type: "link",
          x: 10,
          y: 20,
          width: 300,
          height: 180,
          url: "https://example.com/safe",
        },
        {
          id: "ok-file",
          type: "file",
          x: 50,
          y: 60,
          width: 300,
          height: 200,
          file: "/asset/site/jack/ref/b1/safe.png",
        },
      ],
      edges: [
        { id: "bad-edge", fromNode: "bad-link-js", toNode: "ok-link" },
        { id: "ok-edge", fromNode: "ok-link", toNode: "ok-file" },
      ],
    });

    assert.deepEqual(
      parsed.nodes.map((n) => n.id),
      ["ok-link", "ok-file"],
    );
    assert.deepEqual(
      parsed.edges.map((e) => e.id),
      ["ok-edge"],
    );

    const matched = lookupLinkPreview(
      {
        "https://example.com/safe": {
          url: "https://example.com/safe",
          title: "Safe Title",
          description: "",
          imageUrl: "javascript:alert(1)",
          videoUrl: "//evil.example/video.mp4",
          siteName: "Example",
        },
      },
      "https://example.com/safe",
    );
    assert.ok(matched);
    assert.equal(matched.imageUrl, null);
    assert.equal(matched.videoUrl, null);
  });

  it("omits unsafe href/src in LinkNodeInspector when handed an unvalidated node or preview", async () => {
    const html = await renderToString(
      createElement(BoardOverlays, {
        connectMode: false,
        connectHasSource: false,
        onCancelConnect: () => {},
        inspectorOpen: true,
        selectedNode: {
          id: "n-xss",
          type: "link",
          x: 0,
          y: 0,
          width: 300,
          height: 180,
          url: "javascript:alert(document.domain)",
        },
        selectedPreview: {
          url: "javascript:alert(document.domain)",
          title: "Malicious Link",
          description: "",
          imageUrl: "javascript:alert(1)",
          videoUrl: "data:text/html,<script>alert(1)</script>",
          siteName: "Evil",
        },
        selectedLoading: false,
        selectedEdge: null,
        focusToken: 0,
        autoExpandEmbed: true,
        canRefreshPreview: true,
        onCloseInspector: () => {},
        onUpdateNode: () => {},
        onChangeLinkUrl: () => {},
        onDeleteNode: () => {},
        onUpdateEdge: () => {},
        onDeleteEdge: () => {},
      }),
    );

    assert.doesNotMatch(html, /javascript:/i);
    assert.doesNotMatch(html, /data:text\/html/i);
    assert.doesNotMatch(html, /class="hb-inspector-open"/);
  });

  it("caps node count, edge count, and per-node text length in parseJsonCanvas", () => {
    const hugeText = "A".repeat(MAX_CANVAS_NODE_TEXT_LENGTH + 5_000);
    const rawNodes = Array.from({ length: MAX_CANVAS_NODES + 250 }, (_, i) => ({
      id: `n-${i}`,
      type: "text",
      x: i,
      y: i,
      width: 200,
      height: 120,
      text: i === 0 ? hugeText : `note ${i}`,
    }));
    const rawEdges = Array.from({ length: MAX_CANVAS_EDGES + 250 }, (_, i) => ({
      id: `e-${i}`,
      fromNode: `n-${i % MAX_CANVAS_NODES}`,
      toNode: `n-${(i + 1) % MAX_CANVAS_NODES}`,
    }));

    const parsed = parseJsonCanvas({ nodes: rawNodes, edges: rawEdges });
    assert.equal(parsed.nodes.length, MAX_CANVAS_NODES);
    assert.equal(parsed.edges.length, MAX_CANVAS_EDGES);
    assert.equal(parsed.nodes[0]?.type, "text");
    if (parsed.nodes[0]?.type === "text") {
      assert.equal(parsed.nodes[0].text.length, MAX_CANVAS_NODE_TEXT_LENGTH);
    }
  });

  it("findOpenPlacement spirals outward to avoid overlapping existing nodes while ignoring groups", () => {
    const existing = [
      { type: "group" as const, x: -500, y: -500, width: 1000, height: 1000 },
      { type: "link" as const, x: -150, y: -90, width: 300, height: 180 },
    ];
    const spot = findOpenPlacement(existing, 300, 180, { x: 0, y: 0 });
    // Center is occupied by the link node (group is ignored), so ring 1 places to the right: -150 + (300 + 28) = 178
    assert.deepEqual(spot, { x: 178, y: -90 });

    const second = findOpenPlacement(
      [
        ...existing,
        { type: "link" as const, ...spot, width: 300, height: 180 },
      ],
      300,
      180,
      { x: 0, y: 0 },
    );
    // Right is now occupied, so ring 1 places to the left: -150 - (300 + 28) = -478
    assert.deepEqual(second, { x: -478, y: -90 });
  });

  it("round-trips Google-Maps-style board viewport & selection URL query params", () => {
    const qs = buildBoardUrlSearch("?board=stuff", {
      x: 420.4,
      y: -180.6,
      scale: 0.654,
      nodeId: "n_abc",
      edgeId: null,
    });
    assert.equal(qs, "?board=stuff&x=420&y=-181&z=0.65&node=n_abc");

    const parsed = parseBoardUrlState(qs);
    assert.deepEqual(parsed, {
      view: { x: 420, y: -181, scale: 0.65 },
      nodeId: "n_abc",
      edgeId: null,
    });

    const cleared = buildBoardUrlSearch(qs, {
      x: 0,
      y: 0,
      scale: 1,
      nodeId: null,
      edgeId: null,
    });
    assert.equal(cleared, "?board=stuff&x=0&y=0&z=1");
  });
});
