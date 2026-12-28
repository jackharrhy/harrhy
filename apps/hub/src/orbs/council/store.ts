import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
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
import { fnv1aHex, type FeedFetch } from "../../shared/feed-fetch.ts";
import { fetchStJohnsCouncil, type StJohnsCouncilSnapshot } from "./client.ts";
import { councilMeetings, councilSchema } from "../council-schema.gen.ts";

export interface CouncilStoreOptions {
  readonly fetchFn: FeedFetch;
  readonly now?: () => number;
  readonly operatorDid?: string | null;
}

function meetingHash(m: {
  title: string;
  meeting_type: string;
  start: string;
  end: string | null;
  location: string | null;
  has_agenda: boolean;
  url: string;
}): string {
  return fnv1aHex(
    `${m.title}\0${m.meeting_type}\0${m.start}\0${m.end ?? ""}\0${m.location ?? ""}\0${m.has_agenda ? 1 : 0}\0${m.url}`,
  );
}

export async function createCouncilStore(
  storage: OrbStorageInput,
  options: CouncilStoreOptions,
) {
  const clock = options.now ?? Date.now;
  const councilOrb = defineOrb({
    id: "harrhy.council",
    schema: councilSchema,
    views: {},
    queries: {
      stats: orbQuery(z.object({}), () => stats(), {
        description: "Read St. John's council meeting span statistics",
      }),
    },
    methods: {},
  });

  const runtime = new OrbRuntime(storage, councilOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();
  const db = runtime.db;

  async function poll(): Promise<{ meetings: number }> {
    const snap = await fetchStJohnsCouncil(options.fetchFn, 120);
    const now = clock();
    const minWindowIso = new Date(now - 86_400_000).toISOString();
    const openRows = db
      .select()
      .from(councilMeetings)
      .where(isNull(councilMeetings.gone_at))
      .all();
    const openById = new Map(openRows.map((r) => [r.meeting_id, r]));
    const seenNow = new Set<string>();

    for (const m of snap.meetings) {
      seenNow.add(m.id);
      const hash = meetingHash(m);
      const existing = openById.get(m.id);
      if (existing) {
        if (existing.content_hash === hash) {
          db.update(councilMeetings)
            .set({ last_seen_at: now })
            .where(
              and(
                eq(councilMeetings.meeting_id, existing.meeting_id),
                eq(councilMeetings.first_seen_at, existing.first_seen_at),
              ),
            )
            .run();
        } else {
          db.update(councilMeetings)
            .set({
              content_hash: hash,
              title: m.title,
              meeting_type: m.meeting_type,
              start_at: m.start,
              end_at: m.end,
              location: m.location,
              has_agenda: m.has_agenda ? 1 : 0,
              url: m.url,
              lat: m.lat,
              lon: m.lon,
              last_seen_at: now,
            })
            .where(
              and(
                eq(councilMeetings.meeting_id, existing.meeting_id),
                eq(councilMeetings.first_seen_at, existing.first_seen_at),
              ),
            )
            .run();
        }
      } else {
        // Brand-new meeting or re-added after cancellation/removal: open a fresh span.
        db.insert(councilMeetings)
          .values({
            meeting_id: m.id,
            first_seen_at: now,
            last_seen_at: now,
            gone_at: null,
            content_hash: hash,
            title: m.title,
            meeting_type: m.meeting_type,
            start_at: m.start,
            end_at: m.end,
            location: m.location,
            has_agenda: m.has_agenda ? 1 : 0,
            url: m.url,
            lat: m.lat,
            lon: m.lon,
          })
          .run();
      }
    }

    // Close spans for upcoming meetings removed from eSCRIBE (past meetings naturally roll off the window).
    for (const row of openRows) {
      if (row.start_at >= minWindowIso && !seenNow.has(row.meeting_id)) {
        db.update(councilMeetings)
          .set({ gone_at: now })
          .where(
            and(
              eq(councilMeetings.meeting_id, row.meeting_id),
              eq(councilMeetings.first_seen_at, row.first_seen_at),
            ),
          )
          .run();
      }
    }

    return { meetings: snap.meetings.length };
  }

  async function meetings(
    daysOrOpts:
      | number
      | {
          days?: number;
          sinceIso?: string;
          untilIso?: string;
          includeHistory?: boolean;
        } = 90,
  ): Promise<StJohnsCouncilSnapshot> {
    if (!hasData()) {
      await poll().catch(() => {});
    }
    const now = clock();
    const opts =
      typeof daysOrOpts === "number" ? { days: daysOrOpts } : daysOrOpts;
    const minIso = opts.sinceIso ?? new Date(now - 86_400_000).toISOString();
    const maxIso =
      opts.untilIso ??
      new Date(now + (opts.days ?? 90) * 86_400_000).toISOString();
    const conds = [
      gte(councilMeetings.start_at, minIso),
      lte(councilMeetings.start_at, maxIso),
    ];
    if (!opts.includeHistory) {
      conds.push(isNull(councilMeetings.gone_at));
    }
    const rows = db
      .select()
      .from(councilMeetings)
      .where(and(...conds))
      .orderBy(asc(councilMeetings.start_at))
      .limit(1000)
      .all();
    return {
      credit: "City of St. John's (eSCRIBE)",
      fetched_at: new Date(
        Math.max(0, ...rows.map((r) => r.last_seen_at)) || now,
      ).toISOString(),
      meetings: rows.map((r) => ({
        id: r.meeting_id,
        title: r.title,
        meeting_type: r.meeting_type,
        start: r.start_at,
        end: r.end_at,
        location: r.location,
        has_agenda: r.has_agenda === 1,
        url: r.url,
        lat: r.lat,
        lon: r.lon,
        active: r.gone_at === null,
        first_seen_at: r.first_seen_at,
        last_seen_at: r.last_seen_at,
        gone_at: r.gone_at,
      })),
    };
  }

  function stats(): {
    spans_total: number;
    active: number;
    closed: number;
  } {
    const all = db.select().from(councilMeetings).all();
    return {
      spans_total: all.length,
      active: all.filter((r) => r.gone_at === null).length,
      closed: all.filter((r) => r.gone_at !== null).length,
    };
  }

  function hasData(): boolean {
    return (
      db
        .select({ id: councilMeetings.meeting_id })
        .from(councilMeetings)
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
    meetings,
    hasData,
  };
}

export type CouncilStore = Awaited<ReturnType<typeof createCouncilStore>>;
