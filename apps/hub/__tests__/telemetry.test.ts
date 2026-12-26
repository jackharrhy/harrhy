import assert from "node:assert/strict";
import test from "node:test";
import { Script, createContext } from "node:vm";
import {
  createRenderPerfTracker,
  reportClientError,
  type ClientErrorContext,
  type RenderPerfMetric,
} from "../src/client/client-telemetry.ts";
import { checkCsrfOrigin, type HubEnv } from "../src/env.ts";
import { startInspectWorker } from "../src/plugins/8mb/client/worker-jobs.ts";
import { createEdgeRouter } from "../src/routers/edge.ts";
import {
  TELEMETRY_BEACON_JS,
  parseUserAgent,
} from "../src/telemetry-enrichment.ts";

const ERROR_HOOK = "__harrhyReportError";
const PERF_HOOK = "__harrhyReportPerf";

interface CapturedBeaconPost {
  url: string;
  body: Record<string, unknown>;
}

function bootBeaconInVm(options?: {
  doNotTrack?: string;
  pathname?: string;
  innerWidth?: number;
}) {
  const posts: CapturedBeaconPost[] = [];
  const bubbleListeners = new Map<string, Array<(e: unknown) => void>>();
  const captureListeners = new Map<string, Array<(e: unknown) => void>>();

  const win: Record<string, unknown> = {
    innerWidth: options?.innerWidth ?? 1280,
    location: {
      pathname: options?.pathname ?? "/garden/notes?secret=token123#section",
    },
    navigator: {
      doNotTrack: options?.doNotTrack ?? null,
      sendBeacon(url: string, blob: { parts: string[] }) {
        posts.push({
          url,
          body: JSON.parse(blob.parts.join("")) as Record<string, unknown>,
        });
        return true;
      },
    },
    document: { visibilityState: "visible" },
    Blob: class FakeBlob {
      readonly parts: string[];
      constructor(parts: string[]) {
        this.parts = parts;
      }
    },
    addEventListener(
      type: string,
      fn: (e: unknown) => void,
      capture?: boolean,
    ) {
      const map = capture ? captureListeners : bubbleListeners;
      const list = map.get(type) ?? [];
      list.push(fn);
      map.set(type, list);
    },
  };
  win.window = win;

  const script = new Script(TELEMETRY_BEACON_JS);
  script.runInContext(createContext(win));

  return {
    get reportError():
      | ((err: unknown, ctx?: ClientErrorContext) => void)
      | undefined {
      return Reflect.get(win, ERROR_HOOK) as
        | ((err: unknown, ctx?: ClientErrorContext) => void)
        | undefined;
    },
    get reportPerf(): ((metric: RenderPerfMetric) => void) | undefined {
      return Reflect.get(win, PERF_HOOK) as
        | ((metric: RenderPerfMetric) => void)
        | undefined;
    },
    posts,
    dispatchBubble(type: string, event: unknown) {
      for (const fn of bubbleListeners.get(type) ?? []) fn(event);
    },
    dispatchCapture(type: string, event: unknown) {
      for (const fn of captureListeners.get(type) ?? []) fn(event);
    },
  };
}

test("TELEMETRY_BEACON_JS stays under 3.5 KB and parses cleanly", () => {
  const byteLen = Buffer.byteLength(TELEMETRY_BEACON_JS, "utf8");
  assert.ok(
    byteLen < 3584,
    `Expected TELEMETRY_BEACON_JS < 3584 bytes (3.5 KB), got ${byteLen}`,
  );
  assert.doesNotThrow(() => new Script(TELEMETRY_BEACON_JS));
});

test("parseUserAgent extracts browser major versions, detects IE 11 / MSIE, and preserves backward-compatible browser names", () => {
  assert.deepEqual(
    parseUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36",
    ),
    {
      browser: "Chrome",
      browserVersion: "131",
      os: "macOS",
      device: "desktop",
      isBot: false,
    },
  );

  assert.deepEqual(
    parseUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15",
    ),
    {
      browser: "Safari",
      browserVersion: "17",
      os: "macOS",
      device: "desktop",
      isBot: false,
    },
  );

  assert.deepEqual(
    parseUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0",
    ),
    {
      browser: "Firefox",
      browserVersion: "128",
      os: "Linux",
      device: "desktop",
      isBot: false,
    },
  );

  assert.deepEqual(
    parseUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70",
    ),
    {
      browser: "Edge",
      browserVersion: "131",
      os: "Windows",
      device: "desktop",
      isBot: false,
    },
  );

  assert.deepEqual(
    parseUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; WOW64; Trident/7.0; rv:11.0) like Gecko",
    ),
    {
      browser: "IE",
      browserVersion: "11",
      os: "Windows",
      device: "desktop",
      isBot: false,
    },
  );

  assert.deepEqual(
    parseUserAgent(
      "Mozilla/5.0 (compatible; MSIE 10.0; Windows NT 6.1; Trident/6.0)",
    ),
    {
      browser: "IE",
      browserVersion: "10",
      os: "Windows",
      device: "desktop",
      isBot: false,
    },
  );

  const bot = parseUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1)");
  assert.equal(bot.isBot, true);
  assert.equal(bot.browser, "Googlebot");
  assert.equal(bot.browserVersion, "");
});

test("TELEMETRY_BEACON_JS respects DNT, filters noise, strips query/hash, dedupes, and enforces per-page caps", () => {
  const dntVm = bootBeaconInVm({ doNotTrack: "1" });
  assert.equal(dntVm.reportError, undefined);
  assert.equal(dntVm.posts.length, 0);

  const vm = bootBeaconInVm({
    pathname: "/artbin/view?token=secret123#viewer",
    innerWidth: 500,
  });
  assert.equal(typeof vm.reportError, "function");
  assert.equal(typeof vm.reportPerf, "function");

  // 1. Noise filtering: extensions, opaque Script error., ResizeObserver loop
  vm.dispatchBubble("error", {
    message: "Script error.",
    filename: "",
    lineno: 0,
  });
  vm.dispatchBubble("error", {
    message: "ResizeObserver loop completed with undelivered notifications.",
    filename: "https://artbin.harrhy.xyz/assets/app.js",
    lineno: 10,
  });
  vm.dispatchBubble("error", {
    message: "Injected crash",
    filename: "chrome-extension://abcdef/inject.js",
    lineno: 1,
  });
  vm.dispatchBubble("error", {
    message: "Firefox addon crash",
    filename: "moz-extension://12345/content.js",
    lineno: 2,
  });
  vm.dispatchBubble("error", {
    message: "Safari addon crash",
    filename: "safari-extension://xyz/content.js",
    lineno: 3,
  });
  assert.equal(vm.posts.length, 0, "all noisy errors should be filtered out");

  // 2. Uncaught JS exception with query/hash stripped and stack truncated to 1500 chars
  const longStack = `TypeError: boom\n${"    at render (https://artbin.harrhy.xyz/assets/app.js:12:4)\n".repeat(40)}`;
  const typeErr = new TypeError("Cannot read properties of undefined");
  typeErr.stack = longStack;
  vm.dispatchBubble("error", {
    message: typeErr.message,
    filename: "https://artbin.harrhy.xyz/assets/app.js?cache=99#top",
    lineno: 42,
    colno: 17,
    error: typeErr,
  });
  assert.equal(vm.posts.length, 1);
  assert.equal(vm.posts[0]!.url, "/_telemetry/error");
  assert.equal(vm.posts[0]!.body.path, "/artbin/view");
  assert.equal(vm.posts[0]!.body.viewport, "mobile");
  assert.equal(vm.posts[0]!.body.type, "TypeError");
  assert.equal(
    vm.posts[0]!.body.source,
    "https://artbin.harrhy.xyz/assets/app.js",
  );
  assert.equal(vm.posts[0]!.body.line, 42);
  assert.equal(vm.posts[0]!.body.col, 17);
  assert.equal((vm.posts[0]!.body.stack as string).length, 1500);

  // Duplicate (type, message, source, line) is suppressed
  vm.dispatchBubble("error", {
    message: typeErr.message,
    filename: "https://artbin.harrhy.xyz/assets/app.js?other=1",
    lineno: 42,
    colno: 99,
    error: typeErr,
  });
  assert.equal(vm.posts.length, 1, "duplicate error should be deduped");

  // 3. Capture-phase resource load error (<link rel="stylesheet">)
  vm.dispatchCapture("error", {
    target: {
      tagName: "LINK",
      rel: "stylesheet",
      href: "https://artbin.harrhy.xyz/assets/main.css?ver=1#hash",
    },
  });
  assert.equal(vm.posts.length, 2);
  assert.equal(vm.posts[1]!.body.type, "ResourceError");
  assert.equal(
    vm.posts[1]!.body.source,
    "https://artbin.harrhy.xyz/assets/main.css",
  );

  // Non-stylesheet <link rel="preconnect"> is ignored
  vm.dispatchCapture("error", {
    target: {
      tagName: "LINK",
      rel: "preconnect",
      href: "https://tiles.openfreemap.org",
    },
  });
  assert.equal(vm.posts.length, 2);

  // 4. Unhandled promise rejection
  const rejErr = new RangeError("Buffer out of bounds");
  vm.dispatchBubble("unhandledrejection", { reason: rejErr });
  assert.equal(vm.posts.length, 3);
  assert.equal(vm.posts[2]!.body.type, "UnhandledRejection");
  assert.equal(vm.posts[2]!.body.message, "RangeError: Buffer out of bounds");

  // 5. Explicit __harrhyReportError and 5-error cap
  vm.reportError!(new Error("Shader link failed"), {
    component: "artbin-model",
    type: "WebGLError",
    source: "/media/m1/crate.obj?sig=secret",
  });
  vm.reportError!("Media worker stopped", {
    component: "8mb-worker",
    type: "WorkerError",
  });
  vm.reportError!("Sixth error over cap", {
    component: "plow-map",
  });
  assert.equal(vm.posts.length, 5, "capped at 5 errors per page load");
  assert.equal(vm.posts[3]!.body.component, "artbin-model");
  assert.equal(vm.posts[3]!.body.source, "/media/m1/crate.obj");

  // 6. __harrhyReportPerf capped at 3 reports per page load
  for (let i = 0; i < 5; i++) {
    vm.reportPerf!({
      engine: "webgl",
      component: `comp-${i}`,
      fpsAvg: 60,
      frameP95Ms: 16.7,
      jankPct: 0,
      sampleS: 5,
    });
  }
  const perfPosts = vm.posts.filter((p) => p.url === "/_telemetry/perf");
  assert.equal(perfPosts.length, 3, "capped at 3 perf reports per page load");
  assert.equal(perfPosts[0]!.body.path, "/artbin/view");
});

test("POST /_telemetry/error and /_telemetry/perf validate bounds, strip query strings, compute degraded outcome, and enforce rate limits", async () => {
  // Both new telemetry endpoints bypass CSRF cookie guard like /_telemetry/vitals
  for (const path of ["/_telemetry/error", "/_telemetry/perf"]) {
    assert.equal(
      checkCsrfOrigin(
        new Request(`https://plow.harrhy.xyz${path}`, {
          method: "POST",
          headers: {
            Cookie: "__Host-harrhy_session=abc123",
            Origin: "https://evil.example",
          },
        }),
      ),
      null,
    );
  }

  let loggedFields: Record<string, unknown> = {};
  const warnings: string[] = [];
  let failCount = 0;
  const edge = createEdgeRouter({
    env: {} as unknown as HubEnv,
    log: {
      set(fields) {
        Object.assign(loggedFields, fields);
      },
      warn(name) {
        warnings.push(name);
      },
      fail() {
        failCount += 1;
      },
    },
  });

  // 1. POST /_telemetry/error bounds fields, strips query strings, sets outcome=error
  loggedFields = {};
  const errRes = await edge.fetch(
    new Request("https://plow.harrhy.xyz/_telemetry/error", {
      method: "POST",
      headers: {
        "CF-Connecting-IP": "198.51.100.201",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        path: "/live?lat=47.56&token=abc#map",
        viewport: "desktop",
        type: "T".repeat(120),
        message: "M".repeat(450),
        source: "https://user:secret@plow.harrhy.xyz/assets/plow.js?key=999#L1",
        line: 88.9,
        col: 14,
        stack: "S".repeat(2000),
        component: "C".repeat(100),
      }),
    }),
  );
  assert.equal(errRes.status, 204);
  assert.equal(failCount, 1);
  assert.equal(loggedFields["hub.app"], "client_error");
  assert.equal(loggedFields["event.kind"], "client_error");
  assert.equal(loggedFields.operation, "client.error");
  assert.equal(loggedFields.outcome, "error");
  assert.equal(loggedFields["site.id"], "plow");
  assert.equal(loggedFields["http.route"], "/live");
  assert.equal(loggedFields["viewport.bucket"], "desktop");
  assert.equal((loggedFields["error.type"] as string).length, 80);
  assert.equal((loggedFields["error.message"] as string).length, 300);
  assert.equal(
    loggedFields["client.source"],
    "https://plow.harrhy.xyz/assets/plow.js",
  );
  assert.equal(loggedFields["client.line"], 88);
  assert.equal(loggedFields["client.col"], 14);
  assert.equal((loggedFields["client.stack"] as string).length, 1500);
  assert.equal((loggedFields["client.component"] as string).length, 64);

  // Malformed JSON returns 204 quietly
  const malformedErr = await edge.fetch(
    new Request("https://plow.harrhy.xyz/_telemetry/error", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.201" },
      body: "{not-json",
    }),
  );
  assert.equal(malformedErr.status, 204);

  // 2. POST /_telemetry/perf healthy sample -> outcome="ok"
  loggedFields = {};
  warnings.length = 0;
  const okPerfRes = await edge.fetch(
    new Request("https://artbin.harrhy.xyz/_telemetry/perf", {
      method: "POST",
      headers: {
        "CF-Connecting-IP": "198.51.100.202",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        path: "/item/123?private=1#3d",
        viewport: "wide",
        engine: "webgpu",
        component: "artbin-bsp",
        fpsAvg: 59.84,
        frameP95Ms: 18.21,
        jankPct: 0.4,
        initMs: 312.67,
        sampleS: 5.012,
        gpu: "Apple M3 Max".padEnd(180, "x"),
      }),
    }),
  );
  assert.equal(okPerfRes.status, 204);
  assert.equal(warnings.length, 0);
  assert.equal(loggedFields["hub.app"], "client_perf");
  assert.equal(loggedFields["event.kind"], "client_perf");
  assert.equal(loggedFields.operation, "client.perf");
  assert.equal(loggedFields.outcome, "ok");
  assert.equal(loggedFields["site.id"], "artbin");
  assert.equal(loggedFields["http.route"], "/item/123");
  assert.equal(loggedFields["perf.engine"], "webgpu");
  assert.equal(loggedFields["perf.component"], "artbin-bsp");
  assert.equal(loggedFields["perf.fps_avg"], 59.8);
  assert.equal(loggedFields["perf.frame_p95_ms"], 18.2);
  assert.equal(loggedFields["perf.jank_pct"], 0.4);
  assert.equal(loggedFields["perf.init_ms"], 312.7);
  assert.equal(loggedFields["perf.sample_s"], 5.01);
  assert.equal((loggedFields["perf.gpu"] as string).length, 120);

  // 3. POST /_telemetry/perf degraded threshold (fpsAvg < 24 || frameP95Ms > 50)
  loggedFields = {};
  await edge.fetch(
    new Request("https://plow.harrhy.xyz/_telemetry/perf", {
      method: "POST",
      headers: {
        "CF-Connecting-IP": "198.51.100.202",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        path: "/",
        engine: "maplibre",
        component: "plow-map",
        fpsAvg: 19.5,
        frameP95Ms: 42,
        jankPct: 35,
        sampleS: 5,
      }),
    }),
  );
  assert.equal(loggedFields.outcome, "degraded");

  loggedFields = {};
  await edge.fetch(
    new Request("https://plow.harrhy.xyz/_telemetry/perf", {
      method: "POST",
      headers: {
        "CF-Connecting-IP": "198.51.100.202",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        path: "/",
        engine: "InvalidEngine",
        component: "plow-map",
        fpsAvg: 45,
        frameP95Ms: 68.4,
        jankPct: 12,
        sampleS: 5,
      }),
    }),
  );
  assert.equal(loggedFields.outcome, "degraded");
  assert.equal(loggedFields["perf.engine"], undefined);

  // 4. Per-IP rate limiting across error & perf endpoints
  const floodIp = "198.51.100.203";
  for (let i = 0; i < 120; i++) {
    const endpoint = i % 2 === 0 ? "/_telemetry/error" : "/_telemetry/perf";
    const res = await edge.fetch(
      new Request(`https://harrhy.xyz${endpoint}`, {
        method: "POST",
        headers: { "CF-Connecting-IP": floodIp },
        body: "{}",
      }),
    );
    assert.equal(res.status, 204);
  }
  const limitedErr = await edge.fetch(
    new Request("https://harrhy.xyz/_telemetry/error", {
      method: "POST",
      headers: { "CF-Connecting-IP": floodIp },
      body: "{}",
    }),
  );
  assert.equal(limitedErr.status, 429);
  const limitedPerf = await edge.fetch(
    new Request("https://harrhy.xyz/_telemetry/perf", {
      method: "POST",
      headers: { "CF-Connecting-IP": floodIp },
      body: "{}",
    }),
  );
  assert.equal(limitedPerf.status, 429);
});

test("client-telemetry helper records zero-alloc frame stats, flushes at 5s, extracts GPU renderer, and reports webglcontextlost", () => {
  const reportedErrors: Array<{ err: unknown; ctx?: ClientErrorContext }> = [];
  const reportedPerf: RenderPerfMetric[] = [];

  const prevWindow = (globalThis as { window?: unknown }).window;
  const mockWin: Record<string, unknown> = {
    [ERROR_HOOK](err: unknown, ctx?: ClientErrorContext) {
      reportedErrors.push({ err, ctx });
    },
    [PERF_HOOK](metric: RenderPerfMetric) {
      reportedPerf.push(metric);
    },
    addEventListener() {},
    removeEventListener() {},
  };
  (globalThis as { window?: unknown }).window = mockWin;

  try {
    const canvasListeners = new Map<string, () => void>();
    const fakeGl = {
      RENDERER: 0x1f01,
      getExtension(name: string) {
        return name === "WEBGL_debug_renderer_info"
          ? { UNMASKED_RENDERER_WEBGL: 0x9246 }
          : null;
      },
      getParameter(param: number) {
        return param === 0x9246
          ? "ANGLE (Apple, Apple M2 Pro, OpenGL 4.1)"
          : "";
      },
    } as unknown as WebGL2RenderingContext;

    const fakeCanvas = {
      addEventListener(type: string, fn: () => void) {
        canvasListeners.set(type, fn);
      },
      removeEventListener(type: string) {
        canvasListeners.delete(type);
      },
      getContext() {
        return fakeGl;
      },
    } as unknown as HTMLCanvasElement;

    const tracker = createRenderPerfTracker({
      engine: "webgl",
      component: "garden-mug",
      canvas: fakeCanvas,
      initMs: 42.44,
    });

    // Simulate WebGL context lost
    canvasListeners.get("webglcontextlost")?.();
    assert.equal(reportedErrors.length, 1);
    assert.equal(reportedErrors[0]!.ctx?.component, "garden-mug");
    assert.equal(reportedErrors[0]!.ctx?.type, "WebGLContextLost");

    // Feed ~5.0s of frames: 240 smooth 20ms frames (4800ms) + 4 jank 50ms frames (200ms) = 5000ms
    let t = 1000;
    tracker.recordFrame(t);
    for (let i = 0; i < 240; i++) {
      t += 20;
      tracker.recordFrame(t);
    }
    assert.equal(reportedPerf.length, 0, "should not flush before 5s");
    for (let i = 0; i < 4; i++) {
      t += 50;
      tracker.recordFrame(t);
    }

    assert.equal(
      reportedPerf.length,
      1,
      "flushes once upon reaching 5s active rendering",
    );
    const metric = reportedPerf[0]!;
    assert.equal(metric.engine, "webgl");
    assert.equal(metric.component, "garden-mug");
    assert.equal(metric.initMs, 42.4);
    assert.equal(metric.sampleS, 5);
    assert.equal(metric.gpu, "ANGLE (Apple, Apple M2 Pro, OpenGL 4.1)");
    assert.ok(metric.fpsAvg > 45 && metric.fpsAvg < 50);
    assert.equal(metric.frameP95Ms, 20);
    assert.ok(metric.jankPct > 1 && metric.jankPct < 2);

    // Subsequent frames or dispose() will not double-flush
    tracker.recordFrame(t + 20);
    tracker.dispose();
    assert.equal(reportedPerf.length, 1);
    assert.equal(canvasListeners.has("webglcontextlost"), false);

    reportClientError(new Error("Explicit failure"), {
      component: "artbin-model",
    });
    assert.equal(reportedErrors.length, 2);

    // 8mb worker crash (worker-stopped) forwards error to reportClientError
    const fakeWorker = new EventTarget() as Worker & {
      postMessage: () => void;
    };
    fakeWorker.postMessage = () => {};
    let crashed = false;
    startInspectWorker({
      runtime: {
        createMediaWorker: () => fakeWorker,
        createPreview: () => {
          throw new Error("unused");
        },
        runFfmpegCommand: async () => {
          throw new Error("unused");
        },
        removeTemporaryFile: async () => {},
        reportDiagnostic() {},
      },
      file: new File([new Uint8Array(8)], "clip.mp4", { type: "video/mp4" }),
      isCurrent: () => true,
      onMetadata() {},
      onWaveform() {},
      onWaveformStatus() {},
      onError() {},
      onWorkerCrash() {
        crashed = true;
      },
    });
    const crashEvent = new Event("error") as ErrorEvent;
    Object.defineProperty(crashEvent, "message", {
      value: "Out of WASM memory",
    });
    fakeWorker.dispatchEvent(crashEvent);
    assert.equal(crashed, true);
    assert.equal(reportedErrors.length, 3);
    assert.equal(reportedErrors[2]!.ctx?.component, "8mb-worker");
    assert.equal(reportedErrors[2]!.ctx?.type, "WorkerError");
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});
