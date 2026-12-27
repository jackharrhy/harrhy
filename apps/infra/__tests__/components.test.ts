import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "remix/component";
import { renderToString } from "remix/component/server";
import { TelemetryEventsPane } from "../src/components/events-table.tsx";
import { buildGlobeData } from "../src/components/globe-engine.ts";
import { TelemetryGlobePane } from "../src/components/globe-pane.tsx";
import { TelemetryOverlays } from "../src/components/inspector-drawer.tsx";
import { TelemetryPolicyList } from "../src/components/policy-card.tsx";
import { TelemetrySidebar } from "../src/components/sidebar.tsx";
import { TelemetryStudioStore } from "../src/components/studio-store.ts";
import { TelemetryTopBar } from "../src/components/top-bar.tsx";
import { TelemetryTopologyBoard } from "../src/components/topology-board.tsx";
import {
  computeTopologyLayout,
  streamHrefForNode,
} from "../src/components/topology-layout.ts";
import { TelemetryWaterfallPane } from "../src/components/waterfall-pane.tsx";
import { parseOtlpLogsPayload } from "../src/otlp.ts";

test("TelemetryStudioStore coordinates sidebar, drawer, pane expand, inspector, pulses, and policy saves", async () => {
  const store = new TelemetryStudioStore();
  let changes = 0;
  let pulseBatches = 0;
  let topoRefreshes = 0;

  store.addEventListener("change", () => {
    changes++;
  });
  store.addEventListener("pulses", () => {
    pulseBatches++;
  });
  store.addEventListener("refreshTopology", () => {
    topoRefreshes++;
  });

  // Desktop sidebar collapse vs mobile drawer toggle
  store.toggleSidebar(false);
  assert.equal(store.sidebarCollapsed, true);
  assert.equal(store.mobileDrawerOpen, false);

  store.toggleSidebar(true);
  assert.equal(store.mobileDrawerOpen, true);
  store.setMobileDrawer(false);
  assert.equal(store.mobileDrawerOpen, false);

  // Full-view pane expand/collapse switches cleanly between panes
  store.togglePane("topology");
  assert.equal(store.expandedPaneId, "topology");
  store.togglePane("globe");
  assert.equal(store.expandedPaneId, "globe");
  assert.equal(store.collapsePane(), true);
  assert.equal(store.expandedPaneId, null);
  assert.equal(store.collapsePane(), false);

  // Event/Span inspector open & close
  store.openInspector("hub · GET /", "trace-1234567890abcdef", '{"ok":true}');
  assert.equal(store.inspector?.title, "hub · GET /");
  assert.equal(store.closeInspector(), true);
  assert.equal(store.inspector, null);

  // Live pulse stream updates counter and triggers topology refresh
  store.pushPulses([
    {
      id: "p1",
      ts: 1000,
      service: "hub",
      siteId: "jack",
      operation: "hub.site.page",
      outcome: "ok",
      kind: "pageview",
      path: "/about",
      country: "CA",
      city: "St. John's",
      colo: "YYT",
      from: [47.6, -52.7],
      to: [45.5, -73.6],
      peerService: "do:SiteOrbObject",
      durationMs: 12,
    },
  ]);
  assert.equal(store.livePulseCount, 1);
  assert.equal(pulseBatches, 1);
  assert.equal(topoRefreshes, 1);
  assert.ok(changes >= 7);

  // Policy save falls back to Cap'n Web POST /rpc when WebSocket is disconnected
  const realFetch = globalThis.fetch;
  const { newHttpBatchRpcResponse, RpcTarget } =
    await import("@harrhy/orbit/rpc");
  class FakeRpc extends RpcTarget {
    setSourcePolicy(input: {
      service: string;
      gear: "eco";
      sampleAssetRate: number;
      slowMs: number;
      autoBrake: boolean;
    }) {
      return {
        service: input.service,
        gear: input.gear,
        sample_asset_rate: input.sampleAssetRate,
        slow_ms: input.slowMs,
        auto_brake: input.autoBrake ? 1 : 0,
        version: 4,
        updated_at: 2000,
      };
    }
  }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(
      typeof input === "string" && input.startsWith("/")
        ? `https://infra.harrhy.xyz${input}`
        : input,
      init,
    );
    return newHttpBatchRpcResponse(req, new FakeRpc());
  }) as typeof fetch;

  try {
    const saved = await store.saveSourcePolicy({
      service: "hub",
      gear: "eco",
      sampleAssetRate: 0.02,
      slowMs: 300,
      autoBrake: true,
    });
    assert.equal(saved.gear, "eco");
    assert.equal(saved.version, 4);
    assert.equal(store.policies.get("hub")?.gear, "eco");
  } finally {
    globalThis.fetch = realFetch;
    store.dispose();
  }
});

test("Remix 3 studio components render declarative inspector JSX, globe callouts, topology SVG/cards, waterfall, and policy gears", async () => {
  const store = new TelemetryStudioStore();
  store.openInspector(
    "hub · hub.site.page",
    "abcdef0123456789abcdef0123456789",
    '{"route":"/about","xss":"<img src=x onerror=alert(1)>"}',
  );
  store.setExpandedPane("topology");

  // 1. Inspector drawer renders declarative trace link and escaped JSON <pre> without innerHTML XSS
  const overlaysHtml = await renderToString(
    createElement(TelemetryOverlays, { store }),
  );
  assert.match(overlaysHtml, /data-open="true"/);
  assert.match(
    overlaysHtml,
    /href="\/traces\/abcdef0123456789abcdef0123456789"/,
  );
  assert.match(overlaysHtml, /Open trace waterfall \(abcdef0123456789…\)/);
  assert.match(overlaysHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(overlaysHtml, /<img src=x/);

  // 2. Globe pane renders declarative pulse callout pills and cobe scene data
  const samplePulse = {
    id: "pulse-1",
    ts: 1000,
    service: "hub",
    siteId: "andrew",
    operation: "hub.site.page",
    outcome: "ok" as const,
    kind: "pageview",
    path: "/film-music",
    country: "GB",
    city: "London",
    colo: "LHR",
    from: [51.5, -0.1] as [number, number],
    to: [45.5, -73.6] as [number, number],
    peerService: "",
    durationMs: 18,
  };
  const places = [
    {
      city: "London",
      country: "GB",
      lat: 51.5,
      lng: -0.1,
      requests: 12,
      visitors: 4,
      bots: 0,
      lastTs: 1000,
    },
  ];
  const globeScene = buildGlobeData({
    edge: [45.5, -73.6],
    places,
    pulses: [samplePulse],
  });
  assert.equal(globeScene.markers.length, 3);
  assert.equal(globeScene.arcs.length, 1);

  const globeHtml = await renderToString(
    createElement(TelemetryGlobePane, {
      edge: [45.5, -73.6],
      places,
      initialPulses: [samplePulse],
      windowLabel: "24h",
      store,
    }),
  );
  assert.match(globeHtml, /id="telemetry-globe"/);
  assert.match(globeHtml, /andrew · \/film-music · London → LHR/);
  assert.match(globeHtml, /4 IPs · 1 places/);

  // 3. Topology board renders tier headers, SVG edges, draggable node cards, and expanded toolbar state
  const topology = {
    sinceMs: 0,
    nodes: [
      {
        id: "edge",
        label: "Cloudflare Edge",
        tier: "edge" as const,
        requests: 10,
        errors: 0,
        degraded: 0,
        avgMs: 4,
        p95Ms: 8,
      },
      {
        id: "hub:jack",
        label: "jack",
        tier: "app" as const,
        requests: 10,
        errors: 1,
        degraded: 0,
        avgMs: 12,
        p95Ms: 25,
      },
      {
        id: "do:SiteOrbObject",
        label: "SiteOrb",
        tier: "orb" as const,
        requests: 10,
        errors: 0,
        degraded: 0,
        avgMs: 5,
        p95Ms: 9,
      },
    ],
    edges: [
      {
        from: "edge",
        to: "hub:jack",
        requests: 10,
        errors: 1,
        avgMs: 12,
        p95Ms: 25,
      },
      {
        from: "hub:jack",
        to: "do:SiteOrbObject",
        requests: 10,
        errors: 0,
        avgMs: 5,
        p95Ms: 9,
      },
    ],
  };
  const layout = computeTopologyLayout(topology, new Map(), "system");
  assert.equal(layout.boxes.size, 3);
  assert.equal(
    streamHrefForNode(topology.nodes[1]!, "1h"),
    "/stream?site=jack&window=1h",
  );
  assert.equal(
    streamHrefForNode(topology.nodes[2]!, "1h"),
    "/orbs/do%3ASiteOrbObject",
  );

  const topoHtml = await renderToString(
    createElement(TelemetryTopologyBoard, {
      initialTopology: topology,
      mode: "system",
      windowId: "24h",
      store,
    }),
  );
  assert.match(topoHtml, /data-pane="topology" data-expanded="true"/);
  assert.match(topoHtml, /3 nodes · 2 edges/);
  assert.match(topoHtml, /DURABLE ORBS/);
  assert.match(topoHtml, /data-edge="hub:jack=&gt;do:SiteOrbObject"/);
  assert.match(topoHtml, /data-topo-node="do:SiteOrbObject"/);
  assert.match(topoHtml, /Collapse/);

  // 4. TopBar, Sidebar, EventsPane, WaterfallPane, and PolicyList render clean declarative state
  const policies = [
    {
      service: "hub",
      gear: "eco" as const,
      sample_asset_rate: 0.05,
      slow_ms: 250,
      auto_brake: 1,
      version: 3,
      updated_at: 1000,
    },
  ];
  store.seedPolicies(policies);

  const topBarHtml = await renderToString(
    createElement(TelemetryTopBar, {
      crumb: "system",
      windowId: "24h",
      windowHrefs: {
        "15m": "/?window=15m",
        "1h": "/?window=1h",
        "24h": "/?window=24h",
        "7d": "/?window=7d",
        "14d": "/?window=14d",
      },
      databaseSizeBytes: 65_536,
      initialPolicies: policies,
      currentDomain: "infra.harrhy.xyz",
      domainItems: [],
      store,
    }),
  );
  assert.match(topBarHtml, /3·ECO/);
  assert.match(topBarHtml, /64\.0 KB/);

  const sidebarHtml = await renderToString(
    createElement(TelemetrySidebar, {
      view: "system",
      pathname: "/",
      windowId: "24h",
      stats: {
        totalBuffered: 42,
        unarchivedCount: 5,
        errorCount: 1,
        degradedCount: 2,
        archiveCount: 3,
        archiveBytes: 2048,
        services: ["hub"],
        sites: ["jack"],
      },
      initialPolicies: policies,
      devMode: true,
      store,
    }),
  );
  assert.match(sidebarHtml, /id="telemetry-simulate-btn"/);
  assert.match(sidebarHtml, /data-source-gear="hub"/);
  assert.match(sidebarHtml, /3·ECO/);

  const events = parseOtlpLogsPayload([
    {
      ts: 1_700_000_000_000,
      start_ms: 1_700_000_000_000,
      service: "hub",
      environment: "production",
      "event.kind": "request",
      operation: "hub.site.page",
      outcome: "ok",
      trace_id: "abcdef0123456789abcdef0123456789",
      span_id: "1111222233334444",
      duration_ms: 12.4,
      "site.id": "jack",
      "http.method": "GET",
      "http.route": "/about",
      "http.status": 200,
    },
  ]);
  const eventsHtml = await renderToString(
    createElement(TelemetryEventsPane, {
      initialEvents: events,
      liveStream: true,
      expandable: true,
      store,
    }),
  );
  assert.match(eventsHtml, /Wide Events \(1\)/);
  assert.match(eventsHtml, /GET \/about 200/);

  const waterfallHtml = await renderToString(
    createElement(TelemetryWaterfallPane, {
      detail: {
        traceId: "abcdef0123456789abcdef0123456789",
        rootStartMs: 1_700_000_000_000,
        totalDurationMs: 12.4,
        spans: events,
        breakdown: [
          {
            target: "hub",
            totalMs: 12.4,
            pct: 100,
            count: 1,
            errors: 0,
          },
        ],
      },
      store,
    }),
  );
  assert.match(waterfallHtml, /Span Waterfall/);
  assert.match(waterfallHtml, /hub\.site\.page/);

  const policyHtml = await renderToString(
    createElement(TelemetryPolicyList, { policies, store }),
  );
  assert.match(
    policyHtml,
    /data-gear-pick="eco" data-gear-service="hub" data-active="true"/,
  );
  assert.match(policyHtml, /v3/);

  store.dispose();
});
