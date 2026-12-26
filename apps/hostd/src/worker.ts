import type { HostSample } from "@harrhy/host";
import { DurableObject } from "cloudflare:workers";
import {
  buildSample,
  type Counters,
  type HostConfig,
  type TailscalePeer,
  type TailscalePing,
} from "./collect.ts";

/**
 * hostd: the one workerd process with host access, and only through the
 * services its generated config (hostd.gen.capnp, from Lean) binds:
 * node_exporter, Caddy's admin API, tailscaled's LocalAPI socket and a
 * read-only view of the data dir. A Durable Object alarm reads them every 30s
 * and posts a HostSample to infra.
 */

interface Env {
  NODE_EXPORTER: Fetcher;
  CADDY_ADMIN?: Fetcher;
  TAILSCALED: Fetcher;
  DATA?: Fetcher;
  HOSTD: DurableObjectNamespace<Hostd>;
  TELEMETRY_TOKEN: string;
  INFRA_URL: string;
  HOST: HostConfig;
  [peerBinding: `PEER_${string}`]: Fetcher;
}

const EVERY_MS = 30_000;
const DATA_DIRS_EVERY_MS = 10 * 60_000;
const TAILSCALE = "http://local-tailscaled.sock/localapi/v0";
const TS_HEADERS = { "Sec-Tailscale": "localapi" };

async function text(f: Fetcher, url: string): Promise<string> {
  try {
    const res = await f.fetch(url, { signal: AbortSignal.timeout(5000) });
    return res.ok ? await res.text() : "";
  } catch {
    return "";
  }
}

async function tailscalePeers(env: Env): Promise<TailscalePeer[]> {
  try {
    const res = await env.TAILSCALED.fetch(`${TAILSCALE}/status`, {
      headers: TS_HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    const body = (await res.json()) as { Peer?: Record<string, TailscalePeer> };
    return Object.values(body.Peer ?? {});
  } catch {
    return [];
  }
}

async function ping(env: Env, addr: string): Promise<TailscalePing | null> {
  try {
    const res = await env.TAILSCALED.fetch(
      `${TAILSCALE}/ping?ip=${encodeURIComponent(addr)}&type=disco`,
      {
        method: "POST",
        headers: TS_HEADERS,
        signal: AbortSignal.timeout(6000),
      },
    );
    return (await res.json()) as TailscalePing;
  } catch {
    return null;
  }
}

async function probe(
  f: Fetcher,
): Promise<{ status: number; ms: number } | null> {
  const started = performance.now();
  try {
    const res = await f.fetch("http://peer/", {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    await res.body?.cancel();
    return {
      status: res.status,
      ms: Math.round((performance.now() - started) * 10) / 10,
    };
  } catch {
    return null;
  }
}

interface Entry {
  name: string;
  type: string;
}

/** Bytes under a path of the read-only data dir, via the disk service. */
async function treeBytes(
  data: Fetcher,
  path: string,
  depth: number,
): Promise<number> {
  const res = await data.fetch(`http://data${path}`);
  if (!res.ok) return 0;
  const entries = (await res.json()) as Entry[];
  let total = 0;
  for (const e of entries) {
    const child = `${path}${encodeURIComponent(e.name)}`;
    if (e.type === "file") {
      const head = await data.fetch(`http://data${child}`, { method: "HEAD" });
      total += Number(head.headers.get("Content-Length") ?? 0);
    } else if (e.type === "directory" && depth > 0) {
      total += await treeBytes(data, `${child}/`, depth - 1);
    }
  }
  return total;
}

async function dataDirs(env: Env): Promise<{ path: string; bytes: number }[]> {
  if (!env.DATA) return [];
  const res = await env.DATA.fetch("http://data/");
  if (!res.ok) return [];
  const entries = (await res.json()) as Entry[];
  const data = env.DATA;
  return Promise.all(
    entries
      .filter((e) => e.type === "directory")
      .map(async (e) => ({
        path: `${env.HOST.dataRoot}/${e.name}`,
        bytes: await treeBytes(data, `/${encodeURIComponent(e.name)}/`, 3),
      })),
  );
}

export class Hostd extends DurableObject<Env> {
  async start(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
  }

  async alarm(): Promise<void> {
    try {
      await this.tick();
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + EVERY_MS);
    }
  }

  private async cachedDataDirs() {
    const at = (await this.ctx.storage.get<number>("data_dirs_at")) ?? 0;
    if (Date.now() - at < DATA_DIRS_EVERY_MS) {
      return (
        (await this.ctx.storage.get<{ path: string; bytes: number }[]>(
          "data_dirs",
        )) ?? []
      );
    }
    const dirs = await dataDirs(this.env).catch(() => []);
    await this.ctx.storage.put({ data_dirs: dirs, data_dirs_at: Date.now() });
    return dirs;
  }

  /** One reading without posting or advancing counters, for checking on the box. */
  async preview(): Promise<HostSample> {
    return (await this.collect()).sample;
  }

  private async tick(): Promise<void> {
    const { env } = this;
    const { sample, counters } = await this.collect();
    await this.ctx.storage.put("counters", counters);
    const res = await fetch(env.INFRA_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.TELEMETRY_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(sample),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`hostd: infra answered ${res.status}`);
  }

  private async collect() {
    const { env } = this;
    const peers = env.HOST.peers;
    const [nodeExporter, caddy, tsPeers, pings, probes, dirs] =
      await Promise.all([
        text(env.NODE_EXPORTER, "http://127.0.0.1:9100/metrics"),
        env.CADDY_ADMIN
          ? text(env.CADDY_ADMIN, "http://127.0.0.1:2019/metrics")
          : Promise.resolve(""),
        tailscalePeers(env),
        Promise.all(
          peers.map(async (p) => [p.name, await ping(env, p.addr)] as const),
        ),
        Promise.all(
          peers.map(async (p) => {
            const f = env[p.binding as `PEER_${string}`];
            return [p.name, f ? await probe(f) : null] as const;
          }),
        ),
        this.cachedDataDirs(),
      ]);
    const prev = (await this.ctx.storage.get<Counters>("counters")) ?? null;
    return buildSample(
      env.HOST,
      {
        now: Date.now(),
        nodeExporter,
        caddy,
        tailscalePeers: tsPeers,
        pings: Object.fromEntries(pings),
        probes: Object.fromEntries(probes),
        dataDirs: dirs,
      },
      prev,
    );
  }
}

export default {
  /** Any request arms the alarm loop (systemd pings this after start). */
  async fetch(request: Request, env: Env): Promise<Response> {
    const stub = env.HOSTD.getByName("hostd");
    await stub.start();
    if (new URL(request.url).pathname === "/sample") {
      return Response.json(await stub.preview());
    }
    return new Response("hostd ok\n");
  },
};
