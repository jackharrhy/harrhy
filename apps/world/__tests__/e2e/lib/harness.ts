import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import {
  createServer as createHttpServer,
  get as httpGet,
  type Server,
} from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import WebSocket, { WebSocketServer } from "ws";

const TEST_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export function createWavBytes(durationMs = 200): Buffer {
  const sampleRate = 8000;
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.round(
      Math.sin((i * 440 * Math.PI * 2) / sampleRate) * 4000,
    );
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

export function resolveTargetDir(): string {
  const dir = process.env.HARRHY_E2E_TARGET_DIR
    ? resolve(process.env.HARRHY_E2E_TARGET_DIR)
    : fileURLToPath(new URL("../../../../..", import.meta.url));
  assert.ok(
    existsSync(join(dir, "apps/world/package.json")),
    `Resolved targetDir is not a Harrhy monorepo root: ${dir}`,
  );
  return dir;
}

export async function createScratchDir(prefix: string): Promise<string> {
  const root = process.env.HARRHY_E2E_STATE_DIR ?? tmpdir();
  await mkdir(root, { recursive: true });
  return mkdtemp(join(root, prefix));
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() =>
          reject(new Error("Failed to allocate ephemeral port")),
        );
        return;
      }
      const port = address.port;
      server.close(() => resolvePort(port));
    });
  });
}

export function runCommand(
  binary: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ readonly code: number; readonly output: string }> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(binary, [...args], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      resolveResult({ code: code ?? 1, output });
    });
  });
}

type Mock4ormMode =
  | "ok"
  | "error503"
  | "notFound404"
  | "malformedJson"
  | "xssPayload"
  | "hang";

export interface Mock4ormServer {
  readonly origin: string;
  readonly requests: string[];
  setMode(mode: Mock4ormMode): void;
  close(): Promise<void>;
}

export async function startMock4ormServer(): Promise<Mock4ormServer> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  let mode: Mock4ormMode = "ok";
  const requests: string[] = [];

  const server: Server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    const acceptsJson = (request.headers.accept ?? "").includes(
      "application/json",
    );
    requests.push(url.pathname + url.search);
    if (mode === "hang") {
      return;
    }
    if (mode === "error503") {
      response.writeHead(503, { "Content-Type": "text/plain" });
      response.end("Service Unavailable");
      return;
    }
    if (mode === "notFound404") {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("Not Found");
      return;
    }
    if (mode === "malformedJson") {
      if (
        url.pathname === "/api/v1/pages" ||
        (acceptsJson && (url.pathname === "/" || url.pathname === "/forum"))
      ) {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end("{ invalid json");
        return;
      }
      if (url.pathname === "/feed.xml") {
        response.writeHead(200, { "Content-Type": "application/rss+xml" });
        response.end("<rss><broken");
        return;
      }
    }
    if (mode === "xssPayload") {
      if (url.pathname === "/" && acceptsJson) {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            cards: [
              {
                username: "alice",
                headline: "<script>window.xssFiredForTest=true</script>Zine",
                content: '<img src=x onerror="window.xssFiredForTest=true">',
                accent_color: "#e09f3e",
                border_style: "solid",
              },
            ],
            recent_forum_posts: [],
          }),
        );
        return;
      }
      if (url.pathname === "/forum" && acceptsJson) {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            threads: [
              {
                id: "t1",
                title: "<script>window.xssFiredForTest=true</script>XSS Thread",
                author_username: "alice",
                author_display_name: "Alice",
                reply_count: 1,
                is_pinned: false,
              },
            ],
          }),
        );
        return;
      }
      if (url.pathname === "/feed.xml") {
        response.writeHead(200, {
          "Content-Type": "application/rss+xml; charset=utf-8",
        });
        response.end(
          `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><item><title>&lt;script&gt;window.xssFiredForTest=true&lt;/script&gt;Zine</title><link>${origin}/u/alice/page/zine</link></item></channel></rss>`,
        );
        return;
      }
      if (url.pathname === "/api/v1/pages") {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            pages: [
              {
                slug: "zine",
                title: "<script>window.xssFiredForTest=true</script>Zine",
                content: '<img src=x onerror="window.xssFiredForTest=true">',
                content_format: "html",
                layout: "default",
                is_public: true,
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:00:00Z",
              },
            ],
          }),
        );
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        "<html><body><h1><script>window.xssFiredForTest=true</script>XSS</h1></body></html>",
      );
      return;
    }

    if (url.pathname === "/api/v1/pages") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          pages: [
            {
              slug: "zine",
              title: "Alice Zine Poster",
              content: "Welcome to the 4orm neighborhood zine.",
              content_format: "markdown",
              layout: "poster",
              is_public: true,
              created_at: "2026-11-01T00:00:00Z",
              updated_at: "2026-11-01T00:00:00Z",
            },
          ],
        }),
      );
      return;
    }
    if (url.pathname === "/feed.xml") {
      response.writeHead(200, {
        "Content-Type": "application/rss+xml; charset=utf-8",
      });
      response.end(
        `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>4orm</title><item><title>Alice Zine Poster</title><link>${origin}/u/alice/page/zine</link><pubDate>Sat, 28 Nov 2026 00:00:00 GMT</pubDate></item></channel></rss>`,
      );
      return;
    }
    if (url.pathname === "/forum") {
      if (acceptsJson) {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            threads: [
              {
                id: "t1",
                title: "Open threads",
                author_username: "alice",
                author_display_name: "Alice",
                reply_count: 2,
                is_pinned: true,
              },
            ],
          }),
        );
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        "<html><head><title>4orm Forum</title></head><body><h1>Community Forum</h1><p>Open threads</p></body></html>",
      );
      return;
    }
    if (url.pathname === "/u/alice") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        "<html><head><title>@alice on 4orm</title></head><body><h1>@alice</h1><a href='/u/alice/page/zine'>Zine</a></body></html>",
      );
      return;
    }
    if (
      url.pathname === "/u/alice/page/zine" ||
      url.pathname === "/u/alice/p/zine"
    ) {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        "<html><head><title>Alice Zine Poster</title></head><body><h1>Alice Zine Poster</h1><p>Welcome to the 4orm neighborhood zine.</p></body></html>",
      );
      return;
    }
    if (url.pathname === "/") {
      if (acceptsJson) {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            cards: [
              {
                username: "alice",
                headline: "Alice Zine Poster",
                content: "Welcome to the 4orm neighborhood zine.",
                accent_color: "#e09f3e",
                border_style: "solid",
              },
            ],
            recent_forum_posts: [
              {
                id: "p1",
                thread_id: "t1",
                thread_title: "Open threads",
                author_username: "alice",
                content: "Welcome to the forum.",
              },
            ],
          }),
        );
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        "<html><head><title>4orm</title></head><body><h1>4orm</h1></body></html>",
      );
      return;
    }
    response.writeHead(404).end("Not Found");
  });

  await new Promise<void>((resolveListen) => {
    server.listen(port, "127.0.0.1", () => resolveListen());
  });

  return {
    origin,
    requests,
    setMode(next) {
      mode = next;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    },
  };
}

type MockRefMode =
  | "ok"
  | "unauthorized401"
  | "forbidden403"
  | "notFound404"
  | "error503"
  | "oversized"
  | "hang";

interface MockRefBoardItem {
  readonly id: string;
  readonly kind?: "image" | "link" | "note";
  readonly filename?: string;
  readonly title?: string;
  readonly assetId?: string;
}

export interface MockRefServer {
  readonly origin: string;
  readonly requests: string[];
  setMode(mode: MockRefMode): void;
  setBoardItems(boardId: string, items: readonly MockRefBoardItem[]): void;
  close(): Promise<void>;
}

export async function startMockRefServer(): Promise<MockRefServer> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  let mode: MockRefMode = "ok";
  const requests: string[] = [];
  let sequence = 1;
  const defaultItems: readonly MockRefBoardItem[] = [
    {
      id: "item-1",
      kind: "image",
      filename: "Reference Moodboard 1",
      title: "Reference Moodboard 1",
      assetId: "a1",
    },
  ];
  const boards = new Map<string, readonly MockRefBoardItem[]>([
    ["default", defaultItems],
    ["b1", defaultItems],
  ]);

  const server: Server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    requests.push(url.pathname + url.search);
    if (mode === "hang") {
      return;
    }
    if (url.pathname === "/health" || url.pathname === "/ready") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    if (mode === "unauthorized401") {
      response.writeHead(401, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    if (mode === "forbidden403") {
      response.writeHead(403, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "Forbidden" }));
      return;
    }
    if (mode === "notFound404") {
      response.writeHead(404).end("Not Found");
      return;
    }
    if (mode === "error503") {
      response.writeHead(503).end("Service Unavailable");
      return;
    }
    if (mode === "oversized") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          boardId: "b1",
          items: [{ id: "huge", text: "x".repeat(4 * 1024 * 1024) }],
        }),
      );
      return;
    }

    const snapMatch = /^\/api\/boards\/([^/]+)\/snapshot$/.exec(url.pathname);
    if (snapMatch) {
      const boardId = decodeURIComponent(snapMatch[1]!);
      const items = boards.get(boardId);
      if (!items) {
        response.writeHead(404).end("Board not found");
        return;
      }
      response.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
      });
      response.end(
        JSON.stringify({
          boardId,
          sequence,
          title: `Board ${boardId}`,
          items: items.map((item, idx) => ({
            ...item,
            filename: item.filename ?? item.title ?? item.assetId ?? item.id,
            x: idx * 220,
            y: 0,
            width: 200,
            height: 200,
            rotation: 0,
            z: idx,
            mediaUrl: item.assetId
              ? `/media/${encodeURIComponent(boardId)}/${encodeURIComponent(item.assetId)}`
              : undefined,
          })),
        }),
      );
      return;
    }

    const mediaMatch = /^\/(?:media|previews)\/([^/]+)\/([^/]+)$/.exec(
      url.pathname,
    );
    if (mediaMatch) {
      response.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Length": String(TEST_PNG_BYTES.length),
        "Cache-Control": "private, no-store",
      });
      response.end(TEST_PNG_BYTES);
      return;
    }

    response.writeHead(404).end("Not Found");
  });

  await new Promise<void>((resolveListen) => {
    server.listen(port, "127.0.0.1", () => resolveListen());
  });

  return {
    origin,
    requests,
    setMode(next) {
      mode = next;
    },
    setBoardItems(boardId, items) {
      sequence += 1;
      boards.set(boardId, items);
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    },
  };
}

type MockSlidesMode =
  | "ok"
  | "scopeMismatch409"
  | "mediaNotFound404"
  | "error503"
  | "hang";

interface MockSlidesPosition {
  readonly scope: string;
  readonly cursor: number;
  readonly position: number;
  readonly slideId: string;
  readonly revision: number;
  readonly alternate: boolean;
  readonly mediaId?: string;
}

export interface MockSlidesServer {
  readonly origin: string;
  readonly requests: string[];
  setMode(mode: MockSlidesMode): void;
  pushPosition(
    next: Partial<Omit<MockSlidesPosition, "scope" | "cursor">>,
  ): MockSlidesPosition;
  close(): Promise<void>;
}

export async function startMockSlidesServer(): Promise<MockSlidesServer> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  let mode: MockSlidesMode = "ok";
  const requests: string[] = [];
  let state: MockSlidesPosition = {
    scope: "e2e-slides-scope",
    cursor: 0,
    position: 0,
    slideId: "s1",
    revision: 1,
    alternate: false,
    mediaId: "m1",
  };

  const server: Server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    requests.push(url.pathname + url.search);
    if (mode === "hang") {
      return;
    }
    if (mode === "error503") {
      response.writeHead(503).end("Service Unavailable");
      return;
    }
    if (url.pathname === "/") {
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(
        '<!doctype html><html><body><section class="slide" data-slide-id="s1"><h1>Slide s1</h1><p>Initial slide s1</p><img src="/media/m1" /></section><section class="slide" data-slide-id="s2"><h1>Slide s2</h1><p>Updated slide s2</p><img src="/media/m2" /></section></body></html>',
      );
      return;
    }
    if (url.pathname === "/position") {
      response.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      response.end(JSON.stringify(state));
      return;
    }
    if (url.pathname.startsWith("/media")) {
      const id =
        url.pathname === "/media"
          ? url.searchParams.get("id")
          : url.pathname.slice("/media/".length);
      if (mode === "mediaNotFound404" || id === "missing") {
        response.writeHead(404).end("Not Found");
        return;
      }
      response.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Length": String(TEST_PNG_BYTES.length),
        "Cache-Control": "private, no-store",
      });
      response.end(TEST_PNG_BYTES);
      return;
    }
    response.writeHead(404).end("Not Found");
  });

  const wss = new WebSocketServer({ noServer: true });
  const watchers = new Set<WebSocket>();

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", origin);
    requests.push(url.pathname + url.search);
    if (mode === "hang") return;
    if (
      url.pathname !== "/watch" ||
      mode === "scopeMismatch409" ||
      url.searchParams.get("scope") !== state.scope
    ) {
      socket.write("HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      watchers.add(ws);
      ws.on("close", () => watchers.delete(ws));
      ws.send(JSON.stringify(state));
    });
  });

  await new Promise<void>((resolveListen) => {
    server.listen(port, "127.0.0.1", () => resolveListen());
  });

  return {
    origin,
    requests,
    setMode(next) {
      mode = next;
    },
    pushPosition(next) {
      state = {
        ...state,
        ...next,
        cursor: state.cursor + 1,
      };
      const payload = JSON.stringify(state);
      for (const ws of watchers) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      }
      return state;
    },
    async close() {
      for (const ws of watchers) ws.terminate();
      watchers.clear();
      wss.close();
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    },
  };
}

function resolveWranglerBin(worldDir: string, targetDir: string): string {
  const localBin = join(worldDir, "node_modules/.bin/wrangler");
  if (existsSync(localBin)) return localBin;
  const rootBin = join(targetDir, "node_modules/.bin/wrangler");
  if (existsSync(rootBin)) return rootBin;
  return "wrangler";
}

interface SpawnedProcess {
  readonly child: ChildProcess;
  logs: string;
  error: Error | null;
}

async function waitForReady(
  proc: SpawnedProcess,
  url: string,
  allowUnconfiguredOrigin = false,
): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (proc.error) throw proc.error;
    if (proc.child.exitCode !== null || proc.child.signalCode !== null) {
      throw new Error(
        `wrangler dev exited prematurely (${proc.child.exitCode ?? proc.child.signalCode})\n${proc.logs.slice(-12_000)}`,
      );
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok || (allowUnconfiguredOrigin && response.status === 503)) {
        return;
      }
    } catch {
      // Retry until ready or deadline.
    }
    await delay(200);
  }
  throw new Error(
    `wrangler dev did not become ready at ${url}\n${proc.logs.slice(-12_000)}`,
  );
}

async function stopProcessGroup(proc: SpawnedProcess | null): Promise<void> {
  if (!proc) return;
  const child = proc.child;
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = new Promise<void>((resolveExit) => {
    child.once("exit", () => resolveExit());
  });
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      exited,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("wrangler did not stop")),
          10_000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function buildWorldClient(
  worldDir: string,
  force = false,
): Promise<void> {
  const builtEntry = join(worldDir, "dist/client/assets/boot.js");
  if (!force && existsSync(builtEntry)) {
    return;
  }
  const lockDir = join(worldDir, "node_modules/.e2e-build.lock");
  const deadline = Date.now() + 60_000;
  let acquired = false;
  while (Date.now() < deadline) {
    try {
      await mkdir(lockDir);
      acquired = true;
      break;
    } catch {
      await delay(100);
    }
  }
  if (!acquired) {
    throw new Error("Timed out waiting for world build lock");
  }
  try {
    if (!force && existsSync(builtEntry)) {
      return;
    }
    const pnpmBin = existsSync(join(worldDir, "../../node_modules/.bin/pnpm"))
      ? join(worldDir, "../../node_modules/.bin/pnpm")
      : "pnpm";
    const result = await runCommand(pnpmBin, ["run", "build"], worldDir);
    if (result.code !== 0) {
      throw new Error(`apps/world build failed:\n${result.output}`);
    }
  } finally {
    await rm(lockDir, { recursive: true, force: true });
  }
}

export interface WorldWorkerHandle {
  readonly baseUrl: string;
  readonly wsBaseUrl: string;
  readonly targetDir: string;
  readonly worldDir: string;
  readonly stateDir: string;
  readonly managed: boolean;
  readonly origin4orm: string | undefined;
  readonly originRef: string | undefined;
  readonly originSlides: string | undefined;
  logs(): string;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

export async function startWorldWorker(
  options: {
    readonly targetDir?: string;
    readonly forceBuild?: boolean;
    readonly isolated?: boolean;
    readonly worldOriginOverride?: string;
    readonly omitWorldOrigin?: boolean;
    readonly allowUnconfiguredOrigin?: boolean;
    readonly origin4orm?: string;
    readonly originRef?: string;
    readonly originSlides?: string;
  } = {},
): Promise<WorldWorkerHandle> {
  const targetDir = options.targetDir ?? resolveTargetDir();
  const worldDir = join(targetDir, "apps/world");
  const stateDir = await createScratchDir("world-e2e-");
  const requiresIsolatedWorker =
    (options.isolated ?? false) ||
    (options.omitWorldOrigin ?? false) ||
    options.worldOriginOverride !== undefined ||
    options.origin4orm !== undefined ||
    options.originRef !== undefined ||
    options.originSlides !== undefined;

  if (process.env.HARRHY_WORLD_BASE_URL && !requiresIsolatedWorker) {
    const baseUrl = process.env.HARRHY_WORLD_BASE_URL.replace(/\/$/, "");
    return {
      baseUrl,
      wsBaseUrl: baseUrl.replace(/^http/, "ws"),
      targetDir,
      worldDir,
      stateDir,
      managed: false,
      origin4orm: options.origin4orm,
      originRef: options.originRef,
      originSlides: options.originSlides,
      logs: () => "(external HARRHY_WORLD_BASE_URL)",
      async restart() {
        throw new Error("Cannot restart externally managed Worker URL");
      },
      async stop() {
        await rm(stateDir, { recursive: true, force: true });
      },
    };
  }

  try {
    await buildWorldClient(worldDir, options.forceBuild ?? false);
  } catch (error) {
    await rm(stateDir, { recursive: true, force: true });
    throw error;
  }

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const persistDir = join(stateDir, "wrangler-persist");
  const envFile = join(stateDir, "wrangler.env");
  const envLines: string[] = [];
  if (!options.omitWorldOrigin) {
    envLines.push(
      `HARRHY_WORLD_ORIGIN=${options.worldOriginOverride ?? baseUrl}`,
    );
  }
  if (options.origin4orm !== undefined) {
    envLines.push(`HARRHY_WORLD_4ORM_ORIGIN=${options.origin4orm}`);
  }
  if (options.originRef !== undefined) {
    envLines.push(`HARRHY_WORLD_REF_ORIGIN=${options.originRef}`);
  }
  if (options.originSlides !== undefined) {
    envLines.push(`HARRHY_WORLD_SLIDES_ORIGIN=${options.originSlides}`);
  }
  await writeFile(envFile, `${envLines.join("\n")}\n`, "utf8");

  const wranglerBin = resolveWranglerBin(worldDir, targetDir);
  const configFile = existsSync(join(worldDir, "wrangler.jsonc"))
    ? "wrangler.jsonc"
    : "wrangler.dev.jsonc";

  const spawnWorker = (): SpawnedProcess => {
    const child = spawn(
      wranglerBin,
      [
        "dev",
        "--config",
        configFile,
        "--ip",
        "127.0.0.1",
        "--port",
        String(port),
        "--persist-to",
        persistDir,
        "--env-file",
        envFile,
      ],
      {
        cwd: worldDir,
        env: { ...process.env },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      },
    );
    const proc: SpawnedProcess = { child, logs: "", error: null };
    child.stdout.on("data", (chunk: Buffer) => {
      proc.logs = (proc.logs + chunk.toString("utf8")).slice(-24_000);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      proc.logs = (proc.logs + chunk.toString("utf8")).slice(-24_000);
    });
    child.once("error", (error) => {
      proc.error = error;
    });
    return proc;
  };

  let activeProc: SpawnedProcess | null = spawnWorker();
  try {
    await waitForReady(
      activeProc,
      `${baseUrl}/`,
      options.allowUnconfiguredOrigin ?? false,
    );
  } catch (error) {
    await stopProcessGroup(activeProc);
    await rm(stateDir, { recursive: true, force: true });
    throw error;
  }

  return {
    baseUrl,
    wsBaseUrl: baseUrl.replace(/^http/, "ws"),
    targetDir,
    worldDir,
    stateDir,
    managed: true,
    origin4orm: options.origin4orm,
    originRef: options.originRef,
    originSlides: options.originSlides,
    logs: () => activeProc?.logs ?? "",
    async restart() {
      await stopProcessGroup(activeProc);
      activeProc = spawnWorker();
      await waitForReady(
        activeProc,
        `${baseUrl}/`,
        options.allowUnconfiguredOrigin ?? false,
      );
    },
    async stop() {
      await stopProcessGroup(activeProc);
      activeProc = null;
      await rm(stateDir, { recursive: true, force: true });
    },
  };
}

function extractRoomRevision(
  health: Record<string, unknown>,
  roomId: string,
): string | null {
  if (
    health.rooms &&
    typeof health.rooms === "object" &&
    !Array.isArray(health.rooms)
  ) {
    const rooms = health.rooms as Record<string, unknown>;
    const entry = rooms[roomId];
    if (typeof entry === "string" && entry) return entry;
    if (entry && typeof entry === "object" && "revision" in entry) {
      const rev = (entry as { readonly revision?: unknown }).revision;
      if (typeof rev === "string" && rev) return rev;
    }
  }
  if (
    health.revisions &&
    typeof health.revisions === "object" &&
    !Array.isArray(health.revisions)
  ) {
    const revs = health.revisions as Record<string, unknown>;
    const rev = revs[roomId];
    if (typeof rev === "string" && rev) return rev;
  }
  if (typeof health.revision === "string" && health.revision) {
    return health.revision;
  }
  return null;
}

export async function fetchRoomRevision(
  baseUrl: string,
  roomId = "hall",
): Promise<string> {
  const url =
    roomId === "hall"
      ? `${baseUrl}/healthz`
      : `${baseUrl}/healthz?room=${encodeURIComponent(roomId)}`;
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(
    response.status,
    200,
    `Expected /healthz to return 200 for room '${roomId}', got ${response.status}`,
  );
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.status, "ready", "Expected /healthz status === 'ready'");
  const revision = extractRoomRevision(body, roomId);
  assert.ok(revision, `Missing revision for room '${roomId}' in /healthz`);
  return revision;
}

export async function httpGetStatus(
  url: string,
  timeoutMs = 5_000,
): Promise<number> {
  return new Promise((resolveStatus, reject) => {
    const req = httpGet(url, { agent: false }, (res) => {
      res.resume();
      resolveStatus(res.statusCode ?? 0);
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`HTTP GET timed out after ${timeoutMs}ms: ${url}`));
    });
    req.on("error", reject);
  });
}

export async function expectWsRejection(
  baseUrl: string,
  pathAndQuery: string,
  options: {
    readonly origin?: string;
    readonly protocols?: readonly string[];
    readonly expectedStatus: number;
  },
): Promise<number> {
  const wsUrl = baseUrl.replace(/^http/, "ws") + pathAndQuery;
  return new Promise((resolveStatus, reject) => {
    const socket = new WebSocket(
      wsUrl,
      options.protocols ? [...options.protocols] : [],
      options.origin !== undefined ? { origin: options.origin } : {},
    );
    const timer = setTimeout(() => {
      socket.terminate();
      reject(
        new Error(`Timed out waiting for WS rejection on ${pathAndQuery}`),
      );
    }, 5_000);

    socket.once("unexpected-response", (_req, res) => {
      clearTimeout(timer);
      const status = res.statusCode ?? 0;
      res.resume();
      socket.terminate();
      try {
        assert.equal(
          status,
          options.expectedStatus,
          `Expected HTTP ${options.expectedStatus} for ${pathAndQuery}, got ${status}`,
        );
        resolveStatus(status);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });

    socket.once("open", () => {
      clearTimeout(timer);
      socket.terminate();
      reject(
        new Error(
          `Expected HTTP ${options.expectedStatus} rejection on ${pathAndQuery}, but WS opened`,
        ),
      );
    });

    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export interface RawWsConnection {
  readonly ws: WebSocket;
  send(data: string | Buffer): void;
  drainMessages(): Record<string, unknown>[];
  isClosed(): { readonly code: number; readonly reason: string } | null;
  waitClose(
    timeoutMs?: number,
  ): Promise<{ readonly code: number; readonly reason: string }>;
  waitMessage(
    predicate?: (msg: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  close(): void;
}

export async function connectRawWorldSocket(
  baseUrl: string,
  pathAndQuery: string,
  options: { readonly origin?: string } = {},
): Promise<RawWsConnection> {
  const wsUrl = baseUrl.replace(/^http/, "ws") + pathAndQuery;
  const socket = new WebSocket(wsUrl, [], {
    origin: options.origin ?? baseUrl,
  });
  const messages: Record<string, unknown>[] = [];
  const waiters: {
    readonly predicate: (msg: Record<string, unknown>) => boolean;
    readonly resolve: (msg: Record<string, unknown>) => void;
    readonly reject: (error: Error) => void;
  }[] = [];
  let closed: { readonly code: number; readonly reason: string } | null = null;
  const closeWaiters: ((ev: {
    readonly code: number;
    readonly reason: string;
  }) => void)[] = [];

  socket.on("message", (raw) => {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }
    const idx = waiters.findIndex((w) => w.predicate(parsed));
    if (idx >= 0) {
      waiters.splice(idx, 1)[0]!.resolve(parsed);
    } else {
      messages.push(parsed);
    }
  });

  socket.on("close", (code, reasonBuf) => {
    closed = { code, reason: reasonBuf.toString("utf8") };
    for (const w of waiters.splice(0)) {
      w.reject(new Error(`WS closed (${closed.code}: ${closed.reason})`));
    }
    for (const fn of closeWaiters.splice(0)) fn(closed);
  });

  await new Promise<void>((resolveOpen, rejectOpen) => {
    socket.once("open", () => resolveOpen());
    socket.once("unexpected-response", (_req, res) => {
      const status = res.statusCode ?? 0;
      res.resume();
      socket.terminate();
      rejectOpen(
        new Error(`Unexpected HTTP ${status} opening WS ${pathAndQuery}`),
      );
    });
    socket.once("error", rejectOpen);
  });

  return {
    ws: socket,
    send(data) {
      socket.send(data);
    },
    drainMessages() {
      return messages.splice(0);
    },
    isClosed() {
      return closed;
    },
    waitClose(timeoutMs = 8_000) {
      if (closed) return Promise.resolve(closed);
      return new Promise((resolveClose, rejectClose) => {
        let closingSince: number | null = null;
        // workerd/wrangler dev proxy sends the WS close frame from DO alarm()
        // but can withhold TCP FIN until ws's 30s closeTimer; finish TCP once
        // the server close frame has put ws into CLOSING.
        const closingPoll = setInterval(() => {
          if (socket.readyState === WebSocket.CLOSING) {
            closingSince ??= Date.now();
            if (Date.now() - closingSince >= 100) {
              clearInterval(closingPoll);
              socket.terminate();
            }
          }
        }, 50);
        const timer = setTimeout(() => {
          clearInterval(closingPoll);
          rejectClose(new Error("Timed out waiting for WS close"));
        }, timeoutMs);
        closeWaiters.push((ev) => {
          clearInterval(closingPoll);
          clearTimeout(timer);
          resolveClose(ev);
        });
      });
    },
    waitMessage(predicate = () => true, timeoutMs = 5_000) {
      const existingIdx = messages.findIndex(predicate);
      if (existingIdx >= 0) {
        return Promise.resolve(messages.splice(existingIdx, 1)[0]!);
      }
      if (closed) {
        return Promise.reject(
          new Error(`WS already closed (${closed.code}: ${closed.reason})`),
        );
      }
      return new Promise((resolveMsg, rejectMsg) => {
        const entry = {
          predicate,
          resolve: (msg: Record<string, unknown>) => {
            clearTimeout(timer);
            resolveMsg(msg);
          },
          reject: (err: Error) => {
            clearTimeout(timer);
            rejectMsg(err);
          },
        };
        const timer = setTimeout(() => {
          const i = waiters.indexOf(entry);
          if (i >= 0) waiters.splice(i, 1);
          rejectMsg(new Error("Timed out waiting for WS message"));
        }, timeoutMs);
        waiters.push(entry);
      });
    },
    close() {
      socket.terminate();
    },
  };
}

export interface BundleRuntimeId {
  readonly index: number;
  readonly generation: number;
}

export interface BundleRuntimeEntityRef {
  readonly id: BundleRuntimeId;
  readonly kind: "world-entity" | "player";
  readonly entityIndex?: number;
  readonly ownerPlayerId: BundleRuntimeId | null;
  readonly authorityVersion: number;
  readonly transferPolicy: string;
}

interface RoomPose {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly ack: number;
  readonly grounded: boolean;
}

export interface WorldRoomClient {
  readonly ws: WebSocket;
  readonly id: string;
  readonly resumeToken: string;
  readonly subject?: string;
  readonly displayName?: string;
  readonly revision: string;
  readonly roomId: string;
  pose: RoomPose | null;
  roster: string[];
  worldEpoch: number;
  bundlePlayerId: BundleRuntimeId | null;
  bundleEntities: BundleRuntimeEntityRef[];
  readonly bundleStates: Map<string, Record<string, unknown>>;
  readonly tables: Map<string, Record<string, unknown>>;
  readonly messages: Record<string, unknown>[];
  readonly sounds: Record<string, unknown>[];
  send(message: Record<string, unknown>): void;
  sendInput(input: {
    readonly forward?: number;
    readonly strafe?: number;
    readonly jump?: boolean;
    readonly yaw?: number;
    readonly pitch?: number;
  }): number;
  sendUseRequest(target: BundleRuntimeId): number;
  beginManipulation(
    target: BundleRuntimeId,
    authorityVersion: number,
    holdDistance?: number,
    localAnchor?: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
    },
  ): number;
  updateManipulation(opts: {
    readonly target: BundleRuntimeId;
    readonly authorityVersion: number;
    readonly claimVersion: number;
    readonly targetPosition: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
    };
    readonly targetRotation?: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly w: number;
    };
  }): number;
  dropManipulation(
    target: BundleRuntimeId,
    authorityVersion: number,
    claimVersion: number,
  ): number;
  waitFor(
    predicate: () => boolean,
    label: string,
    timeoutMs?: number,
  ): Promise<void>;
  waitMessage(
    predicate: (msg: Record<string, unknown>) => boolean,
    label: string,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  waitClose(
    timeoutMs?: number,
  ): Promise<{ readonly code: number; readonly reason: string }>;
  walkTo(
    targetX: number,
    targetZ: number,
    tolerance?: number,
    timeoutMs?: number,
  ): Promise<void>;
  close(): void;
}

export function bundleIdKey(id: BundleRuntimeId): string {
  return `${id.index}:${id.generation}`;
}

export async function joinWorldRoom(
  baseUrl: string,
  options: {
    readonly room?: string;
    readonly revision?: string;
    readonly resumeToken?: string;
    readonly subject?: string;
    readonly displayName?: string;
    readonly origin?: string;
    readonly spawn?: string;
  } = {},
): Promise<WorldRoomClient> {
  const roomId = options.room ?? "hall";
  const revision =
    options.revision ?? (await fetchRoomRevision(baseUrl, roomId));
  const resumeToken = options.resumeToken ?? randomUUID();
  const query = new URLSearchParams({ revision });
  if (options.room !== undefined) {
    query.set("room", options.room);
  }
  if (options.spawn !== undefined) {
    query.set("spawn", options.spawn);
  }
  const path = `/room?${query.toString()}`;
  const raw = await connectRawWorldSocket(baseUrl, path, {
    origin: options.origin ?? baseUrl,
  });

  raw.send(
    JSON.stringify({
      type: "hello",
      resumeToken,
      ...(options.subject ? { subject: options.subject } : {}),
      ...(options.displayName ? { displayName: options.displayName } : {}),
      ...(options.spawn ? { spawn: options.spawn } : {}),
    }),
  );
  const welcome = await raw.waitMessage((m) => m.type === "welcome", 5_000);
  const id = welcome.id as string;
  assert.ok(id, "welcome message missing id");

  let isBundle = roomId === "systems-garden";
  let seq = 0;
  let jumpCounter = 0;
  let requestCounter = 0;
  let manipSeq = 0;
  let closed: { readonly code: number; readonly reason: string } | null = null;
  const client: WorldRoomClient = {
    ws: raw.ws,
    id,
    resumeToken,
    ...(typeof welcome.subject === "string"
      ? { subject: welcome.subject }
      : {}),
    ...(typeof welcome.displayName === "string"
      ? { displayName: welcome.displayName }
      : {}),
    revision: (welcome.revision as string) ?? revision,
    roomId,
    pose: null,
    roster: [],
    worldEpoch: 1,
    bundlePlayerId: null,
    bundleEntities: [],
    bundleStates: new Map(),
    tables: new Map(),
    messages: [],
    sounds: [],
    send(message) {
      raw.ws.send(JSON.stringify(message));
    },
    sendInput(input) {
      seq += 1;
      if (isBundle) {
        if (input.jump) jumpCounter += 1;
        raw.ws.send(
          JSON.stringify({
            type: "input",
            protocolVersion: 7,
            worldEpoch: client.worldEpoch,
            sequence: seq,
            clientTick: seq,
            moveX: input.strafe ?? 0,
            moveZ: input.forward ?? 0,
            lookYaw: input.yaw ?? 0,
            lookPitch: input.pitch ?? 0,
            buttons: 0,
            jumpCounter,
            interactCounter: 0,
            interactTarget: null,
            primaryCounter: 0,
          }),
        );
        return seq;
      }
      raw.ws.send(
        JSON.stringify({
          seq,
          forward: input.forward ?? 0,
          strafe: input.strafe ?? 0,
          jump: input.jump ?? false,
          yaw: input.yaw ?? 0,
          pitch: input.pitch ?? 0,
        }),
      );
      return seq;
    },
    sendUseRequest(target) {
      const requestId = ++requestCounter;
      raw.ws.send(
        JSON.stringify({
          type: "use-request",
          protocolVersion: 7,
          worldEpoch: client.worldEpoch,
          requestId,
          target,
        }),
      );
      return requestId;
    },
    beginManipulation(
      target,
      authorityVersion,
      holdDistance = 1.5,
      localAnchor = { x: 0, y: 0, z: 0 },
    ) {
      const requestId = ++requestCounter;
      raw.ws.send(
        JSON.stringify({
          type: "manipulation-request",
          protocolVersion: 7,
          worldEpoch: client.worldEpoch,
          requestId,
          target,
          authorityVersion,
          localAnchor,
          holdDistance,
        }),
      );
      return requestId;
    },
    updateManipulation(opts) {
      manipSeq += 1;
      raw.ws.send(
        JSON.stringify({
          type: "manipulation-state",
          worldEpoch: client.worldEpoch,
          target: opts.target,
          authorityVersion: opts.authorityVersion,
          claimVersion: opts.claimVersion,
          stateSequence: manipSeq,
          targetPosition: opts.targetPosition,
          targetRotation: opts.targetRotation ?? { x: 0, y: 0, z: 0, w: 1 },
        }),
      );
      return manipSeq;
    },
    dropManipulation(target, authorityVersion, claimVersion) {
      raw.ws.send(
        JSON.stringify({
          type: "manipulation-drop",
          protocolVersion: 7,
          worldEpoch: client.worldEpoch,
          target,
          authorityVersion,
          claimVersion,
        }),
      );
      return claimVersion;
    },
    async waitFor(predicate, label, timeoutMs = 8_000) {
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        if (predicate()) return;
        if (closed) {
          throw new Error(
            `WS closed while waiting for ${label} (${closed.code}: ${closed.reason})`,
          );
        }
        await delay(20);
      }
      throw new Error(`Timed out waiting for: ${label}`);
    },
    async waitMessage(predicate, label, timeoutMs = 8_000) {
      const existing = client.messages.find(predicate);
      if (existing) return existing;
      let match: Record<string, unknown> | undefined;
      await client.waitFor(
        () => {
          match = client.messages.find(predicate);
          return Boolean(match);
        },
        label,
        timeoutMs,
      );
      return match!;
    },
    waitClose(timeoutMs = 8_000) {
      return raw.waitClose(timeoutMs);
    },
    async walkTo(targetX, targetZ, tolerance = 2.4, timeoutMs = 10_000) {
      await client.waitFor(() => client.pose !== null, "initial pose", 5_000);
      if (isBundle && !client.pose!.grounded) {
        await client.waitFor(
          () => Boolean(client.pose?.grounded),
          "bundle player grounded before walk",
          4_000,
        );
      }
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        const pose = client.pose!;
        const dx = targetX - pose.x;
        const dz = targetZ - pose.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= tolerance) {
          client.sendInput({ forward: 0 });
          return;
        }
        client.sendInput({
          forward: 0.9,
          yaw: Math.atan2(-dx, -dz),
        });
        await delay(1000 / 60);
      }
      throw new Error(
        `Timed out walking to (${targetX}, ${targetZ}) from (${client.pose?.x}, ${client.pose?.z})`,
      );
    },
    close() {
      raw.close();
    },
  };

  const applyBundleStates = (states: unknown) => {
    if (!Array.isArray(states)) return;
    for (const rawState of states as Record<string, unknown>[]) {
      const rid = rawState.id as BundleRuntimeId | undefined;
      if (!rid) continue;
      client.bundleStates.set(bundleIdKey(rid), rawState);
      if (
        rawState.kind === "player" &&
        client.bundlePlayerId &&
        rid.index === client.bundlePlayerId.index &&
        rid.generation === client.bundlePlayerId.generation
      ) {
        const pos = rawState.position as {
          readonly x: number;
          readonly y: number;
          readonly z: number;
        };
        client.pose = {
          id,
          x: pos.x,
          y: pos.y,
          z: pos.z,
          yaw: Number(rawState.yaw ?? 0),
          pitch: 0,
          ack: Number(rawState.lastProcessedInputSequence ?? 0),
          grounded: Boolean(rawState.grounded),
        };
      }
    }
  };

  const applyMessage = (msg: Record<string, unknown>) => {
    client.messages.push(msg);
    if (client.messages.length > 300) client.messages.shift();
    if (msg.type === "roster" && Array.isArray(msg.ids)) {
      client.roster = msg.ids as string[];
    }
    if (msg.type === "joined" && typeof msg.id === "string") {
      if (!client.roster.includes(msg.id)) client.roster.push(msg.id);
    }
    if (msg.type === "left" && typeof msg.id === "string") {
      client.roster = client.roster.filter((peerId) => peerId !== msg.id);
    }
    if (msg.type === "motion" && Array.isArray(msg.players)) {
      const self = (msg.players as RoomPose[]).find((p) => p.id === id);
      if (self) client.pose = self;
    }
    if (msg.type === "bundle-world") {
      isBundle = true;
      client.worldEpoch = Number(msg.worldEpoch ?? 1);
      client.bundlePlayerId = (msg.playerId as BundleRuntimeId) ?? null;
      if (Array.isArray(msg.runtimeEntities)) {
        client.bundleEntities = msg.runtimeEntities as BundleRuntimeEntityRef[];
      }
      applyBundleStates(msg.states);
    }
    if (msg.type === "bundle-states") {
      applyBundleStates(msg.states);
    }
    if (
      (msg.type === "pool" || msg.type === "chess") &&
      msg.table &&
      typeof msg.table === "object"
    ) {
      const tableId = (msg.table as { readonly id?: string }).id;
      if (tableId) client.tables.set(tableId, msg);
      if (Array.isArray(msg.sounds)) {
        client.sounds.push(...(msg.sounds as Record<string, unknown>[]));
      }
    }
  };

  closed = raw.isClosed();
  raw.ws.on("close", (code, reasonBuf) => {
    closed = { code, reason: reasonBuf.toString("utf8") };
  });

  raw.ws.on("message", (buf) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(buf.toString()) as Record<string, unknown>;
    } catch {
      return;
    }
    applyMessage(msg);
  });

  for (const buffered of raw.drainMessages()) {
    applyMessage(buffered);
  }

  await client.waitFor(
    () => client.pose !== null && client.roster.includes(id),
    "initial motion and roster",
    5_000,
  );
  return client;
}

export interface RadioWsClient {
  readonly ws: WebSocket;
  readonly messages: Record<string, unknown>[];
  send(message: Record<string, unknown>): void;
  waitMessage(
    predicate: (msg: Record<string, unknown>) => boolean,
    label: string,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  waitClose(
    timeoutMs?: number,
  ): Promise<{ readonly code: number; readonly reason: string }>;
  close(): void;
}

export async function connectRadioSocket(
  baseUrl: string,
  roomSlug: string,
  options: { readonly origin?: string; readonly path?: string } = {},
): Promise<RadioWsClient> {
  const path =
    options.path ?? `/radio/rooms/${encodeURIComponent(roomSlug)}/ws`;
  const raw = await connectRawWorldSocket(baseUrl, path, {
    origin: options.origin ?? baseUrl,
  });
  const messages: Record<string, unknown>[] = [];
  raw.ws.on("message", (buf) => {
    try {
      messages.push(JSON.parse(buf.toString()) as Record<string, unknown>);
    } catch {
      // ignore non-JSON
    }
  });
  for (const buffered of raw.drainMessages()) {
    messages.push(buffered);
  }
  return {
    ws: raw.ws,
    messages,
    send(message) {
      raw.ws.send(JSON.stringify(message));
    },
    async waitMessage(predicate, label, timeoutMs = 6_000) {
      const existing = messages.find(predicate);
      if (existing) return existing;
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        const hit = messages.find(predicate);
        if (hit) return hit;
        await delay(20);
      }
      throw new Error(`Timed out waiting for Radio WS message: ${label}`);
    },
    waitClose(timeoutMs = 6_000) {
      return raw.waitClose(timeoutMs);
    },
    close() {
      raw.close();
    },
  };
}

interface BrowserErrorLog {
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  readonly cspErrors: string[];
  readonly serverErrors: { readonly url: string; readonly status: number }[];
  readonly failedAssets: { readonly url: string; readonly status: number }[];
}

export interface WorldBrowserSession {
  readonly browser: Browser;
  newTrackedPage(options?: {
    readonly viewport?: { readonly width: number; readonly height: number };
  }): Promise<{
    readonly context: BrowserContext;
    readonly page: Page;
    readonly errors: BrowserErrorLog;
  }>;
  close(): Promise<void>;
}

const WEBGPU_LAUNCH_FLAGS = [
  "--enable-unsafe-webgpu",
  "--enable-unsafe-swiftshader",
  "--use-angle=swiftshader",
  "--enable-features=Vulkan",
  "--use-vulkan=swiftshader",
  "--use-webgpu-adapter=swiftshader",
  "--disable-vulkan-surface",
];

export async function launchWorldBrowser(
  options: { readonly webgpu?: boolean } = {},
): Promise<WorldBrowserSession> {
  const browser = await chromium.launch({
    headless: true,
    args: options.webgpu !== false ? WEBGPU_LAUNCH_FLAGS : [],
  });
  const contexts: BrowserContext[] = [];
  return {
    browser,
    async newTrackedPage(pageOpts = {}) {
      const context = await browser.newContext({
        viewport: pageOpts.viewport ?? { width: 1280, height: 800 },
        ignoreHTTPSErrors: true,
      });
      contexts.push(context);
      const page = await context.newPage();
      const errors: BrowserErrorLog = {
        pageErrors: [],
        consoleErrors: [],
        cspErrors: [],
        serverErrors: [],
        failedAssets: [],
      };
      page.on("pageerror", (error) => {
        errors.pageErrors.push(error.message);
      });
      page.on("console", (msg) => {
        if (msg.type() !== "error") return;
        const text = msg.text();
        errors.consoleErrors.push(text);
        if (/Content Security Policy|Refused to/.test(text)) {
          errors.cspErrors.push(text);
        }
      });
      page.on("response", (response) => {
        const status = response.status();
        const url = response.url();
        if (status >= 500) {
          errors.serverErrors.push({ url, status });
        }
        const pathname = new URL(url).pathname;
        if (
          status >= 400 &&
          (pathname.startsWith("/assets/") ||
            pathname.startsWith("/audio/") ||
            pathname.startsWith("/textures/"))
        ) {
          errors.failedAssets.push({ url, status });
        }
      });
      return { context, page, errors };
    },
    async close() {
      for (const context of contexts) {
        await context.close().catch(() => {});
      }
      await browser.close();
    },
  };
}
