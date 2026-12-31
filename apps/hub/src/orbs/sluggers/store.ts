import {
  defineOrb,
  orbMethod,
  orbQuery,
  OrbRuntime,
  syncDrizzleSchema,
  z,
  type OrbInvokePrincipal,
  type OrbStorageInput,
} from "@harrhy/orbit";
import { SLUGGERS_REBAC_MODEL } from "@harrhy/spec/rebac";
import { asc, desc, eq } from "drizzle-orm";
import {
  sluggersChemistry,
  sluggersConferences,
  sluggersDraftPreMoves,
  sluggersEvents,
  sluggersLeagueMeta,
  sluggersMatchBattingOrders,
  sluggersMatchDays,
  sluggersMatches,
  sluggersMatchLocations,
  sluggersMatchPlayerStats,
  sluggersPlayers,
  sluggersSchema,
  sluggersSeasonPlayerStats,
  sluggersSeasons,
  sluggersStats,
  sluggersTeamLineup,
  sluggersTeams,
  sluggersTradePlayers,
  sluggersTrades,
  sluggersUsers,
  sluggersUsersSeasons,
} from "../sluggers-schema.gen.ts";
import type { SluggersMatchState } from "../sluggers-match.machine.gen.ts";
import type { SluggersSeasonState } from "../sluggers-season.machine.gen.ts";
import type { SluggersTradeState } from "../sluggers-trade.machine.gen.ts";
import {
  parseSluggersEventRow,
  type SluggersEventType,
  type SluggersTypedEvent,
} from "./events.ts";
import {
  historicalSluggersExportSchema,
  type HistoricalSluggersExport,
  type SluggersImportReport,
} from "./importer.ts";
import {
  controlDraftTimerSchema,
  createSeasonSchema,
  createSluggersMutations,
  deleteConferenceSchema,
  deleteMatchSchema,
  deleteTeamSchema,
  getMyPreMovesSchema,
  makeDraftPickSchema,
  proposeTradeSchema,
  recordMatchBoxScoreSchema,
  respondTradeSchema,
  setCharacterChemistrySchema,
  setDraftOrderSchema,
  setDraftPreMovesSchema,
  setTeamLineupSchema,
  SLUGGERS_SYSTEM_ID,
  syncAppAdminsSchema,
  toggleDraftStarSchema,
  transitionMatchStateSchema,
  transitionSeasonStateSchema,
  undoLastDraftPickSchema,
  updateTeamProfileSchema,
  upsertCharacterStatsSchema,
  upsertConferenceSchema,
  upsertLeagueUserSchema,
  upsertLocationSchema,
  upsertMatchDaySchema,
  upsertMatchSchema,
  upsertPlayerSchema,
  upsertTeamSchema,
} from "./mutations.ts";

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
  readonly seasonPlayerStats: readonly (typeof sluggersSeasonPlayerStats.$inferSelect)[];
  readonly events: readonly (typeof sluggersEvents.$inferSelect)[];
  readonly typedEvents: readonly SluggersTypedEvent[];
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
      m.team_b_score === null ||
      (m.stage && m.stage !== "regular")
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

function normalizeTradeAction(
  raw: string,
): "proposed" | "accepted" | "denied" | "cancelled" | "rejected" {
  switch (raw) {
    case "proposed":
    case "accepted":
    case "denied":
    case "cancelled":
    case "rejected":
      return raw;
    default:
      return "proposed";
  }
}

function normalizeSeasonState(raw: string): SluggersSeasonState {
  switch (raw) {
    case "pre-season":
    case "drafting":
    case "playing":
    case "finished":
      return raw;
    default:
      return "pre-season";
  }
}

function normalizeMatchState(raw: string): SluggersMatchState {
  switch (raw) {
    case "upcoming":
    case "live":
    case "finished":
      return raw;
    default:
      return "upcoming";
  }
}

function normalizeTradeState(raw: string): SluggersTradeState {
  switch (raw) {
    case "pending":
    case "accepted":
    case "denied":
    case "cancelled":
      return raw;
    case "rejected":
      return "denied";
    default:
      return "pending";
  }
}

export async function createSluggersStore(
  storage: OrbStorageInput,
  options: SluggersStoreOptions = {},
) {
  const clock = options.now ?? Date.now;
  const defaultSlug = options.leagueSlug ?? "lil-slug-crew";
  const operatorDid = options.operatorDid?.trim() || null;

  let mutations!: ReturnType<typeof createSluggersMutations>;

  const sluggersOrb = defineOrb({
    id: "harrhy.sluggers",
    schema: sluggersSchema,
    rebac: SLUGGERS_REBAC_MODEL,
    systemId: SLUGGERS_SYSTEM_ID,
    views: {},
    queries: {
      summary: orbQuery(
        z.object({}),
        (ctx) => {
          mutations.checkCanViewLeague(ctx.principal);
          return summary();
        },
        {
          public: true,
          description:
            "Read league metadata, record counts, and current standings (gated on viewer for private leagues)",
        },
      ),
      archive: orbQuery(
        z.object({}),
        (ctx) => {
          mutations.checkCanViewLeague(ctx.principal);
          return readArchive();
        },
        {
          public: true,
          description:
            "Read the full per-league archive (gated on viewer for private leagues)",
        },
      ),
      getMyPreMoves: orbQuery(
        getMyPreMovesSchema,
        (ctx, input) => mutations.getMyPreMoves(ctx.principal, input),
        {
          description:
            "Read ONLY the authenticated caller's own private draft pre-move queue",
        },
      ),
    },
    methods: {
      importHistoricalArchive: orbMethod(
        historicalSluggersExportSchema,
        (ctx, input) => {
          mutations.requireCommissioner(ctx.principal);
          return importHistoricalArchive(input);
        },
        {
          description:
            "Replace league SQLite state from a validated historical JSON export",
        },
      ),
      // Manager operations
      updateTeamProfile: orbMethod(
        updateTeamProfileSchema,
        (ctx, input) => mutations.updateTeamProfile(ctx.principal, input),
        { description: "Update a team's name, color, captain, or trade block" },
      ),
      setTeamLineup: orbMethod(
        setTeamLineupSchema,
        (ctx, input) => mutations.setTeamLineup(ctx.principal, input),
        {
          description:
            "Atomically set a team's 1-9 batting order and fielding positions",
        },
      ),
      makeDraftPick: orbMethod(
        makeDraftPickSchema,
        (ctx, input) => mutations.makeDraftPick(ctx.principal, input),
        { description: "Make a snake-draft pick during drafting" },
      ),
      proposeTrade: orbMethod(
        proposeTradeSchema,
        (ctx, input) => mutations.proposeTrade(ctx.principal, input),
        {
          description:
            "Propose a team-to-team trade or execute a Free-Agent swap",
        },
      ),
      respondTrade: orbMethod(
        respondTradeSchema,
        (ctx, input) => mutations.respondTrade(ctx.principal, input),
        { description: "Accept, deny, or cancel a pending trade" },
      ),
      // Commissioner operations
      createSeason: orbMethod(
        createSeasonSchema,
        (ctx, input) => mutations.createSeason(ctx.principal, input),
        {
          description:
            "Create a new season (optionally cloning managers & free-agent pool)",
        },
      ),
      transitionSeasonState: orbMethod(
        transitionSeasonStateSchema,
        (ctx, input) => mutations.transitionSeasonState(ctx.principal, input),
        {
          description:
            "Transition a season through its verified Lean state machine",
        },
      ),
      setDraftOrder: orbMethod(
        setDraftOrderSchema,
        (ctx, input) => mutations.setDraftOrder(ctx.principal, input),
        {
          description: "Configure snake-draft manager turn order for a season",
        },
      ),
      undoLastDraftPick: orbMethod(
        undoLastDraftPickSchema,
        (ctx, input) => mutations.undoLastDraftPick(ctx.principal, input),
        {
          description:
            "Undo the latest draft pick and restore the previous manager's turn",
        },
      ),
      controlDraftTimer: orbMethod(
        controlDraftTimerSchema,
        (ctx, input) => mutations.controlDraftTimer(ctx.principal, input),
        {
          description: "Pause, resume, or reset the live draft countdown timer",
        },
      ),
      toggleDraftStar: orbMethod(
        toggleDraftStarSchema,
        (ctx, input) => mutations.toggleDraftStar(ctx.principal, input),
        { description: "Toggle star status on a drafted player on your team" },
      ),
      setDraftPreMoves: orbMethod(
        setDraftPreMovesSchema,
        (ctx, input) => mutations.setDraftPreMoves(ctx.principal, input),
        {
          description:
            "Replace the authenticated caller's private ordered chess pre-move queue for the draft",
        },
      ),
      upsertConference: orbMethod(
        upsertConferenceSchema,
        (ctx, input) => mutations.upsertConference(ctx.principal, input),
        { description: "Create or update a conference in a season" },
      ),
      deleteConference: orbMethod(
        deleteConferenceSchema,
        (ctx, input) => mutations.deleteConference(ctx.principal, input),
        { description: "Delete a conference" },
      ),
      upsertLocation: orbMethod(
        upsertLocationSchema,
        (ctx, input) => mutations.upsertLocation(ctx.principal, input),
        { description: "Create or update a stadium/match location" },
      ),
      upsertLeagueUser: orbMethod(
        upsertLeagueUserSchema,
        (ctx, input) => mutations.upsertLeagueUser(ctx.principal, input),
        {
          description:
            "Create or update a league manager/user and sync ReBAC tuples",
        },
      ),
      upsertTeam: orbMethod(
        upsertTeamSchema,
        (ctx, input) => mutations.upsertTeam(ctx.principal, input),
        {
          description:
            "Create or update a team and sync ReBAC team#manager tuples",
        },
      ),
      deleteTeam: orbMethod(
        deleteTeamSchema,
        (ctx, input) => mutations.deleteTeam(ctx.principal, input),
        { description: "Delete a team" },
      ),
      upsertPlayer: orbMethod(
        upsertPlayerSchema,
        (ctx, input) => mutations.upsertPlayer(ctx.principal, input),
        {
          description:
            "Create or update a player/Mii (auto-clearing lineup/captain/trades on team change)",
        },
      ),
      upsertCharacterStats: orbMethod(
        upsertCharacterStatsSchema,
        (ctx, input) => mutations.upsertCharacterStats(ctx.principal, input),
        {
          description:
            "Create or update a character's Mario Sluggers attribute stats",
        },
      ),
      setCharacterChemistry: orbMethod(
        setCharacterChemistrySchema,
        (ctx, input) => mutations.setCharacterChemistry(ctx.principal, input),
        {
          description:
            "Set positive, negative, or neutral chemistry between two characters",
        },
      ),
      upsertMatchDay: orbMethod(
        upsertMatchDaySchema,
        (ctx, input) => mutations.upsertMatchDay(ctx.principal, input),
        { description: "Create or update a match day" },
      ),
      upsertMatch: orbMethod(
        upsertMatchSchema,
        (ctx, input) => mutations.upsertMatch(ctx.principal, input),
        { description: "Schedule or edit a match" },
      ),
      transitionMatchState: orbMethod(
        transitionMatchStateSchema,
        (ctx, input) => mutations.transitionMatchState(ctx.principal, input),
        {
          description:
            "Transition a match through upcoming -> live -> finished with frozen lineups",
        },
      ),
      recordMatchBoxScore: orbMethod(
        recordMatchBoxScoreSchema,
        (ctx, input) => mutations.recordMatchBoxScore(ctx.principal, input),
        { description: "Record per-player box scores for a live match" },
      ),
      deleteMatch: orbMethod(
        deleteMatchSchema,
        (ctx, input) => mutations.deleteMatch(ctx.principal, input),
        { description: "Delete a match" },
      ),
      syncAppAdmins: orbMethod(
        syncAppAdminsSchema,
        (ctx, input) => mutations.syncAppAdmins(ctx.principal, input),
        {
          description:
            "Operator-only: mirror system:sluggers#app_admin tuples into this league",
        },
      ),
    },
  });

  const runtime = new OrbRuntime(storage, sluggersOrb, {
    pollIntervalMs: 0,
    // Authorization is enforced per-method via real Zanzibar ReBAC inside `mutations`.
    authorize: () => true,
  });
  await runtime.ensureMigrated();

  const db = runtime.db;
  const rebac = runtime.rebac!;

  // One-time migration for pre-consolidation live DOs: drop legacy 1:1 event
  // extension tables and relax legacy NOT NULL on sluggers_trades.to_user_id.
  for (const legacyTable of [
    "sluggers_event_draft",
    "sluggers_event_season_state_change",
    "sluggers_event_match_state_change",
    "sluggers_event_trade",
  ]) {
    runtime.sql.exec(`DROP TABLE IF EXISTS "${legacyTable}"`);
  }
  const tradeCols = runtime.sql
    .exec(`PRAGMA table_info("sluggers_trades")`)
    .toArray();
  const toUserCol = tradeCols.find((c) => c.name === "to_user_id");
  if (toUserCol && Number(toUserCol.notnull) === 1) {
    const tradeCount = Number(
      runtime.sql
        .exec(`SELECT count(*) AS c FROM "sluggers_trades"`)
        .toArray()[0]?.c ?? 0,
    );
    if (tradeCount === 0) {
      runtime.sql.exec(`DROP TABLE IF EXISTS "sluggers_trade_players"`);
      runtime.sql.exec(`DROP TABLE IF EXISTS "sluggers_trades"`);
      syncDrizzleSchema(runtime.sql, sluggersSchema);
    }
  }

  function getLeagueSlug(): string {
    const meta = db
      .select({ slug: sluggersLeagueMeta.slug })
      .from(sluggersLeagueMeta)
      .limit(1)
      .get();
    return meta?.slug || defaultSlug;
  }

  mutations = createSluggersMutations({
    db,
    rebac,
    getLeagueSlug,
    operatorDid,
    clock,
  });

  // Ensure local operator + league#system tuples exist on boot
  mutations.syncLeagueRebac();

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

    const defaultSeasonId = data.seasons[0]?.id ?? 1;

    // Clear existing league tables in FK-safe child-before-parent order
    db.delete(sluggersDraftPreMoves).run();
    db.delete(sluggersTradePlayers).run();
    db.delete(sluggersTrades).run();
    // Upgrade legacy sluggers_trades table if to_user_id was NOT NULL
    const tradeInfo = runtime.sql
      .exec(`PRAGMA table_info("sluggers_trades")`)
      .toArray();
    if (
      tradeInfo.some(
        (c) =>
          (c.name === "to_user_id" ||
            c.name === "created_at" ||
            c.name === "updated_at") &&
          Number(c.notnull) === 1,
      )
    ) {
      runtime.sql.exec(`DROP TABLE IF EXISTS "sluggers_trade_players"`);
      runtime.sql.exec(`DROP TABLE IF EXISTS "sluggers_trades"`);
      syncDrizzleSchema(runtime.sql, sluggersSchema);
    }
    db.delete(sluggersEvents).run();
    db.delete(sluggersSeasonPlayerStats).run();
    db.delete(sluggersMatchPlayerStats).run();
    db.delete(sluggersMatchBattingOrders).run();
    db.delete(sluggersMatches).run();
    db.delete(sluggersMatchLocations).run();
    db.delete(sluggersMatchDays).run();
    db.delete(sluggersTeamLineup).run();
    // Break mutual FK cycle between teams.captain_id and players.team_id
    db.update(sluggersTeams).set({ captain_id: null }).run();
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
      data.seasons.map((s) => ({
        ...s,
        state: normalizeSeasonState(s.state),
      })),
    );
    insertChunked(
      (rows) => db.insert(sluggersUsersSeasons).values(rows).run(),
      data.users_seasons,
    );
    insertChunked(
      (rows) => db.insert(sluggersConferences).values(rows).run(),
      data.conferences,
    );

    // Pass 1: insert teams with captain_id = null (mutual FK with players)
    const teamCaptains: Array<{ id: number; captain_id: number }> = [];
    insertChunked(
      (rows) => db.insert(sluggersTeams).values(rows).run(),
      data.teams.map((t) => {
        if (t.captain_id !== null) {
          teamCaptains.push({ id: t.id, captain_id: t.captain_id });
        }
        return {
          ...t,
          season_id: t.season_id ?? defaultSeasonId,
          captain_id: null,
        };
      }),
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
      data.players.map((p) => ({
        ...p,
        season_id: p.season_id ?? defaultSeasonId,
      })),
    );

    // Pass 2: restore captain_id now that players exist
    const validPlayerIds = new Set(data.players.map((p) => p.id));
    for (const tc of teamCaptains) {
      if (validPlayerIds.has(tc.captain_id)) {
        db.update(sluggersTeams)
          .set({ captain_id: tc.captain_id })
          .where(eq(sluggersTeams.id, tc.id))
          .run();
      }
    }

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
      data.matches.map((m) => ({
        ...m,
        season_id: m.season_id ?? defaultSeasonId,
        state: normalizeMatchState(m.state),
      })),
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
      (rows) => db.insert(sluggersSeasonPlayerStats).values(rows).run(),
      data.season_player_stats,
    );

    // Fold legacy 5-table events into consolidated sluggers_events.payload_json
    const draftByEvent = new Map(data.event_draft.map((e) => [e.event_id, e]));
    const seasonStateByEvent = new Map(
      data.event_season_state_change.map((e) => [e.event_id, e]),
    );
    const matchStateByEvent = new Map(
      data.event_match_state_change.map((e) => [e.event_id, e]),
    );
    const tradeByEvent = new Map(data.event_trade.map((e) => [e.event_id, e]));

    const consolidatedEvents: Array<typeof sluggersEvents.$inferInsert> = [];
    for (const ev of data.events) {
      if (ev.payload_json) {
        consolidatedEvents.push({
          id: ev.id,
          season_id: ev.season_id,
          event_type: ev.event_type as SluggersEventType,
          actor_user_id: ev.actor_user_id ?? null,
          payload_json: ev.payload_json,
          created_at: ev.created_at,
        });
        continue;
      }
      let payload: Record<string, unknown> = {};
      let eventType: SluggersEventType = "trade_preferences_update";
      if (ev.event_type === "draft") {
        eventType = "draft";
        const d = draftByEvent.get(ev.id);
        if (!d) continue;
        payload = {
          player_id: d.player_id,
          team_id: d.team_id,
          pick_number: d.pick_number,
        };
      } else if (ev.event_type === "season_state_change") {
        eventType = "season_state_change";
        const s = seasonStateByEvent.get(ev.id);
        if (!s) continue;
        payload = { from_state: s.from_state, to_state: s.to_state };
      } else if (ev.event_type === "match_state_change") {
        eventType = "match_state_change";
        const m = matchStateByEvent.get(ev.id);
        payload = m
          ? {
              match_id: m.match_id ?? null,
              from_state: m.from_state,
              to_state: m.to_state,
            }
          : { match_id: null, from_state: null, to_state: "finished" };
      } else if (ev.event_type === "trade") {
        eventType = "trade";
        const t = tradeByEvent.get(ev.id);
        if (!t) continue;
        payload = {
          trade_id: t.trade_id,
          action: normalizeTradeAction(t.action),
        };
      } else if (ev.event_type === "trade_preferences_update") {
        eventType = "trade_preferences_update";
        payload = {};
      } else if (ev.event_type === "lineup_update") {
        eventType = "lineup_update";
        payload = { team_id: 0 };
      } else if (ev.event_type === "roster_edit") {
        eventType = "roster_edit";
        payload = { player_id: 0, team_id: null };
      } else {
        continue;
      }
      consolidatedEvents.push({
        id: ev.id,
        season_id: ev.season_id,
        event_type: eventType,
        actor_user_id: ev.actor_user_id ?? null,
        payload_json: JSON.stringify(payload),
        created_at: ev.created_at,
      });
    }

    insertChunked(
      (rows) => db.insert(sluggersEvents).values(rows).run(),
      consolidatedEvents,
    );
    insertChunked(
      (rows) => db.insert(sluggersTrades).values(rows).run(),
      data.trades.map((t) => ({
        ...t,
        season_id: t.season_id ?? defaultSeasonId,
        status: normalizeTradeState(t.status),
      })),
    );
    insertChunked(
      (rows) => db.insert(sluggersTradePlayers).values(rows).run(),
      data.trade_players,
    );

    mutations.syncLeagueRebac();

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
        seasonPlayerStats: data.season_player_stats.length,
        events: consolidatedEvents.length,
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
    const seasonPlayerStats = db
      .select()
      .from(sluggersSeasonPlayerStats)
      .orderBy(
        asc(sluggersSeasonPlayerStats.season_id),
        asc(sluggersSeasonPlayerStats.player_id),
      )
      .all();
    const events = db
      .select()
      .from(sluggersEvents)
      .orderBy(desc(sluggersEvents.id))
      .all();
    const typedEvents = events
      .map(parseSluggersEventRow)
      .filter((e): e is SluggersTypedEvent => e !== null);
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
      seasonPlayerStats,
      events,
      typedEvents,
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
    mutations.syncLeagueRebac();
  }

  return {
    runtime,
    rebac,
    summary,
    readArchive,
    importHistoricalArchive,
    updateLeagueMeta,
    syncLeagueRebac: mutations.syncLeagueRebac,
    describe: () => runtime.describe(),
    invoke: (
      op: string,
      params: unknown,
      principal: OrbInvokePrincipal | null,
    ) => runtime.invoke(op, params, principal),
  };
}

export function sliceArchiveForSeason(
  archive: SluggersLeagueArchive,
  requestedSeasonId: number | null,
): {
  readonly view: SluggersLeagueArchive;
  readonly activeSeasonId: number | null;
  readonly allSeasons: readonly number[];
} {
  const allSeasons = archive.seasons.map((s) => s.id).toSorted((a, b) => b - a);
  if (allSeasons.length <= 1) {
    return {
      view: archive,
      activeSeasonId: allSeasons[0] ?? null,
      allSeasons,
    };
  }
  const activeSeasonId =
    requestedSeasonId !== null && allSeasons.includes(requestedSeasonId)
      ? requestedSeasonId
      : allSeasons[0]!;

  const seasons = archive.seasons.filter((s) => s.id === activeSeasonId);
  const conferences = archive.conferences.filter(
    (c) => c.season_id === activeSeasonId,
  );
  const teams = archive.teams.filter((t) => t.season_id === activeSeasonId);
  const players = archive.players.filter((p) => p.season_id === activeSeasonId);
  const playerIds = new Set(players.map((p) => p.id));
  const teamLineup = archive.teamLineup.filter((l) =>
    playerIds.has(l.player_id),
  );
  const matchDays = archive.matchDays.filter(
    (d) => d.season_id === activeSeasonId,
  );
  const matches = archive.matches.filter((m) => m.season_id === activeSeasonId);
  const matchIds = new Set(matches.map((m) => m.id));
  const matchBattingOrders = archive.matchBattingOrders.filter((b) =>
    matchIds.has(b.match_id),
  );
  const matchPlayerStats = archive.matchPlayerStats.filter((s) =>
    matchIds.has(s.match_id),
  );
  const seasonPlayerStats = archive.seasonPlayerStats.filter(
    (s) => s.season_id === activeSeasonId,
  );
  const events = archive.events.filter((e) => e.season_id === activeSeasonId);
  const typedEvents = archive.typedEvents.filter(
    (e) => e.season_id === activeSeasonId,
  );
  const trades = archive.trades.filter((t) => t.season_id === activeSeasonId);
  const tradeIds = new Set(trades.map((t) => t.id));
  const tradePlayers = archive.tradePlayers.filter((tp) =>
    tradeIds.has(tp.trade_id),
  );

  return {
    activeSeasonId,
    allSeasons,
    view: {
      ...archive,
      seasons,
      usersSeasons: archive.usersSeasons.filter(
        (u) => u.season_id === activeSeasonId,
      ),
      conferences,
      teams,
      players,
      teamLineup,
      matchDays,
      matches,
      matchBattingOrders,
      matchPlayerStats,
      seasonPlayerStats,
      events,
      typedEvents,
      trades,
      tradePlayers,
      standings: computeStandings(teams, archive.users, matches),
    },
  };
}

export type SluggersStore = Awaited<ReturnType<typeof createSluggersStore>>;
