import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sealSession } from "@harrhy/atproto/session";
import { OrbRuntime } from "@harrhy/orbit";
import { HOSTS } from "@harrhy/host";
import { ORB_CATALOG } from "@harrhy/spec/catalog";
import { parseOtlpLogsPayload } from "../src/otlp.ts";
import { createTelemetryRouter, telemetryRoutes } from "../src/router.tsx";
import { createTelemetryStore, TelemetryOrb } from "../src/store.ts";

const INFRA_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

interface RouteEntryLike {
  readonly method: string;
  readonly source: string;
  readonly regex: RegExp;
}

function compileRouteSource(source: string): RegExp {
  const path = source.startsWith("/") ? source : `/${source}`;
  const escaped = path
    .split("/")
    .map((seg) => {
      if (seg.startsWith("*")) return ".+";
      if (seg.startsWith(":")) return "[^/]+";
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return new RegExp(`^${escaped}$`);
}

function collectRouteEntries(
  obj: Record<string, unknown>,
  out: RouteEntryLike[] = [],
): RouteEntryLike[] {
  for (const val of Object.values(obj)) {
    if (!val || typeof val !== "object") continue;
    const candidate = val as {
      method?: unknown;
      pattern?: { source?: unknown };
    };
    if (candidate.pattern && typeof candidate.pattern.source === "string") {
      out.push({
        method:
          typeof candidate.method === "string"
            ? candidate.method.toUpperCase()
            : "ANY",
        source: candidate.pattern.source,
        regex: compileRouteSource(candidate.pattern.source),
      });
    } else {
      collectRouteEntries(val as Record<string, unknown>, out);
    }
  }
  return out;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...listTsFiles(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const STATIC_PREFIXES = [
  "/assets/",
  "/brand/",
  "/favicon",
  "/apple-touch-icon",
];

function normalizeSamplePath(raw: string): string | null {
  const cleaned = raw
    .replace(/\$\{[^}]+\}/g, "sample")
    .split("#")[0]!
    .split("?")[0]!;
  if (!cleaned.startsWith("/") || cleaned.startsWith("//")) return null;
  if (STATIC_PREFIXES.some((p) => cleaned === p || cleaned.startsWith(p))) {
    return null;
  }
  return cleaned;
}

interface ExtractedLink {
  readonly file: string;
  readonly line: number;
  readonly method: "GET" | "POST";
  readonly raw: string;
  readonly samplePath: string;
}

function extractLinksFromFile(filePath: string): ExtractedLink[] {
  const src = readFileSync(filePath, "utf8");
  const rel = relative(INFRA_ROOT, filePath);
  const out: ExtractedLink[] = [];
  const lineOf = (idx: number) => src.slice(0, idx).split("\n").length;

  const patterns: Array<{
    re: RegExp;
    method: "GET" | "POST" | "FORM" | "FETCH";
  }> = [
    { re: /\bhref\s*=\s*"(\/[^"]*)"/g, method: "GET" },
    { re: /\bhref\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "GET" },
    { re: /\baction\s*=\s*"(\/[^"]*)"/g, method: "FORM" },
    { re: /\baction\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "FORM" },
    { re: /\bfetch\(\s*"(\/[^"]*)"/g, method: "FETCH" },
    { re: /\bfetch\(\s*`(\/[^`]*)`/g, method: "FETCH" },
  ];

  for (const { re, method } of patterns) {
    for (const m of src.matchAll(re)) {
      const raw = m[1]!;
      const samplePath = normalizeSamplePath(raw);
      if (!samplePath) continue;
      let resolvedMethod: "GET" | "POST" = "GET";
      if (method === "FORM") {
        const start = Math.max(0, (m.index ?? 0) - 200);
        const end = Math.min(src.length, (m.index ?? 0) + 200);
        const ctx = src.slice(start, end);
        resolvedMethod = /\bmethod\s*=\s*["']get["']/i.test(ctx)
          ? "GET"
          : "POST";
      } else if (method === "FETCH") {
        const end = Math.min(src.length, (m.index ?? 0) + 220);
        const ctx = src.slice(m.index ?? 0, end);
        resolvedMethod = /\bmethod\s*:\s*["']POST["']/i.test(ctx)
          ? "POST"
          : "GET";
      }
      out.push({
        file: rel,
        line: lineOf(m.index ?? 0),
        method: resolvedMethod,
        raw,
        samplePath,
      });
    }
  }
  return out;
}

function matchesAnyRoute(
  routes: readonly RouteEntryLike[],
  method: "GET" | "POST",
  samplePath: string,
): boolean {
  for (const r of routes) {
    if (r.method !== "ANY" && r.method !== method) continue;
    if (r.regex.test(samplePath)) return true;
  }
  return false;
}

function extractHtmlLinksAndForms(
  label: string,
  html: string,
): Array<{ label: string; method: "GET" | "POST"; raw: string; path: string }> {
  const out: Array<{
    label: string;
    method: "GET" | "POST";
    raw: string;
    path: string;
  }> = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)) {
    const raw = m[1]!.replaceAll("&amp;", "&");
    const path = normalizeSamplePath(raw);
    if (path) out.push({ label, method: "GET", raw, path });
  }
  for (const m of html.matchAll(/<form\b([^>]*)>/gi)) {
    const attrs = m[1]!;
    const actionMatch = /\baction="([^"]+)"/i.exec(attrs);
    if (!actionMatch) continue;
    const raw = actionMatch[1]!.replaceAll("&amp;", "&");
    const path = normalizeSamplePath(raw);
    if (!path) continue;
    const methodMatch = /\bmethod="([^"]+)"/i.exec(attrs);
    const method =
      methodMatch?.[1]?.toUpperCase() === "GET" ? "GET" : ("POST" as const);
    out.push({ label, method, raw, path });
  }
  return out;
}

test("Infra views, router JSX, client script, and rendered HTML pages only reference registered telemetryRoutes", async () => {
  const routes = collectRouteEntries(
    telemetryRoutes as unknown as Record<string, unknown>,
  );
  assert.ok(routes.length >= 16, "telemetryRoutes should register all routes");

  const failures: string[] = [];
  const sourceFiles = [
    ...listTsFiles(join(INFRA_ROOT, "src/views")),
    ...listTsFiles(join(INFRA_ROOT, "src/components")),
    ...listTsFiles(join(INFRA_ROOT, "src/client")),
    join(INFRA_ROOT, "src/router.tsx"),
  ];
  for (const file of sourceFiles) {
    for (const link of extractLinksFromFile(file)) {
      if (!matchesAnyRoute(routes, link.method, link.samplePath)) {
        failures.push(
          `${link.file}:${link.line} -> ${link.method} ${link.raw} (tested as ${link.samplePath})`,
        );
      }
    }
  }

  // Render every UI route end-to-end through createTelemetryRouter and validate all emitted <a href> and <form action>.
  const now = Date.now();
  const traceId = "0123456789abcdef0123456789abcdef";
  const runtime = new OrbRuntime(new DatabaseSync(":memory:"), TelemetryOrb, {
    pollIntervalMs: 0,
    authorize: () => true,
  });
  const store = createTelemetryStore(runtime, {
    defaultGear: "cruise",
    bucket: { put: async () => {} },
  });
  await store.ingestEvents(
    parseOtlpLogsPayload([
      {
        ts: now,
        service: "hub",
        environment: "production",
        "event.kind": "pageview",
        operation: "hub.site.page",
        outcome: "degraded",
        trace_id: traceId,
        span_id: "1111222233334444",
        duration_ms: 310,
        "site.id": "jack",
        "http.method": "GET",
        "http.route": "/missing",
        "http.status": 404,
        "error.type": "NotFound",
      },
      {
        ts: now,
        service: "hub",
        environment: "production",
        "event.kind": "client_error",
        operation: "client.error",
        outcome: "error",
        trace_id: traceId,
        "site.id": "jack",
        "http.host": "jack.harrhy.xyz",
        "http.route": "/map",
        "error.type": "TypeError",
        "error.message": "webgl context lost",
        "client.component": "GlobeCanvas",
      },
      {
        ts: now,
        service: "hub",
        environment: "production",
        "event.kind": "client_perf",
        operation: "client.perf",
        outcome: "ok",
        trace_id: traceId,
        "site.id": "jack",
        "http.host": "jack.harrhy.xyz",
        "http.route": "/map",
        "perf.engine": "webgl2",
        "perf.component": "GlobeCanvas",
        "perf.fps_avg": 59.5,
        "perf.frame_p95_ms": 17.1,
        "perf.jank_pct": 0.4,
        "perf.init_ms": 120,
        "perf.gpu": "Apple M3",
      },
    ]),
  );
  await store.flushToR2();

  const infraOrbEntry =
    ORB_CATALOG.find((o) => o.worker === "infra") ?? ORB_CATALOG[0]!;
  const stub = Object.assign(Object.create(store), store, {
    inspect: async (q: { kind: string; table?: string }) =>
      q.kind === "summary"
        ? {
            sizeBytes: 4096,
            alarmAt: now + 60_000,
            tables: [{ name: "telemetry_events", rows: 120 }],
            kv: [],
          }
        : {
            table: q.table ?? "telemetry_events",
            columns: ["id"],
            rows: [["ev-1"]],
            total: 120,
            offset: 50,
          },
  });

  const secret = "s".repeat(32);
  const ownerTok = await sealSession(
    {
      did: "did:plc:owner",
      handle: "jack.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "",
      isLocal: true,
    },
    secret,
  );
  const otherTok = await sealSession(
    {
      did: "did:plc:other",
      handle: "other.harrhy.xyz",
      accessJwt: "",
      refreshJwt: "",
      pdsUrl: "",
      isLocal: true,
    },
    secret,
  );
  const env = {
    ORBIT_SESSION_SECRET: secret,
    ORBIT_HUB_OWNER_DID: "did:plc:owner",
    INFRA_HUB_URL: "https://auth.harrhy.test",
    INFRA_ORBS: {
      idFromName: () => "default",
      get: () => stub,
    },
    TELEMETRY_BUCKET: {
      head: async () => null,
      get: async () => null,
    },
  } as never;
  const router = createTelemetryRouter(env);

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes("/call/listBans"))
      return Response.json({ ok: true, result: [] });
    if (u.includes("/call/status")) {
      return Response.json({
        ok: true,
        result: {
          version: 1,
          modes: { feeds: "block", tripwire: "block" },
          feeds: [],
          active_bans: 0,
          allow: [],
          hits: [],
        },
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  try {
    const uiPages = [
      "/",
      "/hosts",
      `/hosts/${encodeURIComponent(HOSTS[0]!.name)}`,
      `/orbs/${encodeURIComponent(infraOrbEntry.nodeId)}?instance=default&table=telemetry_events&offset=50`,
      "/stream?outcome=degraded",
      "/stream?tab=traces",
      `/traces/${traceId}`,
      "/analytics?site=jack&days=14",
      "/analytics?tab=client&days=14",
      "/analytics?tab=firewall&days=7",
      "/budget",
    ];
    for (const page of uiPages) {
      const res = await router.fetch(
        new Request(`https://infra.harrhy.xyz${page}`, {
          headers: {
            Cookie: `__Host-harrhy_session=${encodeURIComponent(ownerTok)}`,
          },
        }),
      );
      assert.equal(res.status, 200, `Expected 200 on ${page}`);
      const html = await res.text();
      for (const item of extractHtmlLinksAndForms(page, html)) {
        if (!matchesAnyRoute(routes, item.method, item.path)) {
          failures.push(
            `rendered(${item.label}) -> ${item.method} ${item.raw} (tested as ${item.path})`,
          );
        }
      }
    }

    // Verify 403 denied page links/forms too
    const deniedRes = await router.fetch(
      new Request("https://infra.harrhy.xyz/", {
        headers: {
          Cookie: `__Host-harrhy_session=${encodeURIComponent(otherTok)}`,
        },
      }),
    );
    assert.equal(deniedRes.status, 403);
    for (const item of extractHtmlLinksAndForms(
      "denied-403",
      await deniedRes.text(),
    )) {
      if (!matchesAnyRoute(routes, item.method, item.path)) {
        failures.push(
          `rendered(${item.label}) -> ${item.method} ${item.raw} (tested as ${item.path})`,
        );
      }
    }
  } finally {
    globalThis.fetch = realFetch;
  }

  assert.deepEqual(
    failures,
    [],
    `Infra has view links/actions not matching any registered telemetryRoutes:\n${failures.join("\n")}`,
  );
});
