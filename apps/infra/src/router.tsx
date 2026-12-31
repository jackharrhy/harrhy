import { hostSampleSchema, type HostSnapshot } from "./host.ts";
import { HOSTS } from "@harrhy/host";
import { HostsOverviewView, HostView } from "./views/host.tsx";
import {
  BucketAccessError,
  buildSandboxedObjectHeaders,
  copyBucketObject,
  deleteBucketObjects,
  headBucketObject,
  listBucketObjects,
  moveBucketObject,
  scanBucketObjects,
  toObjectInfo,
  validateBucketKey,
  type BucketLike,
} from "@harrhy/orbit/buckets";
import {
  createCrossOriginGuard,
  resolvePublicRequestUrl,
} from "@harrhy/orbit/http";
import type { OrbSummary, TableRows } from "@harrhy/orbit/inspect";
import { newHttpBatchRpcResponse } from "@harrhy/orbit/rpc";
import {
  deleteBucket,
  hubBase,
  INFRA_TELEMETRY_BUCKET_DESCRIPTOR,
  inspectOrb,
  inspectOrbOps,
  inspectOrbSql,
  isInfraTelemetryBucket,
  listAllBuckets,
  listBucket,
  listInstances,
  moveBucket,
  scanBucket,
} from "./hub-inspect.ts";
import { ORB_CATALOG } from "@harrhy/spec/catalog";
import { BucketDetailView, BucketsIndexView } from "./views/buckets.tsx";
import { OrbView } from "./views/orb.tsx";
import { SystemView } from "./views/system.tsx";
import { csp } from "remix/middleware/csp";
import { formData } from "remix/middleware/form-data";
import { createRouter } from "remix/router";
import { get, post, put, route } from "remix/routes";
import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
  SESSION_COOKIE_RE,
} from "@harrhy/atproto/session";
import {
  authOrigin,
  checkCookieCsrf,
  resolveSessionToken,
  verifyIngest,
  verifyOperator,
  type OperatorCheck,
} from "./auth.ts";
import { parseTelemetryGear as parseGear } from "./gears.ts";
import { getInfraOrbStub, type TelemetryEnv } from "./env.ts";
import { parseOtlpLogsPayload } from "./otlp.ts";
import { createInfraRpcTarget } from "./rpc.ts";
import { loadFireTally } from "./fire-tally.ts";
import {
  AnalyticsTabBar,
  TelemetryAnalyticsView,
  type AnalyticsTabId,
} from "./views/analytics.tsx";
import { TelemetryBudgetView } from "./views/budget.tsx";
import { TelemetryClientHealthView } from "./views/client-health.tsx";
import { TelemetryCloudView, type CloudTabId } from "./views/cloud.tsx";
import { TelemetryDnsView, type DnsTabId } from "./views/dns.tsx";
import { parseCloudSpendSample } from "./cloud.ts";
import { TelemetryFirewallView } from "./views/firewall.tsx";
import {
  TelemetryIssueDetailView,
  TelemetryIssuesView,
} from "./views/issues.tsx";
import { parseWindowId, WINDOW_MS } from "./components/format.ts";
import {
  InfraDeniedPage,
  renderTelemetryHtml,
  TelemetryShell,
} from "./views/shell.tsx";
import { TelemetryStreamView } from "./views/stream.tsx";
import {
  TelemetryTracesIndexView,
  TelemetryTraceWaterfallView,
} from "./views/traces.tsx";

export const telemetryRoutes = route({
  healthz: get("/healthz"),
  ws: get("/ws"),
  ingestLogs: post("/v1/logs"),
  ingestHost: post("/v1/host"),
  ingestCloudSpend: post("/v1/cloud/spend"),
  getPolicy: get("/v1/policy"),
  rpc: post("/rpc"),
  apiArchiveObject: get("/api/archives/object"),
  apiBucketObjectGet: get("/api/buckets/:bucket/object"),
  apiBucketObjectPut: put("/api/buckets/:bucket/object"),
  authCallback: get("/_auth/callback"),
  logout: post("/logout"),
  tracePage: get("/traces/:traceId"),
  analyticsPage: get("/analytics"),
  budgetPage: get("/budget"),
  dnsPage: get("/dns"),
  dnsCheckAction: post("/dns/check"),
  cloudPage: get("/cloud"),
  cloudCheckAction: post("/cloud/check"),
  bucketsIndex: get("/buckets"),
  bucketDetail: get("/buckets/:bucket"),
  bucketAction: post("/buckets/:bucket/action"),
  orbPage: get("/orbs/:nodeId"),
  hostsIndex: get("/hosts"),
  hostPage: get("/hosts/:name"),
  issuesPage: get("/issues"),
  issueDetailPage: get("/issues/:fingerprint"),
  issueAction: post("/issues/:fingerprint/action"),
  streamPage: get("/stream"),
  home: get("/"),
});

function deniedJson(
  reason: Exclude<OperatorCheck, { ok: true }>["reason"] | "token",
): Response {
  const status =
    reason === "forbidden" ? 403 : reason === "misconfigured" ? 503 : 401;
  return Response.json({ error: reason }, { status });
}

/** Ingest token (hub exporter) or a signed-in operator. */
async function verifyMachineOrOperator(request: Request, env: TelemetryEnv) {
  if (verifyIngest(request, env)) {
    return { ok: true, role: "machine" } as const;
  }
  const op = await verifyOperator(request, env);
  if (!op.ok) return op;
  return { ok: true, role: "operator" } as const;
}

function buildSimulatedBurst() {
  const now = Date.now();
  const samples: Array<{
    site: string;
    path: string;
    city: string;
    country: string;
    colo: string;
    lat: number;
    lng: number;
    referer: string;
    browser: string;
    device: string;
    viewport: string;
    outcome: "ok" | "degraded" | "error";
    status: number;
    lcp: number;
    inp: number;
    cls: number;
  }> = [
    {
      site: "andrew",
      path: "/film-music",
      city: "London",
      country: "GB",
      colo: "LHR",
      lat: 51.5,
      lng: -0.1,
      referer: "bsky.app",
      browser: "Firefox",
      device: "desktop",
      viewport: "desktop",
      outcome: "ok",
      status: 200,
      lcp: 920,
      inp: 36,
      cls: 0.01,
    },
    {
      site: "jack",
      path: "/about",
      city: "Tokyo",
      country: "JP",
      colo: "NRT",
      lat: 35.7,
      lng: 139.7,
      referer: "news.ycombinator.com",
      browser: "Chrome",
      device: "desktop",
      viewport: "wide",
      outcome: "ok",
      status: 200,
      lcp: 740,
      inp: 28,
      cls: 0.005,
    },
    {
      site: "luke",
      path: "/",
      city: "New York",
      country: "US",
      colo: "EWR",
      lat: 40.7,
      lng: -74.0,
      referer: "github.com",
      browser: "Safari",
      device: "mobile",
      viewport: "mobile",
      outcome: "ok",
      status: 200,
      lcp: 1280,
      inp: 64,
      cls: 0.03,
    },
    {
      site: "andrew",
      path: "/paintings",
      city: "St. John's",
      country: "CA",
      colo: "YYT",
      lat: 47.6,
      lng: -52.7,
      referer: "",
      browser: "Chrome",
      device: "desktop",
      viewport: "desktop",
      outcome: "ok",
      status: 200,
      lcp: 1050,
      inp: 41,
      cls: 0.02,
    },
    {
      site: "jack",
      path: "/devblog",
      city: "Berlin",
      country: "DE",
      colo: "FRA",
      lat: 52.5,
      lng: 13.4,
      referer: "lobste.rs",
      browser: "Firefox",
      device: "desktop",
      viewport: "desktop",
      outcome: "degraded",
      status: 404,
      lcp: 1620,
      inp: 88,
      cls: 0.04,
    },
    {
      site: "andrew",
      path: "/about",
      city: "Sydney",
      country: "AU",
      colo: "SYD",
      lat: -33.9,
      lng: 151.2,
      referer: "bsky.app",
      browser: "Safari",
      device: "tablet",
      viewport: "tablet",
      outcome: "ok",
      status: 200,
      lcp: 1180,
      inp: 52,
      cls: 0.01,
    },
  ];

  const events: Array<Record<string, unknown>> = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const traceId = crypto.randomUUID().replaceAll("-", "");
    const rootSpan = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const doSpan = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const r2Span = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const t0 = now - (samples.length - i) * 1400;
    const doDur = 6 + (i % 4) * 3;
    const r2Dur = 4 + (i % 3) * 2;
    const totalDur = doDur + r2Dur + 9;
    const bucket = "r2:site_media";

    events.push(
      {
        ts: t0,
        start_ms: t0,
        service: "hub",
        environment: "development",
        "event.kind": "pageview",
        operation: "hub.site.page",
        outcome: s.outcome,
        trace_id: traceId,
        span_id: rootSpan,
        duration_ms: totalDur,
        "site.id": s.site,
        "http.method": "GET",
        "http.route": s.path,
        "http.status": s.status,
        "http.referer_host": s.referer,
        "geo.country": s.country,
        "geo.city": s.city,
        "geo.colo": s.colo,
        "geo.lat": s.lat,
        "geo.lng": s.lng,
        "ua.browser": s.browser,
        "ua.os": s.device === "mobile" ? "iOS" : "macOS",
        "ua.device": s.device,
        "visitor.hash": `sim-${s.city.toLowerCase()}-${i}`,
      },
      {
        ts: t0 + 2,
        start_ms: t0 + 2,
        service: "hub",
        environment: "development",
        "event.kind": "span",
        operation: "do.site.getViews",
        outcome: "ok",
        trace_id: traceId,
        span_id: doSpan,
        parent_span_id: rootSpan,
        "peer.service": "do:SiteOrbObject",
        "span.kind": "client",
        duration_ms: doDur,
        "site.id": s.site,
      },
      {
        ts: t0 + 3 + doDur,
        start_ms: t0 + 3 + doDur,
        service: "hub",
        environment: "development",
        "event.kind": "span",
        operation: "r2.get",
        outcome: "ok",
        trace_id: traceId,
        span_id: r2Span,
        parent_span_id: rootSpan,
        "peer.service": bucket,
        "span.kind": "client",
        duration_ms: r2Dur,
        "site.id": s.site,
      },
      {
        ts: t0 + totalDur + 30,
        start_ms: t0 + totalDur + 30,
        service: "hub",
        environment: "development",
        "event.kind": "vitals",
        operation: "web.vitals",
        outcome: "ok",
        "site.id": s.site,
        "http.route": s.path,
        "viewport.bucket": s.viewport,
        "vitals.lcp_ms": s.lcp,
        "vitals.inp_ms": s.inp,
        "vitals.cls": s.cls,
      },
    );
  }

  const simTraceId = crypto.randomUUID().replaceAll("-", "");
  events.push(
    {
      ts: now - 500,
      start_ms: now - 500,
      service: "hub",
      environment: "development",
      "event.kind": "client_error",
      operation: "client.error",
      outcome: "error",
      trace_id: simTraceId,
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/about",
      "error.type": "TypeError",
      "error.message": "Cannot read properties of null (reading 'getContext')",
      "ua.browser": "Safari",
      "ua.browser_version": "18.2",
      "ua.os": "iOS",
      "ua.device": "mobile",
      "viewport.bucket": "mobile",
      "client.component": "GlobeCanvas",
      "client.source": "/assets/globe.js",
      "client.line": 142,
      "client.col": 19,
      "client.stack":
        "TypeError: Cannot read properties of null (reading 'getContext')\n    at mountGlobe (/assets/globe.js:142:19)",
    },
    {
      ts: now - 300,
      start_ms: now - 300,
      service: "hub",
      environment: "development",
      "event.kind": "client_perf",
      operation: "client.perf",
      outcome: "ok",
      trace_id: simTraceId,
      "site.id": "jack",
      "http.host": "jack.harrhy.xyz",
      "http.route": "/about",
      "ua.browser": "Chrome",
      "ua.browser_version": "131.0",
      "ua.os": "macOS",
      "ua.device": "desktop",
      "viewport.bucket": "desktop",
      "perf.engine": "webgl2",
      "perf.component": "GlobeCanvas",
      "perf.fps_avg": 58.6,
      "perf.frame_p95_ms": 17.8,
      "perf.jank_pct": 1.2,
      "perf.init_ms": 185,
      "perf.sample_s": 10,
      "perf.gpu": "Apple M3 Pro",
    },
  );
  return parseOtlpLogsPayload(events);
}

export const resolveInfraPublicUrl = resolvePublicRequestUrl;

const infraCrossOriginGuard = createCrossOriginGuard({
  cookiePattern: SESSION_COOKIE_RE,
  websocketPaths: ["/ws"],
});

const infraCspMiddleware = csp({
  policy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", "https:"],
    fontSrc: ["'self'", "data:"],
    connectSrc: ["'self'", "ws:", "wss:"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    frameAncestors: ["'none'"],
  },
});

const infraFormDataMiddleware = formData({ suppressErrors: true });

export const checkInfraCsrfOrigin = infraCrossOriginGuard.check;
const strictCookieCsrfMiddleware = (
  context: { request: Request },
  next: () => Promise<Response>,
) => {
  const blocked = checkCookieCsrf(context.request);
  if (blocked) return blocked;
  return next();
};

export function createTelemetryRouter(env: TelemetryEnv) {
  const router = createRouter({
    middleware: [
      infraCrossOriginGuard.middleware,
      strictCookieCsrfMiddleware,
      infraCspMiddleware,
    ],
  });
  const isDev =
    env.INFRA_DEV_ALLOW_UNAUTH === "1" &&
    env.NODE_ENV?.trim().toLowerCase() !== "production";

  async function requireUiAuth(request: Request) {
    const auth = await verifyOperator(request, env);
    if (auth.ok) return { ok: true as const };
    const requestUrl = new URL(request.url);
    if (auth.reason === "signin") {
      const bounce = new URL("/bounce", authOrigin(requestUrl, env));
      bounce.searchParams.set("next", request.url);
      return {
        ok: false as const,
        response: Response.redirect(bounce.toString(), 303),
      };
    }
    return {
      ok: false as const,
      response: await renderTelemetryHtml(
        <InfraDeniedPage
          requestUrl={requestUrl}
          message={
            auth.reason === "forbidden"
              ? "Infra is for the operator only. You're signed in as someone else."
              : "Sign-in isn't configured on this server (session secret or owner DID missing)."
          }
        />,
        auth.reason === "forbidden" ? 403 : 503,
      ),
    };
  }

  async function loadShellData() {
    const stub = getInfraOrbStub(env);
    const [stats, budget, policies] = await Promise.all([
      stub.getStats(),
      stub.getBudget(),
      stub.listPolicies(),
    ]);
    return { stub, stats, budget, policies };
  }

  router.map(telemetryRoutes, {
    actions: {
      healthz() {
        return Response.json({ ok: true, service: "infra" });
      },

      async ws({ request }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        return getInfraOrbStub(env).fetch(request);
      },

      async ingestLogs({ request }) {
        if (!verifyIngest(request, env)) return deniedJson("token");
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json(
            { error: "Invalid JSON payload" },
            { status: 400 },
          );
        }
        const events = parseOtlpLogsPayload(body);
        const res = await getInfraOrbStub(env).ingestEvents(events);
        return Response.json({
          ok: true,
          accepted: res.accepted,
          policies: res.policies,
        });
      },

      async ingestHost({ request }) {
        if (!verifyIngest(request, env)) return deniedJson("token");
        const parsed = hostSampleSchema.safeParse(
          await request.json().catch(() => null),
        );
        if (
          !parsed.success ||
          !HOSTS.some((h) => h.name === parsed.data.host)
        ) {
          return Response.json(
            { error: "invalid host sample" },
            { status: 400 },
          );
        }
        await getInfraOrbStub(env).ingestHostSample(parsed.data);
        return Response.json({ ok: true });
      },

      async ingestCloudSpend({ request }) {
        const auth = await verifyMachineOrOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const parsed = parseCloudSpendSample(
          await request.json().catch(() => null),
        );
        if (!parsed.ok) {
          return Response.json({ error: parsed.error }, { status: 400 });
        }
        const result = await getInfraOrbStub(env).recordCloudSpend(parsed.data);
        return Response.json({ ok: true, ...result });
      },

      async getPolicy({ request }) {
        const auth = await verifyMachineOrOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const policies = await getInfraOrbStub(env).getPoliciesMap();
        return Response.json({ policies });
      },

      async rpc({ request }) {
        const auth = await verifyMachineOrOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const target = createInfraRpcTarget({
          role: auth.role,
          isDev,
          queryEvents: (filters) => getInfraOrbStub(env).queryEvents(filters),
          getTrace: (traceId) => getInfraOrbStub(env).getTrace(traceId),
          getAnalytics: (params) =>
            getInfraOrbStub(env).getAnalytics({
              siteId: params?.siteId ?? "all",
              days: Number.isFinite(params?.days) ? params!.days! : 14,
            }),
          getTopology: (windowRaw) => {
            const win = parseWindowId(windowRaw ?? null);
            return getInfraOrbStub(env).getTopology({
              sinceMs: Date.now() - WINDOW_MS[win],
            });
          },
          getSystem: (windowRaw) => {
            const win = parseWindowId(windowRaw ?? null);
            return getInfraOrbStub(env).getSystem({
              sinceMs: Date.now() - WINDOW_MS[win],
            });
          },
          getBudget: () => getInfraOrbStub(env).getBudget(),
          setSourcePolicy: (input) => {
            const gear = parseGear(input.gear);
            if (!input.service?.trim() || !gear) {
              throw new Error("Valid service and gear are required");
            }
            return getInfraOrbStub(env).setSourcePolicy({
              service: input.service.trim(),
              gear,
              sampleAssetRate: input.sampleAssetRate,
              slowMs: input.slowMs,
              autoBrake: input.autoBrake,
            });
          },
          listArchives: (limit) =>
            getInfraOrbStub(env).listArchives(
              typeof limit === "number" && Number.isFinite(limit) ? limit : 50,
            ),
          flushToR2: () => getInfraOrbStub(env).flushToR2(),
          simulateEvent: async () => {
            const burst = buildSimulatedBurst();
            const res = await getInfraOrbStub(env).ingestEvents(burst);
            return { ok: true, accepted: res.accepted };
          },
          listIssues: (filters) => getInfraOrbStub(env).listIssues(filters),
          getIssue: (fingerprint) => getInfraOrbStub(env).getIssue(fingerprint),
          triageIssue: (input) =>
            getInfraOrbStub(env).triageIssue({
              ...input,
              authorDid: env.ORBIT_HUB_OWNER_DID?.trim() || "operator",
            }),
          bulkTriageIssues: (input) =>
            getInfraOrbStub(env).bulkTriageIssues({
              ...input,
              authorDid: env.ORBIT_HUB_OWNER_DID?.trim() || "operator",
            }),
          addIssueNote: (input) =>
            getInfraOrbStub(env).addIssueNote({
              ...input,
              authorDid: env.ORBIT_HUB_OWNER_DID?.trim() || "operator",
            }),
          backfillIssues: (sinceMs) =>
            getInfraOrbStub(env).backfillIssues(sinceMs),
          inspectOrb: (q) => Promise.resolve(getInfraOrbStub(env).inspect(q)),
          bucketsList: async () => [
            {
              ...INFRA_TELEMETRY_BUCKET_DESCRIPTOR,
              bound: Boolean(env.TELEMETRY_BUCKET),
            },
          ],
          bucketObjects: (bucket, options) => {
            if (!isInfraTelemetryBucket(bucket)) {
              throw new BucketAccessError(
                404,
                `Unknown infra bucket: ${bucket}`,
              );
            }
            return listBucketObjects(
              env.TELEMETRY_BUCKET as unknown as BucketLike,
              "harrhy-telemetry",
              options,
            );
          },
          bucketScan: (bucket, options) => {
            if (!isInfraTelemetryBucket(bucket)) {
              throw new BucketAccessError(
                404,
                `Unknown infra bucket: ${bucket}`,
              );
            }
            return scanBucketObjects(
              env.TELEMETRY_BUCKET as unknown as BucketLike,
              "harrhy-telemetry",
              options,
            );
          },
          bucketHead: (bucket, key) => {
            if (!isInfraTelemetryBucket(bucket)) {
              throw new BucketAccessError(
                404,
                `Unknown infra bucket: ${bucket}`,
              );
            }
            return headBucketObject(
              env.TELEMETRY_BUCKET as unknown as BucketLike,
              key,
            );
          },
          bucketCopy: (bucket, options) => {
            if (!isInfraTelemetryBucket(bucket)) {
              throw new BucketAccessError(
                404,
                `Unknown infra bucket: ${bucket}`,
              );
            }
            return copyBucketObject(
              env.TELEMETRY_BUCKET as unknown as BucketLike,
              "harrhy-telemetry",
              options,
            );
          },
          bucketMove: (bucket, options) => {
            if (!isInfraTelemetryBucket(bucket)) {
              throw new BucketAccessError(
                404,
                `Unknown infra bucket: ${bucket}`,
              );
            }
            return moveBucketObject(
              env.TELEMETRY_BUCKET as unknown as BucketLike,
              "harrhy-telemetry",
              options,
            );
          },
          bucketDelete: (bucket, keys) => {
            if (!isInfraTelemetryBucket(bucket)) {
              throw new BucketAccessError(
                404,
                `Unknown infra bucket: ${bucket}`,
              );
            }
            return deleteBucketObjects(
              env.TELEMETRY_BUCKET as unknown as BucketLike,
              "harrhy-telemetry",
              keys,
            );
          },
        });
        return newHttpBatchRpcResponse(request, target);
      },

      async apiBucketObjectGet({ request, url, params }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const bucketRef = decodeURIComponent(params.bucket);
        const rawKey = url.searchParams.get("key") ?? "";
        const inline = url.searchParams.get("inline") === "1";

        if (isInfraTelemetryBucket(bucketRef)) {
          try {
            const key = validateBucketKey(rawKey, "read");
            const obj = await (
              env.TELEMETRY_BUCKET as unknown as BucketLike
            ).get(key);
            if (!obj) {
              return Response.json(
                { error: "object not found" },
                { status: 404 },
              );
            }
            const headers = buildSandboxedObjectHeaders(key, obj, { inline });
            return new Response(obj.body, { status: 200, headers });
          } catch (error) {
            if (error instanceof BucketAccessError) {
              return Response.json(
                { error: error.message },
                { status: error.status },
              );
            }
            return Response.json(
              { error: error instanceof Error ? error.message : String(error) },
              { status: 500 },
            );
          }
        }

        const token = await resolveSessionToken(request, env);
        if (!token) {
          return Response.json(
            { error: "no session to forward to hub" },
            { status: 401 },
          );
        }
        const targetUrl = new URL(
          `/api/orbs/buckets/${encodeURIComponent(bucketRef)}/object`,
          hubBase(url, env),
        );
        targetUrl.searchParams.set("key", rawKey);
        if (inline) targetUrl.searchParams.set("inline", "1");
        const upstream = await fetch(targetUrl.toString(), {
          headers: { Authorization: `Bearer ${token}` },
        });
        const headers = new Headers(upstream.headers);
        headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set("Cross-Origin-Resource-Policy", "same-origin");
        headers.set("Cache-Control", "private, no-store");
        return new Response(upstream.body, {
          status: upstream.status,
          headers,
        });
      },

      async apiBucketObjectPut({ request, url, params }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const bucketRef = decodeURIComponent(params.bucket);
        const rawKey = url.searchParams.get("key") ?? "";
        const contentType =
          request.headers.get("Content-Type")?.trim() ||
          "application/octet-stream";

        if (isInfraTelemetryBucket(bucketRef)) {
          try {
            const key = validateBucketKey(rawKey, "write");
            const putObj = await (
              env.TELEMETRY_BUCKET as unknown as BucketLike
            ).put(key, request.body, { httpMetadata: { contentType } });
            if (!putObj) {
              return Response.json(
                { error: "failed to store object" },
                { status: 500 },
              );
            }
            return Response.json(toObjectInfo(putObj), { status: 200 });
          } catch (error) {
            if (error instanceof BucketAccessError) {
              return Response.json(
                { error: error.message },
                { status: error.status },
              );
            }
            return Response.json(
              { error: error instanceof Error ? error.message : String(error) },
              { status: 500 },
            );
          }
        }

        const token = await resolveSessionToken(request, env);
        if (!token) {
          return Response.json(
            { error: "no session to forward to hub" },
            { status: 401 },
          );
        }
        const targetUrl = new URL(
          `/api/orbs/buckets/${encodeURIComponent(bucketRef)}/object`,
          hubBase(url, env),
        );
        targetUrl.searchParams.set("key", rawKey);
        const upstream = await fetch(targetUrl.toString(), {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": contentType,
          },
          body: request.body,
        });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      },

      async apiArchiveObject({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const key = (url.searchParams.get("key") ?? "").replace(/^\/+/, "");
        const segments = key.split("/");
        const validKey =
          segments.length >= 2 &&
          segments[0] === "logs" &&
          !key.includes("..") &&
          segments
            .slice(1)
            .every(
              (seg) =>
                seg.length > 0 &&
                seg !== "." &&
                seg !== ".." &&
                /^[A-Za-z0-9._-]+$/.test(seg),
            );
        if (!validKey) {
          return new Response("Invalid archive key", { status: 400 });
        }
        const obj = await env.TELEMETRY_BUCKET.get(key);
        if (!obj) return new Response("Not found", { status: 404 });
        const isGzip =
          key.endsWith(".gz") || obj.httpMetadata?.contentEncoding === "gzip";
        const headers: Record<string, string> = {
          "Content-Type":
            obj.httpMetadata?.contentType ??
            "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        };
        if (isGzip) {
          headers["Content-Encoding"] = "gzip";
        }
        return new Response(obj.body, { status: 200, headers });
      },

      authCallback({ request }) {
        const secret = env.ORBIT_SESSION_SECRET?.trim();
        if (!secret) return deniedJson("misconfigured");
        return handleAuthBounceCallback(request, secret);
      },

      logout({ url }) {
        const headers = new Headers({ Location: `${authOrigin(url, env)}/` });
        for (const cookie of buildClearSessionCookies(url.origin)) {
          headers.append("Set-Cookie", cookie);
        }
        return new Response(null, { status: 303, headers });
      },

      async home({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const { stub, stats, budget, policies } = await loadShellData();
        const system = await stub.getSystem({
          sinceMs: Date.now() - WINDOW_MS[windowId],
        });
        return renderTelemetryHtml(
          <TelemetryShell
            title="System | Infra"
            view="system"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            <SystemView system={system} windowId={windowId} />
          </TelemetryShell>,
        );
      },

      async bucketsIndex({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const [{ stats, budget, policies }, buckets] = await Promise.all([
          loadShellData(),
          listAllBuckets(request, env),
        ]);
        return renderTelemetryHtml(
          <TelemetryShell
            title="Buckets | Infra"
            view="buckets"
            crumb="buckets"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
            flash={url.searchParams.get("flash") ?? undefined}
          >
            <BucketsIndexView buckets={buckets} />
          </TelemetryShell>,
        );
      },

      async bucketDetail({ request, url, params }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const bucketName = decodeURIComponent(params.bucket);
        const windowId = parseWindowId(url.searchParams.get("window"));
        const prefix = url.searchParams.get("prefix") ?? "";
        const match = url.searchParams.get("match")?.trim() ?? "";
        const cursor = url.searchParams.get("cursor") ?? undefined;
        const [{ stats, budget, policies }, listResult, scanResult] =
          await Promise.all([
            loadShellData(),
            match
              ? Promise.resolve(null)
              : listBucket(request, env, bucketName, {
                  prefix: prefix || undefined,
                  delimiter: "/",
                  limit: 200,
                  cursor,
                }),
            match
              ? scanBucket(request, env, bucketName, {
                  match,
                  prefix: prefix || undefined,
                  cursor,
                  limit: 200,
                })
              : Promise.resolve(null),
          ]);
        return renderTelemetryHtml(
          <TelemetryShell
            title={`${bucketName} | Buckets | Infra`}
            view="buckets"
            crumb={`buckets / ${bucketName}`}
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
            flash={url.searchParams.get("flash") ?? undefined}
          >
            <BucketDetailView
              bucketName={bucketName}
              prefix={prefix}
              match={match}
              listResult={listResult}
              scanResult={scanResult}
            />
          </TelemetryShell>,
        );
      },

      bucketAction: {
        middleware: [formData()],
        async handler({ request, url, params, get: getContext }) {
          const check = await requireUiAuth(request);
          if (!check.ok) return check.response;
          const bucketName = decodeURIComponent(params.bucket);
          const form = getContext(FormData);
          const op = String(form.get("op") ?? "");
          const returnPrefix = String(form.get("return_prefix") ?? "");
          let flash = "Done";
          if (op === "move") {
            const from = String(form.get("from") ?? "");
            const to = String(form.get("to") ?? "");
            const res = await moveBucket(request, env, bucketName, {
              from,
              to,
            });
            flash = res.ok
              ? `Moved ${res.data.from} -> ${res.data.to}`
              : `Move failed: ${res.error}`;
          } else if (op === "delete") {
            const key = String(form.get("key") ?? "");
            const res = await deleteBucket(request, env, bucketName, [key]);
            flash = res.ok ? `Deleted ${key}` : `Delete failed: ${res.error}`;
          } else {
            flash = "Unknown bucket action";
          }
          const dest = new URL(
            `/buckets/${encodeURIComponent(bucketName)}`,
            url.origin,
          );
          if (returnPrefix) dest.searchParams.set("prefix", returnPrefix);
          dest.searchParams.set("flash", flash);
          return Response.redirect(dest.toString(), 303);
        },
      },

      async orbPage({ request, url, params }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const entry = ORB_CATALOG.find((o) => o.nodeId === params.nodeId);
        if (!entry) return new Response("Unknown Orb", { status: 404 });
        const windowId = parseWindowId(url.searchParams.get("window"));
        const sinceMs = Date.now() - WINDOW_MS[windowId];
        const { stub, stats, budget, policies } = await loadShellData();

        const instances = await listInstances(request, env, entry);
        const wanted = url.searchParams.get("instance");
        const instance = instances.ok
          ? wanted && instances.data.includes(wanted)
            ? wanted
            : (instances.data[0] ?? null)
          : null;
        const table = url.searchParams.get("table");
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const sqlQuery = url.searchParams.get("sql")?.trim() || null;

        const [summary, rows, sqlResult, ops, events, system] =
          await Promise.all([
            instance
              ? inspectOrb<OrbSummary>(request, env, entry, instance, {
                  kind: "summary",
                })
              : null,
            instance && table
              ? inspectOrb<TableRows>(request, env, entry, instance, {
                  kind: "rows",
                  table,
                  offset: Number.isFinite(offset)
                    ? Math.max(0, Math.trunc(offset))
                    : 0,
                  limit: 50,
                })
              : null,
            instance && sqlQuery
              ? inspectOrbSql(request, env, entry, instance, sqlQuery)
              : null,
            instance ? inspectOrbOps(request, env, entry, instance) : null,
            stub.queryEvents({
              sinceMs,
              limit: 50,
              orb: {
                operationPrefix: entry.telemetryId
                  ? `orb.${entry.telemetryId}.`
                  : null,
                peerService: `do:${entry.className}`,
              },
            }),
            stub.getSystem({ sinceMs }),
          ]);

        return renderTelemetryHtml(
          <TelemetryShell
            title={`${entry.label} | Infra`}
            view="orbs"
            crumb={entry.label.toLowerCase()}
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            <OrbView
              entry={entry}
              node={system.nodes.find((n) => n.id === entry.nodeId) ?? null}
              instances={instances}
              instance={instance}
              summary={summary}
              rows={rows}
              sqlQuery={sqlQuery}
              sqlResult={sqlResult}
              ops={ops}
              selectedTable={table}
              events={events}
              windowId={windowId}
            />
          </TelemetryShell>,
        );
      },

      async dnsPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const rawTab = url.searchParams.get("tab");
        const activeTab: DnsTabId =
          rawTab === "records" ? "records" : "domains";
        const selectedZone = url.searchParams.get("zone")?.trim() || undefined;
        const selectedType = url.searchParams.get("type")?.trim() || undefined;
        const { stub, stats, budget, policies } = await loadShellData();
        const snapshot = await stub.getCloudSnapshot();
        return renderTelemetryHtml(
          <TelemetryShell
            title="DNS | Infra"
            view="dns"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
            flash={url.searchParams.get("flash") ?? undefined}
          >
            <TelemetryDnsView
              snapshot={snapshot}
              activeTab={activeTab}
              selectedZone={selectedZone}
              selectedType={selectedType}
              windowId={windowId}
            />
          </TelemetryShell>,
        );
      },

      dnsCheckAction: {
        middleware: [infraFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const check = await requireUiAuth(request);
          if (!check.ok) return check.response;
          const windowId = parseWindowId(
            String(form.get("window") ?? url.searchParams.get("window") ?? ""),
          );
          const tab = String(form.get("tab") ?? "domains");
          const zone = String(form.get("zone") ?? "").trim() || undefined;
          const result = await getInfraOrbStub(env).runCloudChecks(
            zone ? { zone } : undefined,
          );
          const next = new URL("/dns", url.origin);
          next.searchParams.set("window", windowId);
          if (tab === "records") next.searchParams.set("tab", "records");
          if (zone) next.searchParams.set("zone", zone);
          next.searchParams.set(
            "flash",
            `DNS checked ${result.dnsCheckedCount} records (${result.dnsDriftCount} drift)`,
          );
          return Response.redirect(next.toString(), 303);
        },
      },

      async cloudPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const rawTab = url.searchParams.get("tab");
        const activeTab: CloudTabId =
          rawTab === "aws" || rawTab === "cloudflare" || rawTab === "spend"
            ? rawTab
            : "overview";
        const { stub, stats, budget, policies } = await loadShellData();
        const snapshot = await stub.getCloudSnapshot();
        return renderTelemetryHtml(
          <TelemetryShell
            title="Cloud | Infra"
            view="cloud"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
            flash={url.searchParams.get("flash") ?? undefined}
          >
            <TelemetryCloudView
              snapshot={snapshot}
              activeTab={activeTab}
              windowId={windowId}
            />
          </TelemetryShell>,
        );
      },

      cloudCheckAction: {
        middleware: [infraFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const check = await requireUiAuth(request);
          if (!check.ok) return check.response;
          const windowId = parseWindowId(
            String(form.get("window") ?? url.searchParams.get("window") ?? ""),
          );
          const tab = String(form.get("tab") ?? "overview");
          const result = await getInfraOrbStub(env).runCloudChecks();
          const next = new URL("/cloud", url.origin);
          next.searchParams.set("window", windowId);
          if (tab === "aws" || tab === "cloudflare" || tab === "spend") {
            next.searchParams.set("tab", tab);
          }
          next.searchParams.set(
            "flash",
            `AWS canary ${result.canary.ok ? `ALIVE (${result.canary.latencyMs}ms)` : "DOWN"}`,
          );
          return Response.redirect(next.toString(), 303);
        },
      },

      async hostsIndex({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const sinceMs = Date.now() - WINDOW_MS[windowId];
        const { stub, stats, budget, policies } = await loadShellData();
        const hosts = await Promise.all(
          HOSTS.map(async (spec) => ({
            spec,
            snapshot: await stub.getHost(spec.name, sinceMs),
          })),
        );
        return renderTelemetryHtml(
          <TelemetryShell
            title="Hosts | Infra"
            view="host"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            <HostsOverviewView hosts={hosts} windowId={windowId} />
          </TelemetryShell>,
        );
      },

      async hostPage({ request, url, params }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const spec = HOSTS.find((h) => h.name === params.name);
        if (!spec) return new Response("Unknown host", { status: 404 });
        const windowId = parseWindowId(url.searchParams.get("window"));
        const { stub, stats, budget, policies } = await loadShellData();
        const snapshot: HostSnapshot = await stub.getHost(
          spec.name,
          Date.now() - WINDOW_MS[windowId],
        );
        return renderTelemetryHtml(
          <TelemetryShell
            title={`${spec.name} | Infra`}
            view="host"
            crumb={`hosts / ${spec.name}`}
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            <HostView
              spec={spec}
              snapshot={snapshot}
              peers={HOSTS}
              windowId={windowId}
            />
          </TelemetryShell>,
        );
      },

      async issuesPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const rawStatus = url.searchParams.get("status");
        const status =
          rawStatus === "acknowledged" ||
          rawStatus === "resolved" ||
          rawStatus === "ignored" ||
          rawStatus === "all"
            ? rawStatus
            : "open";
        const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
        const service = (url.searchParams.get("service") ?? "")
          .trim()
          .slice(0, 64);
        const notice = url.searchParams.get("notice") ?? undefined;
        const { stub, stats, budget, policies } = await loadShellData();
        const [data, anomalies] = await Promise.all([
          stub.listIssues({
            status,
            ...(q ? { q } : {}),
            ...(service ? { service } : {}),
            limit: 100,
          }),
          stub.getAnomalyBands(),
        ]);
        return renderTelemetryHtml(
          <TelemetryShell
            title="Issues | Infra"
            view="issues"
            crumb="issues"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            <TelemetryIssuesView
              data={data}
              anomalies={anomalies}
              status={status}
              q={q}
              service={service}
              notice={notice}
            />
          </TelemetryShell>,
        );
      },

      async issueDetailPage({ request, url, params }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const fingerprint = params.fingerprint ?? "";
        const notice = url.searchParams.get("notice") ?? undefined;
        const { stub, stats, budget, policies } = await loadShellData();
        const detail = await stub.getIssue(fingerprint);
        return renderTelemetryHtml(
          <TelemetryShell
            title={`${fingerprint} | Issues | Infra`}
            view="issues"
            crumb={`issues / ${fingerprint}`}
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            <TelemetryIssueDetailView detail={detail} notice={notice} />
          </TelemetryShell>,
          detail.issue ? 200 : 404,
        );
      },

      issueAction: {
        middleware: [infraFormDataMiddleware],
        async handler({ request, url, params, formData: form }) {
          const check = await requireUiAuth(request);
          if (!check.ok) return check.response;
          const fingerprint = params.fingerprint ?? "";
          const intent = String(form.get("intent") ?? "").trim();
          const note = String(form.get("note") ?? "")
            .trim()
            .slice(0, 4000);
          const commitSha = String(form.get("commit_sha") ?? "").trim();
          const compact = form.get("compact") === "1";
          const rawReturn = String(form.get("return_to") ?? "").trim();
          const returnTo =
            rawReturn.startsWith("/issues") && !rawReturn.startsWith("//")
              ? rawReturn
              : `/issues/${encodeURIComponent(fingerprint)}`;

          const stub = getInfraOrbStub(env);
          let notice = "Updated issue.";
          try {
            if (intent === "note") {
              if (!note) {
                notice = "Enter a note before submitting.";
              } else {
                await stub.addIssueNote({
                  fingerprint,
                  body: note,
                  ...(commitSha ? { commitSha } : {}),
                  authorDid: env.ORBIT_HUB_OWNER_DID?.trim() || "operator",
                });
                notice = "Note added.";
              }
            } else {
              const statusMap: Record<
                string,
                "open" | "acknowledged" | "resolved" | "ignored"
              > = {
                ack: "acknowledged",
                resolve: "resolved",
                ignore: "ignored",
                reopen: "open",
              };
              const targetStatus = statusMap[intent];
              if (!targetStatus) {
                return new Response("Unknown issue action", { status: 400 });
              }
              const res = await stub.triageIssue({
                fingerprint,
                status: targetStatus,
                ...(note ? { note } : {}),
                ...(commitSha ? { commitSha } : {}),
                authorDid: env.ORBIT_HUB_OWNER_DID?.trim() || "operator",
                compact,
              });
              notice =
                res.compactedEvents > 0
                  ? `Marked ${targetStatus} (compacted ${res.compactedEvents} archived events, kept ${res.keptSampleEvents} samples).`
                  : `Marked ${targetStatus}.`;
            }
          } catch (err) {
            notice =
              err instanceof Error ? err.message : "Could not update issue.";
          }

          const dest = new URL(returnTo, url.origin);
          dest.searchParams.set("notice", notice);
          return Response.redirect(dest.toString(), 303);
        },
      },

      async streamPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const activeTab =
          url.searchParams.get("tab") === "traces" ? "traces" : "events";
        const { stub, stats, budget, policies } = await loadShellData();

        const tabBar = (
          <div style="display:flex;gap:0.4rem;align-items:center;margin-bottom:0.85rem">
            <a
              href={`/stream?window=${encodeURIComponent(windowId)}`}
              style={`display:inline-flex;align-items:center;padding:0.22rem 0.65rem;border-radius:4px;font-family:var(--hui-font-mono);font-size:0.75rem;text-decoration:none;border:1px solid ${activeTab === "events" ? "var(--hui-ink)" : "var(--hui-border)"};background:${activeTab === "events" ? "var(--hui-ink)" : "var(--hui-surface)"};color:${activeTab === "events" ? "var(--hui-surface)" : "var(--hui-muted)"}`}
            >
              Events
            </a>
            <a
              href={`/stream?tab=traces&window=${encodeURIComponent(windowId)}`}
              style={`display:inline-flex;align-items:center;padding:0.22rem 0.65rem;border-radius:4px;font-family:var(--hui-font-mono);font-size:0.75rem;text-decoration:none;border:1px solid ${activeTab === "traces" ? "var(--hui-ink)" : "var(--hui-border)"};background:${activeTab === "traces" ? "var(--hui-ink)" : "var(--hui-surface)"};color:${activeTab === "traces" ? "var(--hui-surface)" : "var(--hui-muted)"}`}
            >
              Traces
            </a>
          </div>
        );

        if (activeTab === "traces") {
          const events = await stub.queryEvents({
            sinceMs: Date.now() - WINDOW_MS[windowId],
            limit: 250,
          });
          return renderTelemetryHtml(
            <TelemetryShell
              title="Traces | Explorer | Infra"
              view="stream"
              crumb="explorer / traces"
              requestUrl={url}
              windowId={windowId}
              stats={stats}
              budget={budget}
              policies={policies}
              devMode={isDev}
            >
              {tabBar}
              <TelemetryTracesIndexView events={events} />
            </TelemetryShell>,
          );
        }

        const rawSince = Number(url.searchParams.get("since") ?? "");
        const rawUntil = Number(url.searchParams.get("until") ?? "");
        const now = Date.now();
        const untilMs =
          Number.isFinite(rawUntil) && rawUntil > 0 ? rawUntil : now;
        const sinceMs =
          Number.isFinite(rawSince) && rawSince > 0
            ? rawSince
            : untilMs - WINDOW_MS[windowId];

        const filters = {
          service: url.searchParams.get("service") ?? "",
          outcome: url.searchParams.get("outcome") ?? "",
          siteId: url.searchParams.get("site") ?? "",
          kind: url.searchParams.get("kind") ?? "",
          q: url.searchParams.get("q") ?? "",
        };
        const queryFilters = {
          service: filters.service || undefined,
          outcome: filters.outcome || undefined,
          siteId: filters.siteId || undefined,
          kind: filters.kind || undefined,
          q: filters.q || undefined,
          sinceMs,
          untilMs,
          limit: 100,
        };

        const [events, histogram, bubbleUp] = await Promise.all([
          stub.queryEvents(queryFilters),
          stub.getHistogram(queryFilters, 36),
          stub.getBubbleUp(queryFilters),
        ]);

        return renderTelemetryHtml(
          <TelemetryShell
            title="Explorer | Infra"
            view="stream"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
            flash={url.searchParams.get("flash") ?? undefined}
          >
            {tabBar}
            <TelemetryStreamView
              events={events}
              stats={stats}
              histogram={histogram}
              bubbleUp={bubbleUp}
              windowId={windowId}
              filters={filters}
            />
          </TelemetryShell>,
        );
      },

      async tracePage({ request, url, params }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const traceId = decodeURIComponent(params.traceId ?? "");
        const { stub, stats, budget, policies } = await loadShellData();
        const detail = await stub.getTrace(traceId);
        return renderTelemetryHtml(
          <TelemetryShell
            title={`Trace ${traceId.slice(0, 12)} | Infra`}
            view="stream"
            crumb={`explorer / traces / ${traceId.slice(0, 12)}`}
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            <TelemetryTraceWaterfallView detail={detail} />
          </TelemetryShell>,
        );
      },

      async analyticsPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const rawTab = url.searchParams.get("tab");
        const activeTab: AnalyticsTabId =
          rawTab === "firewall"
            ? "firewall"
            : rawTab === "client"
              ? "client"
              : "traffic";
        const siteId = url.searchParams.get("site") ?? "all";
        const rawDays = Number(url.searchParams.get("days") ?? "14");
        const days = [1, 7, 14, 30, 90].includes(rawDays) ? rawDays : 14;
        const { stub, stats, budget, policies } = await loadShellData();

        const tabBar = (
          <AnalyticsTabBar activeTab={activeTab} siteId={siteId} days={days} />
        );

        if (activeTab === "firewall") {
          const tally = await loadFireTally(request, env, days);
          return renderTelemetryHtml(
            <TelemetryShell
              title="Firewall Tally | Analytics | Infra"
              view="analytics"
              requestUrl={url}
              crumb="analytics / firewall"
              windowId={windowId}
              stats={stats}
              budget={budget}
              policies={policies}
              devMode={isDev}
            >
              {tabBar}
              <TelemetryFirewallView tally={tally} days={days} />
            </TelemetryShell>,
          );
        }

        if (activeTab === "client") {
          const sinceMs =
            !url.searchParams.has("days") && url.searchParams.has("window")
              ? Date.now() - WINDOW_MS[windowId]
              : Date.now() - days * 24 * 60 * 60 * 1000;
          const summary = await stub.getClientHealthSummary(sinceMs, siteId);
          return renderTelemetryHtml(
            <TelemetryShell
              title="Client Health | Analytics | Infra"
              view="analytics"
              requestUrl={url}
              crumb="analytics / client health"
              windowId={windowId}
              stats={stats}
              budget={budget}
              policies={policies}
              devMode={isDev}
            >
              {tabBar}
              <TelemetryClientHealthView summary={summary} days={days} />
            </TelemetryShell>,
          );
        }

        const analytics = await stub.getAnalytics({ siteId, days });
        return renderTelemetryHtml(
          <TelemetryShell
            title="Analytics | Infra"
            view="analytics"
            requestUrl={url}
            crumb={
              siteId === "all"
                ? "analytics / all sites"
                : `analytics / ${siteId}`
            }
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
          >
            {tabBar}
            <TelemetryAnalyticsView analytics={analytics} />
          </TelemetryShell>,
        );
      },

      async budgetPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const { stub, stats, budget, policies } = await loadShellData();
        const archives = await stub.listArchives(50);
        return renderTelemetryHtml(
          <TelemetryShell
            title="Budget & Archives | Infra"
            view="budget"
            requestUrl={url}
            windowId={windowId}
            stats={stats}
            budget={budget}
            policies={policies}
            devMode={isDev}
            flash={url.searchParams.get("flash") ?? undefined}
          >
            <TelemetryBudgetView
              budget={budget}
              archives={archives}
              stats={stats}
            />
          </TelemetryShell>,
        );
      },
    },
  });

  return router;
}
