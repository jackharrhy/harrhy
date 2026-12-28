import { and, desc, or, sql } from "drizzle-orm";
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
import type { FeedFetch } from "../../shared/feed-fetch.ts";
import {
  fetchNlFoodInspections,
  type NlFoodInspectionsSnapshot,
} from "./client.ts";
import { foodInspections, foodSchema } from "../food-schema.gen.ts";

function escapeSqlLike(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

export interface FoodStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

export async function createFoodStore(
  storage: OrbStorageInput,
  options: FoodStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const foodOrb = defineOrb({
    id: "harrhy.food",
    schema: foodSchema,
    views: {},
    queries: {
      stats: orbQuery(z.object({}), () => stats(), {
        description: "Read NL food premises inspection count",
      }),
    },
    methods: {},
  });

  const runtime = new OrbRuntime(storage, foodOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  let pollBootstrapAttemptedAt = 0;

  async function poll(): Promise<{ inspections: number }> {
    const now = clock();
    let count = 0;
    const MAX_PAGES_PER_POLL = 15;
    for (let page = 1; page <= MAX_PAGES_PER_POLL; page++) {
      const snap = await fetchNlFoodInspections(options.fetchFn, { page });
      for (const item of snap.items) {
        db.insert(foodInspections)
          .values({
            report_id: item.id,
            name: item.name,
            location: item.location,
            region: item.region,
            report_url: item.report_url,
            lat: item.lat,
            lon: item.lon,
            first_seen_at: now,
          })
          .onConflictDoNothing()
          .run();
        count += 1;
      }
      if (page >= snap.total_pages) break;
    }
    return { inspections: count };
  }

  async function list(
    opts: { page?: number; region?: string; q?: string } = {},
  ): Promise<NlFoodInspectionsSnapshot> {
    const page = Math.max(1, Math.round(opts.page ?? 1));
    const now = clock();
    if (!hasData() && now - pollBootstrapAttemptedAt > 60_000) {
      pollBootstrapAttemptedAt = now;
      await poll().catch(() => {});
    }
    const q = opts.q?.trim().slice(0, 120) || undefined;
    const region = opts.region?.trim().slice(0, 120) || undefined;
    const conds = [];
    if (region) {
      const regionPattern = `%${escapeSqlLike(region)}%`;
      conds.push(
        sql`${foodInspections.region} LIKE ${regionPattern} ESCAPE '\\'`,
      );
    }
    if (q) {
      const pattern = `%${escapeSqlLike(q)}%`;
      conds.push(
        or(
          sql`${foodInspections.name} LIKE ${pattern} ESCAPE '\\'`,
          sql`${foodInspections.location} LIKE ${pattern} ESCAPE '\\'`,
        ),
      );
    }
    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const totalRow = db
      .select({ count: sql<number>`count(*)` })
      .from(foodInspections)
      .where(whereClause)
      .get();
    const total = totalRow?.count ?? 0;
    const perPage = 50;
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const slice = db
      .select()
      .from(foodInspections)
      .where(whereClause)
      .orderBy(desc(foodInspections.first_seen_at))
      .limit(perPage)
      .offset((page - 1) * perPage)
      .all();
    return {
      credit:
        "Government of Newfoundland and Labrador — Digital Government and Service NL",
      fetched_at: new Date(clock()).toISOString(),
      page,
      total_pages: totalPages,
      items: slice.map((r) => ({
        id: r.report_id,
        name: r.name,
        location: r.location,
        region: r.region,
        report_url: r.report_url,
        lat: r.lat,
        lon: r.lon,
      })),
    };
  }

  function stats(): { inspections: number } {
    const row = db
      .select({ count: sql<number>`count(*)` })
      .from(foodInspections)
      .get();
    return { inspections: row?.count ?? 0 };
  }

  function hasData(): boolean {
    return (
      db
        .select({ id: foodInspections.report_id })
        .from(foodInspections)
        .limit(1)
        .get() !== undefined
    );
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

export type FoodStore = Awaited<ReturnType<typeof createFoodStore>>;
