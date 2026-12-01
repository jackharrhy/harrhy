interface FleetInstance {
  id: string;
  role: string;
  map: string;
  mode: string;
  port: number;
  ws_port: number;
  players: number;
  bots: number;
  round_state: string;
  uptime_s: number;
  rss_mb: number;
}

interface PeerTelemetry {
  peer_id: number;
  name: string;
  rtt_ms: number;
  jitter_ms: number;
  loss_pct: number;
  quality: string;
}

interface FleetApiPayload {
  ok: boolean;
  online: boolean;
  serverUrl: string;
  fetchedAt: string;
  error?: string;
  instances?: {
    instances: FleetInstance[];
  };
  telemetry?: {
    server_health: {
      tick_hz: number;
      tick_avg_ms: number;
      tick_max_ms: number;
    };
    net_health: {
      rtt_avg_ms: number;
      rtt_p95_ms: number;
      jitter_avg_ms: number;
      loss_avg_pct: number;
      smoothness_hiccup_pct: number;
    };
    peers: PeerTelemetry[];
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function formatFixed(value: unknown, digits: number): string {
  return isFiniteNumber(value) ? value.toFixed(digits) : "-";
}

function formatValue(value: unknown): string {
  if (typeof value === "string" && value.length > 0) return value;
  if (isFiniteNumber(value)) return String(value);
  return "-";
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  style?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (style) node.style.cssText = style;
  return node;
}

function buildTable(headers: string[], rows: string[][]): HTMLElement {
  const wrap = el("div", undefined, "width:100%;overflow-x:auto;");
  const table = el(
    "table",
    undefined,
    "width:100%;border-collapse:collapse;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.78rem;line-height:1.4;",
  );
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const h of headers) {
    headRow.appendChild(
      el(
        "th",
        h,
        "text-align:left;padding:0.4rem 0.5rem;border-bottom:1px solid #e6e3d6;color:#6f6e69;font-weight:600;font-size:0.72rem;text-transform:uppercase;white-space:nowrap;",
      ),
    );
  }
  thead.appendChild(headRow);
  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const cell of row) {
      tr.appendChild(
        el(
          "td",
          cell,
          "text-align:left;padding:0.4rem 0.5rem;border-bottom:1px solid #e6e3d6;white-space:nowrap;",
        ),
      );
    }
    tbody.appendChild(tr);
  }
  table.appendChild(thead);
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function renderFleetUpdate(root: HTMLElement, data: FleetApiPayload): void {
  const badgeWrap = root.querySelector<HTMLElement>(
    "[data-fleet-status-badge]",
  );
  const updatedWrap = root.querySelector<HTMLElement>("[data-fleet-updated]");
  const fleetBody = root.querySelector<HTMLElement>("[data-fleet-body]");
  const telemetryBody = root.querySelector<HTMLElement>(
    "[data-telemetry-body]",
  );

  if (badgeWrap) {
    const badge = el(
      "span",
      data.online ? "Online" : "Offline",
      data.online
        ? "display:inline-block;padding:0.15rem 0.5rem;border-radius:999px;font-size:0.78rem;font-weight:600;background:#e6f4ea;color:#137333;"
        : "display:inline-block;padding:0.15rem 0.5rem;border-radius:999px;font-size:0.78rem;font-weight:600;background:#fef7e0;color:#b06000;",
    );
    badgeWrap.replaceChildren(badge);
  }

  if (updatedWrap) {
    const t = new Date(data.fetchedAt).toLocaleTimeString();
    updatedWrap.textContent = `${data.serverUrl} · updated ${t}`;
  }

  if (fleetBody) {
    if (data.online) {
      const list = Array.isArray(data.instances?.instances)
        ? data.instances.instances
        : [];
      if (list.length > 0) {
        fleetBody.replaceChildren(
          buildTable(
            [
              "ID",
              "Role",
              "Map",
              "Mode",
              "UDP",
              "WS",
              "Players",
              "Bots",
              "State",
              "Uptime",
              "RSS",
            ],
            list.map((i) => [
              formatValue(i.id),
              formatValue(i.role),
              formatValue(i.map),
              formatValue(i.mode),
              isFiniteNumber(i.port) ? `:${i.port}` : "-",
              isFiniteNumber(i.ws_port) ? `:${i.ws_port}` : "-",
              formatValue(i.players),
              formatValue(i.bots),
              formatValue(i.round_state),
              `${formatFixed(i.uptime_s, 1)}s`,
              `${formatFixed(i.rss_mb, 1)}MB`,
            ]),
          ),
        );
      } else {
        fleetBody.replaceChildren(
          el("p", "Server online, no active fleet instances reported."),
        );
      }
    } else {
      fleetBody.replaceChildren(
        el(
          "p",
          `world-server unreachable at ${data.serverUrl} (${data.error ?? "offline"}). Run: cargo run --release -p world-server -- --map alley_yard`,
          "padding:0.6rem 0.8rem;border-radius:4px;background:#fef7e0;color:#7a4f01;margin:0;font-size:0.88rem;",
        ),
      );
    }
  }

  if (telemetryBody) {
    const sh = isRecord(data.telemetry?.server_health)
      ? data.telemetry.server_health
      : undefined;
    const nh = isRecord(data.telemetry?.net_health)
      ? data.telemetry.net_health
      : undefined;
    const peers = Array.isArray(data.telemetry?.peers)
      ? data.telemetry.peers
      : [];
    if (data.online && sh && nh) {
      const container = el("div", undefined, "display:grid;gap:0.85rem;");
      const grid = el(
        "div",
        undefined,
        "display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.65rem;",
      );
      const metrics: Array<[string, string]> = [
        ["Tick Hz", `${formatValue(sh.tick_hz)} Hz`],
        [
          "Tick Avg / Max",
          `${formatFixed(sh.tick_avg_ms, 2)} / ${formatFixed(sh.tick_max_ms, 2)} ms`,
        ],
        [
          "RTT Avg / P95",
          `${formatFixed(nh.rtt_avg_ms, 1)} / ${formatFixed(nh.rtt_p95_ms, 1)} ms`,
        ],
        ["Jitter Avg", `${formatFixed(nh.jitter_avg_ms, 1)} ms`],
        ["Packet Loss", `${formatFixed(nh.loss_avg_pct, 2)}%`],
        ["Hiccup Rate", `${formatFixed(nh.smoothness_hiccup_pct, 2)}%`],
      ];
      for (const [label, value] of metrics) {
        const card = el(
          "div",
          undefined,
          "border:1px solid #d5d2c5;border-radius:4px;padding:0.55rem 0.7rem;background:#faf7ec;",
        );
        const span = el(
          "span",
          label,
          "display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.05em;color:#6f6e69;",
        );
        const strong = el(
          "strong",
          value,
          "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.95rem;color:#100f0f;",
        );
        card.appendChild(span);
        card.appendChild(strong);
        grid.appendChild(card);
      }
      const peerTable = buildTable(
        ["Peer", "Name", "RTT", "Jitter", "Loss", "Quality"],
        peers.length > 0
          ? peers.map((p) => [
              `#${formatValue(p.peer_id)}`,
              formatValue(p.name),
              `${formatFixed(p.rtt_ms, 1)} ms`,
              `${formatFixed(p.jitter_ms, 1)} ms`,
              `${formatFixed(p.loss_pct, 2)}%`,
              formatValue(p.quality),
            ])
          : [["-", "No connected peers yet.", "-", "-", "-", "-"]],
      );
      container.appendChild(grid);
      container.appendChild(peerTable);
      telemetryBody.replaceChildren(container);
    } else {
      telemetryBody.replaceChildren(
        el(
          "p",
          "Telemetry metrics appear automatically when world-server is running.",
          "color:#6f6e69;margin:0;",
        ),
      );
    }
  }
}

function startPolling(): void {
  const root = document.querySelector<HTMLElement>("[data-world-fleet-root]");
  if (!root) return;

  let stopped = false;
  let timer = 0;
  const stop = () => {
    stopped = true;
    if (timer !== 0) {
      window.clearInterval(timer);
      timer = 0;
    }
  };

  const poll = async () => {
    if (stopped || !document.contains(root)) {
      stop();
      return;
    }
    try {
      const res = await fetch("/api/world/fleet", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as FleetApiPayload;
        if (!stopped && document.contains(root)) renderFleetUpdate(root, data);
      }
    } catch {
      // Keep current snapshot on transient network errors
    }
  };

  timer = window.setInterval(() => void poll(), 2000);
  window.addEventListener("pagehide", stop, { once: true });
  void poll();
}

startPolling();
