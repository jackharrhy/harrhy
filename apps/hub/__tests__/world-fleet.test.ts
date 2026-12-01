import assert from "node:assert/strict";
import { test } from "node:test";
import { createGardenRouter } from "../src/routers/garden.ts";
import { renderHtml } from "../src/views/html.ts";
import {
  fetchWorldFleetSnapshot,
  renderWorldFleetPage,
  sanitizeWorldClientUrl,
  type WorldFleetSnapshot,
} from "../src/views/world-fleet.tsx";

function makeTestGardenRouter(snapshot: WorldFleetSnapshot) {
  return createGardenRouter({
    getSession: async () => null,
    getSessionSecret: () => "test-secret",
    getAuthOrigin: (u) => u.origin,
    getLastFmApiKey: () => undefined,
    listGardenNotes: async () => [],
    canViewPrivate: async () => false,
    renderGardenPageHtml: async () => new Response("page"),
    renderGardenNotFoundHtml: async () =>
      new Response("not found", { status: 404 }),
    renderRssXml: () => "<rss />",
    renderNowPlayingFragment: async () => new Response(""),
    resolveNote: () => undefined,
    fetchWorldFleet: async () => snapshot,
    renderWorldFleetHtml: ({ origin, snapshot: snap }) =>
      renderHtml(
        renderWorldFleetPage({
          origin,
          snapshot: snap,
          worldClientUrl: "http://127.0.0.1:3190",
        }),
      ),
  });
}

const failingFetch: typeof fetch = async () => {
  throw new Error("ECONNREFUSED");
};

const partialFetch: typeof fetch = async (input) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.endsWith("/health")) {
    return Response.json({ ok: true, status: "healthy" });
  }
  if (url.endsWith("/instances")) {
    return Response.json({ ok: true, instances: [{ id: "inst-1" }] });
  }
  if (url.endsWith("/telemetry")) {
    return Response.json({ server_health: {}, net_health: {} });
  }
  return new Response("Not found", { status: 404 });
};

const mockOnlineFetch: typeof fetch = async (input) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.endsWith("/health")) {
    return Response.json({
      ok: true,
      status: "healthy",
      uptime_s: 42.5,
      tick_hz: 60,
      players: 1,
      bots: 1,
      map: "alley_yard",
      instances: 1,
    });
  }
  if (url.endsWith("/instances")) {
    return Response.json({
      ok: true,
      public_host: "127.0.0.1",
      public_port: 7777,
      ws_port: 7778,
      instances: [
        {
          id: "primary",
          role: "arena",
          map: "alley_yard",
          mode: "sandbox",
          port: 7777,
          ws_port: 7778,
          pid: 1234,
          status: "running",
          always_on: true,
          players: 1,
          bots: 1,
          round_state: "active",
          uptime_s: 42.5,
          idle_s: 0.0,
          rss_mb: 24.4,
          restarts: 0,
        },
      ],
    });
  }
  if (url.endsWith("/telemetry")) {
    return Response.json({
      server_health: {
        map: "alley_yard",
        mode: "sandbox",
        tick_hz: 60,
        tick_avg_ms: 0.42,
        tick_max_ms: 1.15,
        uptime_s: 42.5,
        humans: 1,
        bots: 1,
        bags: 1,
        rss_mb: 24.4,
      },
      net_health: {
        rtt_avg_ms: 14.2,
        rtt_p95_ms: 19.8,
        jitter_avg_ms: 1.6,
        loss_avg_pct: 0.0,
        reconcile_count: 2,
        reconcile_max_err_m: 0.03,
        smoothness_hiccup_pct: 0.0,
      },
      peers: [
        {
          peer_id: 1,
          name: "jack",
          rtt_ms: 14.2,
          jitter_ms: 1.6,
          loss_pct: 0.0,
          quality: "ok",
        },
      ],
    });
  }
  return new Response("Not found", { status: 404 });
};

test("fetchWorldFleetSnapshot falls back cleanly when world-server is offline", async () => {
  const snap = await fetchWorldFleetSnapshot(
    "http://127.0.0.1:7770",
    failingFetch,
  );
  assert.equal(snap.ok, true);
  assert.equal(snap.online, false);
  assert.equal(snap.serverUrl, "http://127.0.0.1:7770");
  assert.match(snap.error ?? "", /ECONNREFUSED/);
});

test("fetchWorldFleetSnapshot aggregates health, instances, and telemetry when online", async () => {
  const snap = await fetchWorldFleetSnapshot(
    "http://127.0.0.1:7770/",
    mockOnlineFetch,
  );
  assert.equal(snap.ok, true);
  assert.equal(snap.online, true);
  assert.equal(snap.serverUrl, "http://127.0.0.1:7770");
  assert.equal(snap.instances?.instances[0]?.map, "alley_yard");
  assert.equal(snap.telemetry?.peers[0]?.name, "jack");
});

test("garden router /world SSR and /api/world/fleet handle offline and online snapshots", async () => {
  const offlineRouter = makeTestGardenRouter({
    ok: true,
    online: false,
    serverUrl: "http://127.0.0.1:7770",
    fetchedAt: "2026-12-01T00:00:00.000Z",
    error: "offline",
  });

  const offlineHtmlRes = await offlineRouter.fetch(
    new Request("http://jack.localhost:4200/world"),
  );
  assert.equal(offlineHtmlRes.status, 200);
  const offlineHtml = await offlineHtmlRes.text();
  assert.match(offlineHtml, /World &amp; Footbag Fleet/);
  assert.match(offlineHtml, /Offline/);
  assert.match(offlineHtml, /world-native/);
  assert.match(offlineHtml, /footbag-native/);
  assert.match(offlineHtml, /world-fleet-client\.js/);

  const offlineApiRes = await offlineRouter.fetch(
    new Request("http://jack.localhost:4200/api/world/fleet"),
  );
  assert.equal(offlineApiRes.status, 200);
  const offlineJson = (await offlineApiRes.json()) as WorldFleetSnapshot;
  assert.equal(offlineJson.online, false);

  const onlineRouter = makeTestGardenRouter({
    ok: true,
    online: true,
    serverUrl: "http://127.0.0.1:7770",
    fetchedAt: "2026-12-01T00:00:00.000Z",
    health: {
      ok: true,
      status: "healthy",
      uptime_s: 10,
      tick_hz: 60,
      players: 2,
      bots: 1,
      map: "alley_yard",
      instances: 1,
    },
    instances: {
      ok: true,
      public_host: "127.0.0.1",
      public_port: 7777,
      ws_port: 7778,
      instances: [
        {
          id: "alley-1",
          role: "arena",
          map: "alley_yard",
          mode: "sandbox",
          port: 7777,
          ws_port: 7778,
          pid: 99,
          status: "running",
          always_on: true,
          players: 2,
          bots: 1,
          round_state: "active",
          uptime_s: 10,
          idle_s: 0,
          rss_mb: 18.2,
          restarts: 0,
        },
      ],
    },
    telemetry: {
      server_health: {
        map: "alley_yard",
        mode: "sandbox",
        tick_hz: 60,
        tick_avg_ms: 0.31,
        tick_max_ms: 0.85,
        uptime_s: 10,
        humans: 2,
        bots: 1,
        bags: 1,
        rss_mb: 18.2,
      },
      net_health: {
        rtt_avg_ms: 11.4,
        rtt_p95_ms: 16.0,
        jitter_avg_ms: 1.1,
        loss_avg_pct: 0.0,
        reconcile_count: 1,
        reconcile_max_err_m: 0.02,
        smoothness_hiccup_pct: 0.0,
      },
      peers: [
        {
          peer_id: 1,
          name: "alice",
          rtt_ms: 11.4,
          jitter_ms: 1.1,
          loss_pct: 0.0,
          quality: "ok",
        },
      ],
    },
  });

  const onlineHtmlRes = await onlineRouter.fetch(
    new Request("http://jack.localhost:4200/world"),
  );
  assert.equal(onlineHtmlRes.status, 200);
  const onlineHtml = await onlineHtmlRes.text();
  assert.match(onlineHtml, /Online/);
  assert.match(onlineHtml, /alley-1/);
  assert.match(onlineHtml, /alice/);
  assert.match(onlineHtml, /60 Hz/);
});

test("fetchWorldFleetSnapshot and renderWorldFleetPage degrade cleanly on partial HTTP 200 JSON", async () => {
  const snap = await fetchWorldFleetSnapshot(
    "http://127.0.0.1:7770",
    partialFetch,
  );
  assert.equal(snap.ok, true);
  assert.equal(snap.online, false);
  assert.match(snap.error ?? "", /malformed/i);

  const partialDirectRouter = makeTestGardenRouter({
    ok: true,
    online: true,
    serverUrl: "http://127.0.0.1:7770",
    fetchedAt: "2026-12-01T00:00:00.000Z",
    instances: {
      ok: true,
      instances: [{ id: "inst-1" }],
    } as unknown as WorldFleetSnapshot["instances"],
    telemetry: {
      server_health: {},
      net_health: {},
      peers: [{ peer_id: 1, name: "bob" }],
    } as unknown as WorldFleetSnapshot["telemetry"],
  });

  const res = await partialDirectRouter.fetch(
    new Request("http://jack.localhost:4200/world"),
  );
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /inst-1/);
  assert.match(html, /bob/);
  assert.match(html, /-s/);
  assert.match(html, /- ms/);
});

test("renderWorldFleetPage rejects invalid worldClientUrl schemes such as javascript:", async () => {
  assert.equal(
    sanitizeWorldClientUrl("javascript:alert(1)"),
    "http://127.0.0.1:3190",
  );
  assert.equal(
    sanitizeWorldClientUrl("https://world.harrhy.xyz/"),
    "https://world.harrhy.xyz",
  );

  const res = await renderHtml(
    renderWorldFleetPage({
      origin: "https://jackharrhy.com",
      snapshot: {
        ok: true,
        online: false,
        serverUrl: "http://127.0.0.1:7770",
        fetchedAt: "2026-12-01T00:00:00.000Z",
        error: "offline",
      },
      worldClientUrl: "javascript:alert(1)",
    }),
  );
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.doesNotMatch(html, /javascript:/i);
  assert.match(html, /http:\/\/127\.0\.0\.1:3190\/\?renderer=wv/);
});
