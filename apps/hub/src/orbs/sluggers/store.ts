import {
  createOperatorAuthorize,
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  z,
  type OrbInvokePrincipal,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { asc, desc } from "drizzle-orm";
import {
  sluggersChemistry,
  sluggersConferences,
  sluggersEventDraft,
  sluggersEventMatchStateChange,
  sluggersEvents,
  sluggersEventSeasonStateChange,
  sluggersEventTrade,
  sluggersLeagueMeta,
  sluggersMatchBattingOrders,
  sluggersMatchDays,
  sluggersMatches,
  sluggersMatchLocations,
  sluggersMatchPlayerStats,
  sluggersPlayers,
  sluggersSchema,
  sluggersSeasons,
  sluggersStats,
  sluggersTeamLineup,
  sluggersTeams,
  sluggersTradePlayers,
  sluggersTrades,
  sluggersUsers,
  sluggersUsersSeasons,
} from "../sluggers-schema.gen.ts";
import {
  historicalSluggersExportSchema,
  type HistoricalSluggersExport,
  type SluggersImportReport,
} from "./importer.ts";

export interface SluggersStoreOptions {
  readonly leagueSlug?: string;
  readonly operatorDid?: string | null;
  readonly now?: () => number;
}

export interface SluggersStandingRow {
  readonly teamId: number;
  readonly name: string;
  readonly abbreviation: string;
  readonly color: string | null;
  readonly conferenceId: number | null;
  readonly managerName: string | null;
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  readonly runsFor: number;
  readonly runsAgainst: number;
  readonly gamesPlayed: number;
}

export interface SluggersLeagueArchive {
  readonly meta: typeof sluggersLeagueMeta.$inferSelect | null;
  readonly users: readonly (typeof sluggersUsers.$inferSelect)[];
  readonly seasons: readonly (typeof sluggersSeasons.$inferSelect)[];
  readonly usersSeasons: readonly (typeof sluggersUsersSeasons.$inferSelect)[];
  readonly conferences: readonly (typeof sluggersConferences.$inferSelect)[];
  readonly teams: readonly (typeof sluggersTeams.$inferSelect)[];
  readonly stats: readonly (typeof sluggersStats.$inferSelect)[];
  readonly chemistry: readonly (typeof sluggersChemistry.$inferSelect)[];
  readonly players: readonly (typeof sluggersPlayers.$inferSelect)[];
  readonly teamLineup: readonly (typeof sluggersTeamLineup.$inferSelect)[];
  readonly matchDays: readonly (typeof sluggersMatchDays.$inferSelect)[];
  readonly matchLocations: readonly (typeof sluggersMatchLocations.$inferSelect)[];
  readonly matches: readonly (typeof sluggersMatches.$inferSelect)[];
  readonly matchBattingOrders: readonly (typeof sluggersMatchBattingOrders.$inferSelect)[];
  readonly matchPlayerStats: readonly (typeof sluggersMatchPlayerStats.$inferSelect)[];
  readonly events: readonly (typeof sluggersEvents.$inferSelect)[];
  readonly eventDraft: readonly (typeof sluggersEventDraft.$inferSelect)[];
  readonly eventSeasonStateChange: readonly (typeof sluggersEventSeasonStateChange.$inferSelect)[];
  readonly eventMatchStateChange: readonly (typeof sluggersEventMatchStateChange.$inferSelect)[];
  readonly eventTrade: readonly (typeof sluggersEventTrade.$inferSelect)[];
  readonly trades: readonly (typeof sluggersTrades.$inferSelect)[];
  readonly tradePlayers: readonly (typeof sluggersTradePlayers.$inferSelect)[];
  readonly standings: readonly SluggersStandingRow[];
}

export interface SluggersLeagueSummary {
  readonly leagueSlug: string;
  readonly leagueName: string;
  readonly visibility: string;
  readonly importedAt: number | null;
  readonly counts: {
    readonly teams: number;
    readonly players: number;
    readonly characters: number;
    readonly chemistryPairs: number;
    readonly matches: number;
    readonly finishedMatches: number;
    readonly trades: number;
    readonly events: number;
  };
  readonly standings: readonly SluggersStandingRow[];
}

const CHUNK_SIZE = 100;

function insertChunked<T extends Record<string, unknown>>(
  insertFn: (rows: T[]) => void,
  rows: readonly T[],
) {
  if (rows.length === 0) return;
  // workerd DO SQLite enforces SQLITE_MAX_VARIABLE_NUMBER = 100.
  const cols = Math.max(1, Object.keys(rows[0]!).length);
  const step = Math.max(1, Math.min(CHUNK_SIZE, Math.floor(90 / cols)));
  for (let i = 0; i < rows.length; i += step) {
    insertFn(rows.slice(i, i + step) as T[]);
  }
}

function computeStandings(
  teams: readonly (typeof sluggersTeams.$inferSelect)[],
  users: readonly (typeof sluggersUsers.$inferSelect)[],
  matches: readonly (typeof sluggersMatches.$inferSelect)[],
): SluggersStandingRow[] {
  const userNameById = new Map(users.map((u) => [u.id, u.name]));
  const map = new Map<
    number,
    {
      teamId: number;
      name: string;
      abbreviation: string;
      color: string | null;
      conferenceId: number | null;
      managerName: string | null;
      wins: number;
      losses: number;
      ties: number;
      runsFor: number;
      runsAgainst: number;
      gamesPlayed: number;
    }
  >();

  for (const t of teams) {
    map.set(t.id, {
      teamId: t.id,
      name: t.name,
      abbreviation: t.abbreviation,
      color: t.color,
      conferenceId: t.conference_id,
      managerName: userNameById.get(t.user_id) ?? null,
      wins: 0,
      losses: 0,
      ties: 0,
      runsFor: 0,
      runsAgainst: 0,
      gamesPlayed: 0,
    });
  }

  for (const m of matches) {
    if (
      m.state !== "finished" ||
      m.team_a_score === null ||
      m.team_b_score === null
    ) {
      continue;
    }
    const a = map.get(m.team_a_id);
    const b = map.get(m.team_b_id);
    if (!a || !b) continue;
    a.gamesPlayed += 1;
    b.gamesPlayed += 1;
    a.runsFor += m.team_a_score;
    a.runsAgainst += m.team_b_score;
    b.runsFor += m.team_b_score;
    b.runsAgainst += m.team_a_score;
    if (m.team_a_score > m.team_b_score) {
      a.wins += 1;
      b.losses += 1;
    } else if (m.team_b_score > m.team_a_score) {
      b.wins += 1;
      a.losses += 1;
    } else {
      a.ties += 1;
      b.ties += 1;
    }
  }

  return [...map.values()].toSorted((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (a.losses !== b.losses) return a.losses - b.losses;
    const diffA = a.runsFor - a.runsAgainst;
    const diffB = b.runsFor - b.runsAgainst;
    if (diffB !== diffA) return diffB - diffA;
    return a.name.localeCompare(b.name);
  });
}

export async function createSluggersStore(
  storage: OrbStorageInput,
  options: SluggersStoreOptions = {},
) {
  const clock = options.now ?? Date.now;
  const defaultSlug = options.leagueSlug ?? "lil-slug-crew";

  const sluggersOrb = defineOrb({
    id: "harrhy.sluggers",
    schema: sluggersSchema,
    views: {},
    queries: {
      summary: orbQuery(z.object({}), () => summary(), {
        public: true,
        description:
          "Read league metadata, record counts, and current standings",
      }),
      archive: orbQuery(z.object({}), () => readArchive(), {
        public: true,
        description:
          "Read the full per-league archive (rosters, custom stats, chemistry, frozen match lineups & box scores, trades, events)",
      }),
    },
    methods: {
      importHistoricalArchive: orbMethod(
        historicalSluggersExportSchema,
        (_ctx, input) => importHistoricalArchive(input),
        {
          description:
            "Replace league SQLite state from a validated historical Postgres JSON export",
        },
      ),
    },
  });

  const runtime = new OrbRuntime(storage, sluggersOrb, {
    pollIntervalMs: 0,
    authorize:
      options.operatorDid !== undefined
        ? createOperatorAuthorize(options.operatorDid)
        : undefined,
  });
  await runtime.ensureMigrated();

  const db = runtime.db;

  function importHistoricalArchive(
    raw: HistoricalSluggersExport,
  ): SluggersImportReport {
    const data = historicalSluggersExportSchema.parse(raw);
    const now = clock();
    const leagueSlug = data.league_slug ?? defaultSlug;
    const leagueName = data.league_name ?? "Lil' Slug Crew";
    const visibility = data.visibility ?? "public";
    const emoji = data.emoji ?? "⚾";
    const theme = data.theme ?? "sky";

    // Clear existing league tables cleanly for idempotent re-import
    db.delete(sluggersTradePlayers).run();
    db.delete(sluggersTrades).run();
    db.delete(sluggersEventTrade).run();
    db.delete(sluggersEventMatchStateChange).run();
    db.delete(sluggersEventSeasonStateChange).run();
    db.delete(sluggersEventDraft).run();
    db.delete(sluggersEvents).run();
    db.delete(sluggersMatchPlayerStats).run();
    db.delete(sluggersMatchBattingOrders).run();
    db.delete(sluggersMatches).run();
    db.delete(sluggersMatchLocations).run();
    db.delete(sluggersMatchDays).run();
    db.delete(sluggersTeamLineup).run();
    db.delete(sluggersPlayers).run();
    db.delete(sluggersChemistry).run();
    db.delete(sluggersStats).run();
    db.delete(sluggersTeams).run();
    db.delete(sluggersConferences).run();
    db.delete(sluggersUsersSeasons).run();
    db.delete(sluggersSeasons).run();
    db.delete(sluggersUsers).run();
    db.delete(sluggersLeagueMeta).run();

    db.insert(sluggersLeagueMeta)
      .values({
        slug: leagueSlug,
        name: leagueName,
        visibility,
        emoji,
        theme,
        imported_at: now,
        updated_at: now,
      })
      .run();

    insertChunked(
      (rows) => db.insert(sluggersUsers).values(rows).run(),
      data.users,
    );
    insertChunked(
      (rows) => db.insert(sluggersSeasons).values(rows).run(),
      data.seasons,
    );
    insertChunked(
      (rows) => db.insert(sluggersUsersSeasons).values(rows).run(),
      data.users_seasons,
    );
    insertChunked(
      (rows) => db.insert(sluggersConferences).values(rows).run(),
      data.conferences,
    );
    insertChunked(
      (rows) => db.insert(sluggersTeams).values(rows).run(),
      data.teams,
    );
    insertChunked(
      (rows) => db.insert(sluggersStats).values(rows).run(),
      data.stats,
    );
    insertChunked(
      (rows) => db.insert(sluggersChemistry).values(rows).run(),
      data.chemistry,
    );
    insertChunked(
      (rows) => db.insert(sluggersPlayers).values(rows).run(),
      data.players,
    );
    insertChunked(
      (rows) => db.insert(sluggersTeamLineup).values(rows).run(),
      data.team_lineup,
    );
    insertChunked(
      (rows) => db.insert(sluggersMatchDays).values(rows).run(),
      data.match_days,
    );
    insertChunked(
      (rows) => db.insert(sluggersMatchLocations).values(rows).run(),
      data.match_locations,
    );
    insertChunked(
      (rows) => db.insert(sluggersMatches).values(rows).run(),
      data.matches,
    );
    insertChunked(
      (rows) => db.insert(sluggersMatchBattingOrders).values(rows).run(),
      data.match_batting_orders,
    );
    insertChunked(
      (rows) => db.insert(sluggersMatchPlayerStats).values(rows).run(),
      data.match_player_stats,
    );
    insertChunked(
      (rows) => db.insert(sluggersEvents).values(rows).run(),
      data.events,
    );
    insertChunked(
      (rows) => db.insert(sluggersEventDraft).values(rows).run(),
      data.event_draft,
    );
    insertChunked(
      (rows) => db.insert(sluggersEventSeasonStateChange).values(rows).run(),
      data.event_season_state_change,
    );
    insertChunked(
      (rows) => db.insert(sluggersEventMatchStateChange).values(rows).run(),
      data.event_match_state_change,
    );
    insertChunked(
      (rows) => db.insert(sluggersEventTrade).values(rows).run(),
      data.event_trade,
    );
    insertChunked(
      (rows) => db.insert(sluggersTrades).values(rows).run(),
      data.trades,
    );
    insertChunked(
      (rows) => db.insert(sluggersTradePlayers).values(rows).run(),
      data.trade_players,
    );

    const statNames = new Set(data.stats.map((s) => s.character));
    const missingStatsCharacters = [
      ...new Set(
        data.players
          .map((p) => p.stats_character)
          .filter((c): c is string => Boolean(c) && !statNames.has(c!)),
      ),
    ];

    return {
      leagueSlug,
      leagueName,
      importedAt: now,
      counts: {
        users: data.users.length,
        seasons: data.seasons.length,
        conferences: data.conferences.length,
        teams: data.teams.length,
        stats: data.stats.length,
        chemistry: data.chemistry.length,
        players: data.players.length,
        teamLineup: data.team_lineup.length,
        matchDays: data.match_days.length,
        matchLocations: data.match_locations.length,
        matches: data.matches.length,
        matchBattingOrders: data.match_batting_orders.length,
        matchPlayerStats: data.match_player_stats.length,
        events: data.events.length,
        trades: data.trades.length,
        tradePlayers: data.trade_players.length,
      },
      missingStatsCharacters,
    };
  }

  function readArchive(): SluggersLeagueArchive {
    const meta = db.select().from(sluggersLeagueMeta).limit(1).get() ?? null;
    const users = db
      .select()
      .from(sluggersUsers)
      .orderBy(asc(sluggersUsers.id))
      .all();
    const seasons = db
      .select()
      .from(sluggersSeasons)
      .orderBy(asc(sluggersSeasons.id))
      .all();
    const usersSeasons = db
      .select()
      .from(sluggersUsersSeasons)
      .orderBy(
        asc(sluggersUsersSeasons.season_id),
        asc(sluggersUsersSeasons.drafting_turn),
      )
      .all();
    const conferences = db
      .select()
      .from(sluggersConferences)
      .orderBy(asc(sluggersConferences.id))
      .all();
    const teams = db
      .select()
      .from(sluggersTeams)
      .orderBy(asc(sluggersTeams.id))
      .all();
    const stats = db
      .select()
      .from(sluggersStats)
      .orderBy(asc(sluggersStats.character))
      .all();
    const chemistry = db
      .select()
      .from(sluggersChemistry)
      .orderBy(
        asc(sluggersChemistry.character1),
        asc(sluggersChemistry.character2),
      )
      .all();
    const players = db
      .select()
      .from(sluggersPlayers)
      .orderBy(asc(sluggersPlayers.sort_position), asc(sluggersPlayers.id))
      .all();
    const teamLineup = db
      .select()
      .from(sluggersTeamLineup)
      .orderBy(asc(sluggersTeamLineup.player_id))
      .all();
    const matchDays = db
      .select()
      .from(sluggersMatchDays)
      .orderBy(
        asc(sluggersMatchDays.order_in_season),
        asc(sluggersMatchDays.id),
      )
      .all();
    const matchLocations = db
      .select()
      .from(sluggersMatchLocations)
      .orderBy(asc(sluggersMatchLocations.id))
      .all();
    const matches = db
      .select()
      .from(sluggersMatches)
      .orderBy(asc(sluggersMatches.id))
      .all();
    const matchBattingOrders = db
      .select()
      .from(sluggersMatchBattingOrders)
      .orderBy(
        asc(sluggersMatchBattingOrders.match_id),
        asc(sluggersMatchBattingOrders.team_id),
        asc(sluggersMatchBattingOrders.batting_order),
      )
      .all();
    const matchPlayerStats = db
      .select()
      .from(sluggersMatchPlayerStats)
      .orderBy(
        asc(sluggersMatchPlayerStats.match_id),
        asc(sluggersMatchPlayerStats.team_id),
        asc(sluggersMatchPlayerStats.player_id),
      )
      .all();
    const events = db
      .select()
      .from(sluggersEvents)
      .orderBy(desc(sluggersEvents.id))
      .all();
    const eventDraft = db.select().from(sluggersEventDraft).all();
    const eventSeasonStateChange = db
      .select()
      .from(sluggersEventSeasonStateChange)
      .all();
    const eventMatchStateChange = db
      .select()
      .from(sluggersEventMatchStateChange)
      .all();
    const eventTrade = db.select().from(sluggersEventTrade).all();
    const trades = db
      .select()
      .from(sluggersTrades)
      .orderBy(desc(sluggersTrades.id))
      .all();
    const tradePlayers = db.select().from(sluggersTradePlayers).all();

    return {
      meta,
      users,
      seasons,
      usersSeasons,
      conferences,
      teams,
      stats,
      chemistry,
      players,
      teamLineup,
      matchDays,
      matchLocations,
      matches,
      matchBattingOrders,
      matchPlayerStats,
      events,
      eventDraft,
      eventSeasonStateChange,
      eventMatchStateChange,
      eventTrade,
      trades,
      tradePlayers,
      standings: computeStandings(teams, users, matches),
    };
  }

  function summary(): SluggersLeagueSummary {
    const archive = readArchive();
    return {
      leagueSlug: archive.meta?.slug ?? defaultSlug,
      leagueName: archive.meta?.name ?? "Lil' Slug Crew",
      visibility: archive.meta?.visibility ?? "public",
      importedAt: archive.meta?.imported_at ?? null,
      counts: {
        teams: archive.teams.length,
        players: archive.players.length,
        characters: archive.stats.length,
        chemistryPairs: archive.chemistry.length,
        matches: archive.matches.length,
        finishedMatches: archive.matches.filter((m) => m.state === "finished")
          .length,
        trades: archive.trades.length,
        events: archive.events.length,
      },
      standings: archive.standings,
    };
  }

  function updateLeagueMeta(input: {
    slug: string;
    name: string;
    visibility: string;
    emoji?: string | null;
    theme?: string | null;
  }) {
    const now = clock();
    const existing = db.select().from(sluggersLeagueMeta).limit(1).get();
    if (existing) {
      db.update(sluggersLeagueMeta)
        .set({
          name: input.name,
          visibility: input.visibility,
          emoji: input.emoji !== undefined ? input.emoji : existing.emoji,
          theme: input.theme !== undefined ? input.theme : existing.theme,
          updated_at: now,
        })
        .run();
    } else {
      db.insert(sluggersLeagueMeta)
        .values({
          slug: input.slug,
          name: input.name,
          visibility: input.visibility,
          emoji: input.emoji ?? "⚾",
          theme: input.theme ?? "sky",
          imported_at: null,
          updated_at: now,
        })
        .run();
    }
  }

  return {
    runtime,
    summary,
    readArchive,
    importHistoricalArchive,
    updateLeagueMeta,
    describe: () => runtime.describe(),
    invoke: (
      op: string,
      params: unknown,
      principal: OrbInvokePrincipal | null,
    ) => runtime.invoke(op, params, principal),
  };
}

export type SluggersStore = Awaited<ReturnType<typeof createSluggersStore>>;
