import { Badge, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { HostSample, HostSnapshot } from "../host.ts";
import type { HostSpec } from "@harrhy/host";
import { formatBytes, formatIsoShort } from "@harrhy/orbit/std";
import { tableStyles } from "../components/events-table.tsx";

const gridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(15rem, 1fr))",
  gap: "0.9rem",
});

const statStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "1.35rem",
  fontWeight: 700,
});

const subStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  color: tokens.muted,
});

const meterStyles = css({
  height: "0.45rem",
  borderRadius: "999px",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  overflow: "hidden",
});

function Meter(handle: Handle<{ pct: number }>) {
  return () => {
    const { pct } = handle.props;
    const color = pct > 90 ? "#dc2626" : pct > 75 ? "#d97706" : "#16a34a";
    return (
      <div mix={meterStyles}>
        <div
          style={{
            width: `${Math.max(1, Math.min(100, pct))}%`,
            height: "100%",
            background: color,
          }}
        />
      </div>
    );
  };
}

/** A tiny inline line chart, oldest left. */
function Sparkline(
  handle: Handle<{ values: (number | null)[]; max?: number }>,
) {
  return () => {
    const { values, max } = handle.props;
    const pts = values.filter((v): v is number => v !== null);
    if (pts.length < 2) return null;
    const top = max ?? Math.max(...pts, 1);
    const w = 240;
    const h = 36;
    const step = w / (values.length - 1);
    const d = values
      .map((v, i) =>
        v === null
          ? null
          : `${(i * step).toFixed(1)},${(h - (Math.min(v, top) / top) * h).toFixed(1)}`,
      )
      .filter(Boolean)
      .join(" ");
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        height={h}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline
          points={d}
          fill="none"
          stroke={tokens.accent}
          stroke-width="1.5"
          vector-effect="non-scaling-stroke"
        />
      </svg>
    );
  };
}

function uptime(s: number): string {
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  return d > 0 ? `${d}d ${h}h` : `${h}h ${Math.floor((s % 3600) / 60)}m`;
}

const memUsedPct = (s: HostSample) =>
  s.mem.totalB > 0
    ? ((s.mem.totalB - s.mem.availableB) / s.mem.totalB) * 100
    : 0;

function rate(bytes: number, seconds: number | null): string {
  return seconds ? `${formatBytes(bytes / seconds)}/s` : "-";
}

const hostSwitcherStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.4rem",
  alignItems: "center",
});

const hostPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.22rem 0.65rem",
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  textDecoration: "none",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.surface,
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

function HostSwitcher(
  handle: Handle<{
    peers: readonly HostSpec[];
    activeHost?: string;
    windowId: string;
  }>,
) {
  return () => {
    const { peers, activeHost, windowId } = handle.props;
    return (
      <div mix={hostSwitcherStyles}>
        <a
          href={`/hosts?window=${encodeURIComponent(windowId)}`}
          data-active={!activeHost ? "true" : "false"}
          mix={hostPillStyles}
        >
          All Hosts ({peers.length})
        </a>
        {peers.map((p) => (
          <a
            key={p.name}
            href={`/hosts/${encodeURIComponent(p.name)}?window=${encodeURIComponent(windowId)}`}
            data-active={activeHost === p.name ? "true" : "false"}
            mix={hostPillStyles}
          >
            {p.name}
          </a>
        ))}
      </div>
    );
  };
}

function sampleDisks(s: HostSample): Array<{
  mount: string;
  totalB: number;
  usedB: number;
}> {
  if (s.disks && s.disks.length > 0) return s.disks;
  if (s.disk)
    return [{ mount: "/", totalB: s.disk.totalB, usedB: s.disk.usedB }];
  return [];
}

export interface HostsOverviewProps {
  hosts: ReadonlyArray<{ spec: HostSpec; snapshot: HostSnapshot }>;
  windowId: string;
}

export function HostsOverviewView(handle: Handle<HostsOverviewProps>) {
  return () => {
    const { hosts, windowId } = handle.props;
    const peers = hosts.map((h) => h.spec);
    return (
      <Stack mix={css({ gap: "0.95rem" })}>
        <HostSwitcher peers={peers} windowId={windowId} />
        <div mix={gridStyles}>
          {hosts.map(({ spec, snapshot }) => {
            const s = snapshot.latest;
            const memPct = s ? memUsedPct(s) : null;
            const disks = s ? sampleDisks(s) : [];
            return (
              <Panel key={spec.name}>
                <Stack mix={css({ gap: "0.5rem" })}>
                  <Inline
                    mix={css({
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                    })}
                  >
                    <a
                      href={`/hosts/${encodeURIComponent(spec.name)}?window=${encodeURIComponent(windowId)}`}
                      mix={css({
                        fontFamily: tokens.font.mono,
                        fontSize: "0.95rem",
                        fontWeight: 700,
                        color: tokens.ink,
                        textDecoration: "none",
                        "&:hover": { textDecoration: "underline" },
                      })}
                    >
                      {spec.name}
                    </a>
                    <Badge>
                      {s ? `up ${uptime(s.uptimeS)}` : spec.provider}
                    </Badge>
                  </Inline>
                  <span mix={subStyles}>
                    {`${spec.provider} · ${spec.location}${spec.tailnetAddr ? ` · ${spec.tailnetAddr}` : ""}`}
                  </span>
                  <Text mix={css({ fontSize: "0.8rem", color: tokens.muted })}>
                    {spec.role}
                  </Text>
                  {s ? (
                    <Stack mix={css({ gap: "0.35rem" })}>
                      <Inline mix={css({ justifyContent: "space-between" })}>
                        <span mix={subStyles}>CPU</span>
                        <span mix={subStyles}>
                          {s.cpuPct === null ? "-" : `${s.cpuPct.toFixed(0)}%`}
                        </span>
                      </Inline>
                      <Meter pct={s.cpuPct ?? 0} />
                      <Inline mix={css({ justifyContent: "space-between" })}>
                        <span mix={subStyles}>Memory</span>
                        <span mix={subStyles}>
                          {memPct !== null ? `${memPct.toFixed(0)}%` : "-"}
                        </span>
                      </Inline>
                      <Meter pct={memPct ?? 0} />
                      {disks.map((d) => {
                        const pct =
                          d.totalB > 0 ? (d.usedB / d.totalB) * 100 : 0;
                        return (
                          <Stack key={d.mount} mix={css({ gap: "0.2rem" })}>
                            <Inline
                              mix={css({ justifyContent: "space-between" })}
                            >
                              <span mix={subStyles}>
                                {d.mount === "/"
                                  ? "Disk (/)"
                                  : `Disk (${d.mount})`}
                              </span>
                              <span mix={subStyles}>
                                {`${pct.toFixed(0)}% · ${formatBytes(d.totalB - d.usedB)} free`}
                              </span>
                            </Inline>
                            <Meter pct={pct} />
                          </Stack>
                        );
                      })}
                      <span mix={subStyles}>
                        {`${s.units.filter((u) => u.active).length}/${s.units.length} units active · ${s.cpus} CPUs`}
                      </span>
                    </Stack>
                  ) : (
                    <span mix={subStyles}>
                      {spec.proxiedHosts.length > 0
                        ? `${spec.proxiedHosts.length} proxied domains · hostd not reporting`
                        : "hostd not reporting on this host"}
                    </span>
                  )}
                </Stack>
              </Panel>
            );
          })}
        </div>
      </Stack>
    );
  };
}

export interface HostViewProps {
  spec: HostSpec;
  snapshot: HostSnapshot;
  peers: readonly HostSpec[];
  windowId?: string;
}

export function HostView(handle: Handle<HostViewProps>) {
  return () => {
    const { spec, snapshot, peers, windowId = "24h" } = handle.props;
    const s = snapshot.latest;
    const header = (
      <Stack mix={css({ gap: "0.6rem" })}>
        <HostSwitcher
          peers={peers}
          activeHost={spec.name}
          windowId={windowId}
        />
        <Inline
          mix={css({ alignItems: "baseline", gap: "0.6rem", flexWrap: "wrap" })}
        >
          <strong mix={css({ fontSize: "1.1rem" })}>{spec.name}</strong>
          <Badge>{`${spec.provider} · ${spec.location}`}</Badge>
          {spec.tailnetAddr ? <Badge>{spec.tailnetAddr}</Badge> : null}
          <span mix={subStyles}>{spec.role}</span>
        </Inline>
      </Stack>
    );
    if (!s) {
      return (
        <Stack mix={css({ gap: "0.9rem" })}>
          {header}
          <Panel>
            <Stack mix={css({ gap: "0.45rem" })}>
              <Text tone="muted">
                No hostd readings yet for {spec.name}. hostd posts every 30
                seconds once enabled on this host.
              </Text>
              {spec.proxiedHosts.length > 0 ? (
                <>
                  <strong mix={css({ fontSize: "0.84rem" })}>
                    Proxied Domains ({spec.proxiedHosts.length})
                  </strong>
                  <Inline mix={css({ gap: "0.35rem", flexWrap: "wrap" })}>
                    {spec.proxiedHosts.map((h) => (
                      <Badge key={h}>{h}</Badge>
                    ))}
                  </Inline>
                </>
              ) : null}
            </Stack>
          </Panel>
        </Stack>
      );
    }
    const memPct = memUsedPct(s);
    const disks = sampleDisks(s);
    const series = snapshot.series;
    const proxied = Object.entries(s.caddyRequests);

    return (
      <Stack mix={css({ gap: "0.9rem" })}>
        {header}
        <span mix={subStyles}>
          {`last reading ${formatIsoShort(s.ts)} · up ${uptime(s.uptimeS)} · ${s.cpus} CPUs`}
        </span>

        <div mix={gridStyles}>
          <Panel>
            <Stack mix={css({ gap: "0.35rem" })}>
              <strong>Memory</strong>
              <span mix={statStyles}>{`${memPct.toFixed(0)}%`}</span>
              <Meter pct={memPct} />
              <span mix={subStyles}>
                {`${formatBytes(s.mem.totalB - s.mem.availableB)} used of ${formatBytes(s.mem.totalB)} · swap ${formatBytes(s.mem.swapUsedB)} / ${formatBytes(s.mem.swapTotalB)}`}
              </span>
              <Sparkline values={series.map(memUsedPct)} max={100} />
            </Stack>
          </Panel>
          <Panel>
            <Stack mix={css({ gap: "0.35rem" })}>
              <strong>CPU</strong>
              <span mix={statStyles}>
                {s.cpuPct === null ? "-" : `${s.cpuPct.toFixed(0)}%`}
              </span>
              <Meter pct={s.cpuPct ?? 0} />
              <span mix={subStyles}>
                {`load ${s.load.map((l) => l.toFixed(2)).join(" · ")}`}
              </span>
              <Sparkline values={series.map((x) => x.cpuPct)} max={100} />
            </Stack>
          </Panel>
          <Panel>
            <Stack mix={css({ gap: "0.55rem" })}>
              <strong>{disks.length > 1 ? "Disks" : "Disk"}</strong>
              {disks.length === 0 ? (
                <span mix={subStyles}>-</span>
              ) : (
                disks.map((d) => {
                  const pct = d.totalB > 0 ? (d.usedB / d.totalB) * 100 : 0;
                  return (
                    <Stack key={d.mount} mix={css({ gap: "0.25rem" })}>
                      <Inline
                        mix={css({
                          justifyContent: "space-between",
                          alignItems: "baseline",
                        })}
                      >
                        <span mix={subStyles}>
                          {d.mount === "/" ? "/ (primary)" : d.mount}
                        </span>
                        <span
                          mix={
                            d.mount === "/"
                              ? statStyles
                              : css({
                                  fontFamily: tokens.font.mono,
                                  fontSize: "1.05rem",
                                  fontWeight: 700,
                                })
                          }
                        >{`${pct.toFixed(0)}%`}</span>
                      </Inline>
                      <Meter pct={pct} />
                      <span mix={subStyles}>
                        {`${formatBytes(d.usedB)} used of ${formatBytes(d.totalB)} · ${formatBytes(d.totalB - d.usedB)} free`}
                      </span>
                    </Stack>
                  );
                })
              )}
              {s.dataDirs.map((d) => (
                <span key={d.path} mix={subStyles}>
                  {`${d.path} ${formatBytes(d.bytes)}`}
                </span>
              ))}
            </Stack>
          </Panel>
        </div>

        <Panel>
          <Stack mix={css({ gap: "0.5rem" })}>
            <strong>Services</strong>
            <table mix={tableStyles}>
              <thead>
                <tr>
                  <th>Unit</th>
                  <th>State</th>
                  <th>Restarts</th>
                  <th>Since</th>
                </tr>
              </thead>
              <tbody>
                {s.units.map((u) => (
                  <tr key={u.name}>
                    <td>{u.name}</td>
                    <td>
                      <Badge>{u.state}</Badge>
                    </td>
                    <td>{u.restarts ?? "-"}</td>
                    <td>
                      {u.startedAt === null
                        ? "-"
                        : `${formatIsoShort(u.startedAt)} (${uptime((s.ts - u.startedAt) / 1000)})`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Stack>
        </Panel>

        {s.peers.map((p) => {
          const peerSpec = peers.find((h) => h.name === p.name);
          const toPeer = proxied
            .filter(([h]) => peerSpec?.proxiedHosts.includes(h))
            .toSorted((a, b) => b[1] - a[1]);
          const total = toPeer.reduce((a, [, n]) => a + n, 0);
          return (
            <Panel key={p.name}>
              <Stack mix={css({ gap: "0.5rem" })}>
                <Inline
                  mix={css({
                    alignItems: "baseline",
                    gap: "0.6rem",
                    flexWrap: "wrap",
                  })}
                >
                  <strong>{`${spec.name} → ${p.name}`}</strong>
                  <Badge>{`Tailscale ${p.online ? (p.via ?? "online") : "offline"}`}</Badge>
                  <span mix={subStyles}>{peerSpec?.role ?? ""}</span>
                </Inline>
                <div mix={gridStyles}>
                  <Stack mix={css({ gap: "0.2rem" })}>
                    <span mix={subStyles}>tailnet ping</span>
                    <span mix={statStyles}>
                      {p.rttMs === null ? "down" : `${p.rttMs} ms`}
                    </span>
                    <Sparkline
                      values={series.map(
                        (x) =>
                          x.peers.find((q) => q.name === p.name)?.rttMs ?? null,
                      )}
                    />
                  </Stack>
                  <Stack mix={css({ gap: "0.2rem" })}>
                    <span mix={subStyles}>HTTP to its proxy</span>
                    <span mix={statStyles}>
                      {p.httpStatus === null ? "down" : `${p.httpMs} ms`}
                    </span>
                    <span mix={subStyles}>
                      {p.httpStatus === null ? "" : `status ${p.httpStatus}`}
                    </span>
                  </Stack>
                  <Stack mix={css({ gap: "0.2rem" })}>
                    <span mix={subStyles}>proxied requests, last interval</span>
                    <span mix={statStyles}>{total}</span>
                    <Sparkline
                      values={series.map((x) =>
                        Object.entries(x.caddyRequests)
                          .filter(([h]) => peerSpec?.proxiedHosts.includes(h))
                          .reduce((a, [, n]) => a + n, 0),
                      )}
                    />
                  </Stack>
                  <Stack mix={css({ gap: "0.2rem" })}>
                    <span mix={subStyles}>traffic with peer</span>
                    <span mix={statStyles}>
                      {`${rate(p.txB, s.intervalS)} out`}
                    </span>
                    <span mix={subStyles}>
                      {`${rate(p.rxB, s.intervalS)} in`}
                    </span>
                  </Stack>
                </div>
                {toPeer.length > 0 && (
                  <span mix={subStyles}>
                    {toPeer.map(([h, n]) => `${h} ${n}`).join(" · ")}
                  </span>
                )}
              </Stack>
            </Panel>
          );
        })}

        <Panel>
          <Stack mix={css({ gap: "0.5rem" })}>
            <strong>Network</strong>
            <table mix={tableStyles}>
              <thead>
                <tr>
                  <th>Interface</th>
                  <th>In</th>
                  <th>Out</th>
                </tr>
              </thead>
              <tbody>
                {s.net.map((n) => (
                  <tr key={n.iface}>
                    <td>{n.iface}</td>
                    <td>{rate(n.rxB, s.intervalS)}</td>
                    <td>{rate(n.txB, s.intervalS)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Stack>
        </Panel>
      </Stack>
    );
  };
}
