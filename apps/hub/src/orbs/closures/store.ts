import { FEED_USER_AGENT, type FeedFetch } from "../../feeds/fetch.ts";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import {
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import {
  isStormNotice,
  NEWS_FEEDS,
  parseFeed,
  parseSchoolStatus,
  SCHOOLS_CREDIT,
  SCHOOLS_PAGE,
  SCHOOLS_URL,
} from "../../feeds/closures.ts";
import {
  closuresSchema,
  schoolClosures,
  townNotices,
} from "../closures-schema.gen.ts";

/** Storm notices this old drop off the list. */
const NOTICES_MS = 3 * 24 * 60 * 60_000;
const NOTICES_MAX = 12;
const FEED_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const HISTORY_MAX_DAYS = 400;

export interface ClosuresStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
  readonly readChecked?: () => Promise<{
    schools: number | null;
    notices: number | null;
  }>;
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

const schoolView = (r: typeof schoolClosures.$inferSelect): SchoolView => ({
  name: r.school_name,
  town: r.town,
  status: r.status,
  notes: r.notes,
  region: r.region,
  started_at: r.started_at,
  ended_at: r.ended_at,
});

export async function createClosuresStore(
  storage: OrbStorageInput,
  options: ClosuresStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const resolveChecked = async () =>
    options.readChecked
      ? await options.readChecked()
      : { schools: null, notices: null };
  const closuresOrb = defineOrb({
    id: "harrhy.closures",
    schema: closuresSchema,
    views: {},
    queries: {
      snapshot: orbQuery(
        z.object({}),
        async () => snapshot(await resolveChecked()),
        {
          description:
            "Read active NL school closures and recent town storm notices",
        },
      ),
      notices: orbQuery(
        z.object({}),
        async () => snapshot(await resolveChecked()).notices,
        { description: "Read recent storm notices from municipal feeds" },
      ),
      schoolHistory: orbQuery(
        z.object({
          days: z
            .number()
            .int()
            .min(1)
            .max(HISTORY_MAX_DAYS)
            .optional()
            .describe("Lookback days (1-400, default 30)"),
        }),
        (_ctx, input) => schoolHistory(input.days ?? 30),
        { description: "List school closures over lookback window" },
      ),
    },
    methods: {
      pollSchools: orbMethod(
        z.object({}),
        () => pollSchools(),
        { description: "Poll NL Schools closure status table" },
      ),
      pollNotices: orbMethod(
        z.object({}),
        () => pollNotices(),
        { description: "Poll municipal RSS/Atom feeds for storm notices" },
      ),
    },
  });
  const runtime = new OrbRuntime(storage, closuresOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? (principal: OrbInvokePrincipal | null, action) =>
            action.kind !== "method" ||
            Boolean(
              options.operatorDid &&
                principal?.did &&
                principal.did === options.operatorDid,
            )
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function getText(url: string): Promise<string> {
    const res = await options.fetchFn(url, {
      headers: { "User-Agent": FEED_USER_AGENT },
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
      .from(schoolClosures)
      .where(isNull(schoolClosures.ended_at))
      .all();
    const openByKey = new Map(
      open.map((r) => [`${r.school_name}\n${r.town}`, r]),
    );
    let opened = 0;
    let ended = 0;
    const end = (r: (typeof open)[number]) => {
      db.update(schoolClosures)
        .set({ ended_at: now })
        .where(
          and(
            eq(schoolClosures.school_name, r.school_name),
            eq(schoolClosures.town, r.town),
            eq(schoolClosures.started_at, r.started_at),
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
        db.update(schoolClosures)
          .set({ last_seen_at: now, notes: s.notes, region: s.region })
          .where(
            and(
              eq(schoolClosures.school_name, had.school_name),
              eq(schoolClosures.town, had.town),
              eq(schoolClosures.started_at, had.started_at),
            ),
          )
          .run();
        continue;
      }
      if (had) end(had);
      db.insert(schoolClosures)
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
        .from(townNotices)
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
        db.insert(townNotices)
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
          .from(schoolClosures)
          .where(isNull(schoolClosures.ended_at))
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
          .from(townNotices)
          .where(
            and(
              eq(townNotices.storm, 1),
              gte(townNotices.published_at, now - NOTICES_MS),
            ),
          )
          .orderBy(desc(townNotices.published_at))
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
      .from(schoolClosures)
      .where(gte(schoolClosures.started_at, since))
      .orderBy(desc(schoolClosures.started_at))
      .all()
      .map(schoolView);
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
    pollSchools,
    pollNotices,
    snapshot,
    schoolHistory,
  };
}

export type ClosuresStore = Awaited<ReturnType<typeof createClosuresStore>>;
