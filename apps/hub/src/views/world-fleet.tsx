import { Badge, Inline, Notice, Panel, Stack, Text } from "@harrhy/ui/native";
import { css } from "remix/component";
import { GardenDocument } from "../views.tsx";

interface WorldHealthResponse {
  ok: boolean;
  status: string;
  uptime_s: number;
  tick_hz: number;
  players: number;
  bots: number;
  map: string;
  instances: number;
}

interface WorldFleetInstance {
  id: string;
  role: string;
  map: string;
  mode: string;
  port: number;
  ws_port: number;
  pid: number;
  status: string;
  always_on: boolean;
  players: number;
  bots: number;
  round_state: string;
  uptime_s: number;
  idle_s: number;
  rss_mb: number;
  restarts: number;
}

interface WorldInstancesResponse {
  ok: boolean;
  public_host: string;
  public_port: number;
  ws_port: number;
  instances: WorldFleetInstance[];
}

interface WorldPeerTelemetry {
  peer_id: number;
  name: string;
  rtt_ms: number;
  jitter_ms: number;
  loss_pct: number;
  quality: string;
}

interface WorldTelemetrySnapshot {
  server_health: {
    map: string;
    mode: string;
    tick_hz: number;
    tick_avg_ms: number;
    tick_max_ms: number;
    uptime_s: number;
    humans: number;
    bots: number;
    bags: number;
    rss_mb: number;
  };
  net_health: {
    rtt_avg_ms: number;
    rtt_p95_ms: number;
    jitter_avg_ms: number;
    loss_avg_pct: number;
    reconcile_count: number;
    reconcile_max_err_m: number;
    smoothness_hiccup_pct: number;
  };
  peers: WorldPeerTelemetry[];
}

export interface WorldFleetSnapshot {
  ok: true;
  online: boolean;
  serverUrl: string;
  fetchedAt: string;
  health?: WorldHealthResponse;
  instances?: WorldInstancesResponse;
  telemetry?: WorldTelemetrySnapshot;
  error?: string;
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

export function sanitizeWorldClientUrl(rawUrl?: string): string {
  const fallback = "http://127.0.0.1:3190";
  const trimmed = rawUrl?.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return fallback;
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return fallback;
  }
}

function isValidWorldHealth(value: unknown): value is WorldHealthResponse {
  return (
    isRecord(value) &&
    typeof value.ok === "boolean" &&
    typeof value.status === "string" &&
    isFiniteNumber(value.uptime_s) &&
    isFiniteNumber(value.tick_hz) &&
    isFiniteNumber(value.players) &&
    isFiniteNumber(value.bots) &&
    typeof value.map === "string" &&
    isFiniteNumber(value.instances)
  );
}

function isValidFleetInstance(value: unknown): value is WorldFleetInstance {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.role === "string" &&
    typeof value.map === "string" &&
    typeof value.mode === "string" &&
    isFiniteNumber(value.port) &&
    isFiniteNumber(value.ws_port) &&
    isFiniteNumber(value.players) &&
    isFiniteNumber(value.bots) &&
    typeof value.round_state === "string" &&
    isFiniteNumber(value.uptime_s) &&
    isFiniteNumber(value.rss_mb)
  );
}

function isValidWorldInstances(
  value: unknown,
): value is WorldInstancesResponse {
  return (
    isRecord(value) &&
    typeof value.ok === "boolean" &&
    Array.isArray(value.instances) &&
    value.instances.every(isValidFleetInstance)
  );
}

function isValidPeerTelemetry(value: unknown): value is WorldPeerTelemetry {
  return (
    isRecord(value) &&
    isFiniteNumber(value.peer_id) &&
    typeof value.name === "string" &&
    isFiniteNumber(value.rtt_ms) &&
    isFiniteNumber(value.jitter_ms) &&
    isFiniteNumber(value.loss_pct) &&
    typeof value.quality === "string"
  );
}

function isValidWorldTelemetry(
  value: unknown,
): value is WorldTelemetrySnapshot {
  if (!isRecord(value)) return false;
  const sh = value.server_health;
  const nh = value.net_health;
  const peers = value.peers;
  return (
    isRecord(sh) &&
    isFiniteNumber(sh.tick_hz) &&
    isFiniteNumber(sh.tick_avg_ms) &&
    isFiniteNumber(sh.tick_max_ms) &&
    isRecord(nh) &&
    isFiniteNumber(nh.rtt_avg_ms) &&
    isFiniteNumber(nh.rtt_p95_ms) &&
    isFiniteNumber(nh.jitter_avg_ms) &&
    isFiniteNumber(nh.loss_avg_pct) &&
    isFiniteNumber(nh.smoothness_hiccup_pct) &&
    Array.isArray(peers) &&
    peers.every(isValidPeerTelemetry)
  );
}

export async function fetchWorldFleetSnapshot(
  rawServerUrl?: string,
  fetcher: typeof fetch = fetch,
): Promise<WorldFleetSnapshot> {
  const serverUrl = (rawServerUrl || "http://127.0.0.1:7770").replace(
    /\/+$/,
    "",
  );
  const fetchedAt = new Date().toISOString();
  try {
    const signal = AbortSignal.timeout(1500);
    const [healthRes, instancesRes, telemetryRes] = await Promise.all([
      fetcher(`${serverUrl}/health`, {
        signal,
        headers: { Accept: "application/json" },
      }),
      fetcher(`${serverUrl}/instances`, {
        signal,
        headers: { Accept: "application/json" },
      }),
      fetcher(`${serverUrl}/telemetry`, {
        signal,
        headers: { Accept: "application/json" },
      }),
    ]);
    if (!healthRes.ok || !instancesRes.ok || !telemetryRes.ok) {
      return {
        ok: true,
        online: false,
        serverUrl,
        fetchedAt,
        error: `Upstream returned ${healthRes.status}/${instancesRes.status}/${telemetryRes.status}`,
      };
    }
    const [health, instances, telemetry]: [unknown, unknown, unknown] =
      await Promise.all([
        healthRes.json(),
        instancesRes.json(),
        telemetryRes.json(),
      ]);
    if (
      !isValidWorldHealth(health) ||
      !isValidWorldInstances(instances) ||
      !isValidWorldTelemetry(telemetry)
    ) {
      return {
        ok: true,
        online: false,
        serverUrl,
        fetchedAt,
        error: "Upstream returned malformed fleet payload",
      };
    }
    return {
      ok: true,
      online: true,
      serverUrl,
      fetchedAt,
      health,
      instances,
      telemetry,
    };
  } catch (error) {
    return {
      ok: true,
      online: false,
      serverUrl,
      fetchedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const pageHeaderStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: "0.75rem",
  "& h1": {
    margin: 0,
    fontSize: "1.6rem",
    lineHeight: 1.2,
  },
});

const sectionTitleStyles = css({
  margin: "0 0 0.5rem 0",
  fontSize: "1.05rem",
  fontWeight: 600,
});

const metricGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
  gap: "0.65rem",
});

const metricCardStyles = css({
  border: "1px solid #d5d2c5",
  borderRadius: "4px",
  padding: "0.55rem 0.7rem",
  background: "#faf7ec",
  "& span": {
    display: "block",
    fontSize: "0.72rem",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: "#6f6e69",
  },
  "& strong": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.95rem",
    color: "#100f0f",
  },
});

const tableWrapStyles = css({
  width: "100%",
  overflowX: "auto",
});

const tableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: "0.78rem",
  lineHeight: 1.4,
  "& th, & td": {
    textAlign: "left",
    padding: "0.4rem 0.5rem",
    borderBottom: "1px solid #e6e3d6",
    whiteSpace: "nowrap",
  },
  "& th": {
    color: "#6f6e69",
    fontWeight: 600,
    fontSize: "0.72rem",
    textTransform: "uppercase",
  },
});

const cardListStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
  gap: "0.75rem",
});

const binaryCardStyles = css({
  border: "1px solid #d5d2c5",
  borderRadius: "4px",
  padding: "0.75rem",
  background: "#faf7ec",
  "& h3": {
    margin: "0 0 0.25rem 0",
    fontSize: "0.95rem",
  },
  "& p": {
    margin: "0 0 0.5rem 0",
    fontSize: "0.84rem",
    lineHeight: 1.45,
    color: "#4d4c48",
  },
  "& pre": {
    margin: 0,
    padding: "0.4rem 0.55rem",
    background: "#f2efe2",
    borderRadius: "3px",
    fontSize: "0.74rem",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
});

const actionLinkStyles = css({
  display: "inline-block",
  padding: "0.35rem 0.7rem",
  borderRadius: "4px",
  border: "1px solid #da702c",
  color: "#da702c",
  textDecoration: "none",
  fontSize: "0.85rem",
  fontWeight: 600,
  "&:hover": {
    background: "#da702c",
    color: "#fffcf0",
  },
});

export function renderWorldFleetPage(props: {
  origin: string;
  snapshot: WorldFleetSnapshot;
  worldClientUrl: string;
}) {
  const { origin, snapshot, worldClientUrl } = props;
  const instances = Array.isArray(snapshot.instances?.instances)
    ? snapshot.instances.instances
    : [];
  const serverHealth = isRecord(snapshot.telemetry?.server_health)
    ? snapshot.telemetry.server_health
    : undefined;
  const netHealth = isRecord(snapshot.telemetry?.net_health)
    ? snapshot.telemetry.net_health
    : undefined;
  const peers = Array.isArray(snapshot.telemetry?.peers)
    ? snapshot.telemetry.peers
    : [];
  const safeClientUrl = sanitizeWorldClientUrl(worldClientUrl);
  const webParityUrl = `${safeClientUrl}/?renderer=wv`;
  const footbagParityUrl = `${safeClientUrl}/?renderer=wv&map=alley_yard`;

  return (
    <GardenDocument
      title="World Fleet"
      description="Live world-server fleet status, netcode telemetry, native binaries, and demo library."
      origin={origin}
    >
      <div
        data-world-fleet-root="true"
        data-server-url={snapshot.serverUrl}
        data-client-url={safeClientUrl}
      >
        <Stack mix={css({ gap: "1.5rem" })}>
          <div mix={pageHeaderStyles}>
            <h1>World &amp; Footbag Fleet</h1>
            <Inline>
              <span data-fleet-status-badge="true">
                <Badge
                  mix={css(
                    snapshot.online
                      ? { background: "#e6f4ea", color: "#137333" }
                      : { background: "#fef7e0", color: "#b06000" },
                  )}
                >
                  {snapshot.online ? "Online" : "Offline"}
                </Badge>
              </span>
              <Text tone="muted" data-fleet-updated="true">
                {snapshot.serverUrl}
              </Text>
            </Inline>
          </div>

          <Inline>
            <a href={webParityUrl} mix={actionLinkStyles}>
              Launch WebGPU World
            </a>
            <a href={footbagParityUrl} mix={actionLinkStyles}>
              Launch Alley Yard (WebGPU)
            </a>
          </Inline>

          <Panel aria-label="Server Fleet">
            <h2 mix={sectionTitleStyles}>Server Fleet</h2>
            <div data-fleet-body="true">
              {snapshot.online ? (
                instances.length > 0 ? (
                  <div mix={tableWrapStyles}>
                    <table mix={tableStyles}>
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Role</th>
                          <th>Map</th>
                          <th>Mode</th>
                          <th>UDP</th>
                          <th>WS</th>
                          <th>Players</th>
                          <th>Bots</th>
                          <th>State</th>
                          <th>Uptime</th>
                          <th>RSS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {instances.map((inst, idx) => (
                          <tr key={inst.id || `inst-${idx}`}>
                            <td>{formatValue(inst.id)}</td>
                            <td>{formatValue(inst.role)}</td>
                            <td>{formatValue(inst.map)}</td>
                            <td>{formatValue(inst.mode)}</td>
                            <td>
                              {isFiniteNumber(inst.port)
                                ? `:${inst.port}`
                                : "-"}
                            </td>
                            <td>
                              {isFiniteNumber(inst.ws_port)
                                ? `:${inst.ws_port}`
                                : "-"}
                            </td>
                            <td>{formatValue(inst.players)}</td>
                            <td>{formatValue(inst.bots)}</td>
                            <td>{formatValue(inst.round_state)}</td>
                            <td>{formatFixed(inst.uptime_s, 1)}s</td>
                            <td>{formatFixed(inst.rss_mb, 1)}MB</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Text tone="muted">
                    Server online, no active fleet instances reported.
                  </Text>
                )
              ) : (
                <Notice tone="neutral">
                  world-server unreachable at {snapshot.serverUrl} (
                  {snapshot.error ?? "offline"}). Start locally with:{" "}
                  <code>
                    cargo run --release -p world-server -- --map alley_yard
                  </code>
                </Notice>
              )}
            </div>
          </Panel>

          <Panel aria-label="Telemetry and Peers">
            <h2 mix={sectionTitleStyles}>Telemetry &amp; Peers</h2>
            <div data-telemetry-body="true">
              {snapshot.online && serverHealth && netHealth ? (
                <Stack mix={css({ gap: "1rem" })}>
                  <div mix={metricGridStyles}>
                    <div mix={metricCardStyles}>
                      <span>Tick Hz</span>
                      <strong>{formatValue(serverHealth.tick_hz)} Hz</strong>
                    </div>
                    <div mix={metricCardStyles}>
                      <span>Tick Avg / Max</span>
                      <strong>
                        {formatFixed(serverHealth.tick_avg_ms, 2)} /{" "}
                        {formatFixed(serverHealth.tick_max_ms, 2)} ms
                      </strong>
                    </div>
                    <div mix={metricCardStyles}>
                      <span>RTT Avg / P95</span>
                      <strong>
                        {formatFixed(netHealth.rtt_avg_ms, 1)} /{" "}
                        {formatFixed(netHealth.rtt_p95_ms, 1)} ms
                      </strong>
                    </div>
                    <div mix={metricCardStyles}>
                      <span>Jitter Avg</span>
                      <strong>
                        {formatFixed(netHealth.jitter_avg_ms, 1)} ms
                      </strong>
                    </div>
                    <div mix={metricCardStyles}>
                      <span>Packet Loss</span>
                      <strong>{formatFixed(netHealth.loss_avg_pct, 2)}%</strong>
                    </div>
                    <div mix={metricCardStyles}>
                      <span>Hiccup Rate</span>
                      <strong>
                        {formatFixed(netHealth.smoothness_hiccup_pct, 2)}%
                      </strong>
                    </div>
                  </div>
                  <div mix={tableWrapStyles}>
                    <table mix={tableStyles}>
                      <thead>
                        <tr>
                          <th>Peer</th>
                          <th>Name</th>
                          <th>RTT</th>
                          <th>Jitter</th>
                          <th>Loss</th>
                          <th>Quality</th>
                        </tr>
                      </thead>
                      <tbody>
                        {peers.length > 0 ? (
                          peers.map((peer, idx) => (
                            <tr key={peer.peer_id ?? `peer-${idx}`}>
                              <td>#{formatValue(peer.peer_id)}</td>
                              <td>{formatValue(peer.name)}</td>
                              <td>{formatFixed(peer.rtt_ms, 1)} ms</td>
                              <td>{formatFixed(peer.jitter_ms, 1)} ms</td>
                              <td>{formatFixed(peer.loss_pct, 2)}%</td>
                              <td>{formatValue(peer.quality)}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={6}>No connected peers yet.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </Stack>
              ) : (
                <Text tone="muted">
                  Telemetry metrics appear automatically when world-server is
                  running.
                </Text>
              )}
            </div>
          </Panel>

          <Panel aria-label="Native Binaries and Demo Library">
            <h2 mix={sectionTitleStyles}>Native Binaries &amp; Demo Library</h2>
            <Stack mix={css({ gap: "1rem" })}>
              <div mix={cardListStyles}>
                <div mix={binaryCardStyles}>
                  <h3>world-native</h3>
                  <p>
                    Unified super-binary: Pool Hall, Surf, Systems Garden,
                    Footbag maps, 90s sauce preset, Apple XDR HDR, and F5
                    Worldview Editor.
                  </p>
                  <pre>cargo run --release -p world-native</pre>
                </div>
                <div mix={binaryCardStyles}>
                  <h3>footbag-native</h3>
                  <p>
                    Dedicated bright stylized client for alley_yard, arena_test,
                    and dev_map with UDP/WS netplay and parry/juggle HUD.
                  </p>
                  <pre>
                    cargo run --release -p footbag-native -- --map alley_yard
                  </pre>
                </div>
                <div mix={binaryCardStyles}>
                  <h3>world-server</h3>
                  <p>
                    Headless authoritative hecs tick server speaking UDP
                    (:7777), WebSocket binary (:7778), and JSON telemetry
                    (:7770).
                  </p>
                  <pre>
                    cargo run --release -p world-server -- --map alley_yard
                  </pre>
                </div>
                <div mix={binaryCardStyles}>
                  <h3>.wvdemo Playback &amp; Recording</h3>
                  <p>
                    Record deterministic matches from the ~ console and scrub
                    with POV, FreeCam, or Spline camera modes.
                  </p>
                  <pre>record match01 · stop · playdemo match01</pre>
                </div>
              </div>
              <div mix={tableWrapStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Level</th>
                      <th>Format</th>
                      <th>Scale</th>
                      <th>WebGPU Link</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ["hall", "BSP30", "60 u/m", "/?renderer=wv&map=hall"],
                      ["surf", "BSP30", "60 u/m", "/?renderer=wv&map=surf"],
                      [
                        "systems-garden",
                        "BSP30",
                        "60 u/m",
                        "/?renderer=wv&map=systems-garden",
                      ],
                      [
                        "alley_yard",
                        "Valve 220 .map",
                        "32 u/m",
                        "/?renderer=wv&map=alley_yard",
                      ],
                      [
                        "arena_test",
                        "Valve 220 .map",
                        "32 u/m",
                        "/?renderer=wv&map=arena_test",
                      ],
                      [
                        "dev_map",
                        "Valve 220 .map",
                        "32 u/m",
                        "/?renderer=wv&map=dev_map",
                      ],
                    ].map(([name, fmt, scale, query]) => (
                      <tr key={name}>
                        <td>{name}</td>
                        <td>{fmt}</td>
                        <td>{scale}</td>
                        <td>
                          <a href={`${safeClientUrl}${query}`}>Open</a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Stack>
          </Panel>
        </Stack>
        <script type="module" src="/assets/world-fleet-client.js" />
      </div>
    </GardenDocument>
  );
}
