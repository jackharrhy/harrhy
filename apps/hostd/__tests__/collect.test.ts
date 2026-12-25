import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSample, parseMetrics, type Readings } from "../src/collect.ts";

const config = {
  name: "bowring",
  units: ["caddy.service", "harrhy-hub.service"],
  peers: [{ name: "newport", addr: "100.64.0.2", binding: "PEER_NEWPORT" }],
  dataRoot: "/var/lib/harrhy",
};

const node = (cpuIdle: number, cpuUser: number, rx: number) => `
# HELP node_load1 1m load average.
node_load1 0.5
node_load5 0.25
node_load15 0.125
node_boot_time_seconds 1000
node_time_seconds 4600
node_memory_MemTotal_bytes 4e+09
node_memory_MemAvailable_bytes 3e+09
node_memory_SwapTotal_bytes 2e+09
node_memory_SwapFree_bytes 1.5e+09
node_cpu_seconds_total{cpu="0",mode="idle"} ${cpuIdle}
node_cpu_seconds_total{cpu="0",mode="user"} ${cpuUser}
node_cpu_seconds_total{cpu="1",mode="idle"} ${cpuIdle}
node_filesystem_size_bytes{device="/dev/sda1",fstype="ext4",mountpoint="/"} 40e+09
node_filesystem_avail_bytes{device="/dev/sda1",fstype="ext4",mountpoint="/"} 30e+09
node_network_receive_bytes_total{device="ens3"} ${rx}
node_network_transmit_bytes_total{device="ens3"} 10
node_network_receive_bytes_total{device="lo"} 999
node_systemd_unit_state{name="caddy.service",state="active",type="notify"} 1
node_systemd_unit_state{name="caddy.service",state="failed",type="notify"} 0
node_systemd_unit_state{name="harrhy-hub.service",state="failed",type="simple"} 1
node_systemd_unit_start_time_seconds{name="caddy.service"} 2000
node_systemd_service_restart_total{name="harrhy-hub.service"} 3
`;

const caddy = (n: number) => `
caddy_http_requests_total{code="200",handler="reverse_proxy",host="artbin.harrhy.xyz",method="GET",server="srv0"} ${n}
caddy_http_requests_total{code="200",handler="subroute",host="artbin.harrhy.xyz",method="GET",server="srv0"} ${n}
`;

const readings = (
  now: number,
  i: number,
  u: number,
  rx: number,
  c: number,
): Readings => ({
  now,
  nodeExporter: node(i, u, rx),
  caddy: caddy(c),
  tailscalePeers: [
    {
      HostName: "newport",
      Online: true,
      CurAddr: "1.2.3.4:41641",
      RxBytes: 1000 + rx,
      TxBytes: 500,
    },
  ],
  pings: {
    newport: {
      LatencySeconds: 0.0356,
      Endpoint: "1.2.3.4:41641",
      DERPRegionCode: "",
    },
  },
  probes: { newport: { status: 301, ms: 72.4 } },
  dataDirs: [{ path: "/var/lib/harrhy/hub", bytes: 42 }],
});

test("parses Prometheus samples with labels", () => {
  const [m] = parseMetrics('a_b{x="1",y="two words"} 3.5e+00');
  assert.deepEqual(m, {
    name: "a_b",
    labels: { x: "1", y: "two words" },
    value: 3.5,
  });
});

test("a first sample has levels but no rates", () => {
  const { sample } = buildSample(
    config,
    readings(10_000, 100, 50, 100, 5),
    null,
  );
  assert.equal(sample.cpus, 2);
  assert.equal(sample.uptimeS, 3600);
  assert.deepEqual(sample.load, [0.5, 0.25, 0.125]);
  assert.equal(sample.mem.swapUsedB, 0.5e9);
  assert.deepEqual(sample.disk, { totalB: 40e9, usedB: 10e9 });
  assert.equal(sample.cpuPct, null);
  assert.deepEqual(sample.net, []);
  assert.deepEqual(sample.caddyRequests, {});
  assert.deepEqual(sample.units, [
    {
      name: "caddy",
      active: true,
      state: "active",
      startedAt: 2_000_000,
      restarts: null,
    },
    {
      name: "harrhy-hub",
      active: false,
      state: "failed",
      startedAt: null,
      restarts: 3,
    },
  ]);
  assert.equal(sample.peers[0]!.rttMs, 35.6);
  assert.equal(sample.peers[0]!.via, "direct");
});

test("the next sample diffs counters against the previous one", () => {
  const first = buildSample(config, readings(10_000, 100, 50, 100, 5), null);
  const { sample } = buildSample(
    config,
    readings(40_000, 110, 60, 400, 12),
    first.counters,
  );
  assert.equal(sample.intervalS, 30);
  // 30 cpu-seconds passed (10+10 idle, 10 user): a third busy.
  assert.equal(sample.cpuPct, 33.3);
  assert.deepEqual(sample.net, [{ iface: "ens3", rxB: 300, txB: 0 }]);
  // Only reverse_proxy counts, so the subroute line isn't double-counted.
  assert.deepEqual(sample.caddyRequests, { "artbin.harrhy.xyz": 7 });
  assert.equal(sample.peers[0]!.rxB, 300);
});

test("a counter reset reads as zero, not negative", () => {
  const first = buildSample(config, readings(10_000, 100, 50, 900, 50), null);
  const { sample } = buildSample(
    config,
    readings(40_000, 110, 60, 100, 2),
    first.counters,
  );
  assert.equal(sample.net[0]!.rxB, 0);
  assert.deepEqual(sample.caddyRequests, {});
});
