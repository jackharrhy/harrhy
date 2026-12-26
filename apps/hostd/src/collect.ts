import type { HostSample } from "@harrhy/host";

/**
 * Turns one round of raw readings (node_exporter and Caddy metrics,
 * tailscaled status and pings) into a HostSample, diffing running counters
 * against the previous round. Pure, so it's tested without a host.
 */

export interface HostConfig {
  name: string;
  units: string[];
  peers: { name: string; addr: string; binding: string }[];
  dataRoot: string;
}

export interface Counters {
  ts: number;
  cpu: [total: number, idle: number];
  net: Record<string, [rx: number, tx: number]>;
  caddy: Record<string, number>;
  peers: Record<string, [rx: number, tx: number]>;
}

export interface TailscalePeer {
  HostName: string;
  TailscaleIPs?: string[];
  Online?: boolean;
  CurAddr?: string;
  RxBytes?: number;
  TxBytes?: number;
}

export interface TailscalePing {
  LatencySeconds?: number;
  Endpoint?: string;
  DERPRegionCode?: string;
  Err?: string;
}

export interface Readings {
  now: number;
  nodeExporter: string;
  caddy: string;
  tailscalePeers: TailscalePeer[];
  pings: Record<string, TailscalePing | null>;
  probes: Record<string, { status: number; ms: number } | null>;
  dataDirs: { path: string; bytes: number }[];
}

interface Metric {
  name: string;
  labels: Record<string, string>;
  value: number;
}

const LINE = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})?\s+(\S+)/;
const LABEL = /(\w+)="((?:[^"\\]|\\.)*)"/g;

/** Prometheus text exposition format, samples only. */
export function parseMetrics(text: string): Metric[] {
  const out: Metric[] = [];
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const m = LINE.exec(line);
    if (!m) continue;
    const labels: Record<string, string> = {};
    for (const l of (m[2] ?? "").matchAll(LABEL)) labels[l[1]!] = l[2]!;
    out.push({ name: m[1]!, labels, value: Number(m[3]) });
  }
  return out;
}

/** Counters only grow, so a reset (restart) reads as zero, not negative. */
const grew = (now: number, before: number | undefined) =>
  before === undefined || now < before ? 0 : now - before;

export function buildSample(
  config: HostConfig,
  r: Readings,
  prev: Counters | null,
): { sample: HostSample; counters: Counters } {
  const node = parseMetrics(r.nodeExporter);
  const one = (name: string, labels: Record<string, string> = {}) =>
    node.find(
      (m) =>
        m.name === name &&
        Object.entries(labels).every(([k, v]) => m.labels[k] === v),
    )?.value ?? 0;

  let cpuTotal = 0;
  let cpuIdle = 0;
  const cpuIds = new Set<string>();
  for (const m of node) {
    if (m.name !== "node_cpu_seconds_total") continue;
    cpuIds.add(m.labels.cpu ?? "");
    cpuTotal += m.value;
    if (m.labels.mode === "idle" || m.labels.mode === "iowait")
      cpuIdle += m.value;
  }
  const span = prev ? grew(cpuTotal, prev.cpu[0]) : 0;
  const idle = prev ? grew(cpuIdle, prev.cpu[1]) : 0;

  const net: Counters["net"] = {};
  for (const m of node) {
    const rx = m.name === "node_network_receive_bytes_total";
    if (!rx && m.name !== "node_network_transmit_bytes_total") continue;
    const dev = m.labels.device;
    if (!dev || dev === "lo") continue;
    (net[dev] ??= [0, 0])[rx ? 0 : 1] = m.value;
  }

  const caddy: Counters["caddy"] = {};
  for (const m of parseMetrics(r.caddy)) {
    if (m.name !== "caddy_http_requests_total") continue;
    if (m.labels.handler !== "reverse_proxy" || !m.labels.host) continue;
    caddy[m.labels.host] = (caddy[m.labels.host] ?? 0) + m.value;
  }
  const caddyRequests: Record<string, number> = {};
  if (prev) {
    for (const [host, n] of Object.entries(caddy)) {
      const d = grew(n, prev.caddy[host] ?? 0);
      if (d > 0) caddyRequests[host] = d;
    }
  }

  const peerBytes: Counters["peers"] = {};
  const peers = config.peers.map((p) => {
    const ts = r.tailscalePeers.find(
      (t) => t.HostName === p.name || t.TailscaleIPs?.includes(p.addr),
    );
    const ping = r.pings[p.name];
    const probe = r.probes[p.name];
    const bytes: [number, number] = [ts?.RxBytes ?? 0, ts?.TxBytes ?? 0];
    peerBytes[p.name] = bytes;
    const before = prev?.peers[p.name];
    const pinged = ping && !ping.Err && ping.LatencySeconds !== undefined;
    return {
      name: p.name,
      addr: p.addr,
      online: ts?.Online ?? false,
      via: pinged
        ? ping.DERPRegionCode
          ? ("relay" as const)
          : ("direct" as const)
        : ts?.CurAddr
          ? ("direct" as const)
          : null,
      rttMs: pinged ? Math.round(ping.LatencySeconds! * 10_000) / 10 : null,
      rxB: before ? grew(bytes[0], before[0]) : 0,
      txB: before ? grew(bytes[1], before[1]) : 0,
      httpStatus: probe?.status ?? null,
      httpMs: probe?.ms ?? null,
    };
  });

  const SKIP_FSTYPES = new Set([
    "tmpfs",
    "devtmpfs",
    "squashfs",
    "overlay",
    "proc",
    "sysfs",
    "cgroup",
    "cgroup2",
    "autofs",
    "nsfs",
    "ramfs",
    "fuse.lxcfs",
    "fuse.portal",
    "vfat",
  ]);
  const isRealMount = (mount: string, fstype: string) =>
    mount === "/" ||
    (!SKIP_FSTYPES.has(fstype) &&
      !mount.startsWith("/boot") &&
      !mount.startsWith("/run") &&
      !mount.startsWith("/sys") &&
      !mount.startsWith("/proc") &&
      !mount.startsWith("/dev") &&
      !mount.startsWith("/snap") &&
      !mount.startsWith("/var/lib/docker"));

  const availByMount = new Map<string, number>();
  for (const m of node) {
    if (m.name !== "node_filesystem_avail_bytes") continue;
    const mp = m.labels.mountpoint;
    if (mp) availByMount.set(mp, m.value);
  }
  const diskByMount = new Map<
    string,
    { mount: string; totalB: number; usedB: number }
  >();
  for (const m of node) {
    if (m.name !== "node_filesystem_size_bytes" || m.value <= 0) continue;
    const mp = m.labels.mountpoint ?? "";
    const fstype = m.labels.fstype ?? "";
    if (!mp || !isRealMount(mp, fstype) || diskByMount.has(mp)) continue;
    const avail = availByMount.get(mp) ?? 0;
    diskByMount.set(mp, {
      mount: mp,
      totalB: m.value,
      usedB: Math.max(0, m.value - avail),
    });
  }
  const disks = Array.from(diskByMount.values()).toSorted((a, b) =>
    a.mount === "/" ? -1 : b.mount === "/" ? 1 : a.mount.localeCompare(b.mount),
  );
  const rootDisk = diskByMount.get("/") ?? null;
  const intervalS = prev ? Math.round((r.now - prev.ts) / 100) / 10 : null;

  const sample: HostSample = {
    host: config.name,
    ts: r.now,
    intervalS,
    uptimeS: Math.round(
      one("node_time_seconds") - one("node_boot_time_seconds"),
    ),
    cpus: Math.max(1, cpuIds.size),
    load: [one("node_load1"), one("node_load5"), one("node_load15")],
    cpuPct: span > 0 ? Math.round(((span - idle) / span) * 1000) / 10 : null,
    mem: {
      totalB: one("node_memory_MemTotal_bytes"),
      availableB: one("node_memory_MemAvailable_bytes"),
      swapTotalB: one("node_memory_SwapTotal_bytes"),
      swapUsedB:
        one("node_memory_SwapTotal_bytes") - one("node_memory_SwapFree_bytes"),
    },
    disk: rootDisk ? { totalB: rootDisk.totalB, usedB: rootDisk.usedB } : null,
    disks,
    dataDirs: r.dataDirs,
    net: prev
      ? Object.entries(net).map(([iface, [rx, tx]]) => ({
          iface,
          rxB: grew(rx, prev.net[iface]?.[0]),
          txB: grew(tx, prev.net[iface]?.[1]),
        }))
      : [],
    units: config.units.map((name) => {
      const state =
        node.find(
          (m) =>
            m.name === "node_systemd_unit_state" &&
            m.labels.name === name &&
            m.value === 1,
        )?.labels.state ?? "unknown";
      const started = one("node_systemd_unit_start_time_seconds", { name });
      const restarts = node.find(
        (m) =>
          m.name === "node_systemd_service_restart_total" &&
          m.labels.name === name,
      );
      return {
        name: name.replace(/\.service$/, ""),
        active: state === "active",
        state,
        startedAt: started > 0 ? Math.round(started * 1000) : null,
        restarts: restarts ? restarts.value : null,
      };
    }),
    peers,
    caddyRequests,
  };

  return {
    sample,
    counters: {
      ts: r.now,
      cpu: [cpuTotal, cpuIdle],
      net,
      caddy,
      peers: peerBytes,
    },
  };
}
