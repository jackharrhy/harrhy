import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  buildTelemetryAuthCookie,
  buildTelemetryClearCookie,
  checkTelemetryToken,
  deriveTelemetryCookieValue,
  verifyTelemetryRequest,
} from "./auth.ts";
import { getTelemetryOrbStub, type TelemetryEnv } from "./env.ts";
import { TelemetryOrbObject } from "./orb.ts";
import { parseOtlpLogsPayload } from "./otlp.ts";
import {
  renderTelemetryHomePage,
  renderTelemetryHtml,
  renderTelemetryTracePage,
  renderTelemetryUnlockPage,
} from "./views.tsx";

export { TelemetryOrbObject };

const telemetryRoutes = route({
  healthz: get("/healthz"),
  ws: get("/ws"),
  ingestLogs: post("/v1/logs"),
  apiEvents: get("/api/events"),
  apiTrace: get("/api/traces/:traceId"),
  apiArchives: get("/api/archives"),
  apiArchiveObject: get("/api/archives/object"),
  apiFlush: post("/api/flush"),
  auth: post("/auth"),
  logout: post("/logout"),
  tracePage: get("/traces/:traceId"),
  home: get("/"),
});

function unauthorizedJson(status: 401 | 503, reason: string): Response {
  return Response.json({ error: reason }, { status });
}

function createTelemetryRouter(env: TelemetryEnv) {
  const router = createRouter();

  router.map(telemetryRoutes, {
    actions: {
      healthz() {
        return Response.json({ ok: true, service: "telemetry" });
      },

      async ws({ request }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) return unauthorizedJson(auth.status, auth.reason);
        return getTelemetryOrbStub(env).fetch(request);
      },

      async ingestLogs({ request }) {
        const auth = await verifyTelemetryRequest(request, env);
        if (!auth.ok) return unauthorizedJson(auth.status, auth.reason);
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
        if (events.length === 0) {
          return Response.json({ ok: true, accepted: 0 });
        }
        const res = await getTelemetryOrbStub(env).ingestEvents(events);
        return Response.json({ ok: true, accepted: res.accepted });
      },

      async apiEvents({ request, url }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) return unauthorizedJson(auth.status, auth.reason);
        const rawLimit = Number(url.searchParams.get("limit") ?? "100");
        const events = await getTelemetryOrbStub(env).queryEvents({
          service: url.searchParams.get("service") ?? undefined,
          outcome: url.searchParams.get("outcome") ?? undefined,
          traceId: url.searchParams.get("trace_id") ?? undefined,
          siteId: url.searchParams.get("site") ?? undefined,
          q: url.searchParams.get("q") ?? undefined,
          limit: Number.isFinite(rawLimit) ? rawLimit : 100,
        });
        return Response.json({ events });
      },

      async apiTrace({ request, params }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) return unauthorizedJson(auth.status, auth.reason);
        const traceId = decodeURIComponent(params.traceId ?? "");
        const spans = await getTelemetryOrbStub(env).getTrace(traceId);
        return Response.json({ traceId, spans });
      },

      async apiArchives({ request, url }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) return unauthorizedJson(auth.status, auth.reason);
        const rawLimit = Number(url.searchParams.get("limit") ?? "50");
        const archives = await getTelemetryOrbStub(env).listArchives(
          Number.isFinite(rawLimit) ? rawLimit : 50,
        );
        return Response.json({ archives });
      },

      async apiArchiveObject({ request, url }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) return unauthorizedJson(auth.status, auth.reason);
        const key = (url.searchParams.get("key") ?? "").replace(/^\/+/, "");
        if (!key || key.includes("..") || !key.startsWith("logs/")) {
          return new Response("Invalid archive key", { status: 400 });
        }
        const obj = await env.TELEMETRY_BUCKET.get(key);
        if (!obj) return new Response("Not found", { status: 404 });
        return new Response(obj.body, {
          status: 200,
          headers: {
            "Content-Type":
              obj.httpMetadata?.contentType ??
              "application/x-ndjson; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      },

      async apiFlush({ request, url }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) return unauthorizedJson(auth.status, auth.reason);
        const result = await getTelemetryOrbStub(env).flushToR2();
        const accept = request.headers.get("Accept") ?? "";
        if (accept.includes("text/html")) {
          const msg = result.key
            ? `Flushed ${result.flushed} event(s) to ${result.key}`
            : "No unarchived events to flush";
          return Response.redirect(
            `${url.origin}/?flash=${encodeURIComponent(msg)}`,
            303,
          );
        }
        return Response.json({ ok: true, ...result });
      },

      async auth({ request, url }) {
        const expected = env.TELEMETRY_TOKEN?.trim();
        if (!expected) {
          return renderTelemetryHtml(
            renderTelemetryUnlockPage({
              error: "TELEMETRY_TOKEN is not configured on this worker.",
            }),
            503,
          );
        }
        const form = await request.formData();
        const provided = String(form.get("token") ?? "").trim();
        if (!checkTelemetryToken(provided, expected)) {
          return renderTelemetryHtml(
            renderTelemetryUnlockPage({ error: "Invalid telemetry token." }),
            401,
          );
        }
        const cookieVal = await deriveTelemetryCookieValue(expected);
        return new Response(null, {
          status: 303,
          headers: {
            Location: `${url.origin}/`,
            "Set-Cookie": buildTelemetryAuthCookie(cookieVal, url.origin),
          },
        });
      },

      logout({ url }) {
        return new Response(null, {
          status: 303,
          headers: {
            Location: `${url.origin}/`,
            "Set-Cookie": buildTelemetryClearCookie(url.origin),
          },
        });
      },

      async tracePage({ request, params }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) {
          return renderTelemetryHtml(
            renderTelemetryUnlockPage({}),
            auth.status,
          );
        }
        const traceId = decodeURIComponent(params.traceId ?? "");
        const spans = await getTelemetryOrbStub(env).getTrace(traceId);
        return renderTelemetryHtml(
          renderTelemetryTracePage({ traceId, spans }),
        );
      },

      async home({ request, url }) {
        const auth = await verifyTelemetryRequest(request, env, {
          allowCookie: true,
        });
        if (!auth.ok) {
          return renderTelemetryHtml(
            renderTelemetryUnlockPage(
              auth.status === 503 ? { error: auth.reason } : {},
            ),
            auth.status,
          );
        }
        const service = url.searchParams.get("service") ?? "";
        const outcome = url.searchParams.get("outcome") ?? "";
        const siteId = url.searchParams.get("site") ?? "";
        const q = url.searchParams.get("q") ?? "";
        const flash = url.searchParams.get("flash") ?? undefined;
        const orb = getTelemetryOrbStub(env);
        const [events, stats, archives] = await Promise.all([
          orb.queryEvents({ service, outcome, siteId, q, limit: 100 }),
          orb.getStats(),
          orb.listArchives(30),
        ]);
        return renderTelemetryHtml(
          renderTelemetryHomePage({
            events,
            stats,
            archives,
            filters: { service, outcome, siteId, q },
            flash,
          }),
        );
      },
    },
  });

  return router;
}

export default {
  async fetch(request: Request, env: TelemetryEnv): Promise<Response> {
    return createTelemetryRouter(env).fetch(request);
  },
} satisfies ExportedHandler<TelemetryEnv>;
