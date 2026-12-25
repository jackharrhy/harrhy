import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { defineOrb, OrbRuntime, type OrbStorageInput } from "@harrhy/orbit";
import { PLOW_USER_AGENT } from "../../plow/cameras.ts";
import {
  isStormNotice,
  NEWS_FEEDS,
  parseFeed,
  parseSchoolStatus,
  SCHOOLS_CREDIT,
  SCHOOLS_PAGE,
  SCHOOLS_URL,
} from "../../plow/closures.ts";
import type { PlowFetch } from "../../plow/sources.ts";
import {
  plowClosuresSchema,
  plowSchoolClosures,
  plowTownNotices,
} from "../plow-closures-schema.gen.ts";

/** Storm notices this old drop off the list. */
const NOTICES_MS = 3 * 24 * 60 * 60_000;
const NOTICES_MAX = 12;
const FEED_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const HISTORY_MAX_DAYS = 400;

const PlowClosuresOrb = defineOrb({
  id: "harrhy.plow.closures",
  schema: plowClosuresSchema,
  views: {},
  methods: {},
});

export interface PlowClosuresStoreOptions {
  readonly fetchFn: PlowFetch;
  readonly now?: () => number;
}

interface SchoolView {
  name: string;
  town: string;
  status: string;
  notes: string | null;
  region: string | null;
  started_at: number;
  ended_at: number | null;
}

export interface ClosuresSnapshot {
  readonly schools: {
    readonly credit: string;
    readonly url: string;
    readonly checked_at: number | null;
    readonly list: SchoolView[];
  };
  readonly notices: {
    readonly checked_at: number | null;
    readonly list: {
      source: string;
      title: string;
      url: string;
      published_at: number;
    }[];
  };
}

const schoolView = (r: typeof plowSchoolClosures.$inferSelect): SchoolView => ({
  name: r.school_name,
  town: r.town,
  status: r.status,
  notes: r.notes,
  region: r.region,
  started_at: r.started_at,
  ended_at: r.ended_at,
});

export async function createPlowClosuresStore(
  storage: OrbStorageInput,
  options: PlowClosuresStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const runtime = new OrbRuntime(storage, PlowClosuresOrb, {
    pollIntervalMs: 0,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function getText(url: string): Promise<string> {
    const res = await options.fetchFn(url, {
      headers: { "User-Agent": PLOW_USER_AGENT },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok)
      throw new Error(`${new URL(url).host} responded ${res.status}`);
    return res.text();
  }

  /** One look at NL Schools. A status change closes the old row and opens a new one. */
  async function pollSchools(): Promise<{
    listed: number;
    opened: number;
    ended: number;
  }> {
    const html = await getText(SCHOOLS_URL);
    // The page is empty-bodied on quiet days, but the table is always there.
    if (!/schoolStatusTable/.test(html))
      throw new Error("NL Schools status page has no status table");
    const listed = parseSchoolStatus(html);
    const now = clock();
    const open = db
      .select()
      .from(plowSchoolClosures)
      .where(isNull(plowSchoolClosures.ended_at))
      .all();
    const openByKey = new Map(
      open.map((r) => [`${r.school_name}\n${r.town}`, r]),
    );
    let opened = 0;
    let ended = 0;
    const end = (r: (typeof open)[number]) => {
      db.update(plowSchoolClosures)
        .set({ ended_at: now })
        .where(
          and(
            eq(plowSchoolClosures.school_name, r.school_name),
            eq(plowSchoolClosures.town, r.town),
            eq(plowSchoolClosures.started_at, r.started_at),
          ),
        )
        .run();
      ended++;
    };
    const seen = new Set<string>();
    for (const s of listed) {
      const key = `${s.name}\n${s.town}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const had = openByKey.get(key);
      if (had && had.status === s.status) {
        db.update(plowSchoolClosures)
          .set({ last_seen_at: now, notes: s.notes, region: s.region })
          .where(
            and(
              eq(plowSchoolClosures.school_name, had.school_name),
              eq(plowSchoolClosures.town, had.town),
              eq(plowSchoolClosures.started_at, had.started_at),
            ),
          )
          .run();
        continue;
      }
      if (had) end(had);
      db.insert(plowSchoolClosures)
        .values({
          school_name: s.name,
          town: s.town,
          started_at: now,
          status: s.status,
          notes: s.notes,
          region: s.region,
          last_seen_at: now,
          ended_at: null,
        })
        .onConflictDoNothing()
        .run();
      opened++;
    }
    for (const [key, r] of openByKey) if (!seen.has(key)) end(r);
    return { listed: seen.size, opened, ended };
  }

  function countNotices(): number {
    return (
      db
        .select({ n: sql<number>`count(*)` })
        .from(plowTownNotices)
        .get()?.n ?? 0
    );
  }

  /** Reads every news feed; one failing feed doesn't stop the rest. */
  async function pollNotices(): Promise<{ added: number; failed: string[] }> {
    const now = clock();
    const results = await Promise.allSettled(
      NEWS_FEEDS.map(async (f) => ({
        feed: f,
        items: parseFeed(await getText(f.url)),
      })),
    );
    const before = countNotices();
    const failed: string[] = [];
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        failed.push(NEWS_FEEDS[i]!.source);
        return;
      }
      for (const item of r.value.items) {
        // Some feeds carry years of posts; old ones were never storm news to us.
        if (item.publishedAt < now - FEED_MAX_AGE_MS) continue;
        db.insert(plowTownNotices)
          .values({
            url: item.url,
            source: r.value.feed.source,
            title: item.title,
            published_at: item.publishedAt,
            storm: isStormNotice(item.title) ? 1 : 0,
            first_seen_at: now,
          })
          .onConflictDoNothing()
          .run();
      }
    });
    return { added: countNotices() - before, failed };
  }

  function snapshot(checked: {
    schools: number | null;
    notices: number | null;
  }): ClosuresSnapshot {
    const now = clock();
    return {
      schools: {
        credit: SCHOOLS_CREDIT,
        url: SCHOOLS_PAGE,
        checked_at: checked.schools,
        list: db
          .select()
          .from(plowSchoolClosures)
          .where(isNull(plowSchoolClosures.ended_at))
          .all()
          .map(schoolView)
          .toSorted(
            (a, b) =>
              (a.region ?? "").localeCompare(b.region ?? "") ||
              a.name.localeCompare(b.name),
          ),
      },
      notices: {
        checked_at: checked.notices,
        list: db
          .select()
          .from(plowTownNotices)
          .where(
            and(
              eq(plowTownNotices.storm, 1),
              gte(plowTownNotices.published_at, now - NOTICES_MS),
            ),
          )
          .orderBy(desc(plowTownNotices.published_at))
          .limit(NOTICES_MAX)
          .all()
          .map((n) => ({
            source: n.source,
            title: n.title,
            url: n.url,
            published_at: n.published_at,
          })),
      },
    };
  }

  /** Every school closure that started in the window, newest first. */
  function schoolHistory(days: number): SchoolView[] {
    const since =
      clock() - Math.min(Math.max(days, 1), HISTORY_MAX_DAYS) * 86_400_000;
    return db
      .select()
      .from(plowSchoolClosures)
      .where(gte(plowSchoolClosures.started_at, since))
      .orderBy(desc(plowSchoolClosures.started_at))
      .all()
      .map(schoolView);
  }

  return { runtime, pollSchools, pollNotices, snapshot, schoolHistory };
}

export type PlowClosuresStore = Awaited<
  ReturnType<typeof createPlowClosuresStore>
>;
