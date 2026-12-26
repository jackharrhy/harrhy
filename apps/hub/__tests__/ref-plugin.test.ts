import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  MAX_CANVAS_EDGES,
  MAX_CANVAS_NODES,
  MAX_CANVAS_NODE_TEXT_LENGTH,
  canonicalPreviewUrlKey,
  parseJsonCanvas,
  resolveCanvasColorCss,
  serializeBoardToJsonCanvas,
} from "@harrhy/canvas/json-canvas";
import { OrbRuntime } from "@harrhy/orbit";
import type { SitePluginAdminContext } from "@harrhy/teacms/plugins";
import { parseAsUrl } from "../src/plugins/ref/view.tsx";
import {
  MAX_CANVAS_IMPORT_BYTES,
  buildBoardCanvas,
  handleRefPluginAction,
  refPlugin,
} from "../src/plugins/ref/index.tsx";
import {
  normalizeLinkUrl,
  previewLink,
} from "../src/plugins/ref/link-preview.ts";
import {
  RefOrb,
  type RefBoardRow,
  type RefEdgeRow,
  type RefLinkPreviewRow,
  type RefNodeRow,
} from "../src/plugins/ref/orb.ts";

const ACTOR = "did:plc:orbitdevjackharrhyxyz";

const mockUpload: SitePluginAdminContext["uploadSiteAsset"] = async (
  file,
  folder,
) => ({
  ok: true,
  status: 200,
  asset: {
    name: `${folder}/${file.name}`,
    url: `/asset/site/jack/${folder}/${file.name}`,
    mimeType: file.type,
    sizeBytes: file.size,
  },
});

function createTestPluginContext(
  runtime: OrbRuntime<typeof RefOrb.schema>,
  request: Request,
  uploadSiteAsset?: SitePluginAdminContext["uploadSiteAsset"],
): SitePluginAdminContext {
  const url = new URL(request.url);
  return {
    request,
    url,
    siteId: "jack",
    siteIds: ["jack"],
    session: {
      did: ACTOR,
      handle: "jack.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "",
      isLocal: true,
    },
    localDomain: "harrhy.xyz",
    sitePublicOrigin: "https://jack.harrhy.xyz",
    authOrigin: "https://auth.harrhy.xyz",
    orb: {
      async readViews() {
        const [boards, nodes, edges, linkPreviews] = await Promise.all([
          runtime.readView("boards"),
          runtime.readView("nodes"),
          runtime.readView("edges"),
          runtime.readView("linkPreviews"),
        ]);
        return { boards, nodes, edges, linkPreviews };
      },
      async callRpc(_session, method, input) {
        try {
          const result = await runtime.callMethod(
            ACTOR,
            method as Parameters<typeof runtime.callMethod>[1],
            input as never,
          );
          return { ok: true, status: 200, result };
        } catch (err) {
          return {
            ok: false,
            status: 400,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
      async callPublicRpc(method, input) {
        try {
          const result = await runtime.callMethod(ACTOR, method, input);
          return { ok: true, status: 200, result };
        } catch (err) {
          return {
            ok: false,
            status: 400,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
    },
    uploadSiteAsset,
  };
}

test("RefOrb persists JSON Canvas 1.0 nodes & edges cleanly and round-trips to spec", async () => {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, RefOrb, { pollIntervalMs: 0 });

  const created = (await runtime.callMethod(ACTOR, "createBoard", {
    title: "Moodboard",
  })) as { id: string; title: string };
  assert.ok(created.id);
  assert.equal(created.title, "Moodboard");

  const n1 = (await runtime.callMethod(ACTOR, "upsertNode", {
    boardId: created.id,
    node: {
      type: "text",
      x: 100,
      y: 120,
      width: 280,
      height: 160,
      color: "4",
      text: "# Hello JSON Canvas",
    },
  })) as { id: string };

  const n2 = (await runtime.callMethod(ACTOR, "upsertNode", {
    boardId: created.id,
    node: {
      type: "link",
      x: 460,
      y: 120,
      width: 300,
      height: 180,
      url: "https://jsoncanvas.org/",
    },
  })) as { id: string };

  const n3 = (await runtime.callMethod(ACTOR, "upsertNode", {
    boardId: created.id,
    node: {
      type: "file",
      x: 100,
      y: 340,
      width: 320,
      height: 240,
      file: "/asset/site/jack/ref/sample.png",
    },
  })) as { id: string };

  const n4 = (await runtime.callMethod(ACTOR, "upsertNode", {
    boardId: created.id,
    node: {
      type: "group",
      x: 60,
      y: 60,
      width: 740,
      height: 560,
      label: "Ideas",
      color: "#224466",
    },
  })) as { id: string };

  const edge = (await runtime.callMethod(ACTOR, "upsertEdge", {
    boardId: created.id,
    edge: {
      fromNode: n1.id,
      toNode: n2.id,
      fromSide: "right",
      toSide: "left",
      toEnd: "arrow",
      label: "spec",
    },
  })) as { id: string };

  await runtime.callMethod(ACTOR, "moveNodes", {
    boardId: created.id,
    updates: [{ id: n1.id, x: 140, y: 150, width: 300, height: 190 }],
  });

  const boards = (await runtime.readView("boards")) as RefBoardRow[];
  const nodes = (await runtime.readView("nodes")) as RefNodeRow[];
  const edges = (await runtime.readView("edges")) as RefEdgeRow[];
  assert.equal(boards.length, 1);
  assert.equal(nodes.length, 4);
  assert.equal(edges.length, 1);

  const exported = serializeBoardToJsonCanvas(nodes, edges);
  assert.equal(exported.nodes.length, 4);
  assert.equal(exported.edges.length, 1);

  const reparsed = parseJsonCanvas(JSON.parse(JSON.stringify(exported)));
  assert.deepEqual(reparsed, exported);
  assert.equal(resolveCanvasColorCss("4"), "#2f855a");
  assert.equal(resolveCanvasColorCss("#224466"), "#224466");

  const movedText = exported.nodes.find((n) => n.id === n1.id);
  assert.equal(movedText?.x, 140);
  assert.equal(movedText?.y, 150);
  assert.equal(movedText?.width, 300);
  assert.equal(movedText?.height, 190);

  const fileNode = exported.nodes.find((n) => n.id === n3.id);
  assert.equal(fileNode?.type, "file");

  const groupNode = exported.nodes.find((n) => n.id === n4.id);
  assert.equal(groupNode?.type, "group");
  if (groupNode?.type === "group") {
    assert.equal(groupNode.label, "Ideas");
  }

  // Deleting a node cascades to connected edges
  await runtime.callMethod(ACTOR, "deleteNode", {
    boardId: created.id,
    id: n1.id,
  });
  const edgesAfterDelete = (await runtime.readView("edges")) as RefEdgeRow[];
  assert.equal(edgesAfterDelete.length, 0);
  assert.ok(edge.id);
});

test("Ref link-preview unfurls OpenGraph HTML, strips tracking params, and blocks private SSRF hosts", async () => {
  assert.equal(normalizeLinkUrl("http://127.0.0.1/secret"), null);
  assert.equal(normalizeLinkUrl("https://[::ffff:7f00:1]/secret"), null);
  assert.equal(normalizeLinkUrl("http://100.64.0.1/tailscale"), null);
  assert.equal(normalizeLinkUrl("javascript:alert(1)"), null);
  assert.equal(
    normalizeLinkUrl("https://example.com/post#frag"),
    "https://example.com/post",
  );
  assert.equal(
    parseAsUrl("instagram.com/reel/DC999/?igsh=tracking123&avpt=xyz"),
    "https://instagram.com/reel/DC999/",
  );
  assert.equal(parseAsUrl("just a multi word note"), null);

  const requestedUrls: string[] = [];
  const preview = await previewLink(
    "https://www.instagram.com/reel/abc123/?avpt=1&igsh=2",
    (async (url: string | URL | Request) => {
      const target = String(url);
      requestedUrls.push(target);
      // Simulate Instagram login wall on direct URL, succeeding via ddinstagram candidate
      if (target.includes("instagram.com") && !target.includes("ddinstagram")) {
        return new Response(
          `<!doctype html><html><head><title>Login • Instagram</title></head></html>`,
          { headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      }
      return new Response(
        `<!doctype html><html><head>
          <meta property="og:title" content="Cool Reference &amp; Stuff" />
          <meta property="og:description" content="Nice lighting" />
          <meta property="og:image" content="https://cdn.example.com/thumb.jpg?sig=keep_me" />
          <meta property="og:site_name" content="Instagram" />
        </head></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }) as unknown as typeof fetch,
  );

  // Tracking query params were stripped before fetching external candidates
  assert.ok(
    requestedUrls.every((u) => !u.includes("avpt=") && !u.includes("igsh=")),
  );
  assert.ok(
    requestedUrls.some((u) => u.includes("ddinstagram.com/reel/abc123/")),
  );
  assert.ok(preview);
  assert.equal(preview.title, "Cool Reference & Stuff");
  assert.equal(preview.description, "Nice lighting");
  // Signed CDN query params on og:image are preserved untouched
  assert.equal(
    preview.imageUrl,
    "https://cdn.example.com/thumb.jpg?sig=keep_me",
  );
  assert.equal(preview.siteName, "Instagram");
});

test("buildBoardCanvas matches existing SQLite nodes with tracking params and sanitizes legacy /previews/ URLs", () => {
  const snapshot = {
    boards: [
      { id: "b1", title: "Refs", created_at: 1, updated_at: 2 },
    ] satisfies RefBoardRow[],
    nodes: [
      {
        id: "n-ig",
        board_id: "b1",
        type: "link" as const,
        x: 0,
        y: 0,
        width: 208,
        height: 370,
        z_index: 0,
        color: null,
        text: null,
        file: null,
        subpath: null,
        url: "https://www.instagram.com/reel/ReelXYZ/?avpt=abc&igsh=def",
        label: null,
        background: null,
        background_style: null,
        updated_at: 10,
      },
      {
        id: "n-old",
        board_id: "b1",
        type: "link" as const,
        x: 300,
        y: 0,
        width: 300,
        height: 180,
        z_index: 1,
        color: null,
        text: null,
        file: null,
        subpath: null,
        url: "https://example.com/legacy-post/",
        label: null,
        background: null,
        background_style: null,
        updated_at: 10,
      },
    ] satisfies RefNodeRow[],
    edges: [] satisfies RefEdgeRow[],
    linkPreviews: [
      {
        url: "https://instagram.com/reel/ReelXYZ",
        title: "Saved Reel Preview",
        description: "Matched across ?avpt and ?igsh",
        image_url: "/asset/site/jack/ref/b1/previews/reelxyz.jpg",
        video_url: null,
        site_name: "Instagram",
        fetched_at: 100,
      },
      {
        url: "https://example.com/legacy-post",
        title: "Legacy Card",
        description: "",
        image_url: "/previews/b-legacy/dead-id",
        video_url: null,
        site_name: "Example",
        fetched_at: 50,
      },
    ] satisfies RefLinkPreviewRow[],
  };

  const { canvas, linkPreviews } = buildBoardCanvas(snapshot, "b1");
  assert.equal(canvas.nodes.length, 2);

  // Direct O(1) lookup by the node's raw stored URL with tracking params hits the canonical preview
  const igPreview =
    linkPreviews["https://www.instagram.com/reel/ReelXYZ/?avpt=abc&igsh=def"];
  assert.ok(igPreview);
  assert.equal(igPreview.title, "Saved Reel Preview");
  assert.equal(
    igPreview.imageUrl,
    "/asset/site/jack/ref/b1/previews/reelxyz.jpg",
  );

  // Legacy /previews/... path is sanitized to null so broken 404 images never render
  const legacyPreview = linkPreviews["https://example.com/legacy-post/"];
  assert.ok(legacyPreview);
  assert.equal(legacyPreview.imageUrl, null);
});

test("Ref plugin actions: board create/rename/delete, link unfurl caching, refreshLinkPreview, uploadImage & malformed canvas import", async () => {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, RefOrb, { pollIntervalMs: 0 });
  const base = "https://jack.harrhy.xyz/jack/plugins/ref/boards";

  // 1. Create board via form POST
  const createForm = new FormData();
  createForm.set("intent", "createBoard");
  createForm.set("title", "Architecture");
  const createRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, { method: "POST", body: createForm }),
    ),
  );
  assert.equal(createRes.status, 303);
  const loc = new URL(createRes.headers.get("Location")!);
  const boardId = loc.searchParams.get("board")!;
  assert.ok(boardId);

  // 2. Rename board via JSON POST + validation check
  const badRenameRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "renameBoard",
          id: boardId,
          title: "   ",
        }),
      }),
    ),
  );
  assert.equal(badRenameRes.status, 400);

  const renameRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "renameBoard",
          id: boardId,
          title: "Brutalist Lighting",
        }),
      }),
    ),
  );
  assert.equal(renameRes.status, 200);
  const boardsAfterRename = (await runtime.readView("boards")) as RefBoardRow[];
  assert.equal(boardsAfterRename[0]?.title, "Brutalist Lighting");

  // 3. Upsert link node unfurls preview, caches image to R2, and stores canonical URL key
  let externalFetches = 0;
  const fakeFetch = (async (input: string | URL | Request) => {
    externalFetches += 1;
    const u = String(input);
    if (u.endsWith(".jpg")) {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    }
    return new Response(
      `<!doctype html><html><head>
        <meta property="og:title" content="Reel v${externalFetches}" />
        <meta property="og:image" content="https://cdn.example.com/frame.jpg" />
        <meta property="og:site_name" content="Instagram" />
      </head></html>`,
      { status: 200, headers: { "Content-Type": "text/html" } },
    );
  }) as unknown as typeof fetch;

  const upsertRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "upsertNode",
          boardId,
          node: {
            id: "n-link-1",
            type: "link",
            x: 100,
            y: 100,
            width: 300,
            height: 180,
            url: "https://www.instagram.com/reel/Brut123/?igsh=track1&avpt=track2",
          },
        }),
      }),
      mockUpload,
    ),
    fakeFetch,
  );
  assert.equal(upsertRes.status, 200);
  const upsertJson = (await upsertRes.json()) as {
    ok: boolean;
    linkPreview?: { url: string; title: string; imageUrl: string | null };
  };
  assert.equal(upsertJson.ok, true);
  assert.equal(
    upsertJson.linkPreview?.url,
    canonicalPreviewUrlKey("https://www.instagram.com/reel/Brut123/"),
  );
  assert.match(
    upsertJson.linkPreview?.imageUrl ?? "",
    /^\/asset\/site\/jack\/ref\//,
  );
  const fetchesAfterFirstUpsert = externalFetches;
  assert.ok(fetchesAfterFirstUpsert >= 2);

  // Resizing with unfurl: false does NOT re-scrape external URLs
  await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "upsertNode",
          boardId,
          unfurl: false,
          node: {
            id: "n-link-1",
            type: "link",
            x: 100,
            y: 100,
            width: 208,
            height: 370,
            url: "https://www.instagram.com/reel/Brut123/",
          },
        }),
      }),
      mockUpload,
    ),
    fakeFetch,
  );
  assert.equal(externalFetches, fetchesAfterFirstUpsert);

  // 4. refreshLinkPreview force-refetches and updates the cached preview; rejects SSRF URLs with 422
  const refreshRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "refreshLinkPreview",
          boardId,
          url: "https://instagram.com/reel/Brut123",
        }),
      }),
      mockUpload,
    ),
    fakeFetch,
  );
  assert.equal(refreshRes.status, 200);
  const refreshJson = (await refreshRes.json()) as {
    ok: boolean;
    linkPreview?: { title: string };
  };
  assert.equal(refreshJson.ok, true);
  assert.ok(externalFetches > fetchesAfterFirstUpsert);
  assert.notEqual(refreshJson.linkPreview?.title, "Reel v1");

  const ssrfRefreshRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: "refreshLinkPreview",
          boardId,
          url: "http://127.0.0.1:8080/admin",
        }),
      }),
    ),
    fakeFetch,
  );
  assert.equal(ssrfRefreshRes.status, 422);

  // 5. uploadImage propagates quota errors (413) cleanly and saves custom aspect dimensions on success
  const failUploadForm = new FormData();
  failUploadForm.set("intent", "uploadImage");
  failUploadForm.set("boardId", boardId);
  failUploadForm.set(
    "file",
    new File([new Uint8Array([1, 2, 3])], "huge.png", { type: "image/png" }),
  );
  const quotaRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, { method: "POST", body: failUploadForm }),
      async () => ({
        ok: false,
        status: 413,
        error: "Upload exceeds site storage limit.",
      }),
    ),
  );
  assert.equal(quotaRes.status, 413);
  const quotaJson = (await quotaRes.json()) as { ok: boolean; error: string };
  assert.equal(quotaJson.ok, false);
  assert.match(quotaJson.error, /storage limit/);

  const okUploadForm = new FormData();
  okUploadForm.set("intent", "uploadImage");
  okUploadForm.set("boardId", boardId);
  okUploadForm.set("x", "220");
  okUploadForm.set("y", "180");
  okUploadForm.set("width", "208");
  okUploadForm.set("height", "370");
  okUploadForm.set(
    "file",
    new File([new Uint8Array([1, 2, 3])], "portrait.png", {
      type: "image/png",
    }),
  );
  const okUploadRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, { method: "POST", body: okUploadForm }),
      mockUpload,
    ),
  );
  assert.equal(okUploadRes.status, 200);
  const okUploadJson = (await okUploadRes.json()) as {
    ok: boolean;
    node?: { width: number; height: number };
  };
  assert.equal(okUploadJson.ok, true);
  assert.equal(okUploadJson.node?.width, 208);
  assert.equal(okUploadJson.node?.height, 370);

  // 6. Malformed .canvas import redirects gracefully with notice=invalid-canvas instead of throwing 500
  const badImportForm = new FormData();
  badImportForm.set("intent", "importCanvasFile");
  badImportForm.set(
    "file",
    new File(["{not-valid-json"], "broken.canvas", {
      type: "application/json",
    }),
  );
  const badImportRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, { method: "POST", body: badImportForm }),
    ),
  );
  assert.equal(badImportRes.status, 303);
  assert.match(
    badImportRes.headers.get("Location") ?? "",
    /notice=invalid-canvas/,
  );

  // 7. SSR render includes Remix RefBoardApp mount root, serialized #ref-state, board title, and initial notice toast
  const tab = refPlugin.cms!.tabs![0]!;
  const htmlRes = await tab.render(
    createTestPluginContext(
      runtime,
      new Request(
        `${base}?board=${encodeURIComponent(boardId)}&notice=invalid-canvas`,
      ),
    ),
  );
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /id="ref-app-root"/);
  assert.match(html, /id="ref-state"/);
  assert.match(html, /Brutalist Lighting/);
  assert.match(html, /class="ref-board-title-btn\b/);
  assert.match(html, /class="ref-toast\b/);
  assert.match(html, /invalid JSON Canvas format/);

  // 8. Delete board
  const delForm = new FormData();
  delForm.set("intent", "deleteBoard");
  delForm.set("id", boardId);
  const delRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, { method: "POST", body: delForm }),
    ),
  );
  assert.equal(delRes.status, 303);
  const remainingBoards = (await runtime.readView("boards")) as RefBoardRow[];
  assert.equal(remainingBoards.length, 0);
});

test("RefOrb & importCanvasFile enforce URL scheme validation, file size cap (<= 2 MiB), node/edge count caps (<= 2,000), and text length caps", async () => {
  const db = new DatabaseSync(":memory:");
  const runtime = new OrbRuntime(db, RefOrb, { pollIntervalMs: 0 });
  const base = "https://jack.harrhy.xyz/jack/plugins/ref/boards";

  const board = (await runtime.callMethod(ACTOR, "createBoard", {
    title: "Hardened Board",
  })) as { id: string };

  // 1. upsertNode rejects dangerous link URLs and unsafe file URLs
  for (const badLink of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "//evil.example/phish",
    "file:///etc/passwd",
  ]) {
    await assert.rejects(
      () =>
        runtime.callMethod(ACTOR, "upsertNode", {
          boardId: board.id,
          node: {
            type: "link",
            x: 0,
            y: 0,
            width: 300,
            height: 180,
            url: badLink,
          },
        }),
      /valid http:\/\/ or https:\/\/ URL/,
    );
  }

  for (const badFile of [
    "javascript:alert(1)",
    "data:image/svg+xml,<svg onload=alert(1)>",
    "//evil.example/img.png",
    "/\\evil.example/img.png",
    "relative/path.png",
  ]) {
    await assert.rejects(
      () =>
        runtime.callMethod(ACTOR, "upsertNode", {
          boardId: board.id,
          node: {
            type: "file",
            x: 0,
            y: 0,
            width: 300,
            height: 180,
            file: badFile,
          },
        }),
      /valid http\(s\) URL or same-origin relative path/,
    );
  }

  // 2. upsertLinkPreview rejects javascript: URLs and strips unsafe imageUrl / videoUrl
  await assert.rejects(
    () =>
      runtime.callMethod(ACTOR, "upsertLinkPreview", {
        url: "javascript:alert(1)",
        title: "Bad",
      }),
    /valid http:\/\/ or https:\/\/ URL/,
  );

  const sanitizedPreviewRow = (await runtime.callMethod(
    ACTOR,
    "upsertLinkPreview",
    {
      url: "https://example.com/item",
      title: "Clean Item",
      imageUrl: "javascript:alert(1)",
      videoUrl: "//evil.example/v.mp4",
    },
  )) as RefLinkPreviewRow;
  assert.equal(sanitizedPreviewRow.image_url, null);
  assert.equal(sanitizedPreviewRow.video_url, null);

  // 3. RefOrb.importCanvas caps nodes/edges at 2,000, caps per-node text length, and drops unsafe URLs
  const oversizedText = "X".repeat(MAX_CANVAS_NODE_TEXT_LENGTH + 2_000);
  const importResult = (await runtime.callMethod(ACTOR, "importCanvas", {
    title: "Capped Import",
    canvas: {
      nodes: [
        {
          id: "xss-link",
          type: "link",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          url: "javascript:alert(1)",
        },
        {
          id: "xss-file",
          type: "file",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          file: "//evil.example/a.png",
        },
        ...Array.from({ length: MAX_CANVAS_NODES + 50 }, (_, i) => ({
          id: `tn-${i}`,
          type: "text",
          x: i,
          y: i,
          width: 200,
          height: 120,
          text: i === 0 ? oversizedText : `t-${i}`,
        })),
      ],
      edges: Array.from({ length: MAX_CANVAS_EDGES + 50 }, (_, i) => ({
        id: `te-${i}`,
        fromNode: `tn-${i % MAX_CANVAS_NODES}`,
        toNode: `tn-${(i + 1) % MAX_CANVAS_NODES}`,
      })),
    },
    linkPreviews: [
      {
        url: "javascript:alert(1)",
        title: "Dropped",
      },
      {
        url: "https://example.com/imported",
        title: "Imported",
        imageUrl: "data:text/html,bad",
        videoUrl: "/\\evil.example/bad.mp4",
      },
    ],
  })) as {
    boardId: string;
    nodeCount: number;
    edgeCount: number;
    canvas: ReturnType<typeof parseJsonCanvas>;
  };

  assert.equal(importResult.nodeCount, MAX_CANVAS_NODES);
  assert.equal(importResult.edgeCount, MAX_CANVAS_EDGES);
  const firstNode = importResult.canvas.nodes[0];
  assert.equal(firstNode?.type, "text");
  if (firstNode?.type === "text") {
    assert.equal(firstNode.text.length, MAX_CANVAS_NODE_TEXT_LENGTH);
  }
  assert.ok(
    !importResult.canvas.nodes.some(
      (n) => n.id === "xss-link" || n.id === "xss-file",
    ),
  );

  // Appending via replace: false onto a full 2,000-node board cannot exceed 2,000 nodes
  const appendResult = (await runtime.callMethod(ACTOR, "importCanvas", {
    boardId: importResult.boardId,
    title: "Capped Import",
    replace: false,
    canvas: {
      nodes: [
        {
          id: "extra-overflow-node",
          type: "text",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          text: "overflow",
        },
      ],
      edges: [],
    },
  })) as { nodeCount: number };
  assert.equal(appendResult.nodeCount, MAX_CANVAS_NODES);

  // 4. importCanvasFile rejects files > 2 MiB with 303 redirect to ?notice=canvas-too-large
  const boardsBefore = (await runtime.readView("boards")) as RefBoardRow[];
  const hugePayload = new Uint8Array(MAX_CANVAS_IMPORT_BYTES + 1024);
  hugePayload.fill(0x20);
  const hugeForm = new FormData();
  hugeForm.set("intent", "importCanvasFile");
  hugeForm.set(
    "file",
    new File([hugePayload], "huge.canvas", { type: "application/json" }),
  );
  const hugeRes = await handleRefPluginAction(
    createTestPluginContext(
      runtime,
      new Request(base, { method: "POST", body: hugeForm }),
    ),
  );
  assert.equal(hugeRes.status, 303);
  assert.match(
    hugeRes.headers.get("Location") ?? "",
    /notice=canvas-too-large/,
  );
  const boardsAfter = (await runtime.readView("boards")) as RefBoardRow[];
  assert.equal(boardsAfter.length, boardsBefore.length);

  const tab = refPlugin.cms!.tabs![0]!;
  const noticeRes = await tab.render(
    createTestPluginContext(
      runtime,
      new Request(`${base}?notice=canvas-too-large`),
    ),
  );
  assert.equal(noticeRes.status, 200);
  assert.match(await noticeRes.text(), /exceeds 2 MiB limit/);
});
