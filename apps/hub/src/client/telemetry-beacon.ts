interface BeaconNavigator {
  readonly doNotTrack?: string | null;
  readonly sendBeacon?: (url: string, data?: BodyInit | null) => boolean;
}

interface BeaconDocument {
  readonly visibilityState?: string;
}

interface BeaconPerformanceEntry {
  readonly startTime?: number;
  readonly hadRecentInput?: boolean;
  readonly value?: number;
  readonly duration?: number;
}

interface BeaconPerformanceObserver {
  observe(options: { type: string; buffered?: boolean }): void;
}

interface BeaconWindowLike {
  readonly navigator?: BeaconNavigator;
  readonly location?: { readonly pathname?: string };
  readonly document?: BeaconDocument;
  readonly innerWidth?: number;
  readonly Blob?: typeof Blob;
  readonly fetch?: typeof fetch;
  readonly XMLHttpRequest?: typeof XMLHttpRequest;
  readonly PerformanceObserver?: new (
    cb: (list: { getEntries(): readonly BeaconPerformanceEntry[] }) => void,
  ) => BeaconPerformanceObserver;
  addEventListener?: (
    type: string,
    fn: (event: unknown) => void,
    capture?: boolean,
  ) => void;
}

const EXTENSION_RE = /(?:chrome|moz|safari(?:-web)?)-extension:\/\//i;
const JSON_CONTENT_TYPE = "application/json";

function asString(value: unknown): string {
  return value == null ? "" : String(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function stripQueryAndHash(raw: unknown): string {
  return typeof raw === "string" ? raw.split("?")[0]!.split("#")[0]! : "";
}

function viewportBucket(width: number): string {
  if (width < 640) return "mobile";
  if (width < 1024) return "tablet";
  if (width < 1440) return "desktop";
  return "wide";
}

export function installTelemetryBeacon(win: BeaconWindowLike): void {
  const nav = win.navigator ?? {};
  if (nav.doNotTrack === "1") return;

  let lcp: number | null = null;
  let inp: number | null = null;
  let cls = 0;
  let vitalsSent = false;
  let errorCount = 0;
  let perfCount = 0;
  const seenErrors = new Set<string>();

  const currentPath = (): string =>
    stripQueryAndHash(win.location?.pathname) || "/";
  const currentViewport = (): string => viewportBucket(win.innerWidth || 0);

  const send = (kind: string, payload: Record<string, unknown>): void => {
    const url = `/_telemetry/${kind}`;
    const body = JSON.stringify(payload);
    try {
      if (
        nav.sendBeacon &&
        win.Blob &&
        nav.sendBeacon(url, new win.Blob([body], { type: JSON_CONTENT_TYPE }))
      ) {
        return;
      }
      if (win.fetch) {
        const req = win.fetch(url, {
          method: "POST",
          headers: { "Content-Type": JSON_CONTENT_TYPE },
          body,
          keepalive: true,
        });
        if (req && typeof req.catch === "function") req.catch(() => {});
        return;
      }
      if (win.XMLHttpRequest) {
        const xhr = new win.XMLHttpRequest();
        xhr.open("POST", url, true);
        xhr.setRequestHeader("Content-Type", JSON_CONTENT_TYPE);
        xhr.send(body);
      }
    } catch {
      // Telemetry must never break the host page.
    }
  };

  const observe = (
    type: string,
    handler: (entry: BeaconPerformanceEntry) => void,
  ): void => {
    if (!win.PerformanceObserver) return;
    try {
      const observer = new win.PerformanceObserver((list) => {
        for (const entry of list.getEntries()) handler(entry);
      });
      observer.observe({ type, buffered: true });
    } catch {
      // Unsupported entry type on older browsers.
    }
  };

  observe("largest-contentful-paint", (entry) => {
    if (typeof entry.startTime === "number") lcp = Math.round(entry.startTime);
  });
  observe("layout-shift", (entry) => {
    if (!entry.hadRecentInput && typeof entry.value === "number") {
      cls += entry.value;
    }
  });
  observe("event", (entry) => {
    if (typeof entry.duration !== "number") return;
    const duration = Math.round(entry.duration);
    if (duration > 0 && (inp === null || duration > inp)) inp = duration;
  });

  const sendVitals = (): void => {
    if (vitalsSent) return;
    vitalsSent = true;
    send("vitals", {
      path: currentPath(),
      viewport: currentViewport(),
      lcp,
      inp,
      cls: Math.round(cls * 1000) / 1000,
    });
  };

  const listen = (
    type: string,
    fn: (event: unknown) => void,
    capture = false,
  ): void => {
    win.addEventListener?.(type, fn, capture);
  };

  listen("visibilitychange", () => {
    if (win.document?.visibilityState === "hidden") sendVitals();
  });
  listen("pagehide", sendVitals);

  const sendError = (
    rawType: unknown,
    rawMessage: unknown,
    rawSource: unknown,
    rawLine: unknown,
    rawCol: unknown,
    rawStack: unknown,
    rawComponent?: unknown,
  ): void => {
    if (errorCount >= 5) return;
    const type = asString(rawType || "Error").slice(0, 80);
    const message = asString(rawMessage).slice(0, 300);
    const source = stripQueryAndHash(rawSource).slice(0, 300);
    const stack = asString(rawStack).slice(0, 1500);

    if (
      (!message && !source) ||
      message.includes("ResizeObserver loop") ||
      ((message === "Script error." || message === "Script error") &&
        !source) ||
      EXTENSION_RE.test(source) ||
      (!source && (EXTENSION_RE.test(stack) || EXTENSION_RE.test(message)))
    ) {
      return;
    }

    const line =
      typeof rawLine === "number" && rawLine >= 0 ? Math.floor(rawLine) : null;
    const col =
      typeof rawCol === "number" && rawCol >= 0 ? Math.floor(rawCol) : null;
    const dedupeKey = `${type}|${message}|${source}|${line ?? ""}`;
    if (seenErrors.has(dedupeKey)) return;
    seenErrors.add(dedupeKey);
    errorCount++;

    const payload: Record<string, unknown> = {
      path: currentPath(),
      viewport: currentViewport(),
      type,
      message,
    };
    if (source) payload.source = source;
    if (line !== null) payload.line = line;
    if (col !== null) payload.col = col;
    if (stack) payload.stack = stack;
    if (rawComponent) payload.component = asString(rawComponent).slice(0, 64);
    send("error", payload);
  };

  // Capture-phase resource load failures (<script>, <video>, <audio>, stylesheet <link>).
  listen(
    "error",
    (event) => {
      const target = isObject(event) ? event.target : null;
      if (!isObject(target) || target === win || !target.tagName) return;
      const tag = asString(target.tagName).toUpperCase();
      const isStylesheet =
        tag === "LINK" &&
        asString(target.rel).toLowerCase().includes("stylesheet");
      if (
        tag === "SCRIPT" ||
        tag === "VIDEO" ||
        tag === "AUDIO" ||
        isStylesheet
      ) {
        const url = target.src || target.href || "";
        if (url) {
          sendError(
            "ResourceError",
            `Failed to load ${tag.toLowerCase()}`,
            url,
            null,
            null,
            "",
          );
        }
      }
    },
    true,
  );

  // Uncaught runtime errors.
  listen("error", (event) => {
    if (!isObject(event)) return;
    const target = event.target;
    if (isObject(target) && target !== win && target.tagName) return;
    const err = event.error;
    const errObj = isObject(err) ? err : null;
    sendError(
      errObj?.name || "Error",
      errObj?.message || event.message || asString(err),
      event.filename || "",
      event.lineno,
      event.colno,
      errObj?.stack || "",
    );
  });

  // Unhandled promise rejections.
  listen("unhandledrejection", (event) => {
    const reason = isObject(event) ? event.reason : null;
    const reasonObj = isObject(reason) ? reason : null;
    const name = reasonObj ? asString(reasonObj.name) : "";
    const msg = reasonObj ? asString(reasonObj.message) : "";
    const message = reasonObj
      ? name && msg && name !== "Error" && !msg.startsWith(name)
        ? `${name}: ${msg}`
        : msg || name || "Unhandled rejection"
      : reason == null
        ? "Unhandled rejection"
        : asString(reason);
    sendError(
      "UnhandledRejection",
      message,
      "",
      null,
      null,
      reasonObj?.stack || "",
    );
  });

  Reflect.set(
    win,
    "__harrhyReportError",
    (
      err: unknown,
      ctx: {
        type?: string;
        source?: string;
        line?: number;
        col?: number;
        component?: string;
      } = {},
    ) => {
      const errObj = isObject(err) ? err : null;
      sendError(
        ctx.type || errObj?.name || "Error",
        errObj?.message
          ? asString(errObj.message)
          : asString(err || "Unknown error"),
        ctx.source || "",
        ctx.line,
        ctx.col,
        errObj?.stack || "",
        ctx.component,
      );
    },
  );

  Reflect.set(win, "__harrhyReportPerf", (metric: unknown) => {
    if (perfCount >= 3 || !isObject(metric)) return;
    perfCount++;
    send("perf", {
      ...metric,
      path: stripQueryAndHash(metric.path) || currentPath(),
      viewport: metric.viewport || currentViewport(),
    });
  });
}

if (typeof window !== "undefined") {
  installTelemetryBeacon(window as unknown as BeaconWindowLike);
}
