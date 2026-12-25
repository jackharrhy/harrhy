import { hostSampleSchema, type HostSnapshot } from "./host.ts";
import { HOSTS } from "./hosts.gen.ts";
import { HostView } from "./views/host.tsx";
import type { OrbSummary, TableRows } from "@harrhy/orbit/inspect";
import { inspectOrb, listInstances } from "./hub-inspect.ts";
import { ORB_CATALOG } from "./orb-catalog.gen.ts";
import { OrbView } from "./views/orb.tsx";
import { SystemView } from "./views/system.tsx";
import { brandTileSvg } from "@harrhy/ui/brand-tile";
import { BRANDS } from "./brand.gen.ts";
import type { TelemetryGear } from "@harrhy/logger/otlp";
import { createElement } from "remix/component";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { handleAuthBounceCallback } from "@harrhy/atproto/session";
import {
  authOrigin,
  verifyIngest,
  verifyOperator,
  type OperatorCheck,
} from "./auth.ts";
import { getInfraOrbStub, type TelemetryEnv } from "./env.ts";
import { createTelemetryMcpHandler } from "./mcp.ts";
import { InfraOrbObject } from "./orb.ts";
import { parseOtlpLogsPayload } from "./otlp.ts";
import { TelemetryAnalyticsView } from "./views/analytics.tsx";
import { TelemetryArchivesView } from "./views/archives.tsx";
import { TelemetryBudgetView } from "./views/budget.tsx";
import { TelemetryMapGlobeView } from "./views/map-globe.tsx";
import {
  InfraDeniedPage,
  parseWindowId,
  renderTelemetryHtml,
  TelemetryShell,
  WINDOW_MS,
} from "./views/shell.tsx";
import { TelemetryStreamView } from "./views/stream.tsx";
import {
  TelemetryTracesIndexView,
  TelemetryTraceWaterfallView,
} from "./views/traces.tsx";

export { InfraOrbObject };

const telemetryRoutes = route({
  healthz: get("/healthz"),
  ws: get("/ws"),
  mcp: "/mcp",
  ingestLogs: post("/v1/logs"),
  ingestHost: post("/v1/host"),
  getPolicy: get("/v1/policy"),
  apiEvents: get("/api/events"),
  apiTrace: get("/api/traces/:traceId"),
  apiAnalytics: get("/api/analytics"),
  apiTopology: get("/api/topology"),
  apiSystem: get("/api/system"),
  apiPulses: get("/api/pulses"),
  apiBudget: get("/api/budget"),
  apiPolicy: post("/api/policy"),
  apiSimulate: post("/api/simulate"),
  apiArchives: get("/api/archives"),
  apiArchiveObject: get("/api/archives/object"),
  apiFlush: post("/api/flush"),
  authCallback: get("/_auth/callback"),
  logout: post("/logout"),
  tracesIndex: get("/traces"),
  tracePage: get("/traces/:traceId"),
  analyticsPage: get("/analytics"),
  mapPage: get("/map"),
  budgetPage: get("/budget"),
  archivesPage: get("/archives"),
  orbPage: get("/orbs/:nodeId"),
  hostPage: get("/hosts/:name"),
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
  if (verifyIngest(request, env)) return { ok: true } as const;
  return verifyOperator(request, env);
}

function parseGear(raw: unknown): TelemetryGear | null {
  if (raw === "sneeze" || raw === "cruise" || raw === "eco" || raw === "shed") {
    return raw;
  }
  return null;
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
    const bucket =
      s.site === "andrew"
        ? "r2:harrhy-media-andrew"
        : s.site === "luke"
          ? "r2:harrhy-media-luke"
          : "r2:harrhy-media";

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
  return parseOtlpLogsPayload(events);
}

function createTelemetryRouter(env: TelemetryEnv) {
  const router = createRouter();
  const isDev =
    env.INFRA_DEV_ALLOW_UNAUTH === "1" &&
    env.NODE_ENV?.trim().toLowerCase() !== "production";

  async function requireUiAuth(request: Request) {
    const auth = await verifyOperator(request, env);
    if (auth.ok) return { ok: true as const };
    if (auth.reason === "signin") {
      const bounce = new URL("/bounce", authOrigin(new URL(request.url), env));
      bounce.searchParams.set("next", request.url);
      return {
        ok: false as const,
        response: Response.redirect(bounce.toString(), 303),
      };
    }
    return {
      ok: false as const,
      response: await renderTelemetryHtml(
        createElement(InfraDeniedPage, {
          message:
            auth.reason === "forbidden"
              ? "Infra is for the operator only. You're signed in as someone else."
              : "Sign-in isn't configured on this server (session secret or owner DID missing).",
        }),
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

      async mcp({ request }) {
        const auth = await verifyMachineOrOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        return createTelemetryMcpHandler(env).fetch(request);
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

      async getPolicy({ request }) {
        const auth = await verifyMachineOrOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const policies = await getInfraOrbStub(env).getPoliciesMap();
        return Response.json({ policies });
      },

      async apiEvents({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const rawLimit = Number(url.searchParams.get("limit") ?? "100");
        const since = Number(url.searchParams.get("since") ?? "");
        const until = Number(url.searchParams.get("until") ?? "");
        const filters = {
          service: url.searchParams.get("service") ?? undefined,
          outcome: url.searchParams.get("outcome") ?? undefined,
          traceId: url.searchParams.get("trace_id") ?? undefined,
          siteId: url.searchParams.get("site") ?? undefined,
          kind: url.searchParams.get("kind") ?? undefined,
          sinceMs: Number.isFinite(since) && since > 0 ? since : undefined,
          untilMs: Number.isFinite(until) && until > 0 ? until : undefined,
          q: url.searchParams.get("q") ?? undefined,
          limit: Number.isFinite(rawLimit) ? rawLimit : 100,
        };
        const events = await getInfraOrbStub(env).queryEvents(filters);
        return Response.json({ events });
      },

      async apiTrace({ request, params }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const traceId = decodeURIComponent(params.traceId ?? "");
        const detail = await getInfraOrbStub(env).getTrace(traceId);
        return Response.json(detail);
      },

      async apiAnalytics({ request, url }) {
        // The hub reads site analytics with the ingest token.
        const auth = await verifyMachineOrOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const siteId = url.searchParams.get("site") ?? "all";
        const rawDays = Number(url.searchParams.get("days") ?? "14");
        const data = await getInfraOrbStub(env).getAnalytics({
          siteId,
          days: Number.isFinite(rawDays) ? rawDays : 14,
        });
        return Response.json(data);
      },

      async apiSystem({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const win = parseWindowId(url.searchParams.get("window"));
        return Response.json(
          await getInfraOrbStub(env).getSystem({
            sinceMs: Date.now() - WINDOW_MS[win],
          }),
        );
      },

      async apiTopology({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const win = parseWindowId(url.searchParams.get("window"));
        const topo = await getInfraOrbStub(env).getTopology({
          sinceMs: Date.now() - WINDOW_MS[win],
        });
        return Response.json(topo);
      },

      async apiPulses({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const rawLimit = Number(url.searchParams.get("limit") ?? "60");
        const pulses = await getInfraOrbStub(env).getRecentGeoPulses(
          Number.isFinite(rawLimit) ? rawLimit : 60,
        );
        return Response.json({ pulses });
      },

      async apiBudget({ request }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const budget = await getInfraOrbStub(env).getBudget();
        return Response.json(budget);
      },

      async apiPolicy({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const isJson = (request.headers.get("Content-Type") ?? "").includes(
          "application/json",
        );
        let service = "";
        let gearRaw: unknown = "";
        let sampleAssetRate: number | undefined;
        let slowMs: number | undefined;
        let autoBrake: boolean | undefined;

        if (isJson) {
          const body = (await request.json()) as Record<string, unknown>;
          service = String(body.service ?? "");
          gearRaw = body.gear;
          if (typeof body.sampleAssetRate === "number") {
            sampleAssetRate = body.sampleAssetRate;
          }
          if (typeof body.slowMs === "number") slowMs = body.slowMs;
          if (typeof body.autoBrake === "boolean") autoBrake = body.autoBrake;
        } else {
          const form = await request.formData();
          service = String(form.get("service") ?? "");
          gearRaw = form.get("gear");
          const sr = Number(form.get("sampleAssetRate") ?? "");
          if (Number.isFinite(sr)) sampleAssetRate = sr;
          const sm = Number(form.get("slowMs") ?? "");
          if (Number.isFinite(sm)) slowMs = sm;
          autoBrake = form.get("autoBrake") === "1";
        }
        const gear = parseGear(gearRaw);
        if (!service.trim() || !gear) {
          return Response.json(
            { error: "Valid service and gear are required" },
            { status: 400 },
          );
        }
        const policy = await getInfraOrbStub(env).setSourcePolicy({
          service: service.trim(),
          gear,
          sampleAssetRate,
          slowMs,
          autoBrake,
        });
        if (!isJson) {
          return Response.redirect(
            `${url.origin}/budget?flash=${encodeURIComponent(`Updated ${policy.service} to ${policy.gear} (v${policy.version})`)}`,
            303,
          );
        }
        return Response.json({ ok: true, policy });
      },

      async apiSimulate({ request }) {
        if (!isDev) {
          return Response.json(
            { error: "Simulate is only available in local dev mode" },
            { status: 403 },
          );
        }
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const burst = buildSimulatedBurst();
        const res = await getInfraOrbStub(env).ingestEvents(burst);
        return Response.json({ ok: true, accepted: res.accepted });
      },

      async apiArchives({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const rawLimit = Number(url.searchParams.get("limit") ?? "50");
        const archives = await getInfraOrbStub(env).listArchives(
          Number.isFinite(rawLimit) ? rawLimit : 50,
        );
        return Response.json({ archives });
      },

      async apiArchiveObject({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const key = (url.searchParams.get("key") ?? "").replace(/^\/+/, "");
        if (!key || key.includes("..") || !key.startsWith("logs/")) {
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
        };
        if (isGzip) {
          headers["Content-Encoding"] = "gzip";
        }
        return new Response(obj.body, { status: 200, headers });
      },

      async apiFlush({ request, url }) {
        const auth = await verifyOperator(request, env);
        if (!auth.ok) return deniedJson(auth.reason);
        const result = await getInfraOrbStub(env).flushToR2();
        const accept = request.headers.get("Accept") ?? "";
        if (accept.includes("text/html")) {
          const msg = result.key
            ? `Flushed ${result.flushed} event(s) to ${result.key}`
            : "No unarchived events to flush";
          return Response.redirect(
            `${url.origin}/archives?flash=${encodeURIComponent(msg)}`,
            303,
          );
        }
        return Response.json({ ok: true, ...result });
      },

      authCallback({ url }) {
        const secret = env.ORBIT_SESSION_SECRET?.trim();
        if (!secret) return deniedJson("misconfigured");
        return handleAuthBounceCallback(url, secret, {
          domain: env.ORBIT_HANDLE_DOMAIN?.trim() || undefined,
        });
      },

      logout({ url }) {
        return Response.redirect(`${authOrigin(url, env)}/`, 303);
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
          createElement(
            TelemetryShell,
            {
              title: "System | Infra",
              view: "system",
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
            },
            createElement(SystemView, { system }),
          ),
        );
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

        const [summary, rows, events, system] = await Promise.all([
          instance
            ? inspectOrb<OrbSummary>(request, env, entry, instance, {
                kind: "summary",
              })
            : null,
          instance && table
            ? inspectOrb<TableRows>(request, env, entry, instance, {
                kind: "rows",
                table,
                offset: Number.isFinite(offset) ? offset : 0,
                limit: 50,
              })
            : null,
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
          createElement(
            TelemetryShell,
            {
              title: `${entry.label} | Infra`,
              view: "orbs",
              crumb: entry.label.toLowerCase(),
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
            },
            createElement(OrbView, {
              entry,
              node: system.nodes.find((n) => n.id === entry.nodeId) ?? null,
              instances,
              instance,
              summary,
              rows,
              selectedTable: table,
              events,
              windowId,
            }),
          ),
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
          createElement(
            TelemetryShell,
            {
              title: `${spec.name} | Infra`,
              view: "host",
              crumb: spec.name,
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
            },
            createElement(HostView, { spec, snapshot, peers: HOSTS }),
          ),
        );
      },

      async streamPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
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

        const { stub, stats, budget, policies } = await loadShellData();
        const [events, histogram, bubbleUp] = await Promise.all([
          stub.queryEvents(queryFilters),
          stub.getHistogram(queryFilters, 36),
          stub.getBubbleUp(queryFilters),
        ]);

        return renderTelemetryHtml(
          createElement(
            TelemetryShell,
            {
              title: "Stream | Infra",
              view: "stream",
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
              flash: url.searchParams.get("flash") ?? undefined,
            },
            createElement(TelemetryStreamView, {
              events,
              stats,
              histogram,
              bubbleUp,
              windowId,
              filters,
            }),
          ),
        );
      },

      async tracesIndex({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const { stub, stats, budget, policies } = await loadShellData();
        const events = await stub.queryEvents({
          sinceMs: Date.now() - WINDOW_MS[windowId],
          limit: 250,
        });
        return renderTelemetryHtml(
          createElement(
            TelemetryShell,
            {
              title: "Traces | Infra",
              view: "traces",
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
            },
            createElement(TelemetryTracesIndexView, { events }),
          ),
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
          createElement(
            TelemetryShell,
            {
              title: `Trace ${traceId.slice(0, 12)} | Infra`,
              view: "traces",
              crumb: `traces / ${traceId.slice(0, 12)}`,
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
            },
            createElement(TelemetryTraceWaterfallView, { detail }),
          ),
        );
      },

      async analyticsPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const siteId = url.searchParams.get("site") ?? "all";
        const rawDays = Number(url.searchParams.get("days") ?? "14");
        const days = [1, 7, 14, 30, 90].includes(rawDays) ? rawDays : 14;
        const { stub, stats, budget, policies } = await loadShellData();
        const analytics = await stub.getAnalytics({ siteId, days });
        return renderTelemetryHtml(
          createElement(
            TelemetryShell,
            {
              title: "Analytics | Infra",
              view: "analytics",
              requestUrl: url,
              crumb:
                siteId === "all"
                  ? "analytics / all sites"
                  : `analytics / ${siteId}`,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
            },
            createElement(TelemetryAnalyticsView, { analytics }),
          ),
        );
      },

      async mapPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const { stub, stats, budget, policies } = await loadShellData();
        const sinceMs = Date.now() - WINDOW_MS[windowId];
        const [topology, pulses, places] = await Promise.all([
          stub.getTopology({ sinceMs }),
          stub.getRecentGeoPulses(60),
          stub.getVisitorPlaces(sinceMs),
        ]);
        return renderTelemetryHtml(
          createElement(
            TelemetryShell,
            {
              title: "Map & Globe | Infra",
              view: "map",
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
            },
            createElement(TelemetryMapGlobeView, {
              topology,
              pulses,
              places,
              windowLabel: windowId,
              devMode: isDev,
            }),
          ),
        );
      },

      async budgetPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const { stats, budget, policies } = await loadShellData();
        return renderTelemetryHtml(
          createElement(
            TelemetryShell,
            {
              title: "Budget & Gears | Infra",
              view: "budget",
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
              flash: url.searchParams.get("flash") ?? undefined,
            },
            createElement(TelemetryBudgetView, { budget }),
          ),
        );
      },

      async archivesPage({ request, url }) {
        const check = await requireUiAuth(request);
        if (!check.ok) return check.response;
        const windowId = parseWindowId(url.searchParams.get("window"));
        const { stub, stats, budget, policies } = await loadShellData();
        const archives = await stub.listArchives(50);
        return renderTelemetryHtml(
          createElement(
            TelemetryShell,
            {
              title: "Archives | Infra",
              view: "archives",
              requestUrl: url,
              windowId,
              stats,
              budget,
              policies,
              devMode: isDev,
              flash: url.searchParams.get("flash") ?? undefined,
            },
            createElement(TelemetryArchivesView, { archives, stats }),
          ),
        );
      },
    },
  });

  return router;
}

export default {
  async fetch(request: Request, env: TelemetryEnv): Promise<Response> {
    const url = new URL(request.url);
    const forwardedProto = request.headers
      .get("X-Forwarded-Proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    if (forwardedProto === "https") {
      url.protocol = "https:";
      if (url.port === "80" || url.port === "443") url.port = "";
    }
    if (url.pathname.startsWith("/assets/") && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    const iconSize =
      url.pathname === "/favicon.ico" || url.pathname === "/favicon.png"
        ? 64
        : url.pathname.startsWith("/apple-touch-icon")
          ? 180
          : null;
    if (iconSize && env.ASSETS) {
      const png = await env.ASSETS.fetch(
        new Request(new URL(`/brand/infra-${iconSize}.png`, url), request),
      );
      if (png.ok) return png;
    }
    if (iconSize || url.pathname === "/favicon.svg") {
      return new Response(BRANDS.infra ? brandTileSvg(BRANDS.infra) : "", {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
        },
      });
    }
    const routedRequest =
      url.href !== request.url &&
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
        ? new Request(url.href, request)
        : request;
    return createTelemetryRouter(env).fetch(routedRequest);
  },
} satisfies ExportedHandler<TelemetryEnv>;
