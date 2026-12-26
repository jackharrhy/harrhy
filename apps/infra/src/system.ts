import { proxiedTo, type HostSample } from "./host.ts";
import { ORB_CATALOG } from "@harrhy/orbit/catalog";
import {
  CANONICAL_TOPOLOGY_EDGES,
  CANONICAL_TOPOLOGY_NODES,
} from "./topology-spec.gen.ts";

/**
 * The system view: every node the Lean model declares, with live activity
 * attributed from wide events. Shapes match the topology snapshot so the
 * canvas client draws either.
 */

export interface SystemEventRow {
  service: string | null;
  peer_service: string | null;
  operation: string | null;
  outcome: string | null;
  duration_ms: number | null;
  ts: number;
}

export interface SystemNode {
  id: string;
  label: string;
  tier: "edge" | "app" | "orb" | "storage" | "external";
  requests: number;
  errors: number;
  degraded: number;
  avgMs: number;
  p95Ms: number;
  lastSeenMs: number | null;
}

interface SystemEdge {
  from: string;
  to: string;
  protocol: string;
  label: string;
  requests: number;
  errors: number;
  avgMs: number;
  p95Ms: number;
}

export interface SystemSnapshot {
  sinceMs: number;
  nodes: SystemNode[];
  edges: SystemEdge[];
}

const NODE_IDS = new Set(CANONICAL_TOPOLOGY_NODES.map((n) => n.id));

/** `orb.<telemetryId>.` → Orb node; telemetry ids are prefix-free (proved in Lean). */
const ORB_PREFIXES = ORB_CATALOG.map(
  (o) => [`orb.${o.telemetryId}.`, o.nodeId] as const,
);

/** The Orb an operation belongs to. */
function orbOf(operation: string | null): string | null {
  if (!operation) return null;
  return ORB_PREFIXES.find(([p]) => operation.startsWith(p))?.[1] ?? null;
}

interface Acc {
  requests: number;
  errors: number;
  degraded: number;
  durations: number[];
  lastSeenMs: number | null;
}

const emptyAcc = (): Acc => ({
  requests: 0,
  errors: 0,
  degraded: 0,
  durations: [],
  lastSeenMs: null,
});

function add(acc: Acc, r: SystemEventRow) {
  acc.requests += 1;
  if (r.outcome === "error") acc.errors += 1;
  else if (r.outcome === "degraded") acc.degraded += 1;
  if (r.duration_ms !== null && Number.isFinite(r.duration_ms)) {
    acc.durations.push(r.duration_ms);
  }
  acc.lastSeenMs = Math.max(acc.lastSeenMs ?? 0, r.ts);
}

function stats(acc: Acc) {
  const sorted = acc.durations.toSorted((a, b) => a - b);
  const avg =
    sorted.length > 0
      ? Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10) /
        10
      : 0;
  const p95 =
    sorted.length > 0
      ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!
      : 0;
  return { avgMs: avg, p95Ms: Math.round(p95 * 10) / 10 };
}

export function buildSystemSnapshot(
  rows: readonly SystemEventRow[],
  sinceMs: number,
  hostSamples: readonly HostSample[] = [],
): SystemSnapshot {
  const nodes = new Map<string, Acc>();
  const edges = new Map<string, Acc>();
  const touch = (map: Map<string, Acc>, key: string, r: SystemEventRow) => {
    const acc = map.get(key) ?? emptyAcc();
    add(acc, r);
    map.set(key, acc);
  };

  for (const r of rows) {
    const app = r.service && NODE_IDS.has(r.service) ? r.service : "hub";
    // Producers log model node ids (typed from the same Lean index), so
    // attribution is exact matching, never guessing.
    const orb = orbOf(r.operation);
    const peer =
      r.peer_service && NODE_IDS.has(r.peer_service) ? r.peer_service : null;
    if (peer) {
      touch(nodes, peer, r);
      touch(edges, `${orb ?? app}=>${peer}`, r);
    } else if (orb) {
      touch(nodes, orb, r);
    } else if (!r.peer_service) {
      touch(nodes, app, r);
      touch(nodes, "edge", r);
      touch(edges, `edge=>${app}`, r);
    }
  }

  // Traffic the edge proxies to other hosts never reaches the OTLP stream;
  // Caddy's per-host counts (via hostd) stand in for it.
  for (const sample of hostSamples) {
    for (const [hostname, count] of Object.entries(sample.caddyRequests)) {
      const target = proxiedTo(hostname);
      if (!target || !NODE_IDS.has(target.nodeId)) continue;
      for (const map of [nodes, edges] as const) {
        const key = map === nodes ? target.nodeId : `edge=>${target.nodeId}`;
        const acc = map.get(key) ?? emptyAcc();
        acc.requests += count;
        acc.lastSeenMs = Math.max(acc.lastSeenMs ?? 0, sample.ts);
        map.set(key, acc);
      }
    }
  }

  return {
    sinceMs,
    nodes: CANONICAL_TOPOLOGY_NODES.map((n) => {
      const acc = nodes.get(n.id) ?? emptyAcc();
      return {
        id: n.id,
        label: n.label,
        tier: n.tier,
        requests: acc.requests,
        errors: acc.errors,
        degraded: acc.degraded,
        lastSeenMs: acc.lastSeenMs,
        ...stats(acc),
      };
    }),
    edges: CANONICAL_TOPOLOGY_EDGES.map((e) => {
      const acc = edges.get(`${e.from}=>${e.to}`) ?? emptyAcc();
      return {
        from: e.from,
        to: e.to,
        protocol: e.protocol,
        label: e.label,
        requests: acc.requests,
        errors: acc.errors,
        ...stats(acc),
      };
    }),
  };
}
