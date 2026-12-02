import createGlobe, { type Arc, type Marker } from "cobe";
import { connectOrbSignals } from "@harrhy/orbit/client";
import { effect } from "@harrhy/orbit/signal";
import type { TelemetryEventRow } from "../otlp.ts";
import type {
  SourcePolicyRow,
  TelemetryGeoPulse,
  TelemetryTopologySnapshot,
} from "../store.ts";

interface TelemetryOrbViews extends Record<string, unknown> {
  recent: TelemetryEventRow[];
  policies: SourcePolicyRow[];
}

function gearShort(gear: string): string {
  if (gear === "sneeze") return "1·SNZ";
  if (gear === "cruise") return "2·CRS";
  if (gear === "eco") return "3·ECO";
  if (gear === "shed") return "4·SHD";
  return gear.toUpperCase();
}

function pulseRgb(pulse: TelemetryGeoPulse): [number, number, number] {
  if (pulse.outcome === "error") return [0.94, 0.27, 0.27];
  if (pulse.outcome === "degraded") return [0.96, 0.62, 0.04];
  if (pulse.kind === "pageview" || pulse.kind === "vitals") {
    return [0.06, 0.72, 0.51];
  }
  return [0.23, 0.51, 0.96];
}

function pulseHex(pulse: TelemetryGeoPulse): string {
  if (pulse.outcome === "error") return "#ef4444";
  if (pulse.outcome === "degraded") return "#f59e0b";
  if (pulse.kind === "pageview" || pulse.kind === "vitals") return "#10b981";
  return "#3b82f6";
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function escHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const isMobileViewport = () => window.matchMedia("(max-width: 52rem)").matches;

// 1. Studio sidebar collapse + mobile drawer
function initSidebar(): void {
  const toggleBtn = document.getElementById("studio-sidebar-toggle");
  const workspace = document.getElementById("telemetry-workspace");
  const sidebar = document.getElementById("telemetry-sidebar");
  const backdrop = document.getElementById("studio-sidebar-backdrop");
  if (!toggleBtn || !workspace || !sidebar || !backdrop) return;

  function setDrawer(open: boolean) {
    sidebar!.dataset.open = String(open);
    backdrop!.dataset.open = String(open);
  }

  toggleBtn.addEventListener("click", () => {
    if (isMobileViewport()) {
      setDrawer(sidebar.dataset.open !== "true");
    } else {
      const collapsed = workspace.dataset.sidebarCollapsed === "true";
      workspace.dataset.sidebarCollapsed = collapsed ? "false" : "true";
    }
  });

  backdrop.addEventListener("click", () => setDrawer(false));
}

// 2. Slide-over event / span inspector
function initInspector(): {
  open: (title: string, traceId: string, rawJson: string) => void;
} {
  const drawer = document.getElementById("telemetry-inspector");
  const titleEl = document.getElementById("telemetry-inspector-title");
  const bodyEl = document.getElementById("telemetry-inspector-body");
  const closeBtn = document.getElementById("telemetry-inspector-close");

  function close() {
    if (drawer) drawer.dataset.open = "false";
  }

  function open(title: string, traceId: string, rawJson: string) {
    if (!drawer || !titleEl || !bodyEl) return;
    titleEl.textContent = title || "Event Inspector";
    const traceLink = traceId
      ? `<div style="margin-bottom:0.65rem"><a href="/traces/${encodeURIComponent(traceId)}" style="font-weight:600">Open Trace Waterfall (${escHtml(traceId.slice(0, 16))}…) →</a></div>`
      : "";
    bodyEl.innerHTML = `${traceLink}<pre>${escHtml(prettyJson(rawJson))}</pre>`;
    drawer.dataset.open = "true";
  }

  closeBtn?.addEventListener("click", close);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (!target || target.closest("[data-stop-inspect='true']")) return;
    const row = target.closest<HTMLElement>("[data-event-row='true']");
    if (!row) return;
    open(
      row.dataset.eventTitle ?? "Event",
      row.dataset.eventTrace ?? "",
      row.dataset.eventJson ?? "{}",
    );
  });

  return { open };
}

// 3. Live cobe v2 3D WebGL Globe
function initGlobe(): { pushPulses: (pulses: TelemetryGeoPulse[]) => void } {
  const canvas = document.getElementById(
    "telemetry-globe",
  ) as HTMLCanvasElement | null;
  const calloutsEl = document.getElementById("telemetry-globe-callouts");
  const counterEl = document.getElementById("telemetry-globe-counter");
  const seedScript = document.getElementById("telemetry-initial-pulses");
  if (!canvas) return { pushPulses: () => {} };

  let pulses: TelemetryGeoPulse[] = [];
  if (seedScript?.textContent) {
    try {
      pulses = JSON.parse(seedScript.textContent) as TelemetryGeoPulse[];
    } catch {
      pulses = [];
    }
  }

  let phi = 1.85; // Face North Atlantic / North America + Europe initially
  let theta = 0.28;
  let dragging = false;
  let pointerX = 0;
  let pointerY = 0;
  let rafId = 0;

  function buildGlobeData(): { markers: Marker[]; arcs: Arc[] } {
    const recent = pulses.slice(0, 32);
    const markers: Marker[] = [];
    const arcs: Arc[] = [];
    const seenColos = new Set<string>();

    for (const p of recent) {
      const from: [number, number] = [p.from[0] ?? 0, p.from[1] ?? 0];
      const to: [number, number] = [p.to[0] ?? 0, p.to[1] ?? 0];
      const rgb = pulseRgb(p);
      markers.push({
        location: from,
        size: 0.045,
        color: rgb,
      });
      if (!seenColos.has(p.colo)) {
        seenColos.add(p.colo);
        markers.push({
          location: to,
          size: 0.06,
          color: [0.95, 0.96, 0.99],
        });
      }
      const dist = Math.hypot(from[0] - to[0], from[1] - to[1]);
      if (dist > 0.25) {
        arcs.push({
          from,
          to,
          color: rgb,
        });
      }
    }
    return { markers, arcs };
  }

  function renderCallouts() {
    if (counterEl) {
      counterEl.textContent = `${pulses.length} pulses`;
    }
    if (!calloutsEl) return;
    const latest = pulses.slice(0, 6);
    calloutsEl.innerHTML = latest
      .map((p) => {
        const dot = pulseHex(p);
        const label = [
          p.siteId || p.service,
          p.path,
          p.city ? `${p.city} → ${p.colo}` : p.colo,
        ]
          .filter(Boolean)
          .join(" · ");
        return `<span style="display:inline-flex;align-items:center;gap:0.35rem;padding:0.18rem 0.48rem;border-radius:999px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.14);font-family:monospace;font-size:0.68rem;color:#e5e7eb"><span style="width:6px;height:6px;border-radius:99px;background:${dot}"></span>${escHtml(label)}</span>`;
      })
      .join("");
  }

  let globe: ReturnType<typeof createGlobe> | null = null;
  try {
    const initial = buildGlobeData();
    const rect = canvas.getBoundingClientRect();
    const size = Math.max(280, Math.round(rect.width || 440));
    globe = createGlobe(canvas, {
      devicePixelRatio: Math.min(2, window.devicePixelRatio || 1),
      width: size * 2,
      height: size * 2,
      phi,
      theta,
      dark: 1,
      diffuse: 1.5,
      mapSamples: 16000,
      mapBrightness: 9,
      mapBaseBrightness: 0.14,
      baseColor: [0.24, 0.3, 0.44],
      markerColor: [0.06, 0.72, 0.51],
      glowColor: [0.16, 0.24, 0.42],
      arcColor: [0.28, 0.58, 0.98],
      arcWidth: 0.9,
      arcHeight: 0.34,
      markerElevation: 0.03,
      markers: initial.markers,
      arcs: initial.arcs,
    });
  } catch {
    // WebGL unavailable in headless/software environments — keep callouts functional
  }

  renderCallouts();

  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    pointerX = e.clientX;
    pointerY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - pointerX;
    const dy = e.clientY - pointerY;
    pointerX = e.clientX;
    pointerY = e.clientY;
    phi += dx * 0.008;
    theta = Math.max(-0.9, Math.min(1.1, theta + dy * 0.006));
  });
  const stopDrag = () => {
    dragging = false;
  };
  canvas.addEventListener("pointerup", stopDrag);
  canvas.addEventListener("pointercancel", stopDrag);

  function tick() {
    if (!dragging) {
      phi += 0.0032;
    }
    if (globe) {
      const data = buildGlobeData();
      globe.update({ phi, theta, markers: data.markers, arcs: data.arcs });
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);

  window.addEventListener("pagehide", () => {
    cancelAnimationFrame(rafId);
    globe?.destroy();
  });

  return {
    pushPulses(incoming: TelemetryGeoPulse[]) {
      if (incoming.length === 0) return;
      pulses = [...incoming, ...pulses].slice(0, 64);
      renderCallouts();
    },
  };
}

// 4. Live Layered Infrastructure Topology Map
function initTopology(): {
  refresh: () => Promise<void>;
  flashPulse: (pulse: TelemetryGeoPulse) => void;
} {
  const svg = document.getElementById("telemetry-topology");
  const seedScript = document.getElementById("telemetry-initial-topology");
  if (!svg) return { refresh: async () => {}, flashPulse: () => {} };

  let topo: TelemetryTopologySnapshot = {
    sinceMs: 0,
    nodes: [],
    edges: [],
  };
  if (seedScript?.textContent) {
    try {
      topo = JSON.parse(seedScript.textContent) as TelemetryTopologySnapshot;
    } catch {
      // Keep empty
    }
  }

  const HALF_W = 86;
  const TIER_X: Record<string, number> = {
    edge: 98,
    app: 318,
    orb: 544,
    storage: 778,
    external: 778,
  };
  const TIER_COLOR: Record<string, string> = {
    edge: "#475569",
    app: "#1d4ed8",
    orb: "#0284c7",
    storage: "#059669",
    external: "#7c3aed",
  };

  let nodePositions = new Map<string, { x: number; y: number }>();

  function render() {
    if (!svg) return;
    const byCol = new Map<number, typeof topo.nodes>();
    for (const node of topo.nodes) {
      const col = TIER_X[node.tier] ?? 318;
      const arr = byCol.get(col) ?? [];
      arr.push(node);
      byCol.set(col, arr);
    }

    nodePositions = new Map();
    const height = Math.max(
      390,
      Math.max(...[...byCol.values()].map((arr) => arr.length), 1) * 80 + 56,
    );
    svg.setAttribute("viewBox", `0 0 880 ${height}`);
    svg.setAttribute("height", String(height));

    for (const [x, nodes] of byCol) {
      const sorted = nodes.toSorted((a, b) => b.requests - a.requests);
      const step = (height - 34) / (sorted.length + 1);
      sorted.forEach((n, i) => {
        nodePositions.set(n.id, { x, y: Math.round(24 + (i + 1) * step) });
      });
    }

    const edgeSvg = topo.edges
      .map((e) => {
        const a = nodePositions.get(e.from);
        const b = nodePositions.get(e.to);
        if (!a || !b || a.x === b.x) return "";
        const x1 = a.x + HALF_W;
        const x2 = b.x - HALF_W;
        const mx = Math.round((x1 + x2) / 2);
        const stroke = e.errors > 0 ? "#dc2626" : "#94a3b8";
        const width = Math.min(3.5, Math.max(1.2, Math.log2(e.requests + 1)));
        const d = `M ${x1} ${a.y} C ${mx} ${a.y}, ${mx} ${b.y}, ${x2} ${b.y}`;
        const label = `${e.requests} · ${e.p95Ms}ms`;
        const labelW = Math.max(46, label.length * 5.6 + 10);
        const labelX = mx;
        const labelY = Math.round((a.y + b.y) / 2);
        return `<g data-edge="${escHtml(`${e.from}=>${e.to}`)}">
          <path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width.toFixed(1)}" stroke-opacity="0.6" />
          <rect x="${(labelX - labelW / 2).toFixed(1)}" y="${labelY - 8}" width="${labelW.toFixed(1)}" height="15" rx="3" fill="#faf9f7" fill-opacity="0.92" stroke="#e4e2dc" stroke-width="0.7" />
          <text x="${labelX}" y="${labelY + 2.5}" text-anchor="middle" font-family="monospace" font-size="9" fill="#475569">${label}</text>
        </g>`;
      })
      .join("");

    const nodeSvg = topo.nodes
      .map((n) => {
        const pos = nodePositions.get(n.id);
        if (!pos) return "";
        const accent =
          n.errors > 0 ? "#dc2626" : (TIER_COLOR[n.tier] ?? "#1f2937");
        const halo =
          n.errors > 0
            ? `<rect x="${pos.x - HALF_W - 3}" y="${pos.y - 26}" width="${HALF_W * 2 + 6}" height="52" rx="9" fill="none" stroke="#dc2626" stroke-width="2" stroke-opacity="0.35" />`
            : "";
        return `<g data-node="${escHtml(n.id)}">
          ${halo}
          <rect x="${pos.x - HALF_W}" y="${pos.y - 23}" width="${HALF_W * 2}" height="46" rx="7" fill="#ffffff" stroke="${accent}" stroke-width="1.6" />
          <rect x="${pos.x - HALF_W}" y="${pos.y - 23}" width="5" height="46" rx="2" fill="${accent}" />
          <text x="${pos.x - HALF_W + 12}" y="${pos.y - 4}" font-family="monospace" font-size="10.5" font-weight="700" fill="#18181b">${escHtml(n.label.slice(0, 24))}</text>
          <text x="${pos.x - HALF_W + 12}" y="${pos.y + 12}" font-family="monospace" font-size="9.2" fill="#64748b">${n.requests} req · p95 ${n.p95Ms}ms${n.errors > 0 ? ` · ${n.errors} err` : ""}</text>
        </g>`;
      })
      .join("");

    const headersSvg = [
      [98, "EDGE"],
      [318, "APPS / SITES"],
      [544, "DURABLE ORBS"],
      [778, "R2 / EXTERNAL"],
    ]
      .map(
        ([x, label]) =>
          `<text x="${x}" y="18" text-anchor="middle" font-family="sans-serif" font-size="9.5" font-weight="600" letter-spacing="0.08em" fill="#94a3b8">${label}</text>`,
      )
      .join("");

    svg.innerHTML = `${headersSvg}${edgeSvg}${nodeSvg}<g id="telemetry-topo-pulses"></g>`;
  }

  render();

  function flashPulse(pulse: TelemetryGeoPulse) {
    const layer = document.getElementById("telemetry-topo-pulses");
    if (!layer) return;
    const appNode = pulse.siteId
      ? `${pulse.service}:${pulse.siteId}`
      : pulse.service;
    const fromId = pulse.peerService ? appNode : "edge";
    const toId = pulse.peerService || appNode;
    const a = nodePositions.get(fromId);
    const b = nodePositions.get(toId);
    if (!a || !b) return;
    const circle = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle",
    );
    circle.setAttribute("r", "4.5");
    circle.setAttribute("fill", pulseHex(pulse));
    layer.appendChild(circle);
    const start = performance.now();
    const dur = 650;
    function step(now: number) {
      const t = Math.min(1, (now - start) / dur);
      const cx = a!.x + HALF_W + (b!.x - HALF_W - (a!.x + HALF_W)) * t;
      const cy = a!.y + (b!.y - a!.y) * t;
      circle.setAttribute("cx", String(Math.round(cx)));
      circle.setAttribute("cy", String(Math.round(cy)));
      circle.setAttribute("opacity", String(1 - t * 0.7));
      if (t < 1) requestAnimationFrame(step);
      else circle.remove();
    }
    requestAnimationFrame(step);
  }

  async function refresh() {
    try {
      const win = document.body.dataset.telemetryWindow || "24h";
      const res = await fetch(
        `/api/topology?window=${encodeURIComponent(win)}`,
      );
      if (!res.ok) return;
      topo = (await res.json()) as TelemetryTopologySnapshot;
      render();
    } catch {
      // Ignore transient refresh error
    }
  }

  return { refresh, flashPulse };
}

// 5. Boot everything + Cap'n Web live stream & Gear Shifter RPC
function boot(): void {
  initSidebar();
  initInspector();
  const globe = initGlobe();
  const topo = initTopology();

  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const peerId = crypto.randomUUID();
  const orbit = connectOrbSignals<TelemetryOrbViews>(
    `${wsProto}//${window.location.host}/ws?peerId=${encodeURIComponent(peerId)}`,
  );

  const livePill = document.getElementById("telemetry-live-pill");
  const liveText = document.getElementById("telemetry-live-text");
  let livePulseCount = 0;

  effect(() => {
    const ok = orbit.connected.get();
    if (livePill) livePill.dataset.live = String(ok);
    if (liveText) {
      liveText.textContent = ok
        ? livePulseCount > 0
          ? `Live · +${livePulseCount}`
          : "Live · Cap'n Web"
        : "Reconnecting…";
    }
  });

  // Live Cap'n Web binary pulses for globe & topology
  orbit.onBinary((channel, bytes) => {
    if (channel !== "telemetry:pulses") return;
    try {
      const pulses = JSON.parse(
        new TextDecoder().decode(bytes),
      ) as TelemetryGeoPulse[];
      livePulseCount += pulses.length;
      if (liveText && orbit.connected.peek()) {
        liveText.textContent = `Live · +${livePulseCount}`;
      }
      globe.pushPulses(pulses);
      for (const p of pulses) topo.flashPulse(p);
      void topo.refresh();
    } catch {
      // Ignore malformed pulse frame
    }
  });

  // Live Stream table updates (only on unfiltered Stream view)
  const streamBody = document.getElementById("telemetry-stream-body");
  const hasSearchFilter =
    new URLSearchParams(window.location.search).has("q") ||
    new URLSearchParams(window.location.search).has("service") ||
    new URLSearchParams(window.location.search).has("outcome") ||
    new URLSearchParams(window.location.search).has("site") ||
    new URLSearchParams(window.location.search).has("kind");

  const recentSig = orbit.view("recent");
  let seenInitialRecent = false;
  const knownIds = new Set<string>();
  if (streamBody) {
    for (const tr of Array.from(streamBody.querySelectorAll("tr"))) {
      const trace = tr.getAttribute("data-event-title") ?? "";
      if (trace)
        knownIds.add(trace + (tr.firstElementChild?.textContent ?? ""));
    }
  }

  effect(() => {
    const rows = recentSig.get();
    if (!rows || !streamBody || hasSearchFilter) return;
    if (!seenInitialRecent) {
      seenInitialRecent = true;
      for (const r of rows) knownIds.add(r.id);
      return;
    }
    const fresh = rows.filter((r) => !knownIds.has(r.id));
    if (fresh.length === 0) return;
    for (const ev of fresh.toReversed()) {
      knownIds.add(ev.id);
      const tr = document.createElement("tr");
      tr.dataset.eventRow = "true";
      tr.dataset.eventTitle = `${ev.service} · ${ev.operation}`;
      tr.dataset.eventTrace = ev.trace_id;
      tr.dataset.eventJson = ev.raw_json;
      const iso = new Date(ev.ts).toISOString().replace("T", " ").slice(0, 23);
      const dur =
        ev.duration_ms === null
          ? "—"
          : `${ev.duration_ms.toFixed(ev.duration_ms < 10 ? 2 : 1)}ms`;
      const outcomeStyle =
        ev.outcome === "error"
          ? "background:#fde8e8;color:#9b1c1c"
          : ev.outcome === "degraded"
            ? "background:#fef3c7;color:#92400e"
            : "background:#e6f4ea;color:#137333";
      const siteGeo =
        [ev.site_id, ev.geo_colo, ev.geo_country].filter(Boolean).join(" · ") ||
        "—";
      const traceHtml = ev.trace_id
        ? `<a href="/traces/${encodeURIComponent(ev.trace_id)}" data-stop-inspect="true">${escHtml(ev.trace_id.slice(0, 8))}…</a>`
        : "—";
      tr.innerHTML = `<td style="white-space:nowrap" title="${escHtml(iso)}">${escHtml(iso.slice(11))}</td>
        <td><span style="padding:0.1rem 0.4rem;border-radius:99px;font-size:0.7rem;${outcomeStyle}">${escHtml(ev.outcome)}</span></td>
        <td>${escHtml(ev.event_kind)}</td>
        <td>${escHtml(ev.service)}${ev.peer_service ? ` → ${escHtml(ev.peer_service)}` : ""}</td>
        <td><div>${escHtml(ev.operation)}</div></td>
        <td style="white-space:nowrap">${escHtml(dur)}</td>
        <td style="white-space:nowrap">${escHtml(siteGeo)}</td>
        <td style="white-space:nowrap">${traceHtml}</td>`;
      streamBody.insertBefore(tr, streamBody.firstChild);
      while (streamBody.children.length > 100) {
        streamBody.lastElementChild?.remove();
      }
    }
  });

  // Live Gear Shift policy synchronization across tabs + sidebar badges
  const policiesSig = orbit.view("policies");
  effect(() => {
    const list = policiesSig.get();
    if (!list) return;
    for (const p of list) {
      const badge = document.querySelector<HTMLElement>(
        `[data-source-gear="${CSS.escape(p.service)}"]`,
      );
      if (badge) badge.textContent = gearShort(p.gear);
      const buttons = document.querySelectorAll<HTMLButtonElement>(
        `[data-gear-service="${CSS.escape(p.service)}"]`,
      );
      for (const btn of buttons) {
        btn.dataset.active = btn.dataset.gearPick === p.gear ? "true" : "false";
      }
      const hidden = document.querySelector<HTMLInputElement>(
        `[data-gear-input="${CSS.escape(p.service)}"]`,
      );
      if (hidden) hidden.value = p.gear;
    }
  });

  // Wire Gear Shift buttons over Cap'n Web RPC (with HTTP fallback)
  async function savePolicyFromForm(form: HTMLFormElement, nextGear?: string) {
    const fd = new FormData(form);
    const service = String(fd.get("service") ?? "");
    const gear = nextGear ?? String(fd.get("gear") ?? "cruise");
    const sampleAssetRate = Number(fd.get("sampleAssetRate") ?? "0.05");
    const slowMs = Number(fd.get("slowMs") ?? "250");
    const autoBrake =
      form.querySelector<HTMLInputElement>("input[name='autoBrake']")
        ?.checked ?? true;
    const statusEl = document.querySelector<HTMLElement>(
      `[data-policy-status="${CSS.escape(service)}"]`,
    );
    if (statusEl) statusEl.textContent = "shifting…";
    try {
      let updated: SourcePolicyRow;
      if (orbit.connected.peek()) {
        updated = await orbit.call<SourcePolicyRow>("setSourcePolicy", {
          service,
          gear,
          sampleAssetRate,
          slowMs,
          autoBrake,
        });
      } else {
        const res = await fetch("/api/policy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            service,
            gear,
            sampleAssetRate,
            slowMs,
            autoBrake,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        updated = ((await res.json()) as { policy: SourcePolicyRow }).policy;
      }
      if (statusEl) {
        statusEl.textContent = `active · ${gearShort(updated.gear)} (v${updated.version})`;
      }
    } catch {
      if (statusEl) statusEl.textContent = "save failed";
    }
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>(
    "[data-gear-pick]",
  )) {
    btn.addEventListener("click", () => {
      const svc = btn.dataset.gearService;
      const gear = btn.dataset.gearPick;
      if (!svc || !gear) return;
      const form = document.querySelector<HTMLFormElement>(
        `[data-policy-form="${CSS.escape(svc)}"]`,
      );
      if (!form) return;
      const hidden = form.querySelector<HTMLInputElement>(
        `[data-gear-input="${CSS.escape(svc)}"]`,
      );
      if (hidden) hidden.value = gear;
      for (const sibling of form.querySelectorAll<HTMLButtonElement>(
        "[data-gear-pick]",
      )) {
        sibling.dataset.active = sibling === btn ? "true" : "false";
      }
      void savePolicyFromForm(form, gear);
    });
  }

  for (const form of document.querySelectorAll<HTMLFormElement>(
    "[data-policy-form]",
  )) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void savePolicyFromForm(form);
    });
  }

  // Dev Simulate button
  const simBtn = document.getElementById(
    "telemetry-simulate-btn",
  ) as HTMLButtonElement | null;
  simBtn?.addEventListener("click", async () => {
    simBtn.disabled = true;
    simBtn.textContent = "Sending…";
    try {
      await fetch("/api/simulate", { method: "POST" });
      await topo.refresh();
    } finally {
      simBtn.disabled = false;
      simBtn.textContent = "Simulate";
    }
  });

  window.addEventListener("pagehide", () => {
    orbit.close();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
