import { Badge, Inline, Panel, Stack, Text } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { HostSample, HostSnapshot } from "../host.ts";
import type { HostSpec } from "../hosts.gen.ts";
import { formatBytes, formatIsoShort } from "./shell.tsx";
import { tableStyles } from "./stream.tsx";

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
function Sparkline(handle: Handle<{ values: (number | null)[]; max?: number }>) {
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

export interface HostViewProps {
  spec: HostSpec;
  snapshot: HostSnapshot;
  peers: readonly HostSpec[];
}

export function HostView(handle: Handle<HostViewProps>) {
  return () => {
    const { spec, snapshot, peers } = handle.props;
    const s = snapshot.latest;
    const header = (
      <Inline
        mix={css({ alignItems: "baseline", gap: "0.6rem", flexWrap: "wrap" })}
      >
        <strong mix={css({ fontSize: "1.1rem" })}>{spec.name}</strong>
        <Badge>{`${spec.provider} · ${spec.location}`}</Badge>
        <span mix={subStyles}>{spec.role}</span>
      </Inline>
    );
    if (!s) {
      return (
        <Stack mix={css({ gap: "0.9rem" })}>
          {header}
          <Text tone="muted">
            No readings yet. hostd posts every 30 seconds once it's running on
            this host.
          </Text>
        </Stack>
      );
    }
    const memPct = memUsedPct(s);
    const root = s.disk;
    const diskPct = root ? (root.usedB / root.totalB) * 100 : 0;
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
            <Stack mix={css({ gap: "0.35rem" })}>
              <strong>Disk</strong>
              <span mix={statStyles}>{`${diskPct.toFixed(0)}%`}</span>
              <Meter pct={diskPct} />
              <span mix={subStyles}>
                {root
                  ? `${formatBytes(root.usedB)} used of ${formatBytes(root.totalB)} · ${formatBytes(root.totalB - root.usedB)} free`
                  : "-"}
              </span>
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
                    <span mix={subStyles}>
                      proxied requests, last interval
                    </span>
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
