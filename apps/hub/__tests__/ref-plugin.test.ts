import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { OrbRuntime } from "@harrhy/orbit";
import {
  parseJsonCanvas,
  serializeBoardToJsonCanvas,
} from "../src/plugins/ref/json-canvas.ts";
import { parseLegacyRefArchive } from "../src/plugins/ref/legacy-import.ts";
import { RefOrb, type RefNodeRow } from "../src/plugins/ref/orb.ts";

function createRefRuntime() {
  const sqlite = new DatabaseSync(":memory:");
  return new OrbRuntime(sqlite, RefOrb, { pollIntervalMs: 0 });
}

function buildTestTar(
  entries: Array<{ path: string; bytes: Uint8Array }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const { path, bytes } of entries) {
    const header = new Uint8Array(512);
    const writeText = (offset: number, value: string) =>
      header.set(encoder.encode(value), offset);
    const writeOctal = (offset: number, digits: number, value: number) =>
      writeText(offset, value.toString(8).padStart(digits, "0"));
    writeText(0, path);
    writeOctal(100, 7, 0o600);
    writeOctal(108, 7, 0);
    writeOctal(116, 7, 0);
    writeOctal(124, 11, bytes.length);
    writeOctal(136, 11, 0);
    header.fill(32, 148, 156);
    writeText(156, "0");
    writeText(257, "ustar");
    writeText(263, "00");
    const checksum = header.reduce((sum, b) => sum + b, 0);
    writeOctal(148, 6, checksum);
    header[154] = 0;
    chunks.push(header, bytes);
    const pad = (512 - (bytes.length % 512)) % 512;
    if (pad) chunks.push(new Uint8Array(pad));
  }
  chunks.push(new Uint8Array(1024));
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

test("RefOrb persists JSON Canvas 1.0 nodes & edges cleanly and round-trips to spec", async () => {
  const runtime = createRefRuntime();
  const actor = "did:plc:jack";

  const board = (await runtime.callMethod(actor, "createBoard", {
    id: "moodboard-1",
    title: "UI Inspo",
  })) as { id: string; title: string };
  assert.equal(board.id, "moodboard-1");

  const n1 = (await runtime.callMethod(actor, "upsertNode", {
    boardId: board.id,
    node: {
      id: "n-group",
      type: "group",
      x: 0,
      y: 0,
      width: 640,
      height: 420,
      label: "Typography",
      color: "5",
    },
  })) as RefNodeRow;
  const n2 = (await runtime.callMethod(actor, "upsertNode", {
    boardId: board.id,
    node: {
      id: "n-note",
      type: "text",
      x: 40,
      y: 60,
      width: 240,
      height: 140,
      text: "# Crisp sans\nKeep borders subtle.",
    },
  })) as RefNodeRow;
  const n3 = (await runtime.callMethod(actor, "upsertNode", {
    boardId: board.id,
    node: {
      id: "n-link",
      type: "link",
      x: 340,
      y: 60,
      width: 260,
      height: 140,
      url: "https://jsoncanvas.org/",
    },
  })) as RefNodeRow;

  assert.equal(n1.z_index, 0);
  assert.equal(n2.z_index, 1);
  assert.equal(n3.z_index, 2);

  await runtime.callMethod(actor, "upsertEdge", {
    boardId: board.id,
    edge: {
      id: "e-1",
      fromNode: "n-note",
      fromSide: "right",
      toNode: "n-link",
      toSide: "left",
      toEnd: "arrow",
      label: "Spec",
    },
  });

  await runtime.callMethod(actor, "moveNodes", {
    boardId: board.id,
    updates: [{ id: "n-note", x: 55, y: 75, width: 260, height: 150 }],
  });

  const boards = await runtime.readView("boards");
  const nodes = await runtime.readView("nodes");
  const edges = await runtime.readView("edges");
  assert.equal(boards.length, 1);
  assert.equal(nodes.length, 3);
  assert.equal(edges.length, 1);

  const exported = serializeBoardToJsonCanvas(nodes, edges);
  assert.equal(exported.nodes.length, 3);
  assert.equal(exported.edges.length, 1);
  assert.deepEqual(exported.nodes[1], {
    id: "n-note",
    type: "text",
    x: 55,
    y: 75,
    width: 260,
    height: 150,
    text: "# Crisp sans\nKeep borders subtle.",
  });
  assert.deepEqual(exported.edges[0], {
    id: "e-1",
    fromNode: "n-note",
    fromSide: "right",
    fromEnd: "none",
    toNode: "n-link",
    toSide: "left",
    toEnd: "arrow",
    label: "Spec",
  });

  // Re-parsing exported JSON Canvas produces identical structure
  const reparsed = parseJsonCanvas(JSON.parse(JSON.stringify(exported)));
  assert.deepEqual(reparsed, exported);

  // Deleting a node cascades its connected edges
  await runtime.callMethod(actor, "deleteNode", {
    boardId: board.id,
    id: "n-note",
  });
  assert.equal((await runtime.readView("edges")).length, 0);
});

test("Legacy ref-archive .tar imports cleanly into JSON Canvas 1.0 + sidecar link previews", async () => {
  const boardId = "11111111-1111-4111-8111-111111111111";
  const imgAssetId = "22222222-2222-4222-8222-222222222222";
  const linkAssetId = "33333333-3333-4333-8333-333333333333";
  const previewId = "44444444-4444-4444-8444-444444444444";

  const fakePng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const fakeJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

  const manifest = {
    format: "ref-archive",
    version: 1,
    createdAt: "2026-12-08T00:00:00.000Z",
    boards: [
      {
        record: {
          id: boardId,
          title: "Legacy Posters",
          createdAt: 1700000000000,
          updatedAt: 1700000001000,
        },
        items: [
          {
            id: "item-img",
            assetId: imgAssetId,
            filename: "poster.png",
            x: 100,
            y: 200,
            width: 400,
            height: 300,
            zIndex: 0,
          },
          {
            id: "item-link",
            assetId: linkAssetId,
            x: 560,
            y: 200,
            width: 320,
            height: 180,
            zIndex: 1,
            link: {
              url: "https://jsoncanvas.org/",
              title: "JSON Canvas",
              description: "An open file format for infinite canvas data.",
              imageUrl: `/previews/${boardId}/${previewId}`,
              videoUrl: null,
              siteName: "jsoncanvas.org",
            },
          },
        ],
        assets: [
          {
            id: imgAssetId,
            filename: "poster.png",
            contentType: "image/png",
            size: fakePng.length,
          },
        ],
        previews: [
          {
            id: previewId,
            contentType: "image/jpeg",
            size: fakeJpg.length,
          },
        ],
      },
    ],
  };

  const tarBytes = buildTestTar([
    {
      path: `assets/${boardId}/${imgAssetId}`,
      bytes: fakePng,
    },
    {
      path: `previews/${boardId}/${previewId}`,
      bytes: fakeJpg,
    },
    {
      path: "manifest.json",
      bytes: new TextEncoder().encode(JSON.stringify(manifest)),
    },
  ]);

  const importedBoards = await parseLegacyRefArchive(tarBytes);
  assert.equal(importedBoards.length, 1);
  const b = importedBoards[0]!;
  assert.equal(b.title, "Legacy Posters");
  assert.equal(b.assets.length, 2);
  assert.equal(b.canvas.nodes.length, 2);
  assert.equal(b.canvas.nodes[0]?.type, "file");
  assert.equal(
    b.canvas.nodes[0]?.type === "file" ? b.canvas.nodes[0].file : "",
    `/assets/ref/${boardId}/22222222-poster.png`,
  );
  assert.equal(b.canvas.nodes[1]?.type, "link");
  assert.equal(b.linkPreviews.length, 1);
  assert.equal(
    b.linkPreviews[0]?.imageUrl,
    `/assets/ref/${boardId}/preview-${previewId}.jpg`,
  );

  // Import into RefOrb and verify pure JSON Canvas export
  const runtime = createRefRuntime();
  await runtime.callMethod("did:plc:jack", "importCanvas", {
    boardId: b.id,
    title: b.title,
    canvas: b.canvas,
    linkPreviews: b.linkPreviews,
    replace: true,
  });

  const previews = await runtime.readView("linkPreviews");
  assert.equal(previews.length, 1);
  assert.equal(previews[0]?.title, "JSON Canvas");

  const exported = serializeBoardToJsonCanvas(
    await runtime.readView("nodes"),
    await runtime.readView("edges"),
  );
  assert.equal(exported.nodes.length, 2);
  assert.equal("link" in exported.nodes[1]!, false);
});
