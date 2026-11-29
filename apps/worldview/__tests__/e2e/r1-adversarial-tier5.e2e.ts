import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { watch } from "@harrhy/live-state/watch";
import { parseMapSource, type MapDocument } from "@harrhy/maps-editor/core";
import { newHttpBatchRpcSession, newWebSocketRpcSession } from "capnweb";
import { unzipSync } from "fflate";
import type { Locator, Page } from "playwright";
import type {
  HostedMapLiveState,
  WorldviewApi,
  WorldviewLiveApi,
} from "../../server/rpc-api.ts";
import {
  formatCookieHeader,
  launchGpuBrowser,
  loginBrowserUser,
  loginUserSession,
  mcpToolCall,
  startWorldviewWorker,
  type GpuBrowserSession,
  type WorldviewWorkerHandle,
} from "./lib/harness.ts";

interface CompilerInvocation {
  readonly mapName: string;
  readonly mapText: string;
  readonly quality: "preview" | "final";
  readonly expectedDocumentRevision?: number;
  readonly assets: readonly {
    readonly name: string;
    readonly mediaType: string;
    readonly base64: string;
  }[];
}

interface MockCompilerExtraArtifact {
  readonly name: string;
  readonly kind: "bsp" | "package" | "portal" | "leak-path" | "log" | "other";
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

interface MockCompilerController {
  readonly origin: string;
  readonly requests: CompilerInvocation[];
  setMode(
    mode:
      | {
          readonly kind: "ok";
          readonly bspVersion?: 29 | 30 | 38;
          readonly bspMediaType?: string;
          readonly extraArtifacts?: readonly MockCompilerExtraArtifact[];
        }
      | { readonly kind: "wrong-revision"; readonly revision: number }
      | { readonly kind: "http-500" }
      | { readonly kind: "hold"; readonly gate: Promise<void> },
  ): void;
  close(): Promise<void>;
}

function makePaletteBytes(): Uint8Array {
  const palette = new Uint8Array(768);
  for (let index = 0; index < 256; index += 1) {
    palette[index * 3] = index;
    palette[index * 3 + 1] = 255 - index;
    palette[index * 3 + 2] = (index * 7) & 255;
  }
  return palette;
}

function makeMipTexture(version: 29 | 30, name: string): Uint8Array {
  const width = 16;
  const height = 16;
  const widths = [16, 8, 4, 2];
  const heights = [16, 8, 4, 2];
  const offsets: number[] = [];
  let length = 40;
  for (let i = 0; i < 4; i += 1) {
    offsets.push(length);
    length += widths[i]! * heights[i]!;
  }
  const palette = makePaletteBytes();
  const result = new Uint8Array(
    length + (version === 30 ? 2 + palette.length : 0),
  );
  const view = new DataView(result.buffer);
  new TextEncoder().encodeInto(name.slice(0, 15), result.subarray(0, 16));
  view.setUint32(16, width, true);
  view.setUint32(20, height, true);
  offsets.forEach((offset, i) => view.setUint32(24 + i * 4, offset, true));
  for (let i = 40; i < length; i += 1) result[i] = (i - 40) & 255;
  if (version === 30) {
    view.setUint16(length, 256, true);
    result.set(palette, length + 2);
  }
  return result;
}

function makeMultiTextureWad(
  version: 2 | 3,
  entries: readonly { readonly name: string }[],
): Uint8Array<ArrayBuffer> {
  const encodedTextures = entries.map((entry) => ({
    name: entry.name,
    bytes: makeMipTexture(version === 2 ? 29 : 30, entry.name),
  }));
  const dataSize = encodedTextures.reduce(
    (sum, entry) => sum + entry.bytes.byteLength,
    0,
  );
  const directoryOffset = 12 + dataSize;
  const out = new Uint8Array(directoryOffset + entries.length * 32);
  const view = new DataView(out.buffer);
  new TextEncoder().encodeInto(`WAD${version}`, out.subarray(0, 4));
  view.setUint32(4, encodedTextures.length, true);
  view.setUint32(8, directoryOffset, true);
  let offset = 12;
  for (const [index, entry] of encodedTextures.entries()) {
    out.set(entry.bytes, offset);
    const dir = directoryOffset + index * 32;
    view.setUint32(dir, offset, true);
    view.setUint32(dir + 4, entry.bytes.byteLength, true);
    view.setUint32(dir + 8, entry.bytes.byteLength, true);
    view.setUint8(dir + 12, version === 2 ? 0x44 : 0x43);
    new TextEncoder().encodeInto(
      entry.name.slice(0, 15),
      out.subarray(dir + 16, dir + 32),
    );
    offset += entry.bytes.byteLength;
  }
  return out;
}

function makeMultiTextureWad2(
  entries: readonly { readonly name: string }[],
): Uint8Array<ArrayBuffer> {
  return makeMultiTextureWad(2, entries);
}

function makeMinimalIbsp38(): Uint8Array {
  const out = new Uint8Array(8 + 19 * 8);
  const view = new DataView(out.buffer);
  new TextEncoder().encodeInto("IBSP", out.subarray(0, 4));
  view.setUint32(4, 38, true);
  return out;
}

function makeMinimalBsp(version: 29 | 30): Uint8Array {
  const LUMP_COUNT = 15;
  const texture = makeMipTexture(version, "tier5tex");
  const textureLump = new Uint8Array(8 + texture.length);
  const texView = new DataView(textureLump.buffer);
  texView.setUint32(0, 1, true);
  texView.setUint32(4, 8, true);
  textureLump.set(texture, 8);

  const entities = new TextEncoder().encode(
    '{\n"classname" "worldspawn"\n}\n{\n"classname" "info_player_start"\n"origin" "32 32 24"\n}\n\0',
  );
  const vertices = new Uint8Array(48);
  const vertexView = new DataView(vertices.buffer);
  [0, 0, 0, 16, 0, 0, 16, 16, 0, 0, 16, 0].forEach((v, idx) =>
    vertexView.setFloat32(idx * 4, v, true),
  );
  const texinfo = new Uint8Array(40);
  const texinfoView = new DataView(texinfo.buffer);
  texinfoView.setFloat32(0, 1, true);
  texinfoView.setFloat32(20, 1, true);
  const face = new Uint8Array(20);
  const faceView = new DataView(face.buffer);
  faceView.setUint16(8, 4, true);
  faceView.setUint8(13, 255);
  faceView.setUint8(14, 255);
  faceView.setUint8(15, 255);
  const lighting = new Uint8Array(version === 29 ? 4 : 12).fill(128);
  const edges = new Uint8Array(16);
  const edgeView = new DataView(edges.buffer);
  [0, 1, 1, 2, 2, 3, 3, 0].forEach((v, idx) =>
    edgeView.setUint16(idx * 2, v, true),
  );
  const surfedges = new Uint8Array(16);
  const surfedgeView = new DataView(surfedges.buffer);
  [0, 1, 2, 3].forEach((v, idx) => surfedgeView.setInt32(idx * 4, v, true));
  const model = new Uint8Array(64);
  const modelView = new DataView(model.buffer);
  [0, 0, -1, 16, 16, 1].forEach((v, idx) =>
    modelView.setFloat32(idx * 4, v, true),
  );
  for (let i = 0; i < 4; i += 1) modelView.setInt32(36 + i * 4, -1, true);
  modelView.setUint32(60, 1, true);
  const planes = new Uint8Array(20);
  const lumps: Uint8Array[] = Array.from(
    { length: LUMP_COUNT },
    () => new Uint8Array(),
  );
  lumps[0] = entities;
  lumps[1] = planes;
  lumps[2] = textureLump;
  lumps[3] = vertices;
  lumps[6] = texinfo;
  lumps[7] = face;
  lumps[8] = lighting;
  lumps[12] = edges;
  lumps[13] = surfedges;
  lumps[14] = model;

  const headerSize = 4 + LUMP_COUNT * 8;
  let total = headerSize;
  const offsets: number[] = [];
  for (const lump of lumps) {
    total = (total + 3) & ~3;
    offsets.push(total);
    total += lump.length;
  }
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, version, true);
  lumps.forEach((lump, idx) => {
    const offset = offsets[idx]!;
    view.setUint32(4 + idx * 8, offset, true);
    view.setUint32(8 + idx * 8, lump.length, true);
    out.set(lump, offset);
  });
  return out;
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) {
    body += typeof chunk === "string" ? chunk : chunk.toString("utf8");
  }
  return body;
}

async function startMockCompiler(): Promise<MockCompilerController> {
  const requests: CompilerInvocation[] = [];
  let mode:
    | {
        readonly kind: "ok";
        readonly bspVersion?: 29 | 30 | 38;
        readonly bspMediaType?: string;
        readonly extraArtifacts?: readonly MockCompilerExtraArtifact[];
      }
    | { readonly kind: "wrong-revision"; readonly revision: number }
    | { readonly kind: "http-500" }
    | { readonly kind: "hold"; readonly gate: Promise<void> } = { kind: "ok" };

  const server: Server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "POST" && url.pathname === "/compile") {
        const parsed = JSON.parse(
          await readBody(request),
        ) as CompilerInvocation;
        requests.push(parsed);
        const currentMode = mode;
        if (currentMode.kind === "hold") {
          await currentMode.gate;
        }
        if (currentMode.kind === "http-500") {
          response.writeHead(500, { "Content-Type": "application/json" });
          response.end(
            JSON.stringify({ error: "Simulated compiler crash (500)" }),
          );
          return;
        }
        const bspVersion =
          currentMode.kind === "ok" ? (currentMode.bspVersion ?? 29) : 29;
        const bspBytes =
          bspVersion === 38 ? makeMinimalIbsp38() : makeMinimalBsp(bspVersion);
        const bspMediaType =
          currentMode.kind === "ok"
            ? (currentMode.bspMediaType ?? "application/octet-stream")
            : "application/octet-stream";
        const extraArtifacts =
          currentMode.kind === "ok" ? (currentMode.extraArtifacts ?? []) : [];
        const revision =
          currentMode.kind === "wrong-revision"
            ? currentMode.revision
            : (parsed.expectedDocumentRevision ?? 0);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            status: "succeeded",
            buildId: `mock-build-${requests.length}`,
            sourceDocumentRevision: revision,
            diagnostics: [],
            logs: [
              {
                stage: "compile",
                text: `Compiled ${parsed.mapName} (BSP${bspVersion})`,
                truncated: false,
              },
            ],
            elapsedMilliseconds: 12,
            artifacts: [
              {
                name: `${parsed.mapName}.bsp`,
                kind: "bsp",
                mediaType: bspMediaType,
                base64: Buffer.from(bspBytes).toString("base64"),
              },
              ...extraArtifacts.map((artifact) => ({
                name: artifact.name,
                kind: artifact.kind,
                mediaType: artifact.mediaType,
                base64: Buffer.from(artifact.bytes).toString("base64"),
              })),
            ],
          }),
        );
        return;
      }
      response.writeHead(404).end();
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    requests,
    setMode(next) {
      mode = next;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

interface Tier5Context {
  readonly compiler: MockCompilerController;
  readonly worker: WorldviewWorkerHandle;
  readonly browserSession: GpuBrowserSession;
}

let contextPromise: Promise<Tier5Context> | null = null;

function getTier5Context(): Promise<Tier5Context> {
  contextPromise ??= (async () => {
    const compiler = await startMockCompiler();
    const worker = await startWorldviewWorker({
      compilerUrl: compiler.origin,
      goldsrcCompilerUrl: compiler.origin,
      gowerCompilerUrl: compiler.origin,
    });
    try {
      const browserSession = await launchGpuBrowser({ webgpu: true });
      return { compiler, worker, browserSession };
    } catch (error) {
      await worker.stop();
      await compiler.close();
      throw error;
    }
  })();
  return contextPromise;
}

after(async () => {
  if (!contextPromise) return;
  const ctx = await contextPromise.catch(() => null);
  if (!ctx) return;
  await ctx.browserSession.close();
  await ctx.worker.stop();
  await ctx.compiler.close();
});

async function waitForCondition(
  predicate: () => Promise<boolean>,
  label: string,
  timeoutMs = 15_000,
  intervalMs = 100,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
      lastError = null;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  const suffix = lastError
    ? ` (last error: ${lastError instanceof Error ? lastError.message : String(lastError)})`
    : "";
  throw new Error(`Timed out waiting for: ${label}${suffix}`);
}

async function openMenuIfCollapsed(
  page: Page,
  selector: string,
): Promise<void> {
  const el = page.locator(selector).first();
  if ((await el.count()) === 0) return;
  const tagName = await el.evaluate((node) => node.tagName);
  if (tagName === "DETAILS") {
    const isOpen = await el.getAttribute("open");
    if (isOpen === null) {
      await el.locator("summary").first().click();
    }
  } else if (await el.isVisible()) {
    await el.click();
  }
}

async function clickControl(
  page: Page,
  locator: Locator,
  preOpenSelectors: readonly string[] = [],
): Promise<void> {
  for (const sel of preOpenSelectors) {
    await openMenuIfCollapsed(page, sel);
  }
  await locator.first().waitFor({ state: "visible", timeout: 15_000 });
  await locator.first().click();
}

async function exportCurrentMapSource(page: Page): Promise<string> {
  await openMenuIfCollapsed(page, ".editor-document-menu");
  const downloadBtn = page.locator("#download-map").first();
  await downloadBtn.waitFor({ state: "visible", timeout: 15_000 });
  await waitForCondition(
    async () => !(await downloadBtn.isDisabled()),
    "#download-map enabled",
    15_000,
    50,
  );
  const downloadPromise = page.waitForEvent("download", { timeout: 15_000 });
  await downloadBtn.click();
  const download = await downloadPromise;
  const path = await download.path();
  assert.ok(path, "Exported .map download produced no file path");
  return readFile(path, "utf8");
}

async function waitForExportedMap(
  page: Page,
  predicate: (source: string, doc: MapDocument) => boolean,
  label: string,
  timeoutMs = 15_000,
): Promise<{ readonly source: string; readonly document: MapDocument }> {
  let latest: {
    readonly source: string;
    readonly document: MapDocument;
  } | null = null;
  await waitForCondition(
    async () => {
      const source = await exportCurrentMapSource(page);
      const document = parseMapSource(source).document;
      latest = { source, document };
      return predicate(source, document);
    },
    label,
    timeoutMs,
    150,
  );
  return latest!;
}

async function waitForHostedLiveEditing(page: Page): Promise<void> {
  await waitForCondition(
    async () => {
      const statusText = await page
        .locator("#editor-status")
        .textContent()
        .catch(() => null);
      if (statusText && /live editing/i.test(statusText)) return true;
      const presenceText = await page
        .locator("#hosted-presence-toggle")
        .textContent()
        .catch(() => null);
      return Boolean(presenceText && /Live · \d+/.test(presenceText));
    },
    "hosted editor live editing connected",
    15_000,
    100,
  );
}

async function addBoxBrush(page: Page): Promise<void> {
  await clickControl(page, page.locator("#add-box"), [
    "#inspector-tab-entity",
    ".editor-more-tools",
  ]);
}

async function dragCenterInTopViewport(
  page: Page,
  dx: number,
  dy: number,
): Promise<void> {
  const topCanvas = page
    .locator('canvas[aria-label="Top map viewport"], #xy')
    .first();
  const box = await topCanvas.boundingBox();
  assert.ok(box, "Missing #xy viewport bounding box");
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.click(cx, cy);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 5 });
  await page.mouse.up();
}

function rpcClient(baseUrl: string, cookieHeader?: string) {
  return newHttpBatchRpcSession<WorldviewApi>(
    new Request(`${baseUrl}/rpc`, {
      headers: cookieHeader ? { Cookie: cookieHeader } : undefined,
    }),
  );
}

async function createHostedProjectAndMap(
  worker: WorldviewWorkerHandle,
  mapName: string,
  initialSource?: string,
): Promise<{
  readonly projectId: string;
  readonly mapId: string;
  readonly ownerToken: string;
}> {
  assert.ok(worker.identity, "Managed identity server required");
  await loginUserSession(worker.baseUrl, worker.identity, "owner");
  const ownerToken = worker.identity.mintAccessToken("owner");
  const projRes = await mcpToolCall(
    worker.baseUrl,
    ownerToken,
    "tea_maps_create_project",
    { name: `T5-Proj-${randomUUID().slice(0, 6)}`, game: "quake" },
  );
  const projectId = (projRes.project as { readonly id: string }).id;
  const mapRes = await mcpToolCall(
    worker.baseUrl,
    ownerToken,
    "tea_maps_create_map",
    {
      projectId,
      name: mapName,
      format: "quake",
      ...(initialSource ? { source: initialSource } : {}),
    },
  );
  const mapId = (mapRes.map as { readonly id: string }).id;
  return { projectId, mapId, ownerToken };
}

const QUAKE_SAMPLE_WITH_TEX = [
  "// Game: Quake",
  "// Format: Standard",
  "{",
  '"classname" "worldspawn"',
  '"message" "Tier 5 Build Arena"',
  "{",
  "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) tier5tex 0 0 0 1 1",
  "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) tier5tex 0 0 0 1 1",
  "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) tier5tex 0 0 0 1 1",
  "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) tier5tex 0 0 0 1 1",
  "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) tier5tex 0 0 0 1 1",
  "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) tier5tex 0 0 0 1 1",
  "}",
  "}",
  "{",
  '"classname" "info_player_start"',
  '"origin" "32 32 24"',
  "}",
  "",
].join("\n");

describe("Tier 5: Adversarial Hardening Coverage (Track A)", () => {
  it("Tier 5-01: runs Quake BSP build with WAD2 subsetting, MCP build tools, artifact RBAC/automation scoping, and /viewer?hostedBuild=...", async () => {
    const { compiler, worker, browserSession } = await getTier5Context();
    compiler.setMode({ kind: "ok", bspVersion: 29 });
    compiler.requests.length = 0;

    const ownerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const outsiderJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "outsider",
    );
    const ownerCookie = formatCookieHeader(ownerJar);
    const outsiderCookie = formatCookieHeader(outsiderJar);
    const ownerToken = worker.identity!.mintAccessToken("owner");

    const project = await rpcClient(worker.baseUrl, ownerCookie).createProject({
      name: `T5-Build-${randomUUID().slice(0, 6)}`,
      game: "quake",
    });
    const otherProject = await rpcClient(
      worker.baseUrl,
      ownerCookie,
    ).createProject({
      name: `T5-Other-${randomUUID().slice(0, 6)}`,
      game: "quake",
    });
    const map = await rpcClient(worker.baseUrl, ownerCookie).createMap(
      project.id,
      {
        name: "e1m5",
        format: "quake",
        source: QUAKE_SAMPLE_WITH_TEX,
      },
    );

    const wadBytes = makeMultiTextureWad2([
      { name: "tier5tex" },
      { name: "unusedtex" },
    ]);
    const uploadResp = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(project.id)}/resources/upload?name=${encodeURIComponent("textures/tier5.wad")}&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: ownerCookie,
          Origin: worker.baseUrl,
          "Content-Type": "application/octet-stream",
        },
        body: wadBytes,
      },
    );
    assert.equal(uploadResp.status, 201);

    const started = await mcpToolCall(
      worker.baseUrl,
      ownerToken,
      "tea_maps_start_build",
      { mapId: map.id, quality: "preview", expectedMapVersion: 0 },
    );
    const buildId = (started.build as { readonly id: string }).id;

    let completedBuild: {
      readonly id: string;
      readonly status: string;
      readonly result?: {
        readonly artifacts?: readonly {
          readonly sha256: string;
          readonly kind: string;
          readonly size: number;
        }[];
      } | null;
    } | null = null;
    await waitForCondition(async () => {
      const res = await mcpToolCall(
        worker.baseUrl,
        ownerToken,
        "tea_maps_get_build",
        { mapId: map.id, buildId },
      );
      const b = res.build as typeof completedBuild;
      if (b && (b.status === "succeeded" || b.status === "failed")) {
        completedBuild = b;
        return true;
      }
      return false;
    }, "Quake build completes");

    assert.equal(completedBuild!.status, "succeeded");
    const bspArtifact = completedBuild!.result?.artifacts?.find(
      (a) => a.kind === "bsp",
    );
    assert.ok(bspArtifact, "Expected BSP build artifact");

    // Verify WAD subsetting occurred: only tier5tex (not unusedtex) was packaged into project_1.wad.
    const compileCall = compiler.requests.at(-1);
    assert.ok(compileCall, "Mock compiler was not called");
    const projectWad = compileCall.assets.find(
      (a) => a.name === "project_1.wad",
    );
    assert.ok(projectWad, "Subsetted project_1.wad missing in compile payload");
    const subsetBytes = Buffer.from(projectWad.base64, "base64");
    assert.ok(
      subsetBytes.includes(Buffer.from("tier5tex")),
      "Subsetted WAD must include used texture tier5tex",
    );
    assert.equal(
      subsetBytes.includes(Buffer.from("unusedtex")),
      false,
      "Subsetted WAD must exclude unused texture unusedtex",
    );

    // MCP artifact read
    const mcpArtifact = await mcpToolCall(
      worker.baseUrl,
      ownerToken,
      "tea_maps_get_build_artifact",
      { mapId: map.id, buildId, sha256: bspArtifact.sha256 },
    );
    assert.equal(mcpArtifact.complete, true);
    const decodedBsp = Buffer.from(mcpArtifact.base64 as string, "base64");
    assert.equal(
      createHash("sha256").update(decodedBsp).digest("hex"),
      bspArtifact.sha256,
    );

    // HTTP artifact endpoint RBAC & automation scoping
    const artifactUrl = `${worker.baseUrl}/api/maps/${encodeURIComponent(map.id)}/builds/${encodeURIComponent(buildId)}/artifacts/${bspArtifact.sha256}`;
    const memberResp = await fetch(artifactUrl, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(memberResp.status, 200);
    assert.equal(
      Buffer.from(await memberResp.arrayBuffer()).byteLength,
      bspArtifact.size,
    );

    const outsiderResp = await fetch(artifactUrl, {
      headers: { Cookie: outsiderCookie },
    });
    assert.equal(outsiderResp.status, 404);

    // Wrong automation project token -> 401
    const grantRes = await mcpToolCall(
      worker.baseUrl,
      ownerToken,
      "tea_maps_create_browser_grant",
      { projectId: otherProject.id },
    );
    const autoJar = new Map<string, string>();
    const redeemResp = await fetch(`${worker.baseUrl}/api/automation/redeem`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: worker.baseUrl,
      },
      body: JSON.stringify({ code: grantRes.code }),
    });
    assert.equal(redeemResp.status, 200);
    for (const h of redeemResp.headers.getSetCookie()) {
      const pair = h.split(";")[0]!;
      const idx = pair.indexOf("=");
      if (idx > 0) autoJar.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
    const wrongAutoResp = await fetch(artifactUrl, {
      headers: { Cookie: formatCookieHeader(autoJar) },
    });
    assert.equal(wrongAutoResp.status, 401);

    // Open /viewer?hostedProject=...&hostedMap=...&hostedBuild=... and verify tea-map-view renders cleanly
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await loginBrowserUser(page, worker.baseUrl, worker.identity, "owner");
      await page.goto(
        `${worker.baseUrl}/viewer?hostedProject=${encodeURIComponent(project.id)}&hostedMap=${encodeURIComponent(map.id)}&hostedBuild=${encodeURIComponent(buildId)}`,
      );
      const mapView = page.locator("#viewport tea-map-view");
      await mapView.waitFor({ state: "attached", timeout: 15_000 });
      await waitForCondition(async () => {
        const name = await mapView.getAttribute("data-map-name");
        const status = await mapView.getAttribute("data-status");
        return Boolean(
          name &&
          name.includes("e1m5") &&
          status &&
          /ready|loading/i.test(status),
        );
      }, "viewer loads hosted compiled build");
      await waitForCondition(async () => {
        const status = await mapView.getAttribute("data-status");
        return Boolean(status && /ready/i.test(status));
      }, "tea-map-view reaches Ready state for hostedBuild");
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
      assert.deepEqual(errors.serverErrors, []);
      assert.deepEqual(errors.failedAssets, []);
    } finally {
      await context.close();
    }
  });

  it("Tier 5-02: enforces compiler validation (wrong BSP version, wrong revision, HTTP 500) and build RBAC/stale/429 limits", async () => {
    const { compiler, worker } = await getTier5Context();
    const ownerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const viewerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "viewer",
    );
    const ownerCookie = formatCookieHeader(ownerJar);
    const viewerCookie = formatCookieHeader(viewerJar);

    const ownerUsers = await rpcClient(worker.baseUrl, ownerCookie).session();
    assert.ok(ownerUsers.user);

    const project = await rpcClient(worker.baseUrl, ownerCookie).createProject({
      name: `T5-BuildAdv-${randomUUID().slice(0, 6)}`,
      game: "quake",
    });
    const accessList = await rpcClient(
      worker.baseUrl,
      ownerCookie,
    ).listProjectAccess(project.id);
    const viewerUser = accessList.find((u) => u.username === "viewer");
    assert.ok(viewerUser);
    await rpcClient(worker.baseUrl, ownerCookie).setProjectMemberRole(
      project.id,
      viewerUser.id,
      "viewer",
    );

    const map = await rpcClient(worker.baseUrl, ownerCookie).createMap(
      project.id,
      {
        name: "adv",
        format: "quake",
        source: QUAKE_SAMPLE_WITH_TEX,
      },
    );

    const wadBytes = makeMultiTextureWad2([{ name: "tier5tex" }]);
    const wadResp = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(project.id)}/resources/upload?name=${encodeURIComponent("textures/adv.wad")}&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: ownerCookie,
          Origin: worker.baseUrl,
          "Content-Type": "application/octet-stream",
        },
        body: wadBytes,
      },
    );
    assert.equal(wadResp.status, 201);

    // Viewer startBuild -> 403
    await assert.rejects(
      async () =>
        await rpcClient(worker.baseUrl, viewerCookie).startBuild(map.id, {
          quality: "preview",
        }),
      /Editor access required/i,
    );

    // Stale expectedMapVersion -> 409
    await assert.rejects(
      async () =>
        await rpcClient(worker.baseUrl, ownerCookie).startBuild(map.id, {
          quality: "preview",
          expectedMapVersion: 999,
        }),
      /has not saved this revision yet/i,
    );

    const waitTerminalBuild = async (buildId: string) => {
      let terminal: {
        readonly status: string;
        readonly result?: { readonly error?: string } | null;
      } | null = null;
      await waitForCondition(async () => {
        const res = await rpcClient(worker.baseUrl, ownerCookie).listBuilds(
          map.id,
        );
        const found = res.builds.find((b) => b.id === buildId);
        if (
          found &&
          (found.status === "failed" || found.status === "succeeded")
        ) {
          terminal = found as typeof terminal;
          return true;
        }
        return false;
      }, `build ${buildId} finishes`);
      return terminal!;
    };

    // Wrong BSP version (30 for Quake)
    compiler.setMode({ kind: "ok", bspVersion: 30 });
    const wrongBsp = await rpcClient(worker.baseUrl, ownerCookie).startBuild(
      map.id,
      { quality: "preview" },
    );
    const wrongBspResult = await waitTerminalBuild(wrongBsp.id);
    assert.equal(wrongBspResult.status, "failed");
    assert.match(wrongBspResult.result?.error ?? "", /wrong BSP format/i);

    // Wrong sourceDocumentRevision
    compiler.setMode({ kind: "wrong-revision", revision: 42 });
    const wrongRev = await rpcClient(worker.baseUrl, ownerCookie).startBuild(
      map.id,
      { quality: "preview" },
    );
    const wrongRevResult = await waitTerminalBuild(wrongRev.id);
    assert.equal(wrongRevResult.status, "failed");
    assert.match(wrongRevResult.result?.error ?? "", /different map revision/i);

    // Compiler HTTP 500
    compiler.setMode({ kind: "http-500" });
    const crashBuild = await rpcClient(worker.baseUrl, ownerCookie).startBuild(
      map.id,
      { quality: "preview" },
    );
    const crashResult = await waitTerminalBuild(crashBuild.id);
    assert.equal(crashResult.status, "failed");
    assert.match(
      crashResult.result?.error ?? "",
      /Simulated compiler crash|Build worker failed/i,
    );

    // Per-user active build admission (429) while one build is in-flight
    const gate = Promise.withResolvers<void>();
    compiler.setMode({ kind: "hold", gate: gate.promise });
    const activeBuild = await rpcClient(worker.baseUrl, ownerCookie).startBuild(
      map.id,
      { quality: "preview" },
    );
    await assert.rejects(
      async () =>
        await rpcClient(worker.baseUrl, ownerCookie).startBuild(map.id, {
          quality: "preview",
        }),
      /Wait for your current build to finish/i,
    );
    gate.resolve();
    const heldResult = await waitTerminalBuild(activeBuild.id);
    assert.equal(heldResult.status, "succeeded");
    compiler.setMode({ kind: "ok", bspVersion: 29 });
  });

  it("Tier 5-03: converges two-tab brush undo -> redo -> undo -> undo and surfaces concurrent same-brush conflict", async () => {
    const { worker, browserSession } = await getTier5Context();
    const ownerTab = await browserSession.newTrackedPage();
    const editorTab = await browserSession.newTrackedPage();
    try {
      await loginBrowserUser(
        ownerTab.page,
        worker.baseUrl,
        worker.identity,
        "owner",
      );
      await loginBrowserUser(
        editorTab.page,
        worker.baseUrl,
        worker.identity,
        "editor",
      );

      const { projectId, mapId } = await createHostedProjectAndMap(
        worker,
        "tier5-undo.map",
      );
      await ownerTab.page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId)}/access`,
      );
      const combo = ownerTab.page.getByRole("combobox", {
        name: /Editor Mapper/i,
      });
      await combo.waitFor({ timeout: 15_000 });
      await combo.selectOption("editor");
      await ownerTab.page
        .locator(".project-row", { hasText: /Editor Mapper/i })
        .getByRole("button", { name: /^(Add|Update)$/i })
        .click();
      await ownerTab.page.getByText(/2 members/i).waitFor({ timeout: 15_000 });

      const editorUrl = `${worker.baseUrl}/editor?hostedMap=${encodeURIComponent(mapId)}`;
      await ownerTab.page.goto(editorUrl);
      await editorTab.page.goto(editorUrl);
      await waitForHostedLiveEditing(ownerTab.page);
      await waitForHostedLiveEditing(editorTab.page);

      const initialSource = await exportCurrentMapSource(ownerTab.page);
      const initialCount =
        parseMapSource(initialSource).document.entities[0]!.primitives.length;

      await addBoxBrush(ownerTab.page);
      const { source: createdSource } = await waitForExportedMap(
        ownerTab.page,
        (_s, doc) => doc.entities[0]!.primitives.length === initialCount + 1,
        "owner brush created",
      );
      await dragCenterInTopViewport(ownerTab.page, 32, 0);
      const { source: movedSource } = await waitForExportedMap(
        ownerTab.page,
        (src, doc) =>
          src !== createdSource &&
          doc.entities[0]!.primitives.length === initialCount + 1,
        "owner brush dragged",
      );
      await waitForExportedMap(
        editorTab.page,
        (src) => src === movedSource,
        "editor converges on moved brush",
      );

      const undoBtn = ownerTab.page.locator("#undo");
      const redoBtn = ownerTab.page.locator("#redo");

      // Undo #1 (reverts drag)
      await clickControl(ownerTab.page, undoBtn);
      await waitForExportedMap(
        ownerTab.page,
        (src) => src === createdSource,
        "owner undo #1 reverts brush move",
      );
      await waitForExportedMap(
        editorTab.page,
        (src) => src === createdSource,
        "editor observes undo #1",
      );

      // Redo (re-applies drag)
      await clickControl(ownerTab.page, redoBtn);
      await waitForExportedMap(
        ownerTab.page,
        (src) => src === movedSource,
        "owner redo re-applies brush move",
      );
      await waitForExportedMap(
        editorTab.page,
        (src) => src === movedSource,
        "editor observes redo",
      );

      // Undo #2 (reverts redone drag)
      await clickControl(ownerTab.page, undoBtn);
      await waitForExportedMap(
        ownerTab.page,
        (src) => src === createdSource,
        "owner undo #2 reverts redone move",
      );

      // Undo #3 (reverts creation)
      await clickControl(ownerTab.page, undoBtn);
      await waitForExportedMap(
        ownerTab.page,
        (_s, doc) => doc.entities[0]!.primitives.length === initialCount,
        "owner undo #3 deletes created brush",
      );
      await waitForExportedMap(
        editorTab.page,
        (_s, doc) => doc.entities[0]!.primitives.length === initialCount,
        "editor observes undo #3",
      );

      // Now test concurrent peer modification on same brush still surfaces conflict on undo
      await addBoxBrush(ownerTab.page);
      const { source: secondCreatedSource } = await waitForExportedMap(
        ownerTab.page,
        (_s, doc) => doc.entities[0]!.primitives.length === initialCount + 1,
        "owner creates second brush",
      );
      await waitForExportedMap(
        editorTab.page,
        (src) => src === secondCreatedSource,
        "editor observes second brush",
      );
      await dragCenterInTopViewport(editorTab.page, 0, 32);
      const { source: peerMovedSource } = await waitForExportedMap(
        ownerTab.page,
        (src) => src !== secondCreatedSource,
        "owner receives peer brush move",
      );
      await clickControl(ownerTab.page, undoBtn);
      await waitForCondition(async () => {
        const status = await ownerTab.page
          .locator("#editor-status")
          .textContent()
          .catch(() => null);
        return Boolean(status && /revision|expected|conflict/i.test(status));
      }, "owner surfaces conflict status when undoing peer-modified brush");
      assert.equal(
        await exportCurrentMapSource(ownerTab.page),
        peerMovedSource,
      );
    } finally {
      await ownerTab.context.close();
      await editorTab.context.close();
    }
  });

  it("Tier 5-04: revokes active MapCell WebSocket and @harrhy/live-state watchMap on live downgrade/removal", async () => {
    const { worker } = await getTier5Context();
    const ownerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const editorJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "editor",
    );
    const ownerCookie = formatCookieHeader(ownerJar);
    const editorCookie = formatCookieHeader(editorJar);

    const project = await rpcClient(worker.baseUrl, ownerCookie).createProject({
      name: `T5-Revoke-${randomUUID().slice(0, 6)}`,
      game: "quake",
    });
    const accessList = await rpcClient(
      worker.baseUrl,
      ownerCookie,
    ).listProjectAccess(project.id);
    const editorUser = accessList.find((u) => u.username === "editor");
    assert.ok(editorUser);
    await rpcClient(worker.baseUrl, ownerCookie).setProjectMemberRole(
      project.id,
      editorUser.id,
      "editor",
    );
    const createdMap = await rpcClient(worker.baseUrl, ownerCookie).createMap(
      project.id,
      {
        name: "revoke-arena",
        format: "quake",
        source: QUAKE_SAMPLE_WITH_TEX,
      },
    );
    const snap = await rpcClient(worker.baseUrl, ownerCookie).getMapSnapshot(
      createdMap.id,
    );
    const worldId = snap.document.entities[0]!.id;

    // Editor opens MapCell WS and /rpc/live watchMap
    const ticket = await rpcClient(
      worker.baseUrl,
      editorCookie,
    ).createRealtimeTicket(createdMap.id);
    const wsUrl = `${worker.baseUrl.replace(/^http/, "ws")}/sync/maps/${encodeURIComponent(createdMap.id)}/live?actor=${encodeURIComponent(ticket.actorId)}&access_token=${encodeURIComponent(ticket.ticket)}`;
    const mapWs = new WebSocket(wsUrl);
    const mapFrames: { type: string; message?: string }[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("MapCell WS ready timeout")),
        5000,
      );
      mapWs.addEventListener("message", (event) => {
        const frame = JSON.parse(String(event.data)) as {
          type: string;
          message?: string;
        };
        mapFrames.push(frame);
        if (frame.type === "ready") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    const liveUrl = `${worker.baseUrl.replace(/^http/, "ws")}/rpc/live`;
    const liveWs = new WebSocket(liveUrl, {
      headers: { Cookie: editorCookie, Origin: worker.baseUrl },
    } as never);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("/rpc/live open timeout")),
        5000,
      );
      liveWs.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      liveWs.addEventListener("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    const liveApi = newWebSocketRpcSession<WorldviewLiveApi>(liveWs);
    const watchEvents: Array<HostedMapLiveState | null> = [];
    let sawInitialWatch = false;
    let watchRevoked = false;
    let resolveRevoked!: () => void;
    const revokedPromise = new Promise<void>((r) => {
      resolveRevoked = r;
    });
    const mapWatch = watch<HostedMapLiveState>((items) => {
      const next = items?.[0] ?? null;
      watchEvents.push(next);
      if (next) sawInitialWatch = true;
      else if (!watchRevoked && sawInitialWatch && next === null) {
        watchRevoked = true;
        resolveRevoked();
      }
    });
    await mapWatch.reconnect(
      liveApi.mapState(createdMap.id),
      `map:${createdMap.id}`,
    );
    await waitForCondition(
      async () => sawInitialWatch,
      "watchMap initial state",
    );

    // Downgrade editor -> viewer while MapCell WS is open
    await rpcClient(worker.baseUrl, ownerCookie).setProjectMemberRole(
      project.id,
      editorUser.id,
      "viewer",
    );
    mapWs.send(
      JSON.stringify({
        type: "operation",
        operation: {
          schemaVersion: 1,
          operationId: "t5-downgraded-op",
          transactionId: "t5-downgraded-tx",
          actorId: editorUser.id,
          baseMapVersion: 0,
          label: "Downgraded write",
          edits: [
            {
              kind: "replace-entity-properties",
              entityId: worldId,
              baseProperties: {
                classname: "worldspawn",
                message: "Tier 5 Build Arena",
              },
              properties: {
                classname: "worldspawn",
                message: "SHOULD_BE_REJECTED",
              },
            },
          ],
        },
      }),
    );
    await waitForCondition(
      async () =>
        mapFrames.some(
          (f) => f.type === "error" && /viewer/i.test(f.message ?? ""),
        ),
      "downgraded MapCell WS rejects edit",
    );

    // Remove member -> MapCell WS closes + watchMap delivers null + /rpc/live closes
    const mapClosed = new Promise<number>((resolve) => {
      mapWs.addEventListener("close", (e) => resolve(e.code), { once: true });
    });
    const liveClosed = new Promise<void>((resolve) => {
      liveWs.addEventListener("close", () => resolve(), { once: true });
    });
    await rpcClient(worker.baseUrl, ownerCookie).removeProjectMember(
      project.id,
      editorUser.id,
    );
    assert.equal(await mapClosed, 4003);
    await revokedPromise;
    await liveClosed;
    assert.equal(watchEvents.at(-1), null);
    await mapWatch.dispose();
    liveApi[Symbol.dispose]();
  });

  it("Tier 5-05: exercises HostedSourceDialog replace & conflict draft preservation, checkpoint Restore copy, and Continue as local copy", async () => {
    const { worker, browserSession } = await getTier5Context();
    const { projectId, mapId, ownerToken } = await createHostedProjectAndMap(
      worker,
      "tier5-dialogs.map",
      QUAKE_SAMPLE_WITH_TEX,
    );

    // Create checkpoint at initial version, then advance source so checkpoint is distinct
    const ownerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const ownerCookie = formatCookieHeader(ownerJar);
    await rpcClient(worker.baseUrl, ownerCookie).createCheckpoint(
      mapId,
      "T5 Initial Checkpoint",
    );

    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await loginBrowserUser(page, worker.baseUrl, worker.identity, "owner");
      await page.goto(
        `${worker.baseUrl}/editor?hostedMap=${encodeURIComponent(mapId)}`,
      );
      await waitForHostedLiveEditing(page);

      // 1. HostedSourceDialog clean replacement
      await openMenuIfCollapsed(page, "#hosted-editor-picker");
      await page.locator("#hosted-source-open").click();
      await page.locator("#hosted-source-dialog").waitFor({ state: "visible" });
      const replacedText = QUAKE_SAMPLE_WITH_TEX.replace(
        "Tier 5 Build Arena",
        "Hosted Source Replaced",
      );
      await page.locator("#hosted-source-draft").fill(replacedText);
      await page.locator("#hosted-source-save").click();
      await waitForExportedMap(
        page,
        (src) => src.includes("Hosted Source Replaced"),
        "HostedSourceDialog saves new source",
      );

      // 2. HostedSourceDialog conflict draft preservation
      await openMenuIfCollapsed(page, "#hosted-editor-picker");
      await page.locator("#hosted-source-open").click();
      await page.locator("#hosted-source-dialog").waitFor({ state: "visible" });
      const conflictingDraft = replacedText.replace(
        "Hosted Source Replaced",
        "Preserved Local Draft",
      );
      await page.locator("#hosted-source-draft").fill(conflictingDraft);

      // Mutate hosted map externally so save conflicts
      const latestSnap = await rpcClient(
        worker.baseUrl,
        ownerCookie,
      ).getMapSnapshot(mapId);
      const externalText = replacedText.replace(
        "Hosted Source Replaced",
        "External Concurrent Update",
      );
      await rpcClient(worker.baseUrl, ownerCookie).replaceMapSource(
        projectId,
        mapId,
        {
          expectedMapVersion: latestSnap.mapVersion,
          expectedSourceSha256: latestSnap.sourceSha256,
          source: externalText,
        },
      );
      await page.locator("#hosted-source-save").click();
      await waitForCondition(async () => {
        const status = await page
          .locator("#hosted-source-status")
          .textContent()
          .catch(() => null);
        return Boolean(status && /changed to version/i.test(status));
      }, "HostedSourceDialog reports version conflict");

      await page.locator("#hosted-source-close").click();
      await waitForExportedMap(
        page,
        (src) => src.includes("External Concurrent Update"),
        "editor catches up to external source",
      );
      await openMenuIfCollapsed(page, "#hosted-editor-picker");
      await page.locator("#hosted-source-open").click();
      await page.locator("#hosted-source-dialog").waitFor({ state: "visible" });
      assert.equal(
        await page.locator("#hosted-source-draft").inputValue(),
        conflictingDraft,
      );
      await page.locator("#hosted-source-reload").click();
      await waitForCondition(
        async () =>
          (await page.locator("#hosted-source-draft").inputValue()) ===
          externalText,
        "discard draft reloads external hosted source",
      );
      await page.locator("#hosted-source-close").click();

      // 3. Hosted checkpoint "Restore copy" opens detached local copy without mutating hosted map
      await openMenuIfCollapsed(page, ".editor-document-menu");
      await page.locator("#show-versions").click();
      const row = page
        .locator("#versions-dialog .version-row")
        .filter({ hasText: "T5 Initial Checkpoint" });
      await row.waitFor({ state: "visible", timeout: 15_000 });
      await row.getByRole("button", { name: "Restore copy" }).click();
      await waitForExportedMap(
        page,
        (src) => src.includes("Tier 5 Build Arena"),
        "Restore copy opens checkpoint local copy",
      );
      const hostedAfterRestore = await mcpToolCall(
        worker.baseUrl,
        ownerToken,
        "tea_maps_get_map",
        { mapId },
      );
      assert.ok(
        String(hostedAfterRestore.source).includes(
          "External Concurrent Update",
        ),
        "Hosted map must remain unchanged after Restore copy",
      );

      // 4. "Continue as local copy" (#hosted-local-copy)
      await page.goto(
        `${worker.baseUrl}/editor?hostedMap=${encodeURIComponent(mapId)}`,
      );
      await waitForHostedLiveEditing(page);
      await openMenuIfCollapsed(page, "#hosted-editor-picker");
      await page.locator("#hosted-local-copy").click();
      await waitForCondition(async () => {
        const status = await page
          .locator("#editor-status")
          .textContent()
          .catch(() => null);
        return Boolean(status && /local copy/i.test(status));
      }, "Continue as local copy detaches editor");
      await addBoxBrush(page);
      await delay(300);
      const hostedAfterLocal = await mcpToolCall(
        worker.baseUrl,
        ownerToken,
        "tea_maps_get_map",
        { mapId },
      );
      assert.equal(
        parseMapSource(String(hostedAfterLocal.source)).document.entities[0]!
          .primitives.length,
        1,
        "Local edits after Continue as local copy must not mutate hosted map",
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
      assert.deepEqual(errors.serverErrors, []);
      assert.deepEqual(errors.failedAssets, []);
    } finally {
      await context.close();
    }
  });

  it("Tier 5-06: replays offline IndexedDB outbox edits on reconnect and detaches conflicting offline edits to local recovery copy", async () => {
    const { worker, browserSession } = await getTier5Context();
    const { projectId, mapId } = await createHostedProjectAndMap(
      worker,
      "tier5-offline.map",
      QUAKE_SAMPLE_WITH_TEX,
    );
    const ownerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "owner",
    );
    const editorJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "editor",
    );
    const ownerCookie = formatCookieHeader(ownerJar);
    const editorCookie = formatCookieHeader(editorJar);
    const accessList = await rpcClient(
      worker.baseUrl,
      ownerCookie,
    ).listProjectAccess(projectId);
    const editorUser = accessList.find((u) => u.username === "editor");
    assert.ok(editorUser);
    await rpcClient(worker.baseUrl, ownerCookie).setProjectMemberRole(
      projectId,
      editorUser.id,
      "editor",
    );

    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      let blockSync = false;
      const activeSockets = new Set<{ close(): void }>();
      await page.routeWebSocket(/\/sync\/maps\/.*\/live/, (ws) => {
        if (blockSync) {
          ws.close();
          return;
        }
        const server = ws.connectToServer();
        activeSockets.add(ws);
        activeSockets.add(server);
        ws.onClose(() => {
          activeSockets.delete(ws);
          activeSockets.delete(server);
        });
        server.onClose(() => {
          activeSockets.delete(ws);
          activeSockets.delete(server);
        });
      });

      const goOffline = async () => {
        blockSync = true;
        await context.setOffline(true);
        for (const s of Array.from(activeSockets)) {
          try {
            s.close();
          } catch {
            // Ignore already-closed WebSocket.
          }
        }
      };

      const goOnline = async () => {
        blockSync = false;
        await context.setOffline(false);
      };

      await loginBrowserUser(page, worker.baseUrl, worker.identity, "owner");
      await page.goto(
        `${worker.baseUrl}/editor?hostedMap=${encodeURIComponent(mapId)}`,
      );
      await waitForHostedLiveEditing(page);

      // 1. Offline outbox replay
      await goOffline();
      await waitForCondition(async () => {
        const text = await page
          .locator("#hosted-presence-toggle")
          .textContent()
          .catch(() => null);
        return Boolean(text && !/Live ·/.test(text));
      }, "editor detects offline state");

      await addBoxBrush(page);
      await waitForExportedMap(
        page,
        (_s, doc) => doc.entities[0]!.primitives.length === 2,
        "offline box brush queued locally",
      );
      await goOnline();
      await waitForHostedLiveEditing(page);
      await waitForCondition(async () => {
        const snap = await rpcClient(
          worker.baseUrl,
          ownerCookie,
        ).getMapSnapshot(mapId);
        return snap.document.entities[0]!.primitives.length === 2;
      }, "offline queued brush replays to server on reconnect");

      // 2. Offline conflicting edit triggers detach recovery
      await goOffline();
      await waitForCondition(async () => {
        const text = await page
          .locator("#hosted-presence-toggle")
          .textContent()
          .catch(() => null);
        return Boolean(text && !/Live ·/.test(text));
      }, "editor detects second offline state");

      // Select all objects and nudge while offline (queues replace-brush against current revision)
      const beforeOfflineDrag = await exportCurrentMapSource(page);
      await openMenuIfCollapsed(page, ".editor-selection-menu");
      await page.locator("#select-all").click();
      await clickControl(
        page,
        page.getByRole("button", { name: "Nudge X positive" }),
        ["#inspector-tab-entity"],
      );
      await waitForExportedMap(
        page,
        (src) => src !== beforeOfflineDrag,
        "offline brush nudge queued locally",
      );

      // Concurrently on server, editor deletes brushes via replaceMapSource so owner's queued replace-brush conflicts
      const serverSnap = await rpcClient(
        worker.baseUrl,
        editorCookie,
      ).getMapSnapshot(mapId);
      const strippedSource = [
        "// Game: Quake",
        "// Format: Standard",
        "{",
        '"classname" "worldspawn"',
        '"message" "Server Stripped Brushes"',
        "}",
        "",
      ].join("\n");
      const replaced = await rpcClient(
        worker.baseUrl,
        editorCookie,
      ).replaceMapSource(projectId, mapId, {
        expectedMapVersion: serverSnap.mapVersion,
        expectedSourceSha256: serverSnap.sourceSha256,
        source: strippedSource,
      });
      assert.equal(replaced.status, "replaced");

      await goOnline();
      await page.reload();
      await waitForCondition(async () => {
        const status = await page
          .locator("#editor-status")
          .textContent()
          .catch(() => null);
        return Boolean(status && /recovery copy/i.test(status));
      }, "conflicting offline outbox detaches into local recovery copy");
      const detachedDoc = parseMapSource(
        await exportCurrentMapSource(page),
      ).document;
      assert.equal(
        detachedDoc.entities[0]!.primitives.length,
        2,
        "Detached recovery copy preserves offline brush edits",
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
    } finally {
      await context.close();
    }
  });

  it("Tier 5-07: enforces OAuth open-redirect guards, error callback, state mismatch/replay, and Sec-Fetch-Site CSRF guard", async () => {
    const { worker } = await getTier5Context();

    // 1. OAuth returnTo open-redirect guards
    for (const evilReturnTo of [
      "//evil.com/phish",
      "/\\evil.com/phish",
      "https://evil.com/phish",
    ]) {
      const jar = new Map<string, string>();
      const start = await fetch(
        `${worker.baseUrl}/auth/login?returnTo=${encodeURIComponent(evilReturnTo)}`,
        { redirect: "manual" },
      );
      assert.ok(start.status === 302 || start.status === 303);
      for (const h of start.headers.getSetCookie()) {
        const pair = h.split(";")[0]!;
        const idx = pair.indexOf("=");
        if (idx > 0) jar.set(pair.slice(0, idx), pair.slice(idx + 1));
      }
      const authLoc = start.headers.get("location");
      assert.ok(authLoc);
      const authResp = await fetch(authLoc, { redirect: "manual" });
      assert.equal(authResp.status, 302);
      const cbLoc = authResp.headers.get("location");
      assert.ok(cbLoc);
      const cbResp = await fetch(cbLoc, {
        redirect: "manual",
        headers: { Cookie: formatCookieHeader(jar) },
      });
      assert.ok(cbResp.status === 302 || cbResp.status === 303);
      assert.equal(cbResp.headers.get("location"), "/");
    }

    // 2. OAuth error= callback branch + replay prevention
    const errorJar = new Map<string, string>();
    const errStart = await fetch(`${worker.baseUrl}/auth/login?returnTo=%2F`, {
      redirect: "manual",
    });
    assert.ok(errStart.status === 302 || errStart.status === 303);
    for (const h of errStart.headers.getSetCookie()) {
      const pair = h.split(";")[0]!;
      const idx = pair.indexOf("=");
      if (idx > 0) errorJar.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
    const errAuthUrl = new URL(errStart.headers.get("location")!);
    const validState = errAuthUrl.searchParams.get("state")!;
    assert.ok(validState);

    // State mismatch -> 400
    const mismatchResp = await fetch(
      `${worker.baseUrl}/auth/callback?code=fake&state=wrong-state`,
      {
        redirect: "manual",
        headers: { Cookie: formatCookieHeader(errorJar) },
      },
    );
    assert.equal(mismatchResp.status, 400);

    // Valid error= callback -> 303 to /?authError=access_denied
    const errCb = await fetch(
      `${worker.baseUrl}/auth/callback?error=access_denied&state=${encodeURIComponent(validState)}`,
      {
        redirect: "manual",
        headers: { Cookie: formatCookieHeader(errorJar) },
      },
    );
    assert.ok(errCb.status === 302 || errCb.status === 303);
    assert.equal(errCb.headers.get("location"), "/?authError=access_denied");

    // Replay of consumed state -> 400
    const replayCb = await fetch(
      `${worker.baseUrl}/auth/callback?error=access_denied&state=${encodeURIComponent(validState)}`,
      {
        redirect: "manual",
        headers: { Cookie: formatCookieHeader(errorJar) },
      },
    );
    assert.equal(replayCb.status, 400);

    // 3. POST /rpc Sec-Fetch-Site: cross-site -> 403
    const crossSiteRpc = await fetch(`${worker.baseUrl}/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "Sec-Fetch-Site": "cross-site",
      },
      body: "[]",
    });
    assert.equal(crossSiteRpc.status, 403);
  });

  it("Tier 5-08: blocks same-origin Stored XSS on HTML resource uploads and SVG/HTML build artifact downloads", async () => {
    const { compiler, worker } = await getTier5Context();
    const editorJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "editor",
    );
    const viewerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "viewer",
    );
    const editorCookie = formatCookieHeader(editorJar);
    const viewerCookie = formatCookieHeader(viewerJar);

    const project = await rpcClient(worker.baseUrl, editorCookie).createProject(
      {
        name: `T5-XSS-${randomUUID().slice(0, 6)}`,
        game: "quake",
      },
    );
    const access = await rpcClient(
      worker.baseUrl,
      editorCookie,
    ).listProjectAccess(project.id);
    const viewerUser = access.find((u) => u.username === "viewer");
    assert.ok(viewerUser);
    await rpcClient(worker.baseUrl, editorCookie).setProjectMemberRole(
      project.id,
      viewerUser.id,
      "viewer",
    );

    const map = await rpcClient(worker.baseUrl, editorCookie).createMap(
      project.id,
      {
        name: "xss-arena",
        format: "quake",
        source: QUAKE_SAMPLE_WITH_TEX,
      },
    );

    // Upload HTML payload claiming text/html; charset=utf-8
    const uploadResp = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(project.id)}/resources/upload?name=${encodeURIComponent("textures/evil.wad")}&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: editorCookie,
          Origin: worker.baseUrl,
          "Content-Type": "text/html; charset=utf-8",
        },
        body: "<script>window.__xss=1</script>",
      },
    );
    assert.equal(uploadResp.status, 201);
    const uploaded = (await uploadResp.json()) as {
      mount: { id: string };
    };

    const resourceResp = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(project.id)}/resources/${encodeURIComponent(uploaded.mount.id)}/content`,
      { headers: { Cookie: viewerCookie } },
    );
    assert.equal(resourceResp.status, 200);
    assert.equal(
      resourceResp.headers.get("content-type"),
      "application/octet-stream",
    );
    assert.equal(resourceResp.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      resourceResp.headers.get("content-security-policy") ?? "",
      /default-src 'none'.*sandbox|sandbox.*default-src 'none'/,
    );
    assert.match(
      resourceResp.headers.get("content-disposition") ?? "",
      /^attachment; filename="evil\.wad"/,
    );

    // Remove the non-WAD XSS fixture and upload a valid WAD2 before compiling the project's map
    await rpcClient(worker.baseUrl, editorCookie).removeResource(
      project.id,
      uploaded.mount.id,
    );
    const validWadResp = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(project.id)}/resources/upload?name=${encodeURIComponent("textures/valid.wad")}&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: editorCookie,
          Origin: worker.baseUrl,
          "Content-Type": "application/octet-stream",
        },
        body: makeMultiTextureWad2([{ name: "tier5tex" }]),
      },
    );
    assert.equal(validWadResp.status, 201);

    // Compiler returns active SVG/HTML mediaTypes on artifacts -> neutralized to application/octet-stream + security headers
    compiler.setMode({
      kind: "ok",
      bspVersion: 29,
      bspMediaType: "image/svg+xml",
      extraArtifacts: [
        {
          name: "report.html",
          kind: "other",
          mediaType: "text/html",
          bytes: new TextEncoder().encode(
            "<html><script>alert(1)</script></html>",
          ),
        },
      ],
    });
    const started = await rpcClient(worker.baseUrl, editorCookie).startBuild(
      map.id,
      { quality: "preview", expectedMapVersion: 0 },
    );

    let finished: {
      status: string;
      result?: {
        artifacts?: readonly {
          name: string;
          kind: string;
          mediaType: string;
          sha256: string;
        }[];
      } | null;
    } | null = null;
    await waitForCondition(async () => {
      const res = await rpcClient(worker.baseUrl, editorCookie).listBuilds(
        map.id,
      );
      const found = res.builds.find((b) => b.id === started.id);
      if (
        found &&
        (found.status === "succeeded" || found.status === "failed")
      ) {
        finished = found;
        return true;
      }
      return false;
    }, "XSS defense build completes");
    assert.equal(finished!.status, "succeeded");
    const artifacts = finished!.result?.artifacts ?? [];
    assert.equal(artifacts.length, 2);

    for (const artifact of artifacts) {
      assert.equal(artifact.mediaType, "application/octet-stream");
      const artResp = await fetch(
        `${worker.baseUrl}/api/maps/${encodeURIComponent(map.id)}/builds/${encodeURIComponent(started.id)}/artifacts/${artifact.sha256}`,
        { headers: { Cookie: viewerCookie } },
      );
      assert.equal(artResp.status, 200);
      assert.equal(
        artResp.headers.get("content-type"),
        "application/octet-stream",
      );
      assert.equal(artResp.headers.get("x-content-type-options"), "nosniff");
      assert.match(
        artResp.headers.get("content-security-policy") ?? "",
        /sandbox/,
      );
      assert.match(
        artResp.headers.get("content-disposition") ?? "",
        /^attachment; filename="/,
      );
    }
    compiler.setMode({ kind: "ok", bspVersion: 29 });
  });

  it("Tier 5-09: executes goldsrc build with WAD3 subsetting and BSP30 validation", async () => {
    const { compiler, worker } = await getTier5Context();
    const outsiderJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "outsider",
    );
    const outsiderCookie = formatCookieHeader(outsiderJar);

    const project = await rpcClient(
      worker.baseUrl,
      outsiderCookie,
    ).createProject({
      name: `T5-GoldSrc-${randomUUID().slice(0, 6)}`,
      game: "goldsrc",
    });

    const goldsrcMap = [
      "// Game: Half-Life",
      "// Format: Valve",
      "{",
      '"classname" "worldspawn"',
      "{",
      "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) gstex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "}",
      "}",
      "{",
      '"classname" "info_player_start"',
      '"origin" "32 32 24"',
      "}",
      "",
    ].join("\n");

    const map = await rpcClient(worker.baseUrl, outsiderCookie).createMap(
      project.id,
      {
        name: "crossfire",
        format: "valve-220",
        source: goldsrcMap,
      },
    );

    const wad3Bytes = makeMultiTextureWad(3, [
      { name: "gstex" },
      { name: "unused" },
    ]);
    const uploadResp = await fetch(
      `${worker.baseUrl}/api/projects/${encodeURIComponent(project.id)}/resources/upload?name=${encodeURIComponent("textures/hl.wad")}&kind=wad`,
      {
        method: "PUT",
        headers: {
          Cookie: outsiderCookie,
          Origin: worker.baseUrl,
          "Content-Type": "application/octet-stream",
        },
        body: wad3Bytes,
      },
    );
    assert.equal(uploadResp.status, 201);

    // Wrong BSP version (29 for goldsrc) fails validation
    compiler.setMode({ kind: "ok", bspVersion: 29 });
    const badBuild = await rpcClient(worker.baseUrl, outsiderCookie).startBuild(
      map.id,
      { quality: "preview", expectedMapVersion: 0 },
    );
    let badResult: {
      status: string;
      result?: { error?: string } | null;
    } | null = null;
    await waitForCondition(async () => {
      const res = await rpcClient(worker.baseUrl, outsiderCookie).listBuilds(
        map.id,
      );
      const found = res.builds.find((b) => b.id === badBuild.id);
      if (
        found &&
        (found.status === "succeeded" || found.status === "failed")
      ) {
        badResult = found;
        return true;
      }
      return false;
    }, "GoldSrc wrong-BSP build settles");
    assert.equal(badResult!.status, "failed");
    assert.match(badResult!.result?.error ?? "", /wrong BSP format/i);

    // Valid BSP30 build succeeds and subsets WAD3
    compiler.requests.length = 0;
    compiler.setMode({ kind: "ok", bspVersion: 30 });
    const okBuild = await rpcClient(worker.baseUrl, outsiderCookie).startBuild(
      map.id,
      { quality: "preview", expectedMapVersion: 0 },
    );
    let okResult: {
      status: string;
      result?: {
        artifacts?: readonly { kind: string; sha256: string }[];
      } | null;
    } | null = null;
    await waitForCondition(async () => {
      const res = await rpcClient(worker.baseUrl, outsiderCookie).listBuilds(
        map.id,
      );
      const found = res.builds.find((b) => b.id === okBuild.id);
      if (
        found &&
        (found.status === "succeeded" || found.status === "failed")
      ) {
        okResult = found;
        return true;
      }
      return false;
    }, "GoldSrc BSP30 build completes");
    assert.equal(okResult!.status, "succeeded");

    const compileCall = compiler.requests.at(-1);
    assert.ok(compileCall);
    const projectWad = compileCall.assets.find(
      (a) => a.name === "project_1.wad",
    );
    assert.ok(projectWad, "GoldSrc compile payload missing subsetted WAD3");
    const subsetBytes = Buffer.from(projectWad.base64, "base64");
    assert.equal(subsetBytes.subarray(0, 4).toString("ascii"), "WAD3");
    assert.ok(subsetBytes.includes(Buffer.from("gstex")));
    assert.equal(subsetBytes.includes(Buffer.from("unused")), false);
    compiler.setMode({ kind: "ok", bspVersion: 29 });
  });

  it('Tier 5-10: executes gower build on map named "My Arena" with game-tree assets, IBSP38 validation, and .gpk zip verification', async () => {
    const { compiler, worker } = await getTier5Context();
    const viewerJar = await loginUserSession(
      worker.baseUrl,
      worker.identity,
      "viewer",
    );
    const viewerCookie = formatCookieHeader(viewerJar);

    const project = await rpcClient(worker.baseUrl, viewerCookie).createProject(
      {
        name: `T5-Gower-${randomUUID().slice(0, 6)}`,
        game: "gower",
      },
    );

    const gowerMap = [
      "// Game: Gower",
      "// Format: Valve",
      "{",
      '"classname" "worldspawn"',
      '"sky" "bluesky"',
      "{",
      "( 0 0 0 ) ( 0 64 0 ) ( 64 0 0 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 64 ) ( 64 0 64 ) ( 0 64 64 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 64 0 0 ) ( 0 0 64 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 64 0 ) ( 0 64 64 ) ( 64 64 0 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 0 0 0 ) ( 0 0 64 ) ( 0 64 0 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "( 64 0 0 ) ( 64 64 0 ) ( 64 0 64 ) stone [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1",
      "}",
      "}",
      "{",
      '"classname" "info_player_start"',
      '"origin" "32 32 24"',
      "}",
      "",
    ].join("\n");

    const map = await rpcClient(worker.baseUrl, viewerCookie).createMap(
      project.id,
      {
        name: "My Arena",
        format: "valve-220",
        source: gowerMap,
      },
    );

    const stonePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);
    const stoneWalJson = new TextEncoder().encode(
      JSON.stringify({ width: 64, height: 64 }),
    );
    const skyTgaBytes = new Map<string, Uint8Array>();

    const uploadAsset = async (
      name: string,
      kind: string,
      bytes: Uint8Array,
      contentType: string,
    ) => {
      const resp = await fetch(
        `${worker.baseUrl}/api/projects/${encodeURIComponent(project.id)}/resources/upload?name=${encodeURIComponent(name)}&kind=${encodeURIComponent(kind)}`,
        {
          method: "PUT",
          headers: {
            Cookie: viewerCookie,
            Origin: worker.baseUrl,
            "Content-Type": contentType,
          },
          body: new Uint8Array(bytes),
        },
      );
      assert.equal(resp.status, 201, `Upload failed for ${name}`);
    };

    await uploadAsset("textures/stone.png", "png", stonePng, "image/png");
    await uploadAsset(
      "textures/stone.wal_json",
      "wal_json",
      stoneWalJson,
      "application/json",
    );
    for (const [idx, face] of ["rt", "lf", "ft", "bk", "up", "dn"].entries()) {
      const tga = new Uint8Array(22);
      tga[2] = 2;
      tga[18] = idx + 10;
      const assetPath = `env/bluesky${face}.tga`;
      skyTgaBytes.set(assetPath, tga);
      await uploadAsset(assetPath, "tga", tga, "image/tga");
    }

    compiler.requests.length = 0;
    compiler.setMode({ kind: "ok", bspVersion: 38 });
    const started = await rpcClient(worker.baseUrl, viewerCookie).startBuild(
      map.id,
      { quality: "preview", expectedMapVersion: 0 },
    );

    let gowerResult: {
      status: string;
      result?: {
        error?: string;
        artifacts?: readonly {
          name: string;
          kind: string;
          mediaType: string;
          sha256: string;
          size: number;
        }[];
      } | null;
    } | null = null;
    await waitForCondition(async () => {
      const res = await rpcClient(worker.baseUrl, viewerCookie).listBuilds(
        map.id,
      );
      const found = res.builds.find((b) => b.id === started.id);
      if (
        found &&
        (found.status === "succeeded" || found.status === "failed")
      ) {
        gowerResult = found;
        return true;
      }
      return false;
    }, "Gower IBSP38 build completes");

    assert.equal(
      gowerResult!.status,
      "succeeded",
      `Expected gower build to succeed, got: ${gowerResult!.result?.error}`,
    );
    const artifacts = gowerResult!.result?.artifacts ?? [];
    const pkgArtifact = artifacts.find((a) => a.kind === "package");
    assert.ok(pkgArtifact, "Expected .gpk package artifact");
    assert.equal(pkgArtifact.name, "my-arena.gpk");
    assert.equal(pkgArtifact.mediaType, "application/zip");

    const pkgResp = await fetch(
      `${worker.baseUrl}/api/maps/${encodeURIComponent(map.id)}/builds/${encodeURIComponent(started.id)}/artifacts/${pkgArtifact.sha256}`,
      { headers: { Cookie: viewerCookie } },
    );
    assert.equal(pkgResp.status, 200);
    assert.equal(pkgResp.headers.get("content-type"), "application/zip");
    assert.equal(pkgResp.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      pkgResp.headers.get("content-security-policy") ?? "",
      /sandbox/,
    );
    assert.equal(
      pkgResp.headers.get("content-disposition"),
      'attachment; filename="my-arena.gpk"',
    );

    const zipBytes = new Uint8Array(await pkgResp.arrayBuffer());
    const entries = unzipSync(zipBytes);
    assert.ok(
      entries["maps/my-arena.bsp"],
      "Missing maps/my-arena.bsp in .gpk",
    );
    assert.equal(
      Buffer.from(entries["maps/my-arena.bsp"].subarray(0, 4)).toString(
        "ascii",
      ),
      "IBSP",
    );
    assert.equal(
      new DataView(
        entries["maps/my-arena.bsp"].buffer,
        entries["maps/my-arena.bsp"].byteOffset,
        entries["maps/my-arena.bsp"].byteLength,
      ).getUint32(4, true),
      38,
    );
    assert.deepEqual(entries["textures/stone.png"], stonePng);
    assert.deepEqual(entries["textures/stone.wal_json"], stoneWalJson);
    for (const [assetPath, expectedBytes] of skyTgaBytes.entries()) {
      assert.deepEqual(entries[assetPath], expectedBytes);
    }
    compiler.setMode({ kind: "ok", bspVersion: 29 });
  });
});
