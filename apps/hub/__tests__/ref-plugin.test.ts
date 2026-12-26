import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  parseJsonCanvas,
  resolveCanvasColorCss,
  serializeBoardToJsonCanvas,
} from "@harrhy/canvas/json-canvas";
import { OrbRuntime } from "@harrhy/orbit";
import {
  normalizeLinkUrl,
  previewLink,
} from "../src/plugins/ref/link-preview.ts";
import {
  RefOrb,
  type RefBoardRow,
  type RefEdgeRow,
  type RefNodeRow,
} from "../src/plugins/ref/orb.ts";

const ACTOR = "did:plc:orbitdevjackharrhyxyz";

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
    updates: [{ id: n1.id, x: 140, y: 150 }],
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

test("Ref link-preview unfurls OpenGraph HTML and blocks private SSRF hosts", async () => {
  assert.equal(normalizeLinkUrl("http://127.0.0.1/secret"), null);
  assert.equal(normalizeLinkUrl("https://[::ffff:7f00:1]/secret"), null);
  assert.equal(normalizeLinkUrl("http://100.64.0.1/tailscale"), null);
  assert.equal(normalizeLinkUrl("javascript:alert(1)"), null);
  assert.equal(
    normalizeLinkUrl("https://example.com/post#frag"),
    "https://example.com/post",
  );

  const preview = await previewLink(
    "https://example.com/reel/abc",
    (async () =>
      new Response(
        `<!doctype html><html><head>
        <meta property="og:title" content="Cool Reference &amp; Stuff" />
        <meta property="og:description" content="Nice lighting" />
        <meta property="og:image" content="https://cdn.example.com/thumb.jpg" />
        <meta property="og:site_name" content="Example" />
      </head></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      )) as unknown as typeof fetch,
  );

  assert.ok(preview);
  assert.equal(preview.title, "Cool Reference & Stuff");
  assert.equal(preview.description, "Nice lighting");
  assert.equal(preview.imageUrl, "https://cdn.example.com/thumb.jpg");
  assert.equal(preview.siteName, "Example");
});
