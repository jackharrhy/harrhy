import { z } from "zod";

/**
 * One reading of a host, as hostd (apps/hostd) posts it to infra every 30s.
 * Counters are already turned into per-interval deltas by hostd.
 */
export const hostSampleSchema = z.object({
  host: z.string(),
  ts: z.number().int().positive(),
  /** Seconds since the previous sample; null on the first after a restart. */
  intervalS: z.number().nullable(),
  uptimeS: z.number(),
  cpus: z.number().int().positive(),
  /** 1, 5 and 15 minute load averages. */
  load: z.array(z.number()).length(3),
  cpuPct: z.number().nullable(),
  mem: z.object({
    totalB: z.number(),
    availableB: z.number(),
    swapTotalB: z.number(),
    swapUsedB: z.number(),
  }),
  /** The root filesystem. */
  disk: z.object({ totalB: z.number(), usedB: z.number() }).nullable(),
  /** All real mounted filesystems, primary `/` first (e.g. `/`, `/mnt/terrabud`). */
  disks: z
    .array(
      z.object({
        mount: z.string(),
        totalB: z.number(),
        usedB: z.number(),
      }),
    )
    .optional(),
  dataDirs: z.array(z.object({ path: z.string(), bytes: z.number() })),
  /** Bytes moved this interval, per interface. */
  net: z.array(
    z.object({ iface: z.string(), rxB: z.number(), txB: z.number() }),
  ),
  units: z.array(
    z.object({
      name: z.string(),
      active: z.boolean(),
      state: z.string(),
      startedAt: z.number().nullable(),
      restarts: z.number().nullable(),
    }),
  ),
  peers: z.array(
    z.object({
      name: z.string(),
      addr: z.string(),
      online: z.boolean(),
      via: z.enum(["direct", "relay"]).nullable(),
      rttMs: z.number().nullable(),
      /** Bytes exchanged with the peer this interval. */
      rxB: z.number(),
      txB: z.number(),
      httpStatus: z.number().nullable(),
      httpMs: z.number().nullable(),
    }),
  ),
  /** Requests per public hostname that Caddy reverse-proxied this interval. */
  caddyRequests: z.record(z.string(), z.number()),
});

export type HostSample = z.infer<typeof hostSampleSchema>;

export {
  BOWRING_HOST,
  EDGE_HOST,
  EDGE_PEERS,
  HOSTS,
  NEWPORT_HOST,
  STASH_HOST,
  emitHostdCapnpFor,
  emitHostdUnitFor,
  emitNodeExporterDefaultsFor,
  emitWorkerdUnit,
  type HostSpec,
} from "./hosts.ts";
