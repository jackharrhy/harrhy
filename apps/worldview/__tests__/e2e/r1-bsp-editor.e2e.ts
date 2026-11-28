import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  createBoxBrush,
  createSequentialIdFactory,
  createStarterDocument,
  insertBrush,
  parseMapSource,
  serializeMap,
  type MapDocument,
} from "@harrhy/maps-editor/core";
import type { Locator, Page } from "playwright";
import {
  launchGpuBrowser,
  loginBrowserUser,
  loginUserSession,
  mcpToolCall,
  startWorldviewWorker,
  type GpuBrowserSession,
  type WorldviewWorkerHandle,
} from "./lib/harness.ts";

interface EditorTestContext {
  readonly worker: WorldviewWorkerHandle;
  readonly browserSession: GpuBrowserSession;
}

let contextPromise: Promise<EditorTestContext> | null = null;

function getTestContext(): Promise<EditorTestContext> {
  contextPromise ??= (async () => {
    const worker = await startWorldviewWorker();
    try {
      const browserSession = await launchGpuBrowser({ webgpu: true });
      return { worker, browserSession };
    } catch (error) {
      await worker.stop();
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

async function readAllIdbState(page: Page): Promise<string> {
  return page.evaluate(async () => {
    if (!("databases" in indexedDB)) return "";
    const dbs = await indexedDB.databases();
    const out: Record<string, unknown> = {};
    for (const info of dbs) {
      if (!info.name) continue;
      const dbData = await new Promise<Record<string, unknown[]>>((resolve) => {
        const req = indexedDB.open(info.name!);
        req.addEventListener("error", () => resolve({}), { once: true });
        req.addEventListener(
          "success",
          () => {
            const db = req.result;
            const stores: Record<string, unknown[]> = {};
            const names = [...db.objectStoreNames];
            if (names.length === 0) {
              db.close();
              resolve(stores);
              return;
            }
            const tx = db.transaction(names, "readonly");
            tx.addEventListener(
              "complete",
              () => {
                db.close();
                resolve(stores);
              },
              { once: true },
            );
            tx.addEventListener(
              "error",
              () => {
                db.close();
                resolve(stores);
              },
              { once: true },
            );
            for (const storeName of names) {
              const getAll = tx.objectStore(storeName).getAll();
              getAll.addEventListener(
                "success",
                () => {
                  stores[storeName] = getAll.result as unknown[];
                },
                { once: true },
              );
            }
          },
          { once: true },
        );
      });
      out[info.name] = dbData;
    }
    return JSON.stringify(out);
  });
}

async function hasPersistedDraftBrushCount(
  page: Page,
  expectedBrushCount: number,
): Promise<boolean> {
  const raw = await readAllIdbState(page);
  if (!raw) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object") return false;
  const db = (parsed as Record<string, unknown>)["tea-maps-editor"];
  if (!db || typeof db !== "object") return false;
  const drafts = (db as Record<string, unknown>)["drafts"];
  if (!Array.isArray(drafts)) return false;
  return drafts.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const workingSource = (entry as { readonly workingSource?: unknown })
      .workingSource;
    if (typeof workingSource !== "string") return false;
    try {
      return (
        parseMapSource(workingSource).document.entities[0]?.primitives
          .length === expectedBrushCount
      );
    } catch {
      return false;
    }
  });
}

async function hasVisibleViewerBadge(page: Page): Promise<boolean> {
  const candidates = page.getByText(/\bviewer\b|read-?only/i);
  const count = await candidates.count();
  for (let i = 0; i < count; i += 1) {
    const candidate = candidates.nth(i);
    if (!(await candidate.isVisible().catch(() => false))) continue;
    const isRoleBadge = await candidate
      .evaluate((el) => {
        if (el.closest('a, nav, a[href="/viewer"]')) return false;
        const text = (el.textContent ?? "").trim();
        if (/^viewer observer$/i.test(text)) return false;
        return /\bviewer\b|read-?only/i.test(text);
      })
      .catch(() => false);
    if (isRoleBadge) return true;
  }
  return false;
}

async function waitForRouteSettled(page: Page): Promise<void> {
  await page.waitForFunction(
    () => document.readyState === "complete",
    undefined,
    {
      timeout: 15_000,
    },
  );
  await page
    .locator(
      'canvas[aria-label="Perspective map viewport"], #perspective, tea-map-view, #projects-login, #projects-create, main',
    )
    .first()
    .waitFor({ state: "visible", timeout: 15_000 });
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
  const downloadBtn = page
    .getByRole("button", { name: /download \.map|export \.map/i })
    .or(page.locator("#download-map"))
    .first();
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

async function importMapSource(
  page: Page,
  filename: string,
  source: string,
): Promise<void> {
  await openMenuIfCollapsed(page, ".editor-document-menu");
  const openBtn = page
    .getByRole("button", { name: /open \.map/i })
    .or(page.locator("#open-map-button"))
    .first();
  if ((await openBtn.count()) > 0) {
    await waitForCondition(
      async () => !(await openBtn.isDisabled()),
      "#open-map-button enabled",
      15_000,
      50,
    );
  }
  const fileInput = page
    .locator('input[type="file"][accept*=".map"]')
    .or(page.locator("#open-map"))
    .first();
  await fileInput.waitFor({ state: "attached", timeout: 15_000 });
  await fileInput.setInputFiles({
    name: filename,
    mimeType: "text/plain",
    buffer: Buffer.from(source, "utf8"),
  });
}

async function addBoxBrush(page: Page): Promise<void> {
  await clickControl(
    page,
    page
      .getByRole("button", { name: /add box|create box|box brush/i })
      .or(page.locator("#add-box")),
    ["#inspector-tab-entity", ".editor-more-tools"],
  );
}

async function addPointEntity(
  page: Page,
  classname: string,
  origin: readonly [number, number, number],
): Promise<void> {
  await openMenuIfCollapsed(page, "#inspector-tab-entity");
  await openMenuIfCollapsed(page, ".editor-more-tools");
  const classInput = page
    .locator("#point-entity-classname")
    .or(page.getByRole("textbox", { name: /point entity/i }))
    .or(page.getByRole("combobox", { name: /point entity/i }))
    .first();
  await classInput.waitFor({ state: "visible", timeout: 15_000 });
  await classInput.fill(classname);

  const axisIds = ["#point-origin-x", "#point-origin-y", "#point-origin-z"];
  for (let i = 0; i < 3; i += 1) {
    const axisInput = page.locator(axisIds[i]!);
    if ((await axisInput.count()) > 0) {
      await axisInput.fill(String(origin[i]!));
    }
  }
  await clickControl(
    page,
    page
      .getByRole("button", { name: /add point|create entity/i })
      .or(page.locator("#add-point-entity")),
  );
}

async function createHostedProjectAndMap(
  worker: WorldviewWorkerHandle,
  mapName: string,
  initialSource?: string,
  format: "quake" | "valve-220" = "quake",
): Promise<{ readonly projectId: string; readonly mapId: string }> {
  assert.ok(worker.identity, "Managed identity server required");
  await loginUserSession(worker.baseUrl, worker.identity, "owner");
  const token = worker.identity.mintAccessToken("owner");
  const projRes = await mcpToolCall(
    worker.baseUrl,
    token,
    "tea_maps_create_project",
    { name: `Editor-Proj-${randomUUID().slice(0, 6)}`, game: "quake" },
  );
  const projectId = (projRes.project as { readonly id: string }).id;
  const mapRes = await mcpToolCall(
    worker.baseUrl,
    token,
    "tea_maps_create_map",
    {
      projectId,
      name: mapName,
      format,
      ...(initialSource ? { source: initialSource } : {}),
    },
  );
  const mapId = (mapRes.map as { readonly id: string }).id;
  return { projectId, mapId };
}

describe("Tier 1: R1.5 Core Hellforge BSP Editor Coverage", () => {
  it("R1.5-T1-01: /editor initializes WebGPU device and four labeled viewports", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      const gpuValid = await page.evaluate(async () => {
        const adapter = await navigator.gpu?.requestAdapter();
        if (!adapter) return false;
        const device = await adapter.requestDevice();
        const lost = await Promise.race([
          device.lost.then(() => true),
          new Promise<boolean>((resolveLost) =>
            setTimeout(() => resolveLost(false), 500),
          ),
        ]);
        device.destroy();
        return !lost;
      });
      assert.equal(gpuValid, true, "WebGPU software adapter unavailable");

      for (const selector of [
        'canvas[aria-label="Perspective map viewport"], #perspective',
        'canvas[aria-label="Top map viewport"], #xy',
        'canvas[aria-label="Front map viewport"], #xz',
        'canvas[aria-label="Side map viewport"], #yz',
      ]) {
        const canvas = page.locator(selector).first();
        await canvas.waitFor({ state: "visible", timeout: 15_000 });
        const box = await canvas.boundingBox();
        assert.ok(
          box && box.width > 50 && box.height > 50,
          `Invalid viewport bounds for ${selector}`,
        );
      }
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.5-T1-02: creating and dragging a box brush updates canonical .map brush geometry", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      await page
        .locator("#perspective-only:not([disabled])")
        .waitFor({ state: "visible", timeout: 15_000 });
      const beforeText = await exportCurrentMapSource(page);
      const beforeBrushes =
        parseMapSource(beforeText).document.entities[0]!.primitives.length;

      await addBoxBrush(page);
      const { source: afterCreateText } = await waitForExportedMap(
        page,
        (_src, doc) => doc.entities[0]!.primitives.length === beforeBrushes + 1,
        "box brush added to exported .map",
      );

      const topCanvas = page
        .locator('canvas[aria-label="Top map viewport"], #xy')
        .first();
      const box = await topCanvas.boundingBox();
      assert.ok(box, "Missing top viewport bounds");
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.click(cx, cy);
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 48, cy + 16, { steps: 6 });
      await page.mouse.up();

      const { source: afterDragText } = await waitForExportedMap(
        page,
        (src) => src !== afterCreateText,
        "viewport drag updates exported .map coordinates",
      );
      assert.notEqual(
        afterDragText,
        afterCreateText,
        "Viewport drag should update exported .map coordinates",
      );
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.5-T1-03: creating a point entity (light) persists classname and origin in exported .map", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      await addPointEntity(page, "light", [128, 64, 96]);

      const { document: parsed } = await waitForExportedMap(
        page,
        (_src, doc) =>
          doc.entities.some(
            (entity) => entity.properties.classname === "light",
          ),
        "light point entity persisted in exported .map",
      );
      const light = parsed.entities.find(
        (entity) => entity.properties.classname === "light",
      );
      assert.ok(light, "Expected light point entity in exported .map");
      assert.equal(light.properties.origin, "128 64 96");
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.5-T1-04: undo and redo accurately revert and restore brush edits", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      const baseline = await exportCurrentMapSource(page);
      const baselineCount =
        parseMapSource(baseline).document.entities[0]!.primitives.length;

      await addBoxBrush(page);
      await waitForExportedMap(
        page,
        (_src, doc) => doc.entities[0]!.primitives.length === baselineCount + 1,
        "addBoxBrush increases primitive count",
      );

      await clickControl(
        page,
        page.getByRole("button", { name: /^undo$/i }).or(page.locator("#undo")),
      );
      await waitForExportedMap(
        page,
        (_src, doc) => doc.entities[0]!.primitives.length === baselineCount,
        "undo reverts primitive count",
      );

      await clickControl(
        page,
        page.getByRole("button", { name: /^redo$/i }).or(page.locator("#redo")),
      );
      await waitForExportedMap(
        page,
        (_src, doc) => doc.entities[0]!.primitives.length === baselineCount + 1,
        "redo restores primitive count",
      );
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.5-T1-05: .map export and re-import round-trips brushes and entities via parseMapSource", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      const starter = createStarterDocument();
      const ids = createSequentialIdFactory("roundtrip");
      const customDoc = insertBrush(
        starter,
        starter.entities[0]!.id,
        createBoxBrush([160, 160, 0], [224, 224, 64], "ROUNDTRIP_TEX", ids),
      );
      const sourceText = serializeMap(customDoc);

      await importMapSource(page, "roundtrip.map", sourceText);
      const { document: parsed } = await waitForExportedMap(
        page,
        (src, doc) =>
          src.includes("ROUNDTRIP_TEX") &&
          doc.entities[0]!.primitives.length ===
            customDoc.entities[0]!.primitives.length,
        "imported .map round-trips cleanly",
      );
      assert.equal(
        parsed.entities[0]!.primitives.length,
        customDoc.entities[0]!.primitives.length,
      );
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.5-T1-06: hosted /editor?hostedMap=... syncs edits across two editors and survives reload", async () => {
    const { worker, browserSession } = await getTestContext();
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
        "collab.map",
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

      const beforeCount = parseMapSource(
        await exportCurrentMapSource(ownerTab.page),
      ).document.entities[0]!.primitives.length;

      await editorTab.page.bringToFront();
      await addBoxBrush(editorTab.page);

      // Owner receives collaborative edit live without reload.
      await waitForExportedMap(
        ownerTab.page,
        (_src, doc) => doc.entities[0]!.primitives.length === beforeCount + 1,
        "owner receives collaborative brush edit live",
      );

      await ownerTab.page.reload();
      await waitForRouteSettled(ownerTab.page);
      await waitForHostedLiveEditing(ownerTab.page);
      await waitForExportedMap(
        ownerTab.page,
        (_src, doc) => doc.entities[0]!.primitives.length === beforeCount + 1,
        "collaborative brush edit survives reload",
      );
    } finally {
      await ownerTab.context.close();
      await editorTab.context.close();
    }
  });
});

describe("Tier 2: R1.4 Runtime CSP & R1.5 Editor Boundary Cases", () => {
  it("R1.4-T2-01: all document routes return HTTP 200 with strict nonce CSP", async () => {
    const { worker } = await getTestContext();
    for (const routePath of [
      "/",
      "/viewer",
      "/editor",
      "/new-map",
      "/projects",
    ]) {
      const response = await fetch(`${worker.baseUrl}${routePath}`);
      assert.equal(
        response.status,
        200,
        `${routePath} returned ${response.status}`,
      );
      const policy = response.headers.get("content-security-policy") ?? "";
      assert.match(
        policy,
        /script-src[^;]*'nonce-/i,
        `${routePath} missing script nonce CSP`,
      );
      assert.match(
        policy,
        /object-src\s+'none'/i,
        `${routePath} missing object-src 'none'`,
      );
      assert.match(
        policy,
        /base-uri\s+'none'/i,
        `${routePath} missing base-uri 'none'`,
      );
    }
  });

  it("R1.4-T2-02: /editor and /projects load zero legacy island scripts, zero CSP errors, and zero failed assets", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    const islandRequests: string[] = [];
    page.on("request", (req) => {
      if (/editor-[^/]+-(?:bridge|panel)/.test(req.url())) {
        islandRequests.push(req.url());
      }
    });
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      await waitForRouteSettled(page);
      await page.goto(`${worker.baseUrl}/projects`);
      await waitForRouteSettled(page);

      assert.deepEqual(
        islandRequests,
        [],
        "Legacy editor island script requested",
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
      assert.deepEqual(errors.failedAssets, []);
      assert.deepEqual(errors.serverErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.4-T2-03: nonexistent /assets/* path returns 404 without 500 server error", async () => {
    const { worker } = await getTestContext();
    const res = await fetch(
      `${worker.baseUrl}/assets/nonexistent-island-chunk.js`,
    );
    assert.equal(res.status, 404);
  });

  it("R1.4-T2-04: multi-page navigation across /projects, /editor, /viewer, and /new-map produces zero errors", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      for (const path of ["/projects", "/editor", "/viewer", "/new-map"]) {
        const res = await page.goto(`${worker.baseUrl}${path}`);
        assert.ok(res && res.status() === 200, `Navigation to ${path} failed`);
        await waitForRouteSettled(page);
      }
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
      assert.deepEqual(errors.serverErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.4-T2-05: /editor runtime dispatches zero legacy tea-maps-*-bridge-ready or tea-maps-*-state events", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page } = await browserSession.newTrackedPage();
    try {
      await page.addInitScript(() => {
        const captured: string[] = [];
        const origDispatch = window.dispatchEvent.bind(window);
        window.dispatchEvent = (event: Event) => {
          if (/^tea-maps-[a-z0-9-]+-(?:bridge-ready|state)$/.test(event.type)) {
            captured.push(event.type);
          }
          return origDispatch(event);
        };
        (window as unknown as { e2eIslandEvents: string[] }).e2eIslandEvents =
          captured;
      });
      await page.goto(`${worker.baseUrl}/editor`);
      await waitForRouteSettled(page);
      const events = await page.evaluate(
        () =>
          (window as unknown as { e2eIslandEvents: string[] }).e2eIslandEvents,
      );
      assert.deepEqual(
        events,
        [],
        `Legacy CustomEvent island bridges fired at runtime: ${events.join(", ")}`,
      );
    } finally {
      await context.close();
    }
  });

  it("R1.5-T2-01: importing malformed .map text reports error gracefully and leaves editor functional", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      const beforeSource = await exportCurrentMapSource(page);
      const beforeCount =
        parseMapSource(beforeSource).document.entities[0]!.primitives.length;

      await importMapSource(
        page,
        "broken.map",
        '{\n"classname" "worldspawn"\n{ unclosed garbage ((( \n',
      );
      await waitForCondition(async () => {
        const statusText = await page
          .locator("#editor-status")
          .textContent()
          .catch(() => null);
        return Boolean(
          statusText &&
          /expected\s*'\{'|error|invalid|failed|parse|unclosed|unterminated/i.test(
            statusText,
          ),
        );
      }, "malformed .map error reported in #editor-status");
      assert.deepEqual(errors.pageErrors, []);

      // Editor remains responsive and preserves valid previous document.
      const afterSource = await exportCurrentMapSource(page);
      assert.ok(parseMapSource(afterSource).document.entities.length >= 1);
      assert.equal(
        parseMapSource(afterSource).document.entities[0]!.primitives.length,
        beforeCount,
      );
    } finally {
      await context.close();
    }
  });

  it("R1.5-T2-02: local /editor edit persists as IndexedDB draft across browser reload", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      const beforeCount = parseMapSource(await exportCurrentMapSource(page))
        .document.entities[0]!.primitives.length;

      await addBoxBrush(page);
      await waitForExportedMap(
        page,
        (_src, doc) => doc.entities[0]!.primitives.length === beforeCount + 1,
        "local edit committed before reload",
      );
      await waitForCondition(
        async () => hasPersistedDraftBrushCount(page, beforeCount + 1),
        "IndexedDB draft with added brush persisted before reload",
      );
      await page.reload();
      await waitForRouteSettled(page);

      const { document: afterReloadDoc } = await waitForExportedMap(
        page,
        (_src, doc) => doc.entities[0]!.primitives.length === beforeCount + 1,
        "IndexedDB draft restored after reload",
      );
      assert.equal(
        afterReloadDoc.entities[0]!.primitives.length,
        beforeCount + 1,
      );
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.5-T2-03: hosted /editor?hostedMap=... in viewer role prevents mutating hosted map", async () => {
    const { worker, browserSession } = await getTestContext();
    const ownerTab = await browserSession.newTrackedPage();
    const viewerTab = await browserSession.newTrackedPage();
    try {
      await loginBrowserUser(
        ownerTab.page,
        worker.baseUrl,
        worker.identity,
        "owner",
      );
      await loginBrowserUser(
        viewerTab.page,
        worker.baseUrl,
        worker.identity,
        "viewer",
      );

      const { projectId, mapId } = await createHostedProjectAndMap(
        worker,
        "readonly.map",
      );
      await ownerTab.page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId)}/access`,
      );
      const combo = ownerTab.page.getByRole("combobox", {
        name: /Viewer Observer/i,
      });
      await combo.waitFor({ timeout: 15_000 });
      await combo.selectOption("viewer");
      await ownerTab.page
        .locator(".project-row", { hasText: /Viewer Observer/i })
        .getByRole("button", { name: /^(Add|Update)$/i })
        .click();
      await ownerTab.page.getByText(/2 members/i).waitFor({ timeout: 15_000 });

      await viewerTab.page.goto(
        `${worker.baseUrl}/editor?hostedMap=${encodeURIComponent(mapId)}`,
      );
      await viewerTab.page
        .locator('canvas[aria-label="Perspective map viewport"], #perspective')
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });
      await openMenuIfCollapsed(viewerTab.page, "#inspector-tab-entity");
      await openMenuIfCollapsed(viewerTab.page, ".editor-more-tools");

      const addBoxBtn = viewerTab.page
        .getByRole("button", { name: /add box|create box|box brush/i })
        .or(viewerTab.page.locator("#add-box"))
        .first();

      await waitForCondition(async () => {
        if ((await addBoxBtn.count()) > 0) {
          return await addBoxBtn.isDisabled();
        }
        return await hasVisibleViewerBadge(viewerTab.page);
      }, "viewer role restriction applied in hosted editor");

      if ((await addBoxBtn.count()) > 0) {
        assert.equal(
          await addBoxBtn.isDisabled(),
          true,
          "Viewer role should not have enabled geometry mutation controls",
        );
      } else {
        assert.equal(
          await hasVisibleViewerBadge(viewerTab.page),
          true,
          "Expected visible non-nav viewer/read-only badge when geometry mutation controls are hidden",
        );
      }

      assert.ok(worker.identity);
      const token = worker.identity.mintAccessToken("owner");
      const snap = await mcpToolCall(
        worker.baseUrl,
        token,
        "tea_maps_get_map",
        {
          mapId,
        },
      );
      assert.equal(snap.mapVersion, 0);
    } finally {
      await ownerTab.context.close();
      await viewerTab.context.close();
    }
  });

  it("R1.5-T2-04: viewer /viewer?example=quake and ?example=goldsrc render tea-map-view cleanly", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/viewer?example=quake`);
      await page.locator("tea-map-view").waitFor({ timeout: 15_000 });
      await page.waitForFunction(
        () =>
          Boolean(
            (
              document.querySelector("tea-map-view") as {
                readonly viewer?: { readonly world?: unknown };
              } | null
            )?.viewer?.world,
          ),
        undefined,
        { timeout: 15_000 },
      );

      await page.goto(`${worker.baseUrl}/viewer?example=goldsrc`);
      await page.waitForFunction(
        () =>
          (
            document.querySelector("tea-map-view") as {
              readonly viewer?: {
                readonly diagnostics?: { readonly format?: string };
              };
            } | null
          )?.viewer?.diagnostics?.format === "goldsrc-bsp30",
        undefined,
        { timeout: 15_000 },
      );
      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
    } finally {
      await context.close();
    }
  });

  it("R1.5-T2-05: rapid consecutive brush edits keep exported .map parseable with zero pageerror", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await page.goto(`${worker.baseUrl}/editor`);
      const baselineCount = parseMapSource(await exportCurrentMapSource(page))
        .document.entities[0]!.primitives.length;

      for (let i = 0; i < 4; i += 1) {
        await addBoxBrush(page);
      }

      const { document: parsed } = await waitForExportedMap(
        page,
        (_src, doc) => doc.entities[0]!.primitives.length === baselineCount + 4,
        "4 rapid consecutive brush edits reflected in exported .map",
      );
      assert.equal(parsed.entities[0]!.primitives.length, baselineCount + 4);
      assert.deepEqual(errors.pageErrors, []);
    } finally {
      await context.close();
    }
  });
});

describe("Tier 3: R1.4+R1.5 Cross-Feature Pairwise Interactions", () => {
  it("R1.4+R1.5-T3-01: local .map import -> hosted map upload/collab -> peer edit -> .map export", async () => {
    const { worker, browserSession } = await getTestContext();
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

      const starter = createStarterDocument();
      const ids = createSequentialIdFactory("seed");
      const seededDoc = insertBrush(
        starter,
        starter.entities[0]!.id,
        createBoxBrush([0, 0, 0], [64, 64, 64], "SEED_TEX", ids),
      );
      const { projectId, mapId } = await createHostedProjectAndMap(
        worker,
        "seeded-collab.map",
        serializeMap(seededDoc),
        "valve-220",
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

      await addPointEntity(editorTab.page, "light", [32, 32, 80]);
      const { source: exported, document: parsed } = await waitForExportedMap(
        ownerTab.page,
        (src, doc) =>
          src.includes("SEED_TEX") &&
          doc.entities.some((e) => e.properties.classname === "light"),
        "owner observes peer point entity edit live",
      );
      assert.ok(exported.includes("SEED_TEX"));
      assert.ok(
        parsed.entities.some((e) => e.properties.classname === "light"),
      );
      assert.deepEqual(ownerTab.errors.pageErrors, []);
      assert.deepEqual(ownerTab.errors.cspErrors, []);
      assert.deepEqual(ownerTab.errors.failedAssets, []);
      assert.deepEqual(ownerTab.errors.serverErrors, []);
      assert.deepEqual(editorTab.errors.pageErrors, []);
      assert.deepEqual(editorTab.errors.cspErrors, []);
      assert.deepEqual(editorTab.errors.failedAssets, []);
      assert.deepEqual(editorTab.errors.serverErrors, []);
    } finally {
      await ownerTab.context.close();
      await editorTab.context.close();
    }
  });

  it("R1.5-T3-02: end-to-end navigation /projects -> /projects/:id -> /editor?hostedMap=... -> /viewer?example=quake", async () => {
    const { worker, browserSession } = await getTestContext();
    const { context, page, errors } = await browserSession.newTrackedPage();
    try {
      await loginBrowserUser(page, worker.baseUrl, worker.identity, "owner");
      const { projectId, mapId } = await createHostedProjectAndMap(
        worker,
        "nav.map",
      );

      await page.goto(
        `${worker.baseUrl}/projects/${encodeURIComponent(projectId)}`,
      );
      await page.getByText("nav.map").waitFor({ timeout: 15_000 });
      await page.goto(
        `${worker.baseUrl}/editor?hostedMap=${encodeURIComponent(mapId)}`,
      );
      await page
        .locator('canvas[aria-label="Perspective map viewport"], #perspective')
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });
      await waitForHostedLiveEditing(page);
      await page.goto(`${worker.baseUrl}/viewer?example=quake`);
      await page.locator("tea-map-view").waitFor({ timeout: 15_000 });

      assert.deepEqual(errors.pageErrors, []);
      assert.deepEqual(errors.cspErrors, []);
      assert.deepEqual(errors.failedAssets, []);
      assert.deepEqual(errors.serverErrors, []);
    } finally {
      await context.close();
    }
  });
});

describe("Tier 4: R1.4–R1.5 Real-World End-to-End Mapper Scenarios", () => {
  it("T4-R1-03: production build (scripts/build.mjs) loads hashed chunks under strict nonce CSP across all routes", async () => {
    if (contextPromise !== null) {
      const existing = await contextPromise.catch(() => null);
      contextPromise = null;
      if (existing) {
        await existing.browserSession.close();
        await existing.worker.stop();
      }
    }
    const prodWorker = await startWorldviewWorker({ buildMode: "prod" });
    const prodBrowser = await launchGpuBrowser({ webgpu: true });
    try {
      const { context, page, errors } = await prodBrowser.newTrackedPage();
      const hashedChunks: string[] = [];
      const legacyIslandRequests: string[] = [];
      page.on("request", (req) => {
        if (/\/editor-[^/]+-(?:bridge|panel)/i.test(req.url())) {
          legacyIslandRequests.push(req.url());
        }
      });
      page.on("response", (res) => {
        const pathname = new URL(res.url()).pathname;
        if (
          res.status() === 200 &&
          /^\/assets\/[a-zA-Z0-9_-]+-[A-Z0-9]{8}\.js$/.test(pathname)
        ) {
          hashedChunks.push(pathname);
        }
      });
      try {
        for (const path of [
          "/",
          "/projects",
          "/editor",
          "/viewer",
          "/new-map",
        ]) {
          const response = await page.goto(`${prodWorker.baseUrl}${path}`);
          assert.ok(
            response && response.status() === 200,
            `${path} failed in prod build`,
          );
          const cspHeader = response.headers()["content-security-policy"] ?? "";
          assert.match(cspHeader, /'nonce-/i);
          assert.match(cspHeader, /object-src\s+'none'/i);
          assert.match(cspHeader, /base-uri\s+'none'/i);
          await waitForRouteSettled(page);
        }
        assert.ok(
          hashedChunks.length > 0,
          "Expected at least one hashed /assets/*-<HASH>.js chunk loaded with HTTP 200",
        );
        assert.deepEqual(legacyIslandRequests, []);
        assert.deepEqual(errors.pageErrors, []);
        assert.deepEqual(errors.cspErrors, []);
        assert.deepEqual(errors.failedAssets, []);
        assert.deepEqual(errors.serverErrors, []);
      } finally {
        await context.close();
      }
    } finally {
      await prodBrowser.close();
      await prodWorker.stop();
    }
  });

  it("T4-R1-04: complete mapper session (OAuth -> project/map -> multi-editor viewport drag & undo/redo -> checkpoint -> Worker restart -> .map export)", async () => {
    const { worker, browserSession } = await getTestContext();
    assert.ok(worker.managed, "T4-R1-04 requires managed wrangler dev");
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
        "session.map",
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

      const initialCount = parseMapSource(
        await exportCurrentMapSource(ownerTab.page),
      ).document.entities[0]!.primitives.length;

      // Owner adds brush + drags in top viewport.
      await addBoxBrush(ownerTab.page);
      const { source: afterBrushSource } = await waitForExportedMap(
        ownerTab.page,
        (_src, doc) => doc.entities[0]!.primitives.length === initialCount + 1,
        "owner box brush added before drag",
      );
      const topCanvas = ownerTab.page
        .locator('canvas[aria-label="Top map viewport"], #xy')
        .first();
      const box = await topCanvas.boundingBox();
      assert.ok(box);
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await ownerTab.page.mouse.click(cx, cy);
      await ownerTab.page.mouse.move(cx, cy);
      await ownerTab.page.mouse.down();
      await ownerTab.page.mouse.move(cx + 32, cy, { steps: 5 });
      await ownerTab.page.mouse.up();

      const { source: afterDragSource } = await waitForExportedMap(
        ownerTab.page,
        (src, doc) =>
          src !== afterBrushSource &&
          doc.entities[0]!.primitives.length === initialCount + 1,
        "owner viewport drag updates exported .map coordinates",
      );
      assert.notEqual(afterDragSource, afterBrushSource);
      await waitForExportedMap(
        editorTab.page,
        (src) => src === afterDragSource,
        "editor observes owner viewport drag coordinates live",
      );

      // Editor adds point entity, undoes, redoes.
      await addPointEntity(editorTab.page, "light", [64, 64, 128]);
      await waitForExportedMap(
        editorTab.page,
        (_src, doc) =>
          doc.entities.some((e) => e.properties.classname === "light"),
        "editor light entity added before undo",
      );
      await clickControl(
        editorTab.page,
        editorTab.page
          .getByRole("button", { name: /^undo$/i })
          .or(editorTab.page.locator("#undo")),
      );
      await waitForExportedMap(
        editorTab.page,
        (_src, doc) =>
          !doc.entities.some((e) => e.properties.classname === "light"),
        "editor undo removes light entity",
      );
      await clickControl(
        editorTab.page,
        editorTab.page
          .getByRole("button", { name: /^redo$/i })
          .or(editorTab.page.locator("#redo")),
      );
      await waitForExportedMap(
        editorTab.page,
        (_src, doc) =>
          doc.entities.some((e) => e.properties.classname === "light"),
        "editor redo restores light entity",
      );

      const { source: beforeSource, document: beforeParsed } =
        await waitForExportedMap(
          ownerTab.page,
          (_src, doc) =>
            doc.entities[0]!.primitives.length === initialCount + 1 &&
            doc.entities.some((e) => e.properties.classname === "light"),
          "owner converges on brush + light entity before restart",
        );
      assert.equal(
        beforeParsed.entities[0]!.primitives.length,
        initialCount + 1,
      );
      assert.ok(
        beforeParsed.entities.some((e) => e.properties.classname === "light"),
      );

      // Create hosted checkpoint before Worker restart.
      await openMenuIfCollapsed(ownerTab.page, ".editor-document-menu");
      await ownerTab.page
        .locator("#checkpoint-label")
        .fill("T4 Session Checkpoint");
      await ownerTab.page.locator("#create-checkpoint").click();
      await waitForCondition(async () => {
        const status = await ownerTab.page
          .locator("#editor-status")
          .textContent()
          .catch(() => null);
        return Boolean(status && /T4 Session Checkpoint/i.test(status));
      }, "hosted checkpoint saved");

      // Restart Worker keeping --persist-to state, then reload and verify exact preservation.
      await worker.restart();
      await ownerTab.page.reload();
      await waitForRouteSettled(ownerTab.page);
      await waitForHostedLiveEditing(ownerTab.page);

      const { source: afterSource, document: afterParsed } =
        await waitForExportedMap(
          ownerTab.page,
          (src, doc) =>
            src === beforeSource &&
            doc.entities[0]!.primitives.length === initialCount + 1 &&
            doc.entities.some((e) => e.properties.classname === "light"),
          "session edits survive worker restart and browser reload",
        );
      assert.equal(afterSource, beforeSource);
      assert.equal(
        afterParsed.entities[0]!.primitives.length,
        initialCount + 1,
      );
      assert.ok(
        afterParsed.entities.some((e) => e.properties.classname === "light"),
      );

      await openMenuIfCollapsed(ownerTab.page, ".editor-document-menu");
      await ownerTab.page.locator("#show-versions").click();
      await ownerTab.page
        .locator("#versions-dialog #versions-list")
        .getByText(/T4 Session Checkpoint/)
        .waitFor({ state: "visible", timeout: 15_000 });
      await ownerTab.page.locator("#close-versions").click();

      // Verify server-side persistence on a fresh browser context (no IndexedDB outbox).
      const freshTab = await browserSession.newTrackedPage();
      try {
        await loginBrowserUser(
          freshTab.page,
          worker.baseUrl,
          worker.identity,
          "owner",
        );
        await freshTab.page.goto(editorUrl);
        await waitForRouteSettled(freshTab.page);
        await waitForHostedLiveEditing(freshTab.page);
        const { source: freshSource } = await waitForExportedMap(
          freshTab.page,
          (src) => src === beforeSource,
          "fresh browser context observes persisted edits after restart",
        );
        assert.equal(freshSource, beforeSource);
        assert.deepEqual(freshTab.errors.pageErrors, []);
        assert.deepEqual(freshTab.errors.cspErrors, []);
        assert.deepEqual(freshTab.errors.failedAssets, []);
        assert.deepEqual(freshTab.errors.serverErrors, []);
      } finally {
        await freshTab.context.close();
      }

      assert.deepEqual(ownerTab.errors.pageErrors, []);
      assert.deepEqual(ownerTab.errors.cspErrors, []);
      assert.deepEqual(ownerTab.errors.failedAssets, []);
      assert.deepEqual(ownerTab.errors.serverErrors, []);
      assert.deepEqual(editorTab.errors.pageErrors, []);
      assert.deepEqual(editorTab.errors.cspErrors, []);
      assert.deepEqual(editorTab.errors.failedAssets, []);
      assert.deepEqual(editorTab.errors.serverErrors, []);
    } finally {
      await ownerTab.context.close();
      await editorTab.context.close();
    }
  });
});
