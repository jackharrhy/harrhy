import { and, desc, eq, gte, lte } from "drizzle-orm";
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
import { fetchNlFuelPrices, type NlFuelSnapshot } from "./client.ts";
import { fuelPrices, fuelSchema } from "../fuel-schema.gen.ts";

export interface FuelStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

export async function createFuelStore(
  storage: OrbStorageInput,
  options: FuelStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const fuelOrb = defineOrb({
    id: "harrhy.fuel",
    schema: fuelSchema,
    views: {},
    queries: {
      history: orbQuery(
        z.object({
          limit: z.number().int().positive().max(500).optional(),
        }),
        (_ctx, input) => recentHistory(input.limit ?? 100),
        { description: "Read historical NL PUB regulated maximum fuel prices" },
      ),
    },
    methods: {},
  });

  const runtime = new OrbRuntime(storage, fuelOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function poll(): Promise<{ products: number }> {
    const snap = await fetchNlFuelPrices(options.fetchFn);
    const now = clock();
    const effective =
      snap.effective_date?.trim() || new Date(now).toISOString().slice(0, 10);
    for (const p of snap.products) {
      db.insert(fuelPrices)
        .values({
          effective_date: effective,
          product_id: p.id,
          label: p.label,
          zone: p.zone,
          cents_per_litre: p.cents_per_litre,
          excludes_taxes: p.excludes_taxes ? 1 : 0,
          pdf_url: p.pdf_url,
          observed_at: now,
        })
        .onConflictDoUpdate({
          target: [fuelPrices.effective_date, fuelPrices.product_id],
          set: {
            label: p.label,
            zone: p.zone,
            cents_per_litre: p.cents_per_litre,
            excludes_taxes: p.excludes_taxes ? 1 : 0,
            pdf_url: p.pdf_url,
            observed_at: now,
          },
        })
        .run();
    }
    return { products: snap.products.length };
  }

  async function snapshot(): Promise<NlFuelSnapshot> {
    let rows = db
      .select()
      .from(fuelPrices)
      .orderBy(desc(fuelPrices.observed_at))
      .all();
    if (rows.length === 0) {
      await poll().catch(() => {});
      rows = db
        .select()
        .from(fuelPrices)
        .orderBy(desc(fuelPrices.observed_at))
        .all();
    }
    const latestDate = rows[0]?.effective_date ?? null;
    const latestProducts = latestDate
      ? rows.filter((r) => r.effective_date === latestDate)
      : [];
    return {
      credit:
        "Newfoundland and Labrador Board of Commissioners of Public Utilities (PUB)",
      fetched_at: new Date(rows[0]?.observed_at ?? clock()).toISOString(),
      effective_date: latestDate,
      notice: null,
      media_release_url: null,
      products: latestProducts.map((r) => ({
        id: r.product_id,
        label: r.label,
        zone: r.zone,
        cents_per_litre: r.cents_per_litre,
        excludes_taxes: r.excludes_taxes === 1,
        pdf_url: r.pdf_url,
      })),
    };
  }

  async function history(
    opts: {
      sinceMs?: number;
      untilMs?: number;
      product?: string | null;
    } = {},
  ) {
    if (!hasData()) await poll().catch(() => {});
    const conds = [];
    if (opts.sinceMs !== undefined)
      conds.push(gte(fuelPrices.observed_at, opts.sinceMs));
    if (opts.untilMs !== undefined)
      conds.push(lte(fuelPrices.observed_at, opts.untilMs));
    if (opts.product?.trim()) {
      conds.push(eq(fuelPrices.product_id, opts.product.trim()));
    }
    const rows =
      conds.length > 0
        ? db
            .select()
            .from(fuelPrices)
            .where(and(...conds))
            .orderBy(desc(fuelPrices.observed_at))
            .limit(2000)
            .all()
        : db
            .select()
            .from(fuelPrices)
            .orderBy(desc(fuelPrices.observed_at))
            .limit(2000)
            .all();
    return rows.map((r) => ({
      effective_date: r.effective_date,
      observed_at: r.observed_at,
      id: r.product_id,
      label: r.label,
      zone: r.zone,
      cents_per_litre: r.cents_per_litre,
      excludes_taxes: r.excludes_taxes === 1,
      pdf_url: r.pdf_url,
    }));
  }

  function recentHistory(limit: number): Array<{
    effective_date: string;
    product_id: string;
    label: string;
    zone: string;
    cents_per_litre: number;
    excludes_taxes: number;
    pdf_url: string | null;
    observed_at: number;
  }> {
    return db
      .select()
      .from(fuelPrices)
      .orderBy(desc(fuelPrices.observed_at))
      .limit(limit)
      .all();
  }

  function hasData(): boolean {
    return (
      db
        .select({ id: fuelPrices.product_id })
        .from(fuelPrices)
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
    snapshot,
    history,
    hasData,
  };
}

export type FuelStore = Awaited<ReturnType<typeof createFuelStore>>;
