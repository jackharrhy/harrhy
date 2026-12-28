import {
  createOperatorAuthorize,
  defineOrb,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { fnv1aHex, type FeedFetch } from "../../shared/feed-fetch.ts";
import type { FerryFeature, FerryLevel } from "../../shared/map-legends.ts";
import { ferriesSchema, ferryStatuses } from "../ferries-schema.gen.ts";
import { FERRIES_CREDIT, fetch511Ferries } from "./client.ts";

export interface FerriesStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly apiKey?: string | null;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

export interface FerriesReport {
  readonly credit: string;
  readonly fetched_at: number;
  readonly type: "FeatureCollection";
  readonly features: FerryFeature[];
}

function ferryHash(f: FerryFeature): string {
  const p = f.properties;
  return fnv1aHex(`${p.status}\0${p.level}\0${p.details ?? ""}`);
}

export async function createFerriesStore(
  storage: OrbStorageInput,
  options: FerriesStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const apiKey = options.apiKey?.trim() || null;

  const ferriesOrb = defineOrb({
    id: "harrhy.ferries",
    schema: ferriesSchema,
    views: {},
    queries: {
      stats: orbQuery(z.object({}), () => stats(), {
        description: "Read 511 NL ferry terminal status span counts",
      }),
    },
    methods: {},
  });

  const runtime = new OrbRuntime(storage, ferriesOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function poll(): Promise<{ active: number; changed: number }> {
    if (!apiKey) return { active: 0, changed: 0 };
    const fresh = await fetch511Ferries(apiKey, options.fetchFn);
    const now = clock();
    const openRows = db
      .select()
      .from(ferryStatuses)
      .where(isNull(ferryStatuses.gone_at))
      .all();
    const openById = new Map(openRows.map((r) => [r.terminal_id, r]));
    const seenNow = new Set<string>();
    let changed = 0;

    for (const f of fresh) {
      const p = f.properties;
      seenNow.add(p.id);
      const hash = ferryHash(f);
      const existing = openById.get(p.id);
      if (existing && existing.content_hash === hash) {
        db.update(ferryStatuses)
          .set({ last_seen_at: now, updated_at: p.updated_at })
          .where(
            and(
              eq(ferryStatuses.terminal_id, existing.terminal_id),
              eq(ferryStatuses.first_seen_at, existing.first_seen_at),
            ),
          )
          .run();
      } else {
        if (existing) {
          db.update(ferryStatuses)
            .set({ gone_at: now })
            .where(
              and(
                eq(ferryStatuses.terminal_id, existing.terminal_id),
                eq(ferryStatuses.first_seen_at, existing.first_seen_at),
              ),
            )
            .run();
        }
        db.insert(ferryStatuses)
          .values({
            terminal_id: p.id,
            first_seen_at: now,
            last_seen_at: now,
            gone_at: null,
            content_hash: hash,
            port: p.port,
            service: p.service,
            status: p.status,
            level: p.level,
            details: p.details,
            updated_at: p.updated_at,
            schedule_url: p.schedule_url,
            lng: f.geometry.coordinates[0] ?? 0,
            lat: f.geometry.coordinates[1] ?? 0,
          })
          .onConflictDoNothing()
          .run();
        changed++;
      }
    }

    for (const row of openRows) {
      if (!seenNow.has(row.terminal_id)) {
        db.update(ferryStatuses)
          .set({ gone_at: now })
          .where(
            and(
              eq(ferryStatuses.terminal_id, row.terminal_id),
              eq(ferryStatuses.first_seen_at, row.first_seen_at),
            ),
          )
          .run();
      }
    }

    return { active: fresh.length, changed };
  }

  let bootstrapAt = 0;

  async function list(opts?: {
    includeHistory?: boolean;
    sinceMs?: number;
    untilMs?: number;
  }): Promise<FerriesReport | null> {
    if (!apiKey && !hasData()) return null;
    const includeHistory = Boolean(opts?.includeHistory);
    const now = clock();
    if (!hasData() && apiKey && now - bootstrapAt > 60_000) {
      bootstrapAt = now;
      await poll().catch(() => {});
    }
    const conds = [];
    if (!includeHistory) conds.push(isNull(ferryStatuses.gone_at));
    if (opts?.sinceMs !== undefined)
      conds.push(gte(ferryStatuses.last_seen_at, opts.sinceMs));
    if (opts?.untilMs !== undefined)
      conds.push(lte(ferryStatuses.first_seen_at, opts.untilMs));
    const rows = db
      .select()
      .from(ferryStatuses)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(ferryStatuses.last_seen_at))
      .limit(2000)
      .all();
    return {
      credit: FERRIES_CREDIT,
      fetched_at: rows[0]?.last_seen_at ?? clock(),
      type: "FeatureCollection",
      features: rows.map((r) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [r.lng, r.lat] },
        properties: {
          id: r.terminal_id,
          port: r.port,
          service: r.service,
          status: r.status,
          level: r.level as FerryLevel,
          details: r.details,
          updated_at: r.updated_at,
          schedule_url: r.schedule_url,
          active: r.gone_at === null,
          first_seen_at: r.first_seen_at,
          last_seen_at: r.last_seen_at,
          gone_at: r.gone_at,
        },
      })),
    };
  }

  function hasData(): boolean {
    return (
      db
        .select({ id: ferryStatuses.terminal_id })
        .from(ferryStatuses)
        .limit(1)
        .get() !== undefined
    );
  }

  function stats(): { active: number; total: number } {
    const all = db
      .select({ gone: ferryStatuses.gone_at })
      .from(ferryStatuses)
      .all();
    return {
      active: all.filter((r) => r.gone === null).length,
      total: all.length,
    };
  }

  function describe(): OrbManifest {
    return runtime.describe();
  }

  function invoke(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return runtime.invoke(op, input, principal);
  }

  return {
    runtime,
    describe,
    invoke,
    poll,
    list,
    hasData,
  };
}

export type FerriesStore = Awaited<ReturnType<typeof createFerriesStore>>;
